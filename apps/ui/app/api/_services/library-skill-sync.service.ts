import type { Database } from '@/app/api/database.types'
import type { SupabaseClient } from '@supabase/supabase-js'
import { librarySkillSlug } from '@rerun/contracts'
import { getSpaceConnection } from '@/app/api/_services/space.service'
import { deleteSkill, EngineRequestError, putSkillArchive, supportsSkillArchivePut } from '@/lib/engine/client'
import type { EngineConnection } from '@/lib/engine/types'
import { listPrivateFilesDeep, removePrivateFiles } from '@/lib/storage/private'
import { createServiceRoleClient } from '@/supabase/serviceRole'
import { selectMany, selectMaybeSingle } from '@/supabase/supabase-helpers'
import { downloadLibrarySkillArchive, LIBRARY_SKILL_BUCKET } from './library-skill.service'

type LinkUpdate = Database['public']['Tables']['agent_library_skills']['Update']

const LINK_COLUMNS = ['agent_id', 'skill_id', 'synced_revision', 'removing', 'last_error'] as const
const SKILL_COLUMNS = ['id', 'workspace_id', 'name', 'revision', 'archive_path', 'deleting_at'] as const
const AGENT_COLUMNS = ['id', 'name', 'space_id', 'engine_agent_id'] as const

type Link = { agent_id: string; skill_id: string; synced_revision: number; removing: boolean; last_error: string | null }
type Skill = { id: string; workspace_id: number; name: string; revision: number; archive_path: string; deleting_at: string | null }
type Agent = { id: string; name: string; space_id: string; engine_agent_id: string | null }

export type LibrarySyncResult = { synced: number; removed: number; pending: number; warnings: string[] }

// Shared by every row of one sync run: one connection and one capability answer per Box, one
// download per archive.
type Run = {
    supabase: SupabaseClient<Database>
    force: boolean
    connections: Map<string, Promise<EngineConnection | null>>
    gates: Map<string, Promise<boolean>>
    archives: Map<string, Promise<Uint8Array<ArrayBuffer>>>
    warnedEngines: Set<string>
    result: LibrarySyncResult
}

function newRun(supabase: SupabaseClient<Database>, force: boolean): Run {
    return { supabase, force, connections: new Map(), gates: new Map(), archives: new Map(), warnedEngines: new Set(), result: { synced: 0, removed: 0, pending: 0, warnings: [] } }
}

