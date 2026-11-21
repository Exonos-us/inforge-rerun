import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeSupabase, writeMethodOf, type FakeSupabase } from '@/test/supabase-fake'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/app/api/database.types'

const storage = vi.hoisted(() => ({
    uploadPrivateFile: vi.fn(async (_supabase: unknown, _bucket: string, path: string, _body: unknown, _type: string, _options?: { upsert?: boolean }) => path),
    removePrivateFiles: vi.fn(async (_supabase: unknown, _bucket: string, _paths: string[]) => {}),
}))
vi.mock('@/lib/storage/private', () => ({ uploadPrivateFile: storage.uploadPrivateFile, removePrivateFiles: storage.removePrivateFiles, downloadPrivateFile: vi.fn() }))

import { copyLibraryLinks, detachLibrarySkills, touchLibrarySkillSource, linkLibrarySkills, linkState, markLibrarySkillDeleting, publishLibrarySkillRevision } from './library-skill.service'

const encode = (value: string) => new TextEncoder().encode(value)
const SKILL_MD = '---\nname: "Weekly status"\ndescription: "The house format"\n---\n\nbody\n'
const files = [{ path: 'SKILL.md', bytes: encode(SKILL_MD), executable: false }]
const asClient = (db: FakeSupabase) => db.client as unknown as SupabaseClient<Database>
const NAME_INDEX_VIOLATION = { code: '23505', message: 'duplicate key value violates unique constraint "library_skills_workspace_name_idx"' }
const hasWrite = (calls: readonly { method: string }[], method: string) => calls.some(call => call.method === method)

describe('publishLibrarySkillRevision', () => {
    beforeEach(() => vi.clearAllMocks())

    it('creates a skill at revision 1 with its manifest and body, without overwriting any object', async () => {
        const db = fakeSupabase((table, calls) => (table === 'library_skills' && hasWrite(calls, 'insert') ? { data: { id: 'new-id' } } : undefined))
        const result = await publishLibrarySkillRevision(asClient(db), { workspaceId: 7, userId: 'u1', skillId: null, currentRevision: 0, files, tags: ['Ops'] })

        expect(result).toEqual({ ok: true, skillId: 'new-id', revision: 1 })
        const [insert] = db.writes('library_skills')
        expect(insert.payload).toMatchObject({ workspace_id: 7, name: 'Weekly status', description: 'The house format', body: 'body', revision: 1, tags: ['Ops'] })
        expect(storage.uploadPrivateFile.mock.calls[0][5]).toEqual({ upsert: false })
    })

    it('refuses a stale revision and deletes only its own upload', async () => {
        const db = fakeSupabase((table, calls) => {
            if (table !== 'library_skills') return undefined
            return hasWrite(calls, 'update') ? { data: [] } : { data: { deleting_at: null } }
        })
        const result = await publishLibrarySkillRevision(asClient(db), { workspaceId: 7, userId: 'u1', skillId: 'skill-1', currentRevision: 4, files, tags: [] })

        expect(result).toEqual({ ok: false, error: 'Someone saved this skill meanwhile. Reload to see their version.', code: 'stale' })
        const uploaded = storage.uploadPrivateFile.mock.calls[0][2]
        expect(uploaded).toMatch(/^7\/skill-1\/r5-[0-9a-f-]{36}\.tar\.gz$/)
        expect(storage.removePrivateFiles).toHaveBeenCalledWith(expect.anything(), 'skill-archives', [uploaded])
    })

    it('updates only where the revision is still the one the editor opened', async () => {
        const db = fakeSupabase((table, calls) => (table === 'library_skills' && hasWrite(calls, 'update') ? { data: [{ id: 'skill-1' }] } : undefined))
        await publishLibrarySkillRevision(asClient(db), { workspaceId: 7, userId: 'u1', skillId: 'skill-1', currentRevision: 4, files, tags: [] })

        const [update] = db.writes('library_skills')
        expect(update.payload).toMatchObject({ revision: 5 })
        expect(update.filters).toEqual(expect.arrayContaining([expect.objectContaining({ method: 'eq', args: ['revision', 4] })]))
    })

    it('turns the unique-name index into a sentence and cleans its upload', async () => {
        const db = fakeSupabase(table => (table === 'library_skills' ? { error: NAME_INDEX_VIOLATION } : undefined))
        const result = await publishLibrarySkillRevision(asClient(db), { workspaceId: 7, userId: 'u1', skillId: null, currentRevision: 0, files, tags: [] })

        expect(result).toEqual({ ok: false, error: 'A skill with this name already exists.', code: 'name_taken' })
        expect(storage.removePrivateFiles).toHaveBeenCalled()
    })

    it('turns the unique-name index into a sentence when an update renames the skill onto a taken name', async () => {
        const db = fakeSupabase((table, calls) => (table === 'library_skills' && hasWrite(calls, 'update') ? { error: NAME_INDEX_VIOLATION } : undefined))
        const result = await publishLibrarySkillRevision(asClient(db), { workspaceId: 7, userId: 'u1', skillId: 'skill-1', currentRevision: 4, files, tags: [] })

        expect(result).toEqual({ ok: false, error: 'A skill with this name already exists.', code: 'name_taken' })
        expect(storage.removePrivateFiles).toHaveBeenCalled()
    })

    it('keeps the database message for another unique violation', async () => {
        const db = fakeSupabase(table => (table === 'library_skills' ? { error: { code: '23505', message: 'duplicate key value violates unique constraint "library_skills_pkey"' } } : undefined))
        const result = await publishLibrarySkillRevision(asClient(db), { workspaceId: 7, userId: 'u1', skillId: null, currentRevision: 0, files, tags: [] })

        expect(result).toEqual({ ok: false, error: 'duplicate key value violates unique constraint "library_skills_pkey"', code: 'failed' })
    })

    it('says the skill is being deleted when that is why the save matched nothing', async () => {
        const db = fakeSupabase((table, calls) => {
            if (table !== 'library_skills') return undefined
            return hasWrite(calls, 'update') ? { data: [] } : { data: { deleting_at: '2026-11-19T10:00:00Z' } }
        })
        const result = await publishLibrarySkillRevision(asClient(db), { workspaceId: 7, userId: 'u1', skillId: 'skill-1', currentRevision: 4, files, tags: [] })

        expect(result).toEqual({ ok: false, error: 'This skill is being deleted.', code: 'deleting' })
        expect(storage.removePrivateFiles).toHaveBeenCalled()
    })

    it('refuses an invalid folder before uploading anything', async () => {
        const db = fakeSupabase()
        const result = await publishLibrarySkillRevision(asClient(db), { workspaceId: 7, userId: 'u1', skillId: null, currentRevision: 0, files: [{ path: 'notes.md', bytes: encode('n'), executable: false }], tags: [] })

        expect(result).toMatchObject({ ok: false, code: 'invalid' })
        expect(storage.uploadPrivateFile).not.toHaveBeenCalled()
    })
})

