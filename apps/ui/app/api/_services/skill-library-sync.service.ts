import type { SupabaseClient } from '@supabase/supabase-js'
import { triggerTask } from '@rerun/cloud/tasks'
import type { Database } from '@/app/api/database.types'
import { withGithub } from '@/app/api/_services/github-library-access'
import { detachLibrarySkills, publishLibrarySkillRevision, touchLibrarySkillSource } from '@/app/api/_services/library-skill.service'
import { syncLibrarySkill } from '@/app/api/_services/library-skill-sync.service'
import { parseSkillMeta } from '@/lib/presets/skill-markdown'
import { randomUuid } from '@/lib/random-uuid'
import { LibraryError, libraryErrorOf } from '@/lib/skill-libraries/errors'
import { parseLibraryManifest } from '@/lib/skill-libraries/format'
import type { GithubCommit } from '@/lib/skill-libraries/github'
import { planLibrarySync, type LibrarySyncStep } from '@/lib/skill-libraries/plan'
import { readLibraryTarball } from '@/lib/skill-libraries/repo-archive'
import type { SkillFile } from '@/lib/skills/archive'
import { createServiceRoleClient } from '@/supabase/serviceRole'
import { selectMany, selectMaybeSingle } from '@/supabase/supabase-helpers'

type LibraryUpdate = Database['public']['Tables']['skill_libraries']['Update']
type SyncInsert = Database['public']['Tables']['skill_library_syncs']['Insert']
type SyncUpdate = Database['public']['Tables']['skill_library_syncs']['Update']

export type SyncTrigger = 'connect' | 'schedule' | 'manual'
export type SyncStage = 'queued' | 'fetching' | 'reading' | 'publishing' | 'updating' | 'done'
export type SyncOutcome = 'published' | 'unchanged' | 'partial' | 'failed'
export type SyncSummary = { added: string[]; updated: string[]; detached: string[]; skipped: { path: string; reason: string }[] }

// Longer than the Trigger task's 10-minute maximum: a claim this old belongs to a run that died.
export const CLAIM_STALE_MS = 15 * 60_000
const HISTORY_KEPT = 50
const PRUNED_PER_RUN = 100

// Errors that say nothing about the library: the next scheduled run simply tries again. Only the
// GitHub client raises 'unavailable' (network failures, 5xx answers); repo-archive throws its own
// codes and libraryErrorOf reads any untyped error as 'sync_failed', so a broken library or a fault
// of ours always shows on the library instead of being retried silently.
const TRANSIENT = new Set(['rate_limited', 'unavailable'])

const LIBRARY_COLUMNS = ['id', 'workspace_id', 'connection_id', 'repo_owner', 'repo_name', 'branch', 'synced_sha', 'pending_sha', 'pending_adoptions', 'skipped_paths', 'created_by'] as const

export const ABANDONED_SYNC_ERROR = { code: 'unavailable', message: 'The sync stopped before it finished. The next one tries again.' }
const SUPERSEDED = { code: 'unavailable', message: 'Another sync took over.' }
const NOT_STARTED = { code: 'unavailable', message: 'The sync could not be started. The next one tries again.' }

export function isClaimFresh(syncingSince: string | null, now = Date.now()): boolean {
    return !!syncingSince && now - new Date(syncingSince).getTime() < CLAIM_STALE_MS
}

export async function claimLibrarySync(libraryId: string, trigger: SyncTrigger): Promise<{ claimed: boolean; syncId: string | null }> {
    const supabase = createServiceRoleClient()
    const syncId = randomUuid()
    const now = new Date()
    const staleBefore = new Date(now.getTime() - CLAIM_STALE_MS).toISOString()
    const { data: before } = await selectMaybeSingle(supabase, 'skill_libraries', ['syncing_run_id'] as const, { id: libraryId })
    const { data: claimed } = await supabase
        .from('skill_libraries')
        .update<LibraryUpdate>({ syncing_since: now.toISOString(), syncing_run_id: syncId })
        .eq('id', libraryId)
        .or(`syncing_since.is.null,syncing_since.lt.${staleBefore}`)
        .select('id')
    if (!claimed?.length) {
        const { data: holder } = await selectMaybeSingle(supabase, 'skill_libraries', ['syncing_run_id'] as const, { id: libraryId })
        return { claimed: false, syncId: holder?.syncing_run_id ?? null }
    }
    if (before?.syncing_run_id) await closeAbandonedSync(before.syncing_run_id)
    const { error } = await supabase.from('skill_library_syncs').insert<SyncInsert>({ id: syncId, library_id: libraryId, trigger, stage: 'queued' })
    if (error) {
        await releaseClaim(supabase, libraryId, syncId)
        return { claimed: false, syncId: null }
    }
    return { claimed: true, syncId }
}

