import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/app/api/database.types'
import { withGithub } from '@/app/api/_services/github-library-access'
import { detachLibrarySkills, listLibrarySkillLinks, markLibrarySkillDeleting } from '@/app/api/_services/library-skill.service'
import { ABANDONED_SYNC_ERROR, effectiveSyncOutcome, isClaimFresh, startLibrarySync, type SyncSummary } from '@/app/api/_services/skill-library-sync.service'
import { parseSkillMeta } from '@/lib/presets/skill-markdown'
import { LibraryError } from '@/lib/skill-libraries/errors'
import { LIBRARY_MANIFEST_FILE, parseLibraryManifest } from '@/lib/skill-libraries/format'
import type { GithubRepository } from '@/lib/skill-libraries/github'
import { readLibraryTarball } from '@/lib/skill-libraries/repo-archive'
import { createServiceRoleClient } from '@/supabase/serviceRole'
import { selectAll, selectMany, selectMaybeSingle } from '@/supabase/supabase-helpers'

type LibraryInsert = Database['public']['Tables']['skill_libraries']['Insert']
type LibraryUpdate = Database['public']['Tables']['skill_libraries']['Update']
type LibraryRow = Database['public']['Tables']['skill_libraries']['Row']
type SyncRow = Database['public']['Tables']['skill_library_syncs']['Row']

export type LibraryStatusView = { state: 'syncing' | 'ok' | 'error'; code: string | null; message: string | null }

export type SkillLibraryCard = {
    id: string
    name: string
    description: string
    repo: string
    branch: string
    syncedSha: string | null
    syncedAt: string | null
    skillCount: number
    status: LibraryStatusView
}

export type LibraryPreviewSkill = { path: string; name: string; description: string; clash: { skillId: string; name: string } | null; problem: string | null }

export type LibraryPreview = {
    sha: string
    message: string
    name: string
    description: string
    skills: LibraryPreviewSkill[]
    coworkers: number
    teams: number
}

export type LibraryRepoCheck = { branches: string[]; branch: string; library: { name: string } | null; problem: string | null }

export type LibrarySyncView = {
    id: string
    trigger: string
    stage: string
    outcome: string | null
    sha: string | null
    message: string | null
    summary: SyncSummary | null
    error: { code: string; message: string } | null
    startedAt: string
    finishedAt: string | null
}

export type SkillLibraryDetail = SkillLibraryCard & {
    connection: { id: string; label: string } | null
    autoSync: boolean
    skills: { id: string; name: string; path: string; usedBy: number; pending: number }[]
    history: LibrarySyncView[]
}

export type LibrarySkillSourceView = { libraryId: string; libraryName: string; repo: string; path: string; sha: string | null; url: string }

export type ConnectLibraryInput = {
    connectionId: string
    owner: string
    repo: string
    branch: string
    sha: string
    adoptions: Record<string, string>
    skippedPaths: string[]
    autoSync: boolean
}

const LIBRARY_GONE = 'That library is gone.'
const SYNC_GONE = 'That sync is gone.'
const ALREADY_CONNECTED = 'This repository is already connected.'
const ADOPTION_UNAVAILABLE = 'A skill chosen to be replaced is no longer available. Review the library again.'
const FROM_ANOTHER_LIBRARY = 'A skill with this name comes from another library'
const SAME_NAME_IN_LIBRARY = 'Another folder in this library uses the same name'
const SYNC_RUNNING = 'A sync is running. Try again in a moment.'
const UNIQUE_VIOLATION = '23505'
const HISTORY_SHOWN = 50

const CARD_COLUMNS = ['id', 'name', 'description', 'repo_owner', 'repo_name', 'branch', 'synced_sha', 'synced_at', 'status', 'status_detail', 'syncing_since'] as const
const DETAIL_COLUMNS = [...CARD_COLUMNS, 'connection_id', 'auto_sync'] as const
const SYNC_COLUMNS = ['id', 'library_id', 'trigger', 'stage', 'outcome', 'sha', 'commit_message', 'summary', 'error', 'started_at', 'finished_at'] as const

type CardRow = Pick<LibraryRow, (typeof CARD_COLUMNS)[number]>

async function loadLibrary<S extends readonly (keyof LibraryRow)[]>(supabase: SupabaseClient<Database>, workspaceId: number, libraryId: string, columns: S) {
    const { data } = await selectMaybeSingle(supabase, 'skill_libraries', columns, { id: libraryId, workspace_id: workspaceId })
    if (!data) throw new LibraryError('not_found', LIBRARY_GONE)
    return data
}

