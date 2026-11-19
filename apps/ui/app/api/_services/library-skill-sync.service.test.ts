import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeSupabase, type FakeSupabase } from '@/test/supabase-fake'

const mocks = vi.hoisted(() => {
    class EngineRequestError extends Error {
        constructor(message: string, readonly status: number) {
            super(message)
        }
    }
    return {
        EngineRequestError,
        putSkillArchive: vi.fn(async () => {}),
        deleteSkill: vi.fn(async () => {}),
        supportsSkillArchivePut: vi.fn(async () => true),
        getSpaceConnection: vi.fn(async () => ({ baseUrl: 'https://engine.test', apiKey: 'k' })),
        downloadLibrarySkillArchive: vi.fn(async () => new Uint8Array([1])),
        listPrivateFilesDeep: vi.fn(async () => ['7/s/r5-x.tar.gz']),
        removePrivateFiles: vi.fn(async () => {}),
        createServiceRoleClient: vi.fn(),
    }
})
vi.mock('@/lib/engine/client', () => ({ EngineRequestError: mocks.EngineRequestError, putSkillArchive: mocks.putSkillArchive, deleteSkill: mocks.deleteSkill, supportsSkillArchivePut: mocks.supportsSkillArchivePut }))
vi.mock('@/app/api/_services/space.service', () => ({ getSpaceConnection: mocks.getSpaceConnection }))
vi.mock('@/lib/storage/private', () => ({ listPrivateFilesDeep: mocks.listPrivateFilesDeep, removePrivateFiles: mocks.removePrivateFiles }))
vi.mock('@/supabase/serviceRole', () => ({ createServiceRoleClient: mocks.createServiceRoleClient }))
vi.mock('./library-skill.service', () => ({ LIBRARY_SKILL_BUCKET: 'skill-archives', downloadLibrarySkillArchive: mocks.downloadLibrarySkillArchive }))

import { syncLibrarySkill } from './library-skill-sync.service'

const SKILL = { id: '0b9c3c4e-7f2a-4e51-9a57-6c1d2f0e8a11', workspace_id: 7, name: 'Weekly status', revision: 5, archive_path: 'p', deleting_at: null as string | null }
const SLUG = `lib-${SKILL.id}`

type Link = { agent_id: string; skill_id: string; synced_revision: number; removing: boolean; last_error: string | null }

const WRITES = new Set(['insert', 'update', 'upsert', 'delete'])

// The fake resolves a chain by its table and its calls: a `maybeSingle` on agent_library_skills is
// the re-read after a push, a list read is everything else.
function setup(links: Link[], options: { reread?: (agentId: string) => Link | null; skill?: typeof SKILL; remaining?: Link[] } = {}) {
    const db: FakeSupabase = fakeSupabase((table, calls) => {
        if (calls.some(call => WRITES.has(call.method))) return { data: [], error: null }
        if (table === 'library_skills') return { data: options.skill ?? SKILL }
        if (table === 'agents') return { data: links.map(link => ({ id: link.agent_id, name: link.agent_id.toUpperCase(), space_id: 's1', engine_agent_id: `engine-${link.agent_id}` })) }
        if (table === 'agent_library_skills') {
            if (calls.some(call => call.method === 'maybeSingle')) {
                const agentId = calls.find(call => call.method === 'eq' && call.args[0] === 'agent_id')?.args[1] as string
                return { data: options.reread ? options.reread(agentId) : (links.find(link => link.agent_id === agentId) ?? null) }
            }
            return { data: options.remaining ?? links }
        }
        return undefined
    })
    mocks.createServiceRoleClient.mockReturnValue(db.client)
    return db
}

const link = (agentId: string, overrides: Partial<Link> = {}): Link => ({ agent_id: agentId, skill_id: SKILL.id, synced_revision: 4, removing: false, last_error: null, ...overrides })
const linkWrites = (db: FakeSupabase) => db.writes('agent_library_skills')

describe('syncLibrarySkill', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.supportsSkillArchivePut.mockResolvedValue(true)
    })

    it('pushes only the coworkers behind the revision and records what landed', async () => {
        const db = setup([link('a'), link('b', { synced_revision: 5 })])
        const result = await syncLibrarySkill(SKILL.id)

        expect(mocks.putSkillArchive).toHaveBeenCalledTimes(1)
        expect(mocks.putSkillArchive).toHaveBeenCalledWith(expect.anything(), 'engine-a', SLUG, expect.any(Uint8Array))
        expect(result).toMatchObject({ synced: 1, pending: 0 })
        const marked = linkWrites(db).find(write => write.method === 'update')
        expect(marked?.payload).toEqual({ synced_revision: 5, last_error: null })
        expect(marked?.filters).toEqual(expect.arrayContaining([expect.objectContaining({ args: ['removing', false] })]))
    })

    it('re-pushes every coworker with force', async () => {
        setup([link('a', { synced_revision: 5 }), link('b', { synced_revision: 5 })])
        await syncLibrarySkill(SKILL.id, { force: true })
        expect(mocks.putSkillArchive).toHaveBeenCalledTimes(2)
    })

    it('skips an engine too old to take an archive, with one warning for it', async () => {
        mocks.supportsSkillArchivePut.mockResolvedValue(false)
        const db = setup([link('a'), link('b')])
        const result = await syncLibrarySkill(SKILL.id)

        expect(mocks.putSkillArchive).not.toHaveBeenCalled()
        expect(result.warnings).toHaveLength(1)
        expect(linkWrites(db).map(write => write.payload)).toEqual([{ last_error: 'engine-too-old' }, { last_error: 'engine-too-old' }])
    })

    it('keeps an offline coworker behind', async () => {
        mocks.getSpaceConnection.mockRejectedValueOnce(new Error('down'))
        const db = setup([link('a')])
        const result = await syncLibrarySkill(SKILL.id)

        expect(result).toMatchObject({ synced: 0, pending: 1 })
        expect(linkWrites(db).map(write => write.payload)).toEqual([{ last_error: 'offline' }])
    })

    it('removes a link being removed from the engine, then deletes the row', async () => {
        const db = setup([link('a', { removing: true })])
        await syncLibrarySkill(SKILL.id)

        expect(mocks.deleteSkill).toHaveBeenCalledWith(expect.anything(), 'engine-a', SLUG)
        expect(linkWrites(db).some(write => write.method === 'delete')).toBe(true)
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
        await syncLibrarySkill(SKILL.id)
        expect(linkWrites(db).some(write => write.method === 'delete')).toBe(false)
    })

    it('takes the folder back off when the link was removed while the push was in flight', async () => {
        setup([link('a')], { reread: () => null })
        await syncLibrarySkill(SKILL.id)

        expect(mocks.putSkillArchive).toHaveBeenCalled()
        expect(mocks.deleteSkill).toHaveBeenCalledWith(expect.anything(), 'engine-a', SLUG)
    })

    it('finishes deleting a skill once its last link is gone, every stored object included', async () => {
        const db = setup([], { skill: { ...SKILL, deleting_at: '2026-11-19T10:00:00Z' } })
        await syncLibrarySkill(SKILL.id)

        expect(mocks.listPrivateFilesDeep).toHaveBeenCalledWith(expect.anything(), 'skill-archives', `7/${SKILL.id}`)
        expect(mocks.removePrivateFiles).toHaveBeenCalledWith(expect.anything(), 'skill-archives', ['7/s/r5-x.tar.gz'])
        expect(db.writes('library_skills').some(write => write.method === 'delete')).toBe(true)
    })
})