async function releaseClaim(supabase: SupabaseClient<Database>, libraryId: string, syncId: string): Promise<void> {
    await supabase.from('skill_libraries').update<LibraryUpdate>({ syncing_since: null, syncing_run_id: null }).eq('id', libraryId).eq('syncing_run_id', syncId)
}

async function closeOpenSyncAsFailed(syncId: string, error: { code: string; message: string }): Promise<void> {
    await createServiceRoleClient()
        .from('skill_library_syncs')
        .update<SyncUpdate>({ stage: 'done', outcome: 'failed', error, finished_at: new Date().toISOString() })
        .eq('id', syncId)
        .is('outcome', null)
}

export async function closeAbandonedSync(syncId: string): Promise<void> {
    await closeOpenSyncAsFailed(syncId, ABANDONED_SYNC_ERROR)
}

// A row nobody will ever close (its run died) reads as failed once its claim would be stale, so a
// screen polling it always stops.
export function effectiveSyncOutcome(row: { outcome: string | null; started_at: string }, now = Date.now()): { outcome: string | null; abandoned: boolean } {
    if (row.outcome) return { outcome: row.outcome, abandoned: false }
    return now - new Date(row.started_at).getTime() > CLAIM_STALE_MS ? { outcome: 'failed', abandoned: true } : { outcome: null, abandoned: false }
}

const stringsOf = (value: unknown): string[] => (Array.isArray(value) ? (value as string[]) : [])

function skillNameOf(files: SkillFile[], fallback: string): string {
    const skillMd = files.find(file => file.path === 'SKILL.md')
    if (!skillMd) return fallback
    return parseSkillMeta(new TextDecoder().decode(skillMd.bytes), fallback).name.trim() || fallback
}

type LibraryRow = { id: string; workspace_id: number; created_by: string | null }
type PublishingStep = Extract<LibrarySyncStep, { kind: 'create' | 'adopt' | 'update' }>

type PublishTarget = { skillId: string | null; currentRevision: number; tags: string[] }

// Null when the skill the admin chose to replace is gone, deleting, or now belongs to a library.
async function publishTarget(supabase: SupabaseClient<Database>, library: LibraryRow, step: PublishingStep): Promise<PublishTarget | null> {
    if (step.kind === 'update') return { skillId: step.skillId, currentRevision: step.currentRevision, tags: step.tags }
    if (step.kind === 'adopt') {
        const { data: target } = await selectMaybeSingle(supabase, 'library_skills', ['id', 'revision', 'tags'] as const, {
            id: step.skillId,
            workspace_id: library.workspace_id,
            source_library_id: { isNull: true },
            deleting_at: { isNull: true },
        })
        return target ? { skillId: target.id, currentRevision: target.revision, tags: stringsOf(target.tags) } : null
    }
    return { skillId: null, currentRevision: 0, tags: [] }
}

