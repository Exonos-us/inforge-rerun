import { z } from 'zod'
import type { Database } from '@/app/api/database.types'
import type { SupabaseClient } from '@supabase/supabase-js'
import { librarySkillSlug } from '@rerun/contracts'
import type { LibrarySkillPendingState } from '@/lib/engine/types'
import { randomUuid } from '@/lib/random-uuid'
import { packSkill, readSkillArchive, toEditableFiles, type EditableSkillFile, type SkillFile, type SkillManifestEntry } from '@/lib/skills/archive'
import { downloadPrivateFile, removePrivateFiles, uploadPrivateFile } from '@/lib/storage/private'
import { selectMany, selectMaybeSingle } from '@/supabase/supabase-helpers'

// The company skill library: folders admins publish once and every linked coworker receives. The
// row is what the store shows; the folder is a .tar.gz per revision in a private bucket.

export const LIBRARY_SKILL_BUCKET = 'skill-archives'

type LibrarySkillInsert = Database['public']['Tables']['library_skills']['Insert']
type LibrarySkillUpdate = Database['public']['Tables']['library_skills']['Update']
type AgentLibrarySkillInsert = Database['public']['Tables']['agent_library_skills']['Insert']
type AgentLibrarySkillUpdate = Database['public']['Tables']['agent_library_skills']['Update']

const LIBRARY_SKILL_COLUMNS = ['id', 'name', 'description', 'body', 'tags', 'manifest', 'revision', 'archive_bytes', 'updated_at', 'source_library_id'] as const
type LibrarySkillRow = Pick<Database['public']['Tables']['library_skills']['Row'], (typeof LIBRARY_SKILL_COLUMNS)[number]>

const manifestFromRow = z.array(z.object({ path: z.string(), bytes: z.number(), executable: z.boolean() })).catch([])
const tagsFromRow = z.array(z.string()).catch([])

export type LibrarySkillView = {
    id: string
    name: string
    description: string
    body: string
    tags: string[]
    manifest: SkillManifestEntry[]
    revision: number
    archiveBytes: number
    updatedAt: string
    sourceLibraryId: string | null
}

function librarySkillView(row: LibrarySkillRow): LibrarySkillView {
    return {
        id: row.id,
        name: row.name,
        description: row.description,
        body: row.body,
        tags: tagsFromRow.parse(row.tags),
        manifest: manifestFromRow.parse(row.manifest),
        revision: row.revision,
        archiveBytes: row.archive_bytes,
        updatedAt: row.updated_at,
        sourceLibraryId: row.source_library_id,
    }
}

export async function listLibrarySkills(supabase: SupabaseClient<Database>, workspaceId: number): Promise<LibrarySkillView[]> {
    const { data } = await selectMany(supabase, 'library_skills', LIBRARY_SKILL_COLUMNS, { workspace_id: workspaceId, deleting_at: { isNull: true } }, { column: 'name', ascending: true })
    return (data ?? []).map(librarySkillView)
}

export async function getLibrarySkill(supabase: SupabaseClient<Database>, workspaceId: number, skillId: string): Promise<LibrarySkillView | null> {
    const { data } = await selectMaybeSingle(supabase, 'library_skills', LIBRARY_SKILL_COLUMNS, { id: skillId, workspace_id: workspaceId, deleting_at: { isNull: true } })
    return data ? librarySkillView(data) : null
}

export type LinkState = 'synced' | 'behind' | 'offline' | 'engine-too-old' | 'failed' | 'removing'

export type LibrarySkillLinkView = { skillId: string; agentId: string; agentName: string; spaceId: string; syncedRevision: number; state: LinkState; error: string | null }

export function linkState(link: { synced_revision: number; removing: boolean; last_error: string | null }, revision: number): LinkState {
    if (link.removing) return 'removing'
    if (link.last_error === 'offline') return 'offline'
    if (link.last_error === 'engine-too-old') return 'engine-too-old'
    if (link.last_error) return 'failed'
    return link.synced_revision >= revision ? 'synced' : 'behind'
}

