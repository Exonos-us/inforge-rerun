import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeSupabase, type FakeSupabase, type SupabaseCall } from '@/test/supabase-fake'

const mocks = vi.hoisted(() => {
    class EngineRequestError extends Error {
        constructor(message: string, readonly status: number) {
            super(message)
        }
    }
    class EngineUnreachableError extends Error {
        constructor() {
            super("Couldn't reach your workspace's machine.")
        }
    }
    return {
        EngineRequestError,
        EngineUnreachableError,
        putSkillArchive: vi.fn(async () => {}),
        deleteSkill: vi.fn(async () => {}),
        probeSkillArchivePut: vi.fn(async (): Promise<'supported' | 'missing' | 'unreachable' | 'failed'> => 'supported'),
        getSpaceConnection: vi.fn(async () => ({ baseUrl: 'https://engine.test', apiKey: 'k' })),
        downloadLibrarySkillArchive: vi.fn(async () => new Uint8Array([1])),
        listPrivateFilesDeep: vi.fn(async () => ['7/s/r5-x.tar.gz']),
        removePrivateFiles: vi.fn(async () => {}),
        createServiceRoleClient: vi.fn(),
    }
})
vi.mock('@/lib/engine/client', () => ({
    EngineRequestError: mocks.EngineRequestError,
    EngineUnreachableError: mocks.EngineUnreachableError,
    putSkillArchive: mocks.putSkillArchive,
    deleteSkill: mocks.deleteSkill,
    probeSkillArchivePut: mocks.probeSkillArchivePut,
}))
vi.mock('@/app/api/_services/space.service', () => ({ getSpaceConnection: mocks.getSpaceConnection }))
vi.mock('@/lib/storage/private', () => ({ listPrivateFilesDeep: mocks.listPrivateFilesDeep, removePrivateFiles: mocks.removePrivateFiles }))
vi.mock('@/supabase/serviceRole', () => ({ createServiceRoleClient: mocks.createServiceRoleClient }))
vi.mock('./library-skill.service', () => ({ LIBRARY_SKILL_BUCKET: 'skill-archives', downloadLibrarySkillArchive: mocks.downloadLibrarySkillArchive }))

import { syncAgentLibrarySkills, syncLibrarySkill, syncPendingLibrarySkills } from './library-skill-sync.service'

type Skill = { id: string; workspace_id: number; name: string; revision: number; archive_path: string; deleting_at: string | null }
type Link = { agent_id: string; skill_id: string; synced_revision: number; removing: boolean; last_error: string | null }

const SKILL: Skill = { id: '0b9c3c4e-7f2a-4e51-9a57-6c1d2f0e8a11', workspace_id: 7, name: 'Weekly status', revision: 5, archive_path: 'p', deleting_at: null }
const SLUG = `lib-${SKILL.id}`
const DELETING = '2026-11-19T10:00:00Z'

const WRITES = new Set(['insert', 'update', 'upsert', 'delete'])
const READ_ERROR = { data: null, error: { message: 'boom' } }

type Setup = {
    skills?: Skill[]
    // The re-read after a push.
    reread?: (agentId: string) => Link | null
    // What the "any link left?" read of a skill being deleted sees.
    remaining?: Link[] | 'error'
    failRead?: 'agent_library_skills' | 'agents' | 'library_skills'
    failWrite?: string
    presets?: { id: string; library_skill_ids: unknown }[] | 'error'
}

function eqArg(calls: readonly SupabaseCall[], column: string): unknown {
    return calls.find(call => call.method === 'eq' && call.args[0] === column)?.args[1]
}