async function applyPlan(supabase: SupabaseClient<Database>, library: LibraryRow, steps: LibrarySyncStep[], sha: string, summary: SyncSummary): Promise<string[]> {
    const changed: string[] = []
    for (const step of steps) {
        if (step.kind === 'skip') {
            summary.skipped.push({ path: step.path, reason: step.reason })
        } else if (step.kind === 'touch') {
            await touchLibrarySkillSource(supabase, step.skillId, sha)
        } else if (step.kind === 'detach') {
            // At once, in plan order: the detaches come first so the names they free are free when
            // the creates after them publish.
            await detachLibrarySkills(supabase, [step.skillId])
            summary.detached.push(step.path)
        } else {
            const target = await publishTarget(supabase, library, step)
            if (!target) {
                summary.skipped.push({ path: step.path, reason: 'adoption_unavailable' })
                continue
            }
            const result = await publishLibrarySkillRevision(supabase, {
                workspaceId: library.workspace_id,
                userId: library.created_by,
                ...target,
                files: step.files,
                source: { libraryId: library.id, path: step.path, sha, hash: step.hash },
            })
            if (!result.ok) {
                summary.skipped.push({ path: step.path, reason: result.code === 'name_taken' ? 'name_taken' : result.error })
                continue
            }
            changed.push(result.skillId)
            ;(target.skillId ? summary.updated : summary.added).push(skillNameOf(step.files, step.path))
        }
    }
    return changed
}

export async function runLibrarySync(libraryId: string, syncId: string): Promise<SyncOutcome> {
    const supabase = createServiceRoleClient()
    const setStage = (stage: SyncStage) => supabase.from('skill_library_syncs').update<SyncUpdate>({ stage }).eq('id', syncId)
    const { data: sync } = await selectMaybeSingle(supabase, 'skill_library_syncs', ['trigger'] as const, { id: syncId })
    const { data: library } = await selectMaybeSingle(supabase, 'skill_libraries', LIBRARY_COLUMNS, { id: libraryId })
    if (!library || !sync) {
        await releaseClaim(supabase, libraryId, syncId)
        return 'failed'
    }

    const { data: refreshed } = await supabase.from('skill_libraries').update<LibraryUpdate>({ syncing_since: new Date().toISOString() }).eq('id', libraryId).eq('syncing_run_id', syncId).select('id')
    if (!refreshed?.length) {
        await closeOpenSyncAsFailed(syncId, SUPERSEDED)
        return 'failed'
    }

    const summary: SyncSummary = { added: [], updated: [], detached: [], skipped: [] }
    let outcome: SyncOutcome = 'failed'
    // Filled as soon as the commit is known, so a run failing while it downloads or reads still
    // records which commit it was for.
    const resolvedCommit: { value: GithubCommit | null } = { value: null }
    let failure: LibraryError | null = null

    try {
        if (!library.connection_id) throw new LibraryError('connection_removed', 'The GitHub account this library used was removed.')
        const { repo_owner: owner, repo_name: repo } = library
        await setStage('fetching')

        const fetched = await withGithub(library.workspace_id, library.connection_id, async github => {
            const pinned = library.pending_sha
                ? await github.resolveCommit(owner, repo, library.pending_sha).catch(err => {
                      if (err instanceof LibraryError && err.code === 'not_found') return null
                      throw err
                  })
                : null
            const resolved =
                pinned ??
                (await github.resolveCommit(owner, repo, library.branch).catch(err => {
                    if (err instanceof LibraryError && err.code === 'not_found') throw new LibraryError('branch_missing', `The branch "${library.branch}" is gone.`)
                    throw err
                }))
            resolvedCommit.value = resolved
            if (sync.trigger === 'schedule' && resolved.sha === library.synced_sha) return { commit: resolved, snapshot: null }
            await setStage('reading')
            return { commit: resolved, snapshot: await readLibraryTarball(await github.downloadTarball(owner, repo, resolved.sha)) }
        })
        const { commit } = fetched

        if (!fetched.snapshot) {
            outcome = 'unchanged'
        } else {
            const manifest = parseLibraryManifest(fetched.snapshot.manifestText)
            if (!manifest.ok) throw new LibraryError('invalid_library', manifest.detail)

            const { data: existingRows } = await selectMany(supabase, 'library_skills', ['id', 'name', 'source_path', 'source_hash', 'revision', 'tags'] as const, {
                source_library_id: libraryId,
                deleting_at: { isNull: true },
            })
            const existing = (existingRows ?? []).map(row => ({ id: row.id, name: row.name, sourcePath: row.source_path ?? '', sourceHash: row.source_hash, revision: row.revision, tags: stringsOf(row.tags) }))
            const steps = planLibrarySync({
                snapshot: fetched.snapshot,
                existing,
                adoptions: (library.pending_adoptions ?? {}) as Record<string, string>,
                skippedPaths: stringsOf(library.skipped_paths),
            })

            await setStage('publishing')
            const changed = await applyPlan(supabase, library, steps, commit.sha, summary)
            await setStage('updating')
            for (const skillId of changed) {
                await syncLibrarySkill(skillId).catch(err => console.warn(`[skill-library-sync] pushing skill ${skillId} failed:`, err instanceof Error ? err.message : String(err)))
            }

            await supabase
                .from('skill_libraries')
                .update<LibraryUpdate>({ name: manifest.manifest.name, description: manifest.manifest.description })
                .eq('id', libraryId)
                .eq('syncing_run_id', syncId)
            outcome = summary.skipped.length > 0 ? 'partial' : changed.length > 0 || summary.detached.length > 0 ? 'published' : 'unchanged'
        }

        const now = new Date().toISOString()
        await supabase
            .from('skill_libraries')
            .update<LibraryUpdate>({ synced_sha: commit.sha, synced_at: now, status: 'ok', status_detail: null, pending_sha: null, pending_adoptions: null, updated_at: now })
            .eq('id', libraryId)
            .eq('syncing_run_id', syncId)
    } catch (err) {
        failure = libraryErrorOf(err)
        outcome = 'failed'
        if (!TRANSIENT.has(failure.code)) {
            await supabase
                .from('skill_libraries')
                .update<LibraryUpdate>({ status: 'error', status_detail: { code: failure.code, message: failure.message }, updated_at: new Date().toISOString() })
                .eq('id', libraryId)
                .eq('syncing_run_id', syncId)
        }
    } finally {
        await supabase
            .from('skill_library_syncs')
            .update<SyncUpdate>({
                stage: 'done',
                outcome,
                sha: resolvedCommit.value?.sha ?? null,
                commit_message: resolvedCommit.value?.message ?? null,
                summary,
                error: failure ? { code: failure.code, message: failure.message } : null,
                finished_at: new Date().toISOString(),
            })
            .eq('id', syncId)
        await releaseClaim(supabase, libraryId, syncId)
        await pruneHistory(supabase, libraryId)
    }
    return outcome
}