describe('linkState', () => {
    const link = { synced_revision: 3, removing: false, last_error: null as string | null }

    it('is synced once the link holds the current revision', () => expect(linkState(link, 3)).toBe('synced'))
    it('is behind while the link holds an older revision', () => expect(linkState(link, 4)).toBe('behind'))
    it('is removing before anything else', () => expect(linkState({ ...link, removing: true, last_error: 'offline' }, 4)).toBe('removing'))
    it('is offline when the machine could not be reached', () => expect(linkState({ ...link, last_error: 'offline' }, 3)).toBe('offline'))
    it('is engine-too-old when the engine cannot take an archive', () => expect(linkState({ ...link, last_error: 'engine-too-old' }, 3)).toBe('engine-too-old'))
    it('is failed on any other error, even at the current revision', () => expect(linkState({ ...link, last_error: 'boom' }, 3)).toBe('failed'))
})

type Rows = { liveSkills?: string[]; workspaceAgents?: string[]; sourceLinks?: string[] }

function linkingDb(rows: Rows) {
    return fakeSupabase((table, calls) => {
        if (writeMethodOf(calls)) return undefined
        if (table === 'library_skills') return { data: (rows.liveSkills ?? []).map(id => ({ id })) }
        if (table === 'agents') return { data: (rows.workspaceAgents ?? []).map(id => ({ id })) }
        if (table === 'agent_library_skills') return { data: (rows.sourceLinks ?? []).map(skill_id => ({ skill_id })) }
        return undefined
    })
}

const filtersOf = (db: FakeSupabase, table: string) => db.chainsOn(table).filter(chain => !writeMethodOf(chain))