// The fake resolves a chain by its table and its calls: a `maybeSingle` on agent_library_skills is
// the re-read after a push, a read of `agent_id` alone is the "any link left?" check.
function setup(links: Link[], options: Setup = {}) {
    const skills = options.skills ?? [SKILL]
    const db: FakeSupabase = fakeSupabase((table, calls) => {
        const write = calls.find(call => WRITES.has(call.method))
        if (write) return options.failWrite === write.method ? { data: null, error: { message: 'write failed' } } : { data: [], error: null }
        if (options.failRead === table) return READ_ERROR
        const single = calls.some(call => call.method === 'maybeSingle')
        if (table === 'library_skills') {
            if (single) return { data: skills.find(skill => skill.id === eqArg(calls, 'id')) ?? null }
            const ids = calls.find(call => call.method === 'in')?.args[1] as string[] | undefined
            return { data: ids ? skills.filter(skill => ids.includes(skill.id)) : skills }
        }
        if (table === 'agents') {
            const ids = calls.find(call => call.method === 'in')?.args[1] as string[]
            return { data: ids.map(id => ({ id, name: id.toUpperCase(), space_id: 's1', engine_agent_id: id.startsWith('idle') ? null : `engine-${id}` })) }
        }
        if (table === 'agent_library_skills') {
            if (single) {
                const agentId = eqArg(calls, 'agent_id') as string
                return { data: options.reread ? options.reread(agentId) : (links.find(link => link.agent_id === agentId && link.skill_id === eqArg(calls, 'skill_id')) ?? null) }
            }
            if (calls.find(call => call.method === 'select')?.args[0] === 'agent_id') {
                if (options.remaining === 'error') return READ_ERROR
                return { data: options.remaining ?? links.filter(link => link.skill_id === eqArg(calls, 'skill_id')) }
            }
            const skillId = eqArg(calls, 'skill_id')
            const agentId = eqArg(calls, 'agent_id')
            const agentIds = calls.find(call => call.method === 'in' && call.args[0] === 'agent_id')?.args[1] as string[] | undefined
            return {
                data: links.filter(link => (skillId === undefined || link.skill_id === skillId) && (agentId === undefined || link.agent_id === agentId) && (agentIds === undefined || agentIds.includes(link.agent_id))),
            }
        }
        if (table === 'coworker_presets') return options.presets === 'error' ? READ_ERROR : { data: options.presets ?? [] }
        return undefined
    })
    mocks.createServiceRoleClient.mockReturnValue(db.client)
    return db
}

const link = (agentId: string, overrides: Partial<Link> = {}): Link => ({ agent_id: agentId, skill_id: SKILL.id, synced_revision: 4, removing: false, last_error: null, ...overrides })
const linkWrites = (db: FakeSupabase) => db.writes('agent_library_skills')
const filterOf = (write: { filters: SupabaseCall[] }, method: string) => write.filters.filter(call => call.method === method).map(call => call.args)

beforeEach(() => {
    vi.clearAllMocks()
    mocks.probeSkillArchivePut.mockResolvedValue('supported')
})

describe('syncLibrarySkill, pushing', () => {
    it('pushes only the coworkers behind the revision and records what landed', async () => {
        const db = setup([link('a'), link('b', { synced_revision: 5 })])
        const result = await syncLibrarySkill(SKILL.id)

        expect(mocks.putSkillArchive).toHaveBeenCalledTimes(1)
        expect(mocks.putSkillArchive).toHaveBeenCalledWith(expect.anything(), 'engine-a', SLUG, expect.any(Uint8Array))
        expect(result).toMatchObject({ synced: 1, pending: 0 })
        const marked = linkWrites(db).find(write => write.method === 'update')!
        expect(marked.payload).toEqual({ synced_revision: 5, last_error: null })
        expect(filterOf(marked, 'eq')).toContainEqual(['removing', false])
        expect(filterOf(marked, 'lte')).toEqual([['synced_revision', 5]])
    })

    it('never looks up the machine of a coworker already in sync', async () => {
        setup([link('a', { synced_revision: 5 })])
        await syncLibrarySkill(SKILL.id)
        expect(mocks.getSpaceConnection).not.toHaveBeenCalled()
    })

    it('retries a coworker in sync that still carries an error, and clears it', async () => {
        const db = setup([link('a', { synced_revision: 5, last_error: 'offline' })])
        const result = await syncLibrarySkill(SKILL.id)

        expect(mocks.putSkillArchive).toHaveBeenCalledTimes(1)
        expect(result.synced).toBe(1)
        expect(linkWrites(db).find(write => write.method === 'update')?.payload).toEqual({ synced_revision: 5, last_error: null })
    })

    it('re-pushes every coworker with force', async () => {
        setup([link('a', { synced_revision: 5 }), link('b', { synced_revision: 5 })])
        await syncLibrarySkill(SKILL.id, { force: true })
        expect(mocks.putSkillArchive).toHaveBeenCalledTimes(2)
    })

    it('pushes only the coworkers named, leaving the other links of the skill alone', async () => {
        setup([link('a'), link('b'), link('c')])
        const result = await syncLibrarySkill(SKILL.id, { agentIds: ['b'] })

        expect(mocks.putSkillArchive).toHaveBeenCalledTimes(1)
        expect(mocks.putSkillArchive).toHaveBeenCalledWith(expect.anything(), 'engine-b', SLUG, expect.any(Uint8Array))
        expect(mocks.downloadLibrarySkillArchive).toHaveBeenCalledTimes(1)
        expect(result).toMatchObject({ synced: 1, pending: 0 })
    })

    it('counts as pending only the named coworkers that could not be reached', async () => {
        mocks.getSpaceConnection.mockRejectedValueOnce(new Error('down'))
        setup([link('a'), link('b')])
        const result = await syncLibrarySkill(SKILL.id, { agentIds: ['b'] })
        expect(result).toMatchObject({ synced: 0, pending: 1 })
    })

    it('does nothing for an empty list of coworkers', async () => {
        const db = setup([link('a')])
        const result = await syncLibrarySkill(SKILL.id, { agentIds: [] })
        expect(result).toMatchObject({ synced: 0, pending: 0 })
        expect(db.calls).toHaveLength(0)
    })

    it('does not count a push as synced when the mark fails', async () => {
        setup([link('a')], { failWrite: 'update' })
        const result = await syncLibrarySkill(SKILL.id)
        expect(result).toMatchObject({ synced: 0, pending: 1 })
    })

    it('marks the row behind when a newer push landed first, so the catch-up puts the newer one back', async () => {
        const db = setup([link('a')], { reread: agentId => link(agentId, { synced_revision: 6 }) })
        const result = await syncLibrarySkill(SKILL.id)

        const writes = linkWrites(db)
        expect(writes).toHaveLength(1)
        expect(writes[0].payload).toEqual({ synced_revision: 5 })
        expect(filterOf(writes[0], 'eq')).toContainEqual(['synced_revision', 6])
        expect(result).toMatchObject({ synced: 0, pending: 1 })
    })
})