async function pruneHistory(supabase: SupabaseClient<Database>, libraryId: string): Promise<void> {
    const { data } = await selectMany(supabase, 'skill_library_syncs', ['id'] as const, { library_id: libraryId }, { column: 'started_at', ascending: false }, PRUNED_PER_RUN, HISTORY_KEPT)
    const old = (data ?? []).map(row => row.id)
    if (old.length > 0) await supabase.from('skill_library_syncs').delete().in('id', old)
}

export async function startLibrarySync(libraryId: string, trigger: SyncTrigger): Promise<{ syncId: string | null; started: boolean }> {
    const claim = await claimLibrarySync(libraryId, trigger)
    if (!claim.claimed || !claim.syncId) return { syncId: claim.syncId, started: false }
    try {
        await triggerTask('skill-library-sync', { libraryId, syncId: claim.syncId }, { idempotencyKey: claim.syncId })
    } catch (err) {
        console.warn(`[skill-library-sync] could not start the sync of library ${libraryId}:`, err instanceof Error ? err.message : String(err))
        await closeOpenSyncAsFailed(claim.syncId, NOT_STARTED)
        await releaseClaim(createServiceRoleClient(), libraryId, claim.syncId)
        return { syncId: claim.syncId, started: false }
    }
    return { syncId: claim.syncId, started: true }
}

// One task per library: a slow repository never eats the time of every other workspace's.
export async function syncDueLibraries(): Promise<{ libraries: number; started: number }> {
    const { data } = await selectMany(createServiceRoleClient(), 'skill_libraries', ['id', 'connection_id'] as const, { auto_sync: true })
    let started = 0
    for (const library of data ?? []) {
        if (!library.connection_id) continue
        try {
            if ((await startLibrarySync(library.id, 'schedule')).started) started += 1
        } catch (err) {
            console.warn(`[skill-library-sync] scheduling library ${library.id} failed:`, err instanceof Error ? err.message : String(err))
        }
    }
    return { libraries: data?.length ?? 0, started }
}