describe('linkLibrarySkills', () => {
    it('revives a link at revision 0 with no error, so the sync pushes it again', async () => {
        const db = linkingDb({ liveSkills: ['s1'], workspaceAgents: ['a1'] })
        await linkLibrarySkills(asClient(db), 7, [{ agentId: 'a1', skillId: 's1' }])

        const [upsert] = db.writes('agent_library_skills')
        expect(upsert.method).toBe('upsert')
        expect(upsert.payload).toEqual([{ agent_id: 'a1', skill_id: 's1', synced_revision: 0, last_error: null, removing: false }])
    })

    it('reads only live skills and agents of the workspace', async () => {
        const db = linkingDb({ liveSkills: ['s1'], workspaceAgents: ['a1'] })
        await linkLibrarySkills(asClient(db), 7, [{ agentId: 'a1', skillId: 's1' }])

        const [skillRead] = filtersOf(db, 'library_skills')
        expect(skillRead).toEqual(expect.arrayContaining([expect.objectContaining({ args: ['workspace_id', 7] }), expect.objectContaining({ method: 'is', args: ['deleting_at', null] })]))
        const [agentRead] = filtersOf(db, 'agents')
        expect(agentRead).toEqual(expect.arrayContaining([expect.objectContaining({ args: ['workspace_id', 7] })]))
    })

    it('drops a skill of another workspace or being deleted', async () => {
        const db = linkingDb({ liveSkills: ['s1'], workspaceAgents: ['a1'] })
        await linkLibrarySkills(asClient(db), 7, [
            { agentId: 'a1', skillId: 's1' },
            { agentId: 'a1', skillId: 'foreign-skill' },
            { agentId: 'a1', skillId: 'deleting-skill' },
        ])

        const [upsert] = db.writes('agent_library_skills')
        expect(upsert.payload).toEqual([expect.objectContaining({ agent_id: 'a1', skill_id: 's1' })])
    })

    it('drops an agent of another workspace', async () => {
        const db = linkingDb({ liveSkills: ['s1'], workspaceAgents: ['a1'] })
        await linkLibrarySkills(asClient(db), 7, [
            { agentId: 'a1', skillId: 's1' },
            { agentId: 'foreign-agent', skillId: 's1' },
        ])

        const [upsert] = db.writes('agent_library_skills')
        expect(upsert.payload).toEqual([expect.objectContaining({ agent_id: 'a1', skill_id: 's1' })])
    })

    it('writes nothing when no pair is left', async () => {
        const db = linkingDb({ liveSkills: [], workspaceAgents: ['a1'] })
        await linkLibrarySkills(asClient(db), 7, [{ agentId: 'a1', skillId: 'foreign-skill' }])

        expect(db.writes('agent_library_skills')).toEqual([])
    })
})

describe('copyLibraryLinks', () => {
    it('copies the live links of the source at revision 0', async () => {
        const db = linkingDb({ liveSkills: ['s1'], workspaceAgents: ['from', 'to'], sourceLinks: ['s1', 'deleting-skill'] })
        await copyLibraryLinks(asClient(db), 7, 'from', 'to')

        const [upsert] = db.writes('agent_library_skills')
        expect(upsert.payload).toEqual([{ agent_id: 'to', skill_id: 's1', synced_revision: 0, last_error: null, removing: false }])
    })

    it('copies nothing when either agent is outside the workspace', async () => {
        const db = linkingDb({ liveSkills: ['s1'], workspaceAgents: ['to'], sourceLinks: ['s1'] })
        await copyLibraryLinks(asClient(db), 7, 'foreign-agent', 'to')

        expect(db.writes('agent_library_skills')).toEqual([])
        expect(db.chainsOn('agent_library_skills')).toEqual([])
    })
})