// Pass the member's own client (`createClient` from `@/supabase/server`), not the service role: RLS
// (visible_agent_ids) keeps the links to the coworkers that member can see, and every count the
// store shows is computed from these same rows, so "N to sync" never counts a coworker they can't see.
export async function listLibrarySkillLinks(memberClient: SupabaseClient<Database>, skills: { id: string; revision: number }[]): Promise<LibrarySkillLinkView[]> {
    if (skills.length === 0) return []
    const revisionOf = new Map(skills.map(skill => [skill.id, skill.revision]))
    const { data: links } = await selectMany(memberClient, 'agent_library_skills', ['skill_id', 'agent_id', 'synced_revision', 'removing', 'last_error'] as const, { skill_id: skills.map(skill => skill.id) })
    if (!links?.length) return []
    const { data: agents } = await selectMany(memberClient, 'agents', ['id', 'name', 'space_id'] as const, { id: [...new Set(links.map(link => link.agent_id))] })
    const byId = new Map((agents ?? []).map(agent => [agent.id, agent]))
    return links.flatMap(link => {
        const agent = byId.get(link.agent_id)
        if (!agent) return []
        return [{ skillId: link.skill_id, agentId: agent.id, agentName: agent.name, spaceId: agent.space_id, syncedRevision: link.synced_revision, state: linkState(link, revisionOf.get(link.skill_id) ?? 0), error: link.last_error }]
    })
}

export type PublishFailureCode = 'name_taken' | 'stale' | 'deleting' | 'invalid' | 'failed'
export type PublishResult = { ok: true; skillId: string; revision: number } | { ok: false; error: string; code: PublishFailureCode }
export type LibrarySkillSource = { libraryId: string; path: string; sha: string; hash: string }

const STALE_REVISION = 'Someone saved this skill meanwhile. Reload to see their version.'
const SKILL_DELETING = 'This skill is being deleted.'
const NAME_TAKEN = 'A skill with this name already exists.'
const UNIQUE_VIOLATION = '23505'

function nameTaken(error: { code?: string; message?: string; details?: string } | null): boolean {
    if (error?.code !== UNIQUE_VIOLATION) return false
    return `${error.message ?? ''} ${error.details ?? ''}`.includes('library_skills_workspace_name_idx')
}

async function staleSaveFailure(supabase: SupabaseClient<Database>, workspaceId: number, skillId: string): Promise<PublishResult> {
    const { data } = await selectMaybeSingle(supabase, 'library_skills', ['deleting_at'] as const, { id: skillId, workspace_id: workspaceId })
    return !data || data.deleting_at ? { ok: false, error: SKILL_DELETING, code: 'deleting' } : { ok: false, error: STALE_REVISION, code: 'stale' }
}

// `currentRevision` is the revision the editor opened, sent by the browser: re-reading it here
// would let a second admin's save silently replace the first one's.
export async function publishLibrarySkillRevision(
    supabase: SupabaseClient<Database>,
    params: { workspaceId: number; userId: string | null; skillId: string | null; currentRevision: number; files: SkillFile[]; tags: string[]; source?: LibrarySkillSource }
): Promise<PublishResult> {
    let archive: Uint8Array<ArrayBuffer>
    let read: Awaited<ReturnType<typeof readSkillArchive>>
    try {
        archive = await packSkill(params.files)
        read = await readSkillArchive(archive)
    } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'This skill folder is not valid', code: 'invalid' }
    }

    const skillId = params.skillId ?? randomUuid()
    const revision = params.skillId ? params.currentRevision + 1 : 1
    // Unique per attempt: two saves racing on one revision never write, or delete, each other's object.
    const path = `${params.workspaceId}/${skillId}/r${revision}-${randomUuid()}.tar.gz`
    await uploadPrivateFile(supabase, LIBRARY_SKILL_BUCKET, path, archive, 'application/gzip', { upsert: false })
    const discardUpload = () => removePrivateFiles(supabase, LIBRARY_SKILL_BUCKET, [path]).catch(() => {})

    const fields: LibrarySkillUpdate = {
        name: read.name,
        description: read.description,
        body: read.body,
        tags: params.tags,
        manifest: read.manifest,
        archive_path: path,
        archive_bytes: archive.byteLength,
        revision,
        updated_at: new Date().toISOString(),
        ...(params.source ? { source_library_id: params.source.libraryId, source_path: params.source.path, source_sha: params.source.sha, source_hash: params.source.hash } : {}),
    }

    if (!params.skillId) {
        const { data, error } = await supabase
            .from('library_skills')
            .insert<LibrarySkillInsert>({ id: skillId, workspace_id: params.workspaceId, created_by: params.userId, name: read.name, archive_path: path, ...fields })
            .select('id')
            .single<{ id: string }>()
        if (error || !data) {
            await discardUpload()
            return nameTaken(error) ? { ok: false, error: NAME_TAKEN, code: 'name_taken' } : { ok: false, error: error?.message ?? 'Could not publish the skill', code: 'failed' }
        }
        return { ok: true, skillId: data.id, revision }
    }

    const { data, error } = await supabase
        .from('library_skills')
        .update<LibrarySkillUpdate>(fields)
        .eq('id', params.skillId)
        .eq('workspace_id', params.workspaceId)
        .eq('revision', params.currentRevision)
        .is('deleting_at', null)
        .select('id')
    if (error) {
        await discardUpload()
        return nameTaken(error) ? { ok: false, error: NAME_TAKEN, code: 'name_taken' } : { ok: false, error: error.message, code: 'failed' }
    }
    if (!data?.length) {
        await discardUpload()
        return staleSaveFailure(supabase, params.workspaceId, params.skillId)
    }
    return { ok: true, skillId: params.skillId, revision }
}

