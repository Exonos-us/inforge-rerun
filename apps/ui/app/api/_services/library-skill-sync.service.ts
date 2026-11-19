import type { Database } from '@/app/api/database.types'
import type { SupabaseClient } from '@supabase/supabase-js'
import { librarySkillSlug } from '@rerun/contracts'
import { getSpaceConnection } from '@/app/api/_services/space.service'
import { deleteSkill, EngineRequestError, EngineUnreachableError, probeSkillArchivePut, putSkillArchive, type SkillArchivePutSupport } from '@/lib/engine/client'
import type { EngineConnection } from '@/lib/engine/types'
import { listPrivateFilesDeep, removePrivateFiles } from '@/lib/storage/private'
import { createServiceRoleClient } from '@/supabase/serviceRole'
import { selectAll, selectMany, selectMaybeSingle } from '@/supabase/supabase-helpers'
import { downloadLibrarySkillArchive, LIBRARY_SKILL_BUCKET } from './library-skill.service'

type LinkUpdate = Database['public']['Tables']['agent_library_skills']['Update']
type LinkInsert = Database['public']['Tables']['agent_library_skills']['Insert']

const LINK_COLUMNS = ['agent_id', 'skill_id', 'synced_revision', 'removing', 'last_error'] as const
const SKILL_COLUMNS = ['id', 'workspace_id', 'name', 'revision', 'archive_path', 'deleting_at'] as const
const AGENT_COLUMNS = ['id', 'name', 'space_id', 'engine_agent_id'] as const

type Link = { agent_id: string; skill_id: string; synced_revision: number; removing: boolean; last_error: string | null }
type Skill = { id: string; workspace_id: number; name: string; revision: number; archive_path: string; deleting_at: string | null }
type Agent = { id: string; name: string; space_id: string; engine_agent_id: string | null }

const UNEXPECTED_FAILURE_WARNING = 'Some company skills could not be synced. The next sync tries again.'
const PROBE_FAILED_ERROR = 'The machine did not say whether it takes company skills'

const PROBE_LINK_ERRORS: Record<Exclude<SkillArchivePutSupport, 'supported'>, string> = {
    unreachable: 'offline',
    missing: 'engine-too-old',
    failed: PROBE_FAILED_ERROR,
}

export type LibrarySyncResult = { synced: number; removed: number; pending: number; warnings: string[] }