function once<T>(cache: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> {
    let hit = cache.get(key)
    if (!hit) {
        hit = load()
        cache.set(key, hit)
    }
    return hit
}

async function setLinkError(run: Run, link: Link, lastError: string): Promise<void> {
    await run.supabase.from('agent_library_skills').update<LinkUpdate>({ last_error: lastError }).eq('agent_id', link.agent_id).eq('skill_id', link.skill_id)
}

async function deleteLink(run: Run, link: Link): Promise<void> {
    await run.supabase.from('agent_library_skills').delete().eq('agent_id', link.agent_id).eq('skill_id', link.skill_id)
}

// Only the engine's own 404 means "already gone": the message carries the request path, whose
// uuids can contain "404" by chance.
async function removeFolder(conn: EngineConnection, engineAgentId: string, slug: string): Promise<void> {
    await deleteSkill(conn, engineAgentId, slug).catch(err => {
        if (!(err instanceof EngineRequestError && err.status === 404)) throw err
    })
}

async function processLink(run: Run, link: Link, skill: Skill, agent: Agent | undefined): Promise<void> {
    const slug = librarySkillSlug(skill.id)
    if (!agent?.engine_agent_id) {
        // On no machine: nothing can land, nothing has to leave.
        if (link.removing || !agent) {
            await deleteLink(run, link)
            run.result.removed += 1
        } else run.result.pending += 1
        return
    }
    const engineAgentId = agent.engine_agent_id

    const conn = await once(run.connections, agent.space_id, () => getSpaceConnection(agent.space_id).catch(() => null))
    if (!conn) {
        await setLinkError(run, link, 'offline')
        run.result.pending += 1
        return
    }

    if (link.removing) {
        try {
            await removeFolder(conn, engineAgentId, slug)
            await deleteLink(run, link)
            run.result.removed += 1
        } catch (err) {
            await setLinkError(run, link, err instanceof Error ? err.message : 'Could not remove the skill')
            run.result.pending += 1
        }
        return
    }

    if (!run.force && link.synced_revision >= skill.revision) return

    if (!(await once(run.gates, conn.baseUrl, () => supportsSkillArchivePut(conn).catch(() => false)))) {
        await setLinkError(run, link, 'engine-too-old')
        run.result.pending += 1
        if (!run.warnedEngines.has(conn.baseUrl)) {
            run.warnedEngines.add(conn.baseUrl)
            run.result.warnings.push('Some coworkers did not get company skills: their machine needs an update first.')
        }
        return
    }

    try {
        const archive = await once(run.archives, skill.archive_path, () => downloadLibrarySkillArchive(run.supabase, skill.archive_path))
        await putSkillArchive(conn, engineAgentId, slug, archive)
    } catch (err) {
        await setLinkError(run, link, err instanceof Error ? err.message : 'Could not push the skill')
        run.result.pending += 1
        run.result.warnings.push(`"${agent.name}" did not get "${skill.name}".`)
        return
    }

    // An unlink can land while the push is in flight: the folder just written must go again, or it
    // stays on the coworker with no row to ever remove it.
    const { data: current } = await selectMaybeSingle(run.supabase, 'agent_library_skills', LINK_COLUMNS, { agent_id: link.agent_id, skill_id: link.skill_id })
    if (!current || current.removing) {
        await removeFolder(conn, engineAgentId, slug).catch(() => {})
        if (current) await deleteLink(run, link)
        run.result.removed += 1
        return
    }

    // `.lt` keeps an older run, landing after a newer one, from writing an older revision back; the
    // engine then briefly holds the older folder, and the row stays behind until the next sync fixes it.
    await run.supabase
        .from('agent_library_skills')
        .update<LinkUpdate>({ synced_revision: skill.revision, last_error: null })
        .eq('agent_id', link.agent_id)
        .eq('skill_id', link.skill_id)
        .eq('removing', false)
        .lt('synced_revision', skill.revision)
    run.result.synced += 1
}

async function agentsById(supabase: SupabaseClient<Database>, ids: string[]): Promise<Map<string, Agent>> {
    if (ids.length === 0) return new Map()
    const { data } = await selectMany(supabase, 'agents', AGENT_COLUMNS, { id: ids })
    return new Map((data ?? []).map(agent => [agent.id, agent]))
}

// The row and every stored object go once no coworker carries the skill any more.
async function finishDeleteIfDone(supabase: SupabaseClient<Database>, skill: Skill): Promise<void> {
    if (!skill.deleting_at) return
    const { data: left } = await selectMany(supabase, 'agent_library_skills', ['agent_id'] as const, { skill_id: skill.id })
    if (left?.length) return
    const objects = await listPrivateFilesDeep(supabase, LIBRARY_SKILL_BUCKET, `${skill.workspace_id}/${skill.id}`).catch(() => [])
    await removePrivateFiles(supabase, LIBRARY_SKILL_BUCKET, objects).catch(() => {})
    await supabase.from('library_skills').delete().eq('id', skill.id)
}

async function syncLinks(run: Run, links: Link[], skills: Map<string, Skill>): Promise<void> {
    const agents = await agentsById(run.supabase, [...new Set(links.map(link => link.agent_id))])
    for (const link of links) {
        const skill = skills.get(link.skill_id)
        if (!skill) continue
        try {
            await processLink(run, link, skill, agents.get(link.agent_id))
        } catch {
            run.result.pending += 1
        }
    }
}

export async function syncLibrarySkill(skillId: string, options: { force?: boolean } = {}): Promise<LibrarySyncResult> {
    const supabase = createServiceRoleClient()
    const run = newRun(supabase, options.force ?? false)
    const { data: skill } = await selectMaybeSingle(supabase, 'library_skills', SKILL_COLUMNS, { id: skillId })
    if (!skill) return run.result
    const { data: links } = await selectMany(supabase, 'agent_library_skills', LINK_COLUMNS, { skill_id: skillId })
    await syncLinks(run, links ?? [], new Map([[skill.id, skill]]))
    await finishDeleteIfDone(supabase, skill)
    return run.result
}

export async function syncAgentLibrarySkills(agentId: string, options: { force?: boolean } = {}): Promise<LibrarySyncResult> {
    const supabase = createServiceRoleClient()
    const run = newRun(supabase, options.force ?? false)
    const { data: links } = await selectMany(supabase, 'agent_library_skills', LINK_COLUMNS, { agent_id: agentId })
    if (!links?.length) return run.result
    const { data: skills } = await selectMany(supabase, 'library_skills', SKILL_COLUMNS, { id: links.map(link => link.skill_id) })
    const byId = new Map((skills ?? []).map(skill => [skill.id, skill]))
    await syncLinks(run, links, byId)
    for (const skill of byId.values()) await finishDeleteIfDone(supabase, skill)
    return run.result
}

// The scheduled catch-up: nothing in the app fires when an engine comes back online.
export async function syncPendingLibrarySkills(): Promise<{ skills: number } & LibrarySyncResult> {
    const supabase = createServiceRoleClient()
    const { data: skills } = await selectMany(supabase, 'library_skills', ['id', 'revision', 'deleting_at'] as const, {})
    const total: LibrarySyncResult = { synced: 0, removed: 0, pending: 0, warnings: [] }
    let touched = 0
    for (const skill of skills ?? []) {
        const { data: behind } = await selectMany(supabase, 'agent_library_skills', ['agent_id'] as const, { skill_id: skill.id, removing: false, synced_revision: { lt: skill.revision } }, undefined, 1)
        const { data: removing } = await selectMany(supabase, 'agent_library_skills', ['agent_id'] as const, { skill_id: skill.id, removing: true }, undefined, 1)
        if (!behind?.length && !removing?.length && !skill.deleting_at) continue
        touched += 1
        const result = await syncLibrarySkill(skill.id)
        total.synced += result.synced
        total.removed += result.removed
        total.pending += result.pending
        total.warnings.push(...result.warnings)
    }
    return { skills: touched, ...total }
}