describe('syncLibrarySkill, engine failures', () => {
    it('skips an engine too old to take an archive, with one warning for it', async () => {
        mocks.probeSkillArchivePut.mockResolvedValue('missing')
        const db = setup([link('a'), link('b')])
        const result = await syncLibrarySkill(SKILL.id)

        expect(mocks.putSkillArchive).not.toHaveBeenCalled()
        expect(result.warnings).toHaveLength(1)
        expect(linkWrites(db).map(write => write.payload)).toEqual([{ last_error: 'engine-too-old' }, { last_error: 'engine-too-old' }])
    })

    it('labels an engine that does not answer the capability probe as offline, not too old', async () => {
        mocks.probeSkillArchivePut.mockResolvedValue('unreachable')
        const db = setup([link('a')])
        const result = await syncLibrarySkill(SKILL.id)

        expect(result).toMatchObject({ pending: 1, warnings: [] })
        expect(linkWrites(db).map(write => write.payload)).toEqual([{ last_error: 'offline' }])
    })

    it('records a machine that answered its health check with an error as a failed sync, not as too old', async () => {
        mocks.probeSkillArchivePut.mockResolvedValue('failed')
        const db = setup([link('a')])
        const result = await syncLibrarySkill(SKILL.id)

        expect(mocks.putSkillArchive).not.toHaveBeenCalled()
        expect(result).toMatchObject({ pending: 1, warnings: [] })
        expect(linkWrites(db).map(write => write.payload)).toEqual([{ last_error: 'The machine did not say whether it takes company skills' }])
    })

    it('keeps an offline coworker behind', async () => {
        mocks.getSpaceConnection.mockRejectedValueOnce(new Error('down'))
        const db = setup([link('a')])
        const result = await syncLibrarySkill(SKILL.id)

        expect(result).toMatchObject({ synced: 0, pending: 1 })
        expect(linkWrites(db).map(write => write.payload)).toEqual([{ last_error: 'offline' }])
    })

    it('labels a push that cannot reach the engine as offline', async () => {
        mocks.putSkillArchive.mockRejectedValueOnce(new mocks.EngineUnreachableError())
        const db = setup([link('a')])
        await syncLibrarySkill(SKILL.id)
        expect(linkWrites(db).map(write => write.payload)).toEqual([{ last_error: 'offline' }])
    })

    it('records the engine message of a rejected push, with a warning', async () => {
        mocks.putSkillArchive.mockRejectedValueOnce(new mocks.EngineRequestError('too big', 413))
        const db = setup([link('a')])
        const result = await syncLibrarySkill(SKILL.id)
        expect(linkWrites(db).map(write => write.payload)).toEqual([{ last_error: 'too big' }])
        expect(result.warnings).toEqual(['"A" did not get "Weekly status".'])
    })

    it('counts an unexpected failure as pending with a generic warning', async () => {
        mocks.getSpaceConnection.mockImplementationOnce(() => {
            throw new Error('not a promise')
        })
        setup([link('a')])
        const result = await syncLibrarySkill(SKILL.id)
        expect(result.pending).toBe(1)
        expect(result.warnings).toEqual(['Some company skills could not be synced. The next sync tries again.'])
    })
})