export async function touchLibrarySkillSource(supabase: SupabaseClient<Database>, skillId: string, sha: string): Promise<void> {
    const { error } = await supabase.from('library_skills').update<LibrarySkillUpdate>({ source_sha: sha }).eq('id', skillId)
    if (error) throw new Error(error.message)
}

export async function detachLibrarySkills(supabase: SupabaseClient<Database>, skillIds: string[]): Promise<void> {
    if (skillIds.length === 0) return
    const { error } = await supabase.from('library_skills').update<LibrarySkillUpdate>({ source_library_id: null, source_path: null, source_sha: null, source_hash: null }).in('id', skillIds)
    if (error) throw new Error(error.message)
}

// What the editor opens: the files of the current revision, read on the server from the private
// bucket and handed over whole (binaries as base64), so a read never writes to storage.
export async function openLibrarySkillFiles(supabase: SupabaseClient<Database>, workspaceId: number, skillId: string): Promise<{ revision: number; tags: string[]; files: EditableSkillFile[] } | null> {
    const { data: row } = await selectMaybeSingle(supabase, 'library_skills', ['archive_path', 'revision', 'tags'] as const, { id: skillId, workspace_id: workspaceId, deleting_at: { isNull: true } })
    if (!row) return null
    const read = await readSkillArchive(await downloadLibrarySkillArchive(supabase, row.archive_path))
    return { revision: row.revision, tags: tagsFromRow.parse(row.tags), files: toEditableFiles(read.files) }
}

export async function downloadLibrarySkillArchive(supabase: SupabaseClient<Database>, archivePath: string): Promise<Uint8Array<ArrayBuffer>> {
    return new Uint8Array(await (await downloadPrivateFile(supabase, LIBRARY_SKILL_BUCKET, archivePath)).arrayBuffer())
}

async function agentIdsInWorkspace(supabase: SupabaseClient<Database>, workspaceId: number, agentIds: string[]): Promise<Set<string>> {
    if (agentIds.length === 0) return new Set()
    const { data } = await selectMany(supabase, 'agents', ['id'] as const, { id: [...new Set(agentIds)], workspace_id: workspaceId })
    return new Set((data ?? []).map(row => row.id))
}

// Linking never pushes by itself: the caller runs the sync, so the same code path lands every skill.
// A link being removed is revived at revision 0, so the sync pushes it again rather than trusting a
// folder that may already have left the engine. Pairs reaching outside the workspace, or a skill
// being deleted, are dropped: the callers use the service-role client.
export async function linkLibrarySkills(supabase: SupabaseClient<Database>, workspaceId: number, links: { agentId: string; skillId: string }[]): Promise<void> {
    if (links.length === 0) return
    const [liveSkills, agents] = await Promise.all([
        liveLibrarySkillIds(supabase, workspaceId, [...new Set(links.map(link => link.skillId))]).then(ids => new Set(ids)),
        agentIdsInWorkspace(supabase, workspaceId, links.map(link => link.agentId)),
    ])
    const allowed = links.filter(link => liveSkills.has(link.skillId) && agents.has(link.agentId))
    if (allowed.length === 0) return
    const { error } = await supabase
        .from('agent_library_skills')
        .upsert<AgentLibrarySkillInsert>(
            allowed.map(link => ({ agent_id: link.agentId, skill_id: link.skillId, synced_revision: 0, last_error: null, removing: false })),
            { onConflict: 'agent_id,skill_id' }
        )
    if (error) throw new Error(error.message)
}