function toStatus(row: { status: string; status_detail: unknown; syncing_since: string | null }): LibraryStatusView {
    if (isClaimFresh(row.syncing_since)) return { state: 'syncing', code: null, message: null }
    const detail = (row.status_detail ?? null) as { code?: string; message?: string } | null
    return row.status === 'error' ? { state: 'error', code: detail?.code ?? null, message: detail?.message ?? null } : { state: 'ok', code: null, message: null }
}

function toCard(row: CardRow, skillCount: number): SkillLibraryCard {
    return {
        id: row.id,
        name: row.name,
        description: row.description,
        repo: `${row.repo_owner}/${row.repo_name}`,
        branch: row.branch,
        syncedSha: row.synced_sha,
        syncedAt: row.synced_at,
        skillCount,
        status: toStatus(row),
    }
}

function toSyncView(row: Pick<SyncRow, (typeof SYNC_COLUMNS)[number]>): LibrarySyncView {
    const { outcome, abandoned } = effectiveSyncOutcome(row)
    return {
        id: row.id,
        trigger: row.trigger,
        stage: abandoned ? 'done' : row.stage,
        outcome,
        sha: row.sha,
        message: row.commit_message,
        summary: (row.summary ?? null) as SyncSummary | null,
        error: abandoned ? ABANDONED_SYNC_ERROR : ((row.error ?? null) as { code: string; message: string } | null),
        startedAt: row.started_at,
        finishedAt: row.finished_at,
    }
}

const nameKey = (name: string) => name.trim().toLowerCase()
const folderOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const encodePath = (value: string) => value.split('/').map(encodeURIComponent).join('/')

export async function listSkillLibraries(supabase: SupabaseClient<Database>, workspaceId: number): Promise<SkillLibraryCard[]> {
    const { data: libraries } = await selectMany(supabase, 'skill_libraries', CARD_COLUMNS, { workspace_id: workspaceId }, { column: 'name', ascending: true })
    if (!libraries?.length) return []
    const { data: skills } = await selectAll(supabase, 'library_skills', ['source_library_id'] as const, { workspace_id: workspaceId, source_library_id: { notNull: true }, deleting_at: { isNull: true } })
    const counts = new Map<string, number>()
    for (const skill of skills ?? []) if (skill.source_library_id) counts.set(skill.source_library_id, (counts.get(skill.source_library_id) ?? 0) + 1)
    return libraries.map(row => toCard(row, counts.get(row.id) ?? 0))
}

export async function listRepositories(workspaceId: number, connectionId: string): Promise<{ login: string; repositories: GithubRepository[] }> {
    return withGithub(workspaceId, connectionId, async github => ({ login: await github.getLogin(), repositories: await github.listRepositories() }))
}

export async function inspectRepository(workspaceId: number, connectionId: string, owner: string, repo: string, branch?: string): Promise<LibraryRepoCheck> {
    return withGithub(workspaceId, connectionId, async github => {
        const repository = await github.getRepository(owner, repo)
        const branches = await github.listBranches(owner, repo)
        const chosen = branch ?? repository.defaultBranch
        const manifest = parseLibraryManifest(await github.readFile(owner, repo, LIBRARY_MANIFEST_FILE, chosen))
        return manifest.ok ? { branches, branch: chosen, library: { name: manifest.manifest.name }, problem: null } : { branches, branch: chosen, library: null, problem: manifest.detail }
    })
}

export async function previewLibrary(workspaceId: number, connectionId: string, owner: string, repo: string, branch: string): Promise<LibraryPreview> {
    const { commit, snapshot } = await withGithub(workspaceId, connectionId, async github => {
        const resolved = await github.resolveCommit(owner, repo, branch).catch(err => {
            if (err instanceof LibraryError && err.code === 'not_found') throw new LibraryError('branch_missing', `The branch "${branch}" is gone.`)
            throw err
        })
        return { commit: resolved, snapshot: await readLibraryTarball(await github.downloadTarball(owner, repo, resolved.sha)) }
    })
    const manifest = parseLibraryManifest(snapshot.manifestText)
    if (!manifest.ok) throw new LibraryError('invalid_library', manifest.detail)

    const { data: storeRows } = await selectAll(createServiceRoleClient(), 'library_skills', ['id', 'name', 'source_library_id'] as const, { workspace_id: workspaceId, deleting_at: { isNull: true } })
    const storeByName = new Map((storeRows ?? []).map(row => [nameKey(row.name), row]))

    const namesInLibrary = new Set<string>()
    const skills: LibraryPreviewSkill[] = snapshot.skills.map(folder => {
        const skillMd = folder.files.find(file => file.path === 'SKILL.md')
        const meta = parseSkillMeta(skillMd ? new TextDecoder().decode(skillMd.bytes) : '', folderOf(folder.path))
        const name = meta.name.trim() || folderOf(folder.path)
        if (namesInLibrary.has(nameKey(name))) return { path: folder.path, name, description: meta.description, clash: null, problem: SAME_NAME_IN_LIBRARY }
        namesInLibrary.add(nameKey(name))
        const taken = storeByName.get(nameKey(name))
        if (!taken) return { path: folder.path, name, description: meta.description, clash: null, problem: null }
        if (taken.source_library_id) return { path: folder.path, name, description: meta.description, clash: null, problem: FROM_ANOTHER_LIBRARY }
        return { path: folder.path, name, description: meta.description, clash: { skillId: taken.id, name: taken.name }, problem: null }
    })
    for (const problem of snapshot.problems) skills.push({ path: problem.path, name: folderOf(problem.path), description: '', clash: null, problem: problem.reason })
    skills.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))

    return { sha: commit.sha, message: commit.message, name: manifest.manifest.name, description: manifest.manifest.description, skills, coworkers: snapshot.coworkers, teams: snapshot.teams }
}