describe('syncLibrarySkill, removing', () => {
    it('removes a link being removed from the engine, then deletes the row while it is still removing', async () => {
        const db = setup([link('a', { removing: true })])
        const result = await syncLibrarySkill(SKILL.id)

        expect(mocks.deleteSkill).toHaveBeenCalledWith(expect.anything(), 'engine-a', SLUG)
        const deleted = linkWrites(db).find(write => write.method === 'delete')!
        expect(filterOf(deleted, 'eq')).toContainEqual(['removing', true])
        expect(result.removed).toBe(1)
    })

    it('deletes a removing row on a coworker with no machine without reaching any engine', async () => {
        const db = setup([link('idle-a', { removing: true })])
        await syncLibrarySkill(SKILL.id)
        expect(mocks.deleteSkill).not.toHaveBeenCalled()
        expect(filterOf(linkWrites(db).find(write => write.method === 'delete')!, 'eq')).toContainEqual(['removing', true])
    })

    it('counts a folder the engine answers 404 for as removed', async () => {
        mocks.deleteSkill.mockRejectedValueOnce(new mocks.EngineRequestError('gone', 404))
        const db = setup([link('a', { removing: true })])
        await syncLibrarySkill(SKILL.id)
        expect(linkWrites(db).some(write => write.method === 'delete')).toBe(true)
    })

    it('keeps the row when the engine fails the removal for another reason', async () => {
        mocks.deleteSkill.mockRejectedValueOnce(new mocks.EngineRequestError('failed: 500 /agents/x/skills/lib-404', 500))
        const db = setup([link('a', { removing: true })])
        const result = await syncLibrarySkill(SKILL.id)
        expect(linkWrites(db).some(write => write.method === 'delete')).toBe(false)
        expect(result).toMatchObject({ removed: 0, pending: 1 })
    })

    it('labels a removal that cannot reach the engine as offline', async () => {
        mocks.deleteSkill.mockRejectedValueOnce(new mocks.EngineUnreachableError())
        const db = setup([link('a', { removing: true })])
        await syncLibrarySkill(SKILL.id)
        expect(linkWrites(db).map(write => write.payload)).toEqual([{ last_error: 'offline' }])
    })

    it('does not count a removal whose row delete fails', async () => {
        setup([link('a', { removing: true })], { failWrite: 'delete' })
        const result = await syncLibrarySkill(SKILL.id)
        expect(result).toMatchObject({ removed: 0, pending: 1 })
    })
})

describe('syncLibrarySkill, unlink during a push', () => {
    it('takes the folder back off when the row went while the push was in flight', async () => {
        const db = setup([link('a')], { reread: () => null })
        const result = await syncLibrarySkill(SKILL.id)

        expect(mocks.putSkillArchive).toHaveBeenCalled()
        expect(mocks.deleteSkill).toHaveBeenCalledWith(expect.anything(), 'engine-a', SLUG)
        expect(linkWrites(db)).toEqual([])
        expect(result).toMatchObject({ synced: 0, removed: 1 })
    })

    it('takes the folder back off and deletes the row when it turned removing', async () => {
        const db = setup([link('a')], { reread: agentId => link(agentId, { removing: true }) })
        await syncLibrarySkill(SKILL.id)

        expect(mocks.deleteSkill).toHaveBeenCalled()
        expect(linkWrites(db).map(write => write.method)).toEqual(['delete'])
    })

    it('keeps the removing row with its error when taking the folder back fails', async () => {
        mocks.deleteSkill.mockRejectedValueOnce(new mocks.EngineRequestError('failed: 500', 500))
        const db = setup([link('a')], { reread: agentId => link(agentId, { removing: true }) })
        const result = await syncLibrarySkill(SKILL.id)

        expect(linkWrites(db).map(write => write.method)).toEqual(['update'])
        expect(linkWrites(db)[0].payload).toEqual({ last_error: 'failed: 500' })
        expect(result).toMatchObject({ removed: 0, pending: 1 })
    })

    it('re-creates a removing row when the row is gone and taking the folder back fails', async () => {
        mocks.deleteSkill.mockRejectedValueOnce(new mocks.EngineUnreachableError())
        const db = setup([link('a')], { reread: () => null })
        const result = await syncLibrarySkill(SKILL.id)

        const upsert = linkWrites(db).find(write => write.method === 'upsert')!
        expect(upsert.payload).toEqual({ agent_id: 'a', skill_id: SKILL.id, removing: true, last_error: 'offline' })
        expect(result).toMatchObject({ removed: 0, pending: 1, warnings: [] })
    })

    it('warns when the retry row cannot be re-created', async () => {
        mocks.deleteSkill.mockRejectedValueOnce(new mocks.EngineRequestError('failed: 500', 500))
        setup([link('a')], { reread: () => null, failWrite: 'upsert' })
        const result = await syncLibrarySkill(SKILL.id)
        expect(result.warnings).toEqual(['"A" still carries "Weekly status": remove it from its skills.'])
    })

    it('writes nothing when the row went and the folder came back off', async () => {
        const db = setup([link('a')], { reread: () => null })
        await syncLibrarySkill(SKILL.id)
        expect(linkWrites(db).some(write => write.method === 'update')).toBe(false)
    })
})