describe('markLibrarySkillDeleting', () => {
    it('never touches links when the skill is not in the workspace', async () => {
        const db = fakeSupabase(() => ({ data: null }))
        await expect(markLibrarySkillDeleting(asClient(db), 7, 'foreign-skill')).rejects.toThrow('Library skill not found')

        expect(db.writes('agent_library_skills')).toEqual([])
        expect(db.writes('library_skills')).toEqual([])
    })

    it('marks the links before the skill, scoped to the skill read in the workspace', async () => {
        const db = fakeSupabase((table, calls) => {
            if (table !== 'library_skills') return undefined
            return writeMethodOf(calls) ? { data: [{ id: 's1' }] } : { data: { id: 's1' } }
        })
        await markLibrarySkillDeleting(asClient(db), 7, 's1')

        const [skillRead] = filtersOf(db, 'library_skills')
        expect(skillRead).toEqual(expect.arrayContaining([expect.objectContaining({ args: ['workspace_id', 7] })]))
        const writes = db.chains.filter(chain => writeMethodOf(chain)).map(chain => chain[0].table)
        expect(writes).toEqual(['agent_library_skills', 'library_skills'])
        expect(db.writes('agent_library_skills')[0]).toMatchObject({ payload: { removing: true }, filters: [expect.objectContaining({ args: ['skill_id', 's1'] })] })
        expect(db.writes('library_skills')[0].payload).toHaveProperty('deleting_at')
    })

    it('leaves the skill listed when marking its links fails, so deleting again can finish', async () => {
        const db = fakeSupabase((table, calls) => {
            if (table === 'agent_library_skills') return { error: { message: 'connection reset' } }
            return writeMethodOf(calls) ? { data: [{ id: 's1' }] } : { data: { id: 's1' } }
        })
        await expect(markLibrarySkillDeleting(asClient(db), 7, 's1')).rejects.toThrow('connection reset')

        expect(db.writes('library_skills')).toEqual([])
    })
})

describe('publishLibrarySkillRevision from a library', () => {
    beforeEach(() => vi.clearAllMocks())

    it('writes the source columns with the revision', async () => {
        const db = fakeSupabase((table, calls) => (table === 'library_skills' && hasWrite(calls, 'insert') ? { data: { id: 'new-id' } } : undefined))
        await publishLibrarySkillRevision(asClient(db), { workspaceId: 7, userId: null, skillId: null, currentRevision: 0, files, tags: [], source: { libraryId: 'lib-1', path: 'skills/weekly', sha: 'abc', hash: 'h1' } })
        expect(db.writes('library_skills')[0].payload).toMatchObject({ created_by: null, source_library_id: 'lib-1', source_path: 'skills/weekly', source_sha: 'abc', source_hash: 'h1' })
    })

    it('says a name clash with a code', async () => {
        const db = fakeSupabase(table => (table === 'library_skills' ? { data: null, error: NAME_INDEX_VIOLATION } : undefined))
        const result = await publishLibrarySkillRevision(asClient(db), { workspaceId: 7, userId: 'u1', skillId: null, currentRevision: 0, files, tags: [] })
        expect(result).toMatchObject({ ok: false, code: 'name_taken' })
    })
})

describe('touchLibrarySkillSource', () => {
    it('moves only the sha of the skill', async () => {
        const db = fakeSupabase()
        await touchLibrarySkillSource(asClient(db), 'skill-1', 'sha-2')

        const [update] = db.writes('library_skills')
        expect(update.payload).toEqual({ source_sha: 'sha-2' })
        expect(update.filters).toEqual([expect.objectContaining({ method: 'eq', args: ['id', 'skill-1'] })])
    })

    it('throws when the write fails', async () => {
        const db = fakeSupabase(() => ({ error: { message: 'boom' } }))
        await expect(touchLibrarySkillSource(asClient(db), 'skill-1', 'sha-2')).rejects.toThrow('boom')
    })
})

describe('detachLibrarySkills', () => {
    it('clears the four source columns of the given skills', async () => {
        const db = fakeSupabase()
        await detachLibrarySkills(asClient(db), ['a', 'b'])

        const [update] = db.writes('library_skills')
        expect(update.payload).toEqual({ source_library_id: null, source_path: null, source_sha: null, source_hash: null })
        expect(update.filters).toEqual([expect.objectContaining({ method: 'in', args: ['id', ['a', 'b']] })])
    })

    it('writes nothing for an empty list', async () => {
        const db = fakeSupabase()
        await detachLibrarySkills(asClient(db), [])
        expect(db.writes('library_skills')).toEqual([])
    })

    it('throws when the write fails', async () => {
        const db = fakeSupabase(() => ({ error: { message: 'boom' } }))
        await expect(detachLibrarySkills(asClient(db), ['a'])).rejects.toThrow('boom')
    })
})
