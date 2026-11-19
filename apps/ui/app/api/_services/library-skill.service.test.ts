import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeSupabase, type FakeSupabase } from '@/test/supabase-fake'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/app/api/database.types'

const storage = vi.hoisted(() => ({
    uploadPrivateFile: vi.fn(async (_supabase: unknown, _bucket: string, path: string, _body: unknown, _type: string, _options?: { upsert?: boolean }) => path),
    removePrivateFiles: vi.fn(async (_supabase: unknown, _bucket: string, _paths: string[]) => {}),
}))
vi.mock('@/lib/storage/private', () => ({ uploadPrivateFile: storage.uploadPrivateFile, removePrivateFiles: storage.removePrivateFiles, downloadPrivateFile: vi.fn() }))

import { publishLibrarySkillRevision } from './library-skill.service'

const encode = (value: string) => new TextEncoder().encode(value)
const SKILL_MD = '---\nname: "Weekly status"\ndescription: "The house format"\n---\n\nbody\n'
const files = [{ path: 'SKILL.md', bytes: encode(SKILL_MD), executable: false }]
const asClient = (db: FakeSupabase) => db.client as unknown as SupabaseClient<Database>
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
        const db = fakeSupabase((table, calls) => (table === 'library_skills' && hasWrite(calls, 'update') ? { data: [] } : undefined))
        const result = await publishLibrarySkillRevision(asClient(db), { workspaceId: 7, userId: 'u1', skillId: 'skill-1', currentRevision: 4, files, tags: [] })

        expect(result).toEqual({ ok: false, error: 'Someone saved this skill meanwhile. Reload to see their version.' })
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
        const db = fakeSupabase(table => (table === 'library_skills' ? { error: { message: 'duplicate key value violates unique constraint "library_skills_workspace_name_idx"' } } : undefined))
        const result = await publishLibrarySkillRevision(asClient(db), { workspaceId: 7, userId: 'u1', skillId: null, currentRevision: 0, files, tags: [] })

        expect(result).toEqual({ ok: false, error: 'A skill with this name already exists.' })
        expect(storage.removePrivateFiles).toHaveBeenCalled()
    })

    it('refuses an invalid folder before uploading anything', async () => {
        const db = fakeSupabase()
        const result = await publishLibrarySkillRevision(asClient(db), { workspaceId: 7, userId: 'u1', skillId: null, currentRevision: 0, files: [{ path: 'notes.md', bytes: encode('n'), executable: false }], tags: [] })

        expect(result.ok).toBe(false)
        expect(storage.uploadPrivateFile).not.toHaveBeenCalled()
    })
})