describe('syncLibrarySkill, finishing a delete', () => {
    const deleting = { ...SKILL, deleting_at: DELETING }

    it('finishes deleting a skill once its last link is gone, every stored object included', async () => {
        const db = setup([], { skills: [deleting] })
        await syncLibrarySkill(SKILL.id)

        expect(mocks.listPrivateFilesDeep).toHaveBeenCalledWith(expect.anything(), 'skill-archives', `7/${SKILL.id}`)
        expect(mocks.removePrivateFiles).toHaveBeenCalledWith(expect.anything(), 'skill-archives', ['7/s/r5-x.tar.gz'])
        expect(db.writes('library_skills').some(write => write.method === 'delete')).toBe(true)
    })

    it('removes a link added while the skill was being deleted, then finishes the delete', async () => {
        const db = setup([link('a', { synced_revision: 0 })], { skills: [deleting], remaining: [] })
        const result = await syncLibrarySkill(SKILL.id)

        expect(mocks.putSkillArchive).not.toHaveBeenCalled()
        expect(mocks.deleteSkill).toHaveBeenCalledWith(expect.anything(), 'engine-a', SLUG)
        const deleted = linkWrites(db).find(write => write.method === 'delete')!
        expect(filterOf(deleted, 'eq')).not.toContainEqual(['removing', true])
        expect(result).toMatchObject({ removed: 1, pending: 0 })
        expect(db.writes('library_skills').some(write => write.method === 'delete')).toBe(true)
    })

    it('removes such a link even when it reads as synced', async () => {
        setup([link('a', { synced_revision: 5 })], { skills: [deleting], remaining: [] })
        await syncLibrarySkill(SKILL.id)
        expect(mocks.deleteSkill).toHaveBeenCalled()
    })

    it('drops the deleted skill from the presets that carry it, and only from those', async () => {
        const db = setup([], { skills: [deleting], presets: [{ id: 'p1', library_skill_ids: [SKILL.id, 'other'] }, { id: 'p2', library_skill_ids: ['other'] }] })
        await syncLibrarySkill(SKILL.id)

        const updates = db.writes('coworker_presets')
        expect(updates).toHaveLength(1)
        expect(updates[0].payload).toEqual({ library_skill_ids: ['other'] })
        expect(filterOf(updates[0], 'eq')).toContainEqual(['id', 'p1'])
        expect(db.writes('library_skills').some(write => write.method === 'delete')).toBe(true)
    })

    it('still deletes the skill when its presets cannot be cleaned', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const db = setup([], { skills: [deleting], presets: 'error' })
        await syncLibrarySkill(SKILL.id)

        expect(warn).toHaveBeenCalled()
        expect(db.writes('library_skills').some(write => write.method === 'delete')).toBe(true)
        warn.mockRestore()
    })

    it('keeps the skill while a link is left', async () => {
        const db = setup([], { skills: [deleting], remaining: [link('a', { removing: true })] })
        await syncLibrarySkill(SKILL.id)
        expect(db.writes('library_skills')).toEqual([])
    })

    it('keeps the skill when the links cannot be read, so its removing rows survive', async () => {
        const db = setup([], { skills: [deleting], remaining: 'error' })
        await syncLibrarySkill(SKILL.id)
        expect(mocks.listPrivateFilesDeep).not.toHaveBeenCalled()
        expect(db.writes('library_skills')).toEqual([])
    })

    it('keeps the skill when its archives cannot be listed or removed, for the next run to retry', async () => {
        mocks.listPrivateFilesDeep.mockRejectedValueOnce(new Error('storage down'))
        const db = setup([], { skills: [deleting] })
        await syncLibrarySkill(SKILL.id)
        expect(db.writes('library_skills')).toEqual([])

        mocks.removePrivateFiles.mockRejectedValueOnce(new Error('storage down'))
        await syncLibrarySkill(SKILL.id)
        expect(db.writes('library_skills')).toEqual([])
    })
})