async function assertAdoptable(supabase: SupabaseClient<Database>, workspaceId: number, adoptions: Record<string, string>): Promise<void> {
    const skillIds = Object.values(adoptions)
    if (skillIds.length === 0) return
    const unique = new Set(skillIds)
    if (unique.size !== skillIds.length) throw new Error(ADOPTION_UNAVAILABLE)
    const { data } = await selectMany(supabase, 'library_skills', ['id'] as const, { id: [...unique], workspace_id: workspaceId, source_library_id: { isNull: true }, deleting_at: { isNull: true } })
    if ((data ?? []).length !== unique.size) throw new Error(ADOPTION_UNAVAILABLE)
}

export async function connectLibrary(workspaceId: number, userId: string, input: ConnectLibraryInput): Promise<{ libraryId: string; syncId: string | null }> {
    const { owner, repo } = input
    const { commit, manifest } = await withGithub(workspaceId, input.connectionId, async github => {
        const resolved = await github.resolveCommit(owner, repo, input.sha)
        return { commit: resolved, manifest: parseLibraryManifest(await github.readFile(owner, repo, LIBRARY_MANIFEST_FILE, resolved.sha)) }
    })
    if (!manifest.ok) throw new LibraryError('invalid_library', manifest.detail)

    const supabase = createServiceRoleClient()
    await assertAdoptable(supabase, workspaceId, input.adoptions)

    const { data: inserted, error } = await supabase
        .from('skill_libraries')
        .insert<LibraryInsert>({
            workspace_id: workspaceId,
            connection_id: input.connectionId,
            repo_owner: owner,
            repo_name: repo,
            branch: input.branch,
            name: manifest.manifest.name,
            description: manifest.manifest.description,
            auto_sync: input.autoSync,
            pending_sha: commit.sha,
            pending_adoptions: input.adoptions,
            skipped_paths: input.skippedPaths,
            created_by: userId,
        })
        .select('id')
        .single()
    if (error?.code === UNIQUE_VIOLATION) throw new Error(ALREADY_CONNECTED)
    if (error || !inserted) throw new Error(error?.message ?? 'The library could not be connected')

    // The library exists from here: a sync that cannot start is retried by the schedule or Sync now.
    try {
        const { syncId } = await startLibrarySync(inserted.id, 'connect')
        return { libraryId: inserted.id, syncId }
    } catch (err) {
        console.warn(`[skill-library] the first sync of library ${inserted.id} could not start:`, err instanceof Error ? err.message : String(err))
        return { libraryId: inserted.id, syncId: null }
    }
}

export async function getLibraryDetail(supabase: SupabaseClient<Database>, memberClient: SupabaseClient<Database>, workspaceId: number, libraryId: string): Promise<SkillLibraryDetail> {
    const library = await loadLibrary(supabase, workspaceId, libraryId, DETAIL_COLUMNS)
    const [{ data: connection }, { data: skillRows }, { data: syncRows }] = await Promise.all([
        library.connection_id ? selectMaybeSingle(supabase, 'global_app_connections', ['id', 'label'] as const, { id: library.connection_id, workspace_id: workspaceId }) : Promise.resolve({ data: null }),
        selectAll(supabase, 'library_skills', ['id', 'name', 'source_path', 'revision'] as const, { source_library_id: libraryId, workspace_id: workspaceId, deleting_at: { isNull: true } }, { column: 'name', ascending: true }),
        selectMany(supabase, 'skill_library_syncs', SYNC_COLUMNS, { library_id: libraryId }, { column: 'started_at', ascending: false }, HISTORY_SHOWN),
    ])
    const skills = skillRows ?? []
    const links = await listLibrarySkillLinks(
        memberClient,
        skills.map(skill => ({ id: skill.id, revision: skill.revision }))
    )
    return {
        ...toCard(library, skills.length),
        connection: connection ? { id: connection.id, label: connection.label } : null,
        autoSync: library.auto_sync,
        skills: skills.map(skill => {
            const own = links.filter(link => link.skillId === skill.id)
            return { id: skill.id, name: skill.name, path: skill.source_path ?? '', usedBy: own.filter(link => link.state !== 'removing').length, pending: own.filter(link => link.state !== 'synced').length }
        }),
        history: (syncRows ?? []).map(toSyncView),
    }
}