// Shared by every row of one sync run: one connection and one capability answer per Box, one
// download per archive.
type Run = {
    supabase: SupabaseClient<Database>
    force: boolean
    connections: Map<string, Promise<EngineConnection | null>>
    gates: Map<string, Promise<SkillArchivePutSupport>>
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

// `.eq('removing', true)`: a re-link landing meanwhile turns the row back to `removing = false`, and
// that row must stay. A skill being deleted cannot be re-linked, and its rows all go.
async function deleteRemovingLink(run: Run, link: Link, skill: Skill): Promise<boolean> {
    const query = run.supabase.from('agent_library_skills').delete().eq('agent_id', link.agent_id).eq('skill_id', link.skill_id)
    const { error } = skill.deleting_at ? await query : await query.eq('removing', true)
    return !error
}

function failureLabel(err: unknown, fallback: string): string {
    if (err instanceof EngineUnreachableError) return 'offline'
    return err instanceof Error ? err.message : fallback
}

// Only the engine's own 404 means "already gone": the message carries the request path, whose
// uuids can contain "404" by chance.
async function removeFolder(conn: EngineConnection, engineAgentId: string, slug: string): Promise<void> {
    await deleteSkill(conn, engineAgentId, slug).catch(err => {
        if (!(err instanceof EngineRequestError && err.status === 404)) throw err
    })
}

function warnEngineTooOld(run: Run, conn: EngineConnection): void {
    if (run.warnedEngines.has(conn.baseUrl)) return
    run.warnedEngines.add(conn.baseUrl)
    run.result.warnings.push('Some coworkers did not get company skills: their machine needs an update first.')
}

async function finishRemoval(run: Run, link: Link, skill: Skill): Promise<void> {
    if (await deleteRemovingLink(run, link, skill)) run.result.removed += 1
    else run.result.pending += 1
}

// An unlink landed while the push was in flight: the folder just written must go again.
async function takeBackPushedFolder(run: Run, link: Link, current: Link | null, skill: Skill, agent: Agent, conn: EngineConnection, engineAgentId: string): Promise<void> {
    try {
        await removeFolder(conn, engineAgentId, librarySkillSlug(skill.id))
    } catch (err) {
        const lastError = failureLabel(err, 'Could not remove the skill')
        run.result.pending += 1
        if (current) {
            await setLinkError(run, link, lastError)
            return
        }
        // The row went with another sync: without one, nothing would ever remove this folder.
        const { error } = await run.supabase
            .from('agent_library_skills')
            .upsert<LinkInsert>({ agent_id: link.agent_id, skill_id: link.skill_id, removing: true, last_error: lastError }, { onConflict: 'agent_id,skill_id', ignoreDuplicates: true })
        if (error) run.result.warnings.push(`"${agent.name}" still carries "${skill.name}": remove it from its skills.`)
        return
    }
    if (current) await finishRemoval(run, link, skill)
    else run.result.removed += 1
}

async function processLink(run: Run, link: Link, skill: Skill, agent: Agent | undefined): Promise<void> {
    // A link added while the skill was being deleted (linking and deleting are not atomic) goes too,
    // or the skill would never finish deleting.
    const removing = link.removing || skill.deleting_at !== null
    if (!removing && !run.force && link.synced_revision >= skill.revision && !link.last_error) return

    // A missing agent took its rows with it (cascade).
    if (!agent) return
    if (!agent.engine_agent_id) {
        // On no machine: nothing can land, nothing has to leave.
        if (removing) await finishRemoval(run, link, skill)
        else run.result.pending += 1
        return
    }
    const engineAgentId = agent.engine_agent_id
    const slug = librarySkillSlug(skill.id)

    const conn = await once(run.connections, agent.space_id, () => getSpaceConnection(agent.space_id).catch(() => null))
    if (!conn) {
        await setLinkError(run, link, 'offline')
        run.result.pending += 1
        return
    }

    if (removing) {
        try {
            await removeFolder(conn, engineAgentId, slug)
        } catch (err) {
            await setLinkError(run, link, failureLabel(err, 'Could not remove the skill'))
            run.result.pending += 1
            return
        }
        await finishRemoval(run, link, skill)
        return
    }

    const support = await once(run.gates, conn.baseUrl, () => probeSkillArchivePut(conn))
    if (support !== 'supported') {
        await setLinkError(run, link, PROBE_LINK_ERRORS[support])
        run.result.pending += 1
        if (support === 'missing') warnEngineTooOld(run, conn)
        return
    }

    try {
        const archive = await once(run.archives, skill.archive_path, () => downloadLibrarySkillArchive(run.supabase, skill.archive_path))
        await putSkillArchive(conn, engineAgentId, slug, archive)
    } catch (err) {
        await setLinkError(run, link, failureLabel(err, 'Could not push the skill'))
        run.result.pending += 1
        if (!(err instanceof EngineUnreachableError)) run.result.warnings.push(`"${agent.name}" did not get "${skill.name}".`)
        return
    }

    const { data: current, error: rereadError } = await selectMaybeSingle(run.supabase, 'agent_library_skills', LINK_COLUMNS, { agent_id: link.agent_id, skill_id: link.skill_id })
    if (rereadError) {
        run.result.pending += 1
        return
    }
    if (!current || current.removing) {
        await takeBackPushedFolder(run, link, current, skill, agent, conn, engineAgentId)
        return
    }

    // A newer revision landed first and this push just wrote the older one over it: the row goes
    // back to this revision so the next sync puts the newer one back.
    if (current.synced_revision > skill.revision) {
        await run.supabase
            .from('agent_library_skills')
            .update<LinkUpdate>({ synced_revision: skill.revision })
            .eq('agent_id', link.agent_id)
            .eq('skill_id', link.skill_id)
            .eq('synced_revision', current.synced_revision)
        run.result.pending += 1
        return
    }

    // `.lte` lets a forced push of the same revision clear a stale error.
    const { error: markError } = await run.supabase
        .from('agent_library_skills')
        .update<LinkUpdate>({ synced_revision: skill.revision, last_error: null })
        .eq('agent_id', link.agent_id)
        .eq('skill_id', link.skill_id)
        .eq('removing', false)
        .lte('synced_revision', skill.revision)
    if (markError) run.result.pending += 1
    else run.result.synced += 1
}

async function agentsById(supabase: SupabaseClient<Database>, ids: string[]): Promise<Map<string, Agent> | null> {
    if (ids.length === 0) return new Map()
    const { data, error } = await selectMany(supabase, 'agents', AGENT_COLUMNS, { id: ids })
    if (error || !data) return null
    return new Map(data.map(agent => [agent.id, agent]))
}

// The row and every stored object go once no coworker carries the skill any more. Any failure
// leaves the row for the next sync to retry: once it is gone, nothing points at the archives.
async function finishDeleteIfDone(supabase: SupabaseClient<Database>, skill: Skill): Promise<void> {
    if (!skill.deleting_at) return
    const { data: left, error } = await selectMany(supabase, 'agent_library_skills', ['agent_id'] as const, { skill_id: skill.id })
    if (error || !left || left.length > 0) return
    try {
        const objects = await listPrivateFilesDeep(supabase, LIBRARY_SKILL_BUCKET, `${skill.workspace_id}/${skill.id}`)
        await removePrivateFiles(supabase, LIBRARY_SKILL_BUCKET, objects)
    } catch {
        return
    }
    await removeFromPresets(supabase, skill)
    await supabase.from('library_skills').delete().eq('id', skill.id)
}

async function removeFromPresets(supabase: SupabaseClient<Database>, skill: Skill): Promise<void> {
    try {
        const { data: presets, error } = await selectMany(supabase, 'coworker_presets', ['id', 'library_skill_ids'] as const, { workspace_id: skill.workspace_id })
        if (error || !presets) throw new Error('read failed')
        for (const preset of presets) {
            const ids = Array.isArray(preset.library_skill_ids) ? preset.library_skill_ids : []
            if (!ids.includes(skill.id)) continue
            const { error: updateError } = await supabase
                .from('coworker_presets')
                .update<Database['public']['Tables']['coworker_presets']['Update']>({ library_skill_ids: ids.filter(id => id !== skill.id) })
                .eq('id', preset.id)
            if (updateError) throw new Error('update failed')
        }
    } catch {
        console.warn(`Could not remove deleted library skill ${skill.id} from the coworker presets.`)
    }
}

async function syncLinks(run: Run, links: Link[], skills: Map<string, Skill>): Promise<void> {
    const agents = await agentsById(run.supabase, [...new Set(links.map(link => link.agent_id))])
    if (!agents) {
        run.result.pending += links.length
        return
    }
    for (const link of links) {
        const skill = skills.get(link.skill_id)
        if (!skill) continue
        try {
            await processLink(run, link, skill, agents.get(link.agent_id))
        } catch {
            run.result.pending += 1
            if (!run.result.warnings.includes(UNEXPECTED_FAILURE_WARNING)) run.result.warnings.push(UNEXPECTED_FAILURE_WARNING)
        }
    }
}

// `agentIds` narrows the run to those coworkers' links, so a caller only waits on (and hears about)
// the coworkers it just touched.
export async function syncLibrarySkill(skillId: string, options: { force?: boolean; agentIds?: string[] } = {}): Promise<LibrarySyncResult> {
    const supabase = createServiceRoleClient()
    const run = newRun(supabase, options.force ?? false)
    if (options.agentIds?.length === 0) return run.result
    const { data: skill } = await selectMaybeSingle(supabase, 'library_skills', SKILL_COLUMNS, { id: skillId })
    if (!skill) return run.result
    const linkFilter = options.agentIds ? { skill_id: skillId, agent_id: options.agentIds } : { skill_id: skillId }
    const { data: links, error } = await selectMany(supabase, 'agent_library_skills', LINK_COLUMNS, linkFilter)
    if (error || !links) return run.result
    await syncLinks(run, links, new Map([[skill.id, skill]]))
    await finishDeleteIfDone(supabase, skill)
    return run.result
}

export async function syncAgentLibrarySkills(agentId: string, options: { force?: boolean } = {}): Promise<LibrarySyncResult> {
    const supabase = createServiceRoleClient()
    const run = newRun(supabase, options.force ?? false)
    const { data: links } = await selectMany(supabase, 'agent_library_skills', LINK_COLUMNS, { agent_id: agentId })
    if (!links?.length) return run.result
    const { data: skills, error } = await selectMany(supabase, 'library_skills', SKILL_COLUMNS, { id: links.map(link => link.skill_id) })
    if (error || !skills) {
        run.result.pending += links.length
        return run.result
    }
    const byId = new Map(skills.map(skill => [skill.id, skill]))
    await syncLinks(run, links, byId)
    for (const skill of byId.values()) await finishDeleteIfDone(supabase, skill)
    return run.result
}

function needsWork(link: { synced_revision: number; removing: boolean; last_error: string | null }, revision: number): boolean {
    return link.removing || link.synced_revision < revision || link.last_error !== null
}

// The scheduled catch-up: nothing in the app fires when an engine comes back online.
export async function syncPendingLibrarySkills(): Promise<{ skills: number } & LibrarySyncResult> {
    const supabase = createServiceRoleClient()
    const total: LibrarySyncResult = { synced: 0, removed: 0, pending: 0, warnings: [] }
    const [skillsRead, linksRead] = await Promise.all([
        selectAll(supabase, 'library_skills', ['id', 'revision', 'deleting_at'] as const, {}, { column: 'id' }),
        selectAll(supabase, 'agent_library_skills', ['skill_id', 'synced_revision', 'removing', 'last_error'] as const, {}, { column: 'skill_id' }),
    ])
    if (skillsRead.error || linksRead.error || !skillsRead.data || !linksRead.data) {
        total.warnings.push('Could not read the company skills to sync.')
        return { skills: 0, ...total }
    }

    const revisions = new Map(skillsRead.data.map(skill => [skill.id, skill.revision]))
    const pending = new Set(skillsRead.data.filter(skill => skill.deleting_at).map(skill => skill.id))
    for (const link of linksRead.data) {
        const revision = revisions.get(link.skill_id)
        if (revision !== undefined && needsWork(link, revision)) pending.add(link.skill_id)
    }

    for (const skillId of pending) {
        const result = await syncLibrarySkill(skillId)
        total.synced += result.synced
        total.removed += result.removed
        total.pending += result.pending
        total.warnings.push(...result.warnings)
    }
    return { skills: pending.size, ...total }
}