describe('syncAgentLibrarySkills', () => {
    const other: Skill = { ...SKILL, id: '1c2d3e4f-0000-4000-8000-000000000002', name: 'Invoices', revision: 2 }

    it('pushes every skill of the coworker that is behind', async () => {
        setup([link('a'), link('a', { skill_id: other.id, synced_revision: 2 })], { skills: [SKILL, other] })
        const result = await syncAgentLibrarySkills('a')

        expect(mocks.putSkillArchive).toHaveBeenCalledTimes(1)
        expect(mocks.putSkillArchive).toHaveBeenCalledWith(expect.anything(), 'engine-a', SLUG, expect.any(Uint8Array))
        expect(result).toMatchObject({ synced: 1, pending: 0 })
    })

    it('reads nothing more for a coworker without links', async () => {
        const db = setup([])
        expect(await syncAgentLibrarySkills('a')).toEqual({ synced: 0, removed: 0, pending: 0, warnings: [] })
        expect(db.chainsOn('library_skills')).toEqual([])
    })

    it('counts every link pending when the skills cannot be read', async () => {
        setup([link('a'), link('a', { skill_id: other.id })], { failRead: 'library_skills' })
        const result = await syncAgentLibrarySkills('a')
        expect(mocks.putSkillArchive).not.toHaveBeenCalled()
        expect(result.pending).toBe(2)
    })

    it('touches no row when the coworkers cannot be read', async () => {
        const db = setup([link('a', { removing: true })], { failRead: 'agents' })
        const result = await syncAgentLibrarySkills('a')
        expect(linkWrites(db)).toEqual([])
        expect(result.pending).toBe(1)
    })
})

describe('syncPendingLibrarySkills', () => {
    const behind: Skill = { ...SKILL, id: 'skill-behind', revision: 3 }
    const upToDate: Skill = { ...SKILL, id: 'skill-up-to-date', revision: 2 }
    const unlinking: Skill = { ...SKILL, id: 'skill-unlinking', revision: 1 }
    const errored: Skill = { ...SKILL, id: 'skill-errored', revision: 1 }
    const deleting: Skill = { ...SKILL, id: 'skill-deleting', revision: 1, deleting_at: DELETING }

    it('syncs only the skills with work left, from two paged reads', async () => {
        const db = setup(
            [
                link('a', { skill_id: behind.id, synced_revision: 2 }),
                link('b', { skill_id: behind.id, synced_revision: 3 }),
                link('a', { skill_id: upToDate.id, synced_revision: 2 }),
                link('a', { skill_id: unlinking.id, synced_revision: 1, removing: true }),
                link('a', { skill_id: errored.id, synced_revision: 1, last_error: 'offline' }),
                link('a', { skill_id: deleting.id, synced_revision: 1 }),
            ],
            { skills: [behind, upToDate, unlinking, errored, deleting] },
        )
        const result = await syncPendingLibrarySkills()

        const synced = db.chainsOn('library_skills').filter(calls => calls.some(call => call.method === 'maybeSingle')).map(calls => eqArg(calls, 'id'))
        expect(synced.sort()).toEqual([behind.id, deleting.id, errored.id, unlinking.id].sort())
        expect(result.skills).toBe(4)
        expect(result).toMatchObject({ synced: 2, removed: 2 })
        const listReads = [...db.chainsOn('library_skills'), ...db.chainsOn('agent_library_skills')].filter(calls => calls.some(call => call.method === 'range') && !calls.some(call => call.method === 'maybeSingle'))
        expect(listReads.length).toBeGreaterThanOrEqual(2)
    })

    it('syncs nothing when a read fails', async () => {
        setup([link('a', { skill_id: behind.id, synced_revision: 1 })], { skills: [behind], failRead: 'agent_library_skills' })
        const result = await syncPendingLibrarySkills()
        expect(result.skills).toBe(0)
        expect(mocks.putSkillArchive).not.toHaveBeenCalled()
    })
})