// The engine copies the agent folder, library folders included, without going through an archive.
// The copy gets the source's links at revision 0, so the next sync re-pushes the current revision
// over the folders that came across.
export async function copyLibraryLinks(supabase: SupabaseClient<Database>, workspaceId: number, fromAgentId: string, toAgentId: string): Promise<void> {
    const agents = await agentIdsInWorkspace(supabase, workspaceId, [fromAgentId, toAgentId])
    if (!agents.has(fromAgentId) || !agents.has(toAgentId)) return
    const { data } = await selectMany(supabase, 'agent_library_skills', ['skill_id'] as const, { agent_id: fromAgentId, removing: false })
    if (!data?.length) return
    await linkLibrarySkills(supabase, workspaceId, data.map(row => ({ agentId: toAgentId, skillId: row.skill_id })))
}

// Marked, not deleted: the folder still has to leave the engine, which the sync does row by row.
export async function markLibrarySkillUnlinked(supabase: SupabaseClient<Database>, agentId: string, skillId: string): Promise<void> {
    const { error } = await supabase.from('agent_library_skills').update<AgentLibrarySkillUpdate>({ removing: true }).eq('agent_id', agentId).eq('skill_id', skillId)
    if (error) throw new Error(error.message)
}

// Links first, then the row: a failure in between leaves a skill still listed in the store, with
// its links on their way out, so deleting it again finishes the job. The other order would hide the
// skill while its links stay live, and nothing would ever finish the delete.
export async function markLibrarySkillDeleting(supabase: SupabaseClient<Database>, workspaceId: number, skillId: string): Promise<void> {
    const { data: skill } = await selectMaybeSingle(supabase, 'library_skills', ['id'] as const, { id: skillId, workspace_id: workspaceId })
    if (!skill) throw new Error('Library skill not found')
    const { error: linkError } = await supabase.from('agent_library_skills').update<AgentLibrarySkillUpdate>({ removing: true }).eq('skill_id', skill.id)
    if (linkError) throw new Error(linkError.message)
    const { data: marked, error } = await supabase
        .from('library_skills')
        .update<LibrarySkillUpdate>({ deleting_at: new Date().toISOString() })
        .eq('id', skill.id)
        .eq('workspace_id', workspaceId)
        .select('id')
    if (error) throw new Error(error.message)
    if (!marked?.length) throw new Error('Library skill not found')
}

// Only live skills of the caller's workspace: an id from a preset can point at a deleted skill or,
// through a hand-edited row, at another workspace's.
export async function liveLibrarySkillIds(supabase: SupabaseClient<Database>, workspaceId: number, ids: string[]): Promise<string[]> {
    if (ids.length === 0) return []
    const { data } = await selectMany(supabase, 'library_skills', ['id'] as const, { id: ids, workspace_id: workspaceId, deleting_at: { isNull: true } })
    return (data ?? []).map(row => row.id)
}

export type AgentLibraryLink = { skillId: string; slug: string; lastError: string | null }

export async function libraryLinksOfAgent(supabase: SupabaseClient<Database>, agentId: string): Promise<AgentLibraryLink[]> {
    const { data, error } = await selectMany(supabase, 'agent_library_skills', ['skill_id', 'last_error'] as const, { agent_id: agentId, removing: false })
    if (error) throw new Error(error.message)
    return (data ?? []).map(row => ({ skillId: row.skill_id, slug: librarySkillSlug(row.skill_id), lastError: row.last_error }))
}

export function pendingLibraryState(lastError: string | null): LibrarySkillPendingState {
    if (lastError === 'offline') return 'offline'
    if (lastError === 'engine-too-old') return 'engine-too-old'
    return lastError ? 'failed' : 'not-synced'
}

export type LibraryShelfEntry = { name: string; description: string; deleting: boolean }

export async function libraryShelfOf(supabase: SupabaseClient<Database>, workspaceId: number, skillIds: string[]): Promise<Map<string, LibraryShelfEntry>> {
    if (skillIds.length === 0) return new Map()
    const { data } = await selectMany(supabase, 'library_skills', ['id', 'name', 'description', 'deleting_at'] as const, { id: skillIds, workspace_id: workspaceId })
    return new Map((data ?? []).map(row => [row.id, { name: row.name, description: row.description, deleting: row.deleting_at !== null }]))
}