export async function getLibrarySync(supabase: SupabaseClient<Database>, workspaceId: number, syncId: string): Promise<LibrarySyncView> {
    const { data: sync } = await selectMaybeSingle(supabase, 'skill_library_syncs', SYNC_COLUMNS, { id: syncId })
    if (!sync) throw new Error(SYNC_GONE)
    const { data: library } = await selectMaybeSingle(supabase, 'skill_libraries', ['id'] as const, { id: sync.library_id, workspace_id: workspaceId })
    if (!library) throw new Error(SYNC_GONE)
    return toSyncView(sync)
}

export async function syncLibraryNow(workspaceId: number, libraryId: string): Promise<{ syncId: string }> {
    const library = await loadLibrary(createServiceRoleClient(), workspaceId, libraryId, ['id', 'connection_id'] as const)
    if (!library.connection_id) throw new LibraryError('connection_removed', 'The GitHub account this library used was removed.')
    const { syncId } = await startLibrarySync(library.id, 'manual')
    if (!syncId) throw new Error('The sync could not be started. Try again.')
    return { syncId }
}

export async function setLibraryAutoSync(workspaceId: number, libraryId: string, autoSync: boolean): Promise<void> {
    const supabase = createServiceRoleClient()
    await loadLibrary(supabase, workspaceId, libraryId, ['id'] as const)
    const { error } = await supabase.from('skill_libraries').update<LibraryUpdate>({ auto_sync: autoSync, updated_at: new Date().toISOString() }).eq('id', libraryId).eq('workspace_id', workspaceId)
    if (error) throw new Error(error.message)
}

// 'remove' only marks the skills: the caller pushes the returned ids so their folders leave the engines.
export async function disconnectLibrary(workspaceId: number, libraryId: string, skills: 'keep' | 'remove'): Promise<{ removedSkillIds: string[] }> {
    const supabase = createServiceRoleClient()
    const library = await loadLibrary(supabase, workspaceId, libraryId, ['id', 'syncing_since'] as const)
    if (isClaimFresh(library.syncing_since)) throw new Error(SYNC_RUNNING)
    const { data } = await selectAll(supabase, 'library_skills', ['id'] as const, { source_library_id: libraryId, workspace_id: workspaceId, deleting_at: { isNull: true } })
    const skillIds = (data ?? []).map(row => row.id)
    if (skills === 'keep') {
        await detachLibrarySkills(supabase, skillIds)
    } else {
        for (const skillId of skillIds) await markLibrarySkillDeleting(supabase, workspaceId, skillId)
    }
    const { error } = await supabase.from('skill_libraries').delete().eq('id', libraryId).eq('workspace_id', workspaceId)
    if (error) throw new Error(error.message)
    return { removedSkillIds: skills === 'remove' ? skillIds : [] }
}

export async function librarySkillSource(supabase: SupabaseClient<Database>, workspaceId: number, skillId: string, libraryId: string): Promise<LibrarySkillSourceView | null> {
    const [{ data: skill }, { data: library }] = await Promise.all([
        selectMaybeSingle(supabase, 'library_skills', ['source_path', 'source_sha'] as const, { id: skillId, workspace_id: workspaceId }),
        selectMaybeSingle(supabase, 'skill_libraries', ['id', 'name', 'repo_owner', 'repo_name', 'branch'] as const, { id: libraryId, workspace_id: workspaceId }),
    ])
    if (!skill || !library) return null
    const path = skill.source_path ?? ''
    const ref = skill.source_sha ?? library.branch
    return {
        libraryId: library.id,
        libraryName: library.name,
        repo: `${library.repo_owner}/${library.repo_name}`,
        path,
        sha: skill.source_sha,
        url: `https://github.com/${encodeURIComponent(library.repo_owner)}/${encodeURIComponent(library.repo_name)}/tree/${encodePath(ref)}/${encodePath(path)}`,
    }
}
