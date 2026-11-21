import { beforeEach, describe, expect, it, vi } from 'vitest'

const SKILL_A = '0b9c3c4e-7f2a-4e51-9a57-6c1d2f0e8a11'
const AGENT_A = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f'
const AGENT_B = '2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a'
const SPACE = '3e4f5a6b-7c8d-4e9f-8a1b-2c3d4e5f6a7b'

const mocks = vi.hoisted(() => {
    class AuthorizationError extends Error {}
    return {
        AuthorizationError,
        memberClient: { member: true },
        after: vi.fn(),
        requireWorkspaceContext: vi.fn(async () => ({ userId: 'u1', workspace: { id: 7 }, role: 'builder', supabase: {} })),
        requireAdminContext: vi.fn(async () => ({ userId: 'u1', workspace: { id: 7 }, role: 'admin', supabase: {} })),
        assertSpaceAccess: vi.fn(async () => ({ actor: { kind: 'user' }, access: 'manage' })),
        assertAgentAccess: vi.fn(async () => ({})),
        createCoworkerPresetFromScratch: vi.fn(async () => ({ id: 'tmp-preset' })),
        deleteCoworkerPreset: vi.fn(async () => {}),
        hireFromPreset: vi.fn(async () => ({ spaceId: 's1', agents: [{ id: 'a1', name: 'PM' }], channelId: null, failed: [], warnings: [] })),
        liveLibrarySkillIds: vi.fn(async (_s: unknown, _w: number, ids: string[]) => ids),
        linkLibrarySkills: vi.fn(async () => {}),
        libraryLinksOfAgent: vi.fn(async (): Promise<{ skillId: string; slug: string }[]> => []),
        getLibrarySkill: vi.fn(async (): Promise<{ id: string; sourceLibraryId?: string | null } | null> => ({ id: SKILL_A })),
        markLibrarySkillUnlinked: vi.fn(async () => {}),
        markLibrarySkillDeleting: vi.fn(async () => {}),
        openLibrarySkillFiles: vi.fn(async () => ({ revision: 1, tags: [], files: [] })),
        listLibrarySkillLinks: vi.fn(async (): Promise<{ state: string }[]> => []),
        publishLibrarySkillRevision: vi.fn(async () => ({ ok: true, skillId: SKILL_A, revision: 1 })),
        syncAgentLibrarySkills: vi.fn(async () => ({ synced: 1, removed: 0, pending: 0, warnings: [] })),
        syncLibrarySkill: vi.fn(async () => ({ synced: 0, removed: 0, pending: 0, warnings: [] })),
        getAgentChatTarget: vi.fn(async () => ({ conn: {}, engineAgentId: 'eng-a', contentLocked: false })),
        fetchSkillArchive: vi.fn(async () => new ArrayBuffer(4)),
        deleteSkill: vi.fn(async () => {}),
        readRegistry: vi.fn(async () => ({})),
        connectorSkillSlugs: vi.fn(() => new Set<string>()),
        readSkillArchive: vi.fn(async () => ({ files: [] })),
        zipToSkillFiles: vi.fn(() => []),
        librarySkillSource: vi.fn(async () => ({ libraryId: 'lib-1', libraryName: 'Acme skills', repo: 'acme/skills', path: 'skills/a', sha: null, url: 'https://github.com/acme/skills/tree/main/skills/a' })),
    }
})
vi.mock('next/server', () => ({ after: mocks.after }))
vi.mock('@/app/api/_auth/ownership', () => ({ requireWorkspaceContext: mocks.requireWorkspaceContext, requireAdminContext: mocks.requireAdminContext }))
vi.mock('@/app/api/_auth/access', () => ({ assertSpaceAccess: mocks.assertSpaceAccess, assertAgentAccess: mocks.assertAgentAccess }))
vi.mock('@/app/api/_services/preset.service', () => ({ createCoworkerPresetFromScratch: mocks.createCoworkerPresetFromScratch, deleteCoworkerPreset: mocks.deleteCoworkerPreset, hireFromPreset: mocks.hireFromPreset }))
vi.mock('@/app/api/_services/library-skill.service', () => ({
    liveLibrarySkillIds: mocks.liveLibrarySkillIds,
    linkLibrarySkills: mocks.linkLibrarySkills,
    libraryLinksOfAgent: mocks.libraryLinksOfAgent,
    getLibrarySkill: mocks.getLibrarySkill,
    markLibrarySkillUnlinked: mocks.markLibrarySkillUnlinked,
    markLibrarySkillDeleting: mocks.markLibrarySkillDeleting,
    openLibrarySkillFiles: mocks.openLibrarySkillFiles,
    listLibrarySkillLinks: mocks.listLibrarySkillLinks,
    publishLibrarySkillRevision: mocks.publishLibrarySkillRevision,
}))
vi.mock('@/app/api/_services/library-skill-sync.service', () => ({ syncAgentLibrarySkills: mocks.syncAgentLibrarySkills, syncLibrarySkill: mocks.syncLibrarySkill }))
vi.mock('@/app/api/_services/skill-library.service', () => ({ librarySkillSource: mocks.librarySkillSource }))
vi.mock('@/app/api/_services/chat.service', () => ({ getAgentChatTarget: mocks.getAgentChatTarget }))
vi.mock('@/lib/engine/client', () => ({ fetchSkillArchive: mocks.fetchSkillArchive, deleteSkill: mocks.deleteSkill }))
vi.mock('@/lib/services/registry', () => ({ readRegistry: mocks.readRegistry, connectorSkillSlugs: mocks.connectorSkillSlugs }))
vi.mock('@/lib/skills/archive', () => ({ readSkillArchive: mocks.readSkillArchive, zipToSkillFiles: mocks.zipToSkillFiles, toEditableFiles: (files: unknown) => files }))
vi.mock('@/supabase/server', () => ({ createClient: vi.fn(async () => mocks.memberClient) }))
vi.mock('@/supabase/serviceRole', () => ({ createServiceRoleClient: vi.fn(() => ({})) }))

const { addLibrarySkillToCoworkersAction, buildCoworkerAction, deleteLibrarySkillAction, getLibrarySkillAction, openLibrarySkillForEditAction, readCoworkerSkillAction, readZipSkillAction, removeOrphanLibrarySkillAction, saveLibrarySkillAction, syncLibrarySkillNowAction, unlinkLibrarySkillAction } = await import('./library-skill.actions')

beforeEach(() => vi.clearAllMocks())

const params = { name: 'PM', role: 'Project manager', personality: 'Calm.', skillIds: [SKILL_A], connectorSlugs: ['jira'], spaceId: SPACE, saveToStore: false }

describe('buildCoworkerAction', () => {
    it('hires from a temporary preset carrying the picked skills, then deletes it', async () => {
        const result = await buildCoworkerAction(params)
        expect(result.ok).toBe(true)
        expect(mocks.assertSpaceAccess).toHaveBeenCalledWith(SPACE, 'manage')
        expect(mocks.createCoworkerPresetFromScratch).toHaveBeenCalledWith(expect.objectContaining({ soul: 'Calm.', librarySkillIds: [SKILL_A], connectorSlugs: ['jira'] }))
        expect(mocks.deleteCoworkerPreset).toHaveBeenCalledWith(7, 'tmp-preset')
    })

    it('keeps the preset when asked to save it to the store', async () => {
        await buildCoworkerAction({ ...params, saveToStore: true })
        expect(mocks.deleteCoworkerPreset).not.toHaveBeenCalled()
    })

    it('deletes the temporary preset when the hire fails, and says why', async () => {
        mocks.hireFromPreset.mockRejectedValueOnce(new Error('No free slot'))
        const result = await buildCoworkerAction(params)
        expect(result).toEqual({ ok: false, error: 'No free slot' })
        expect(mocks.deleteCoworkerPreset).toHaveBeenCalledWith(7, 'tmp-preset')
    })

    it('refuses malformed input before creating anything', async () => {
        const result = await buildCoworkerAction({ ...params, skillIds: ['../other'] })
        expect(result.ok).toBe(false)
        expect(mocks.createCoworkerPresetFromScratch).not.toHaveBeenCalled()
    })
})

function skillForm(files: { path: string; body: string | Blob }[], fields: Record<string, string> = {}): FormData {
    const form = new FormData()
    for (const [key, value] of Object.entries(fields)) form.set(key, value)
    files.forEach((file, index) => {
        form.set(`file:${index}:path`, file.path)
        form.set(`file:${index}:body`, typeof file.body === 'string' ? new Blob([file.body]) : file.body)
    })
    return form
}

describe('saveLibrarySkillAction', () => {
    it('is refused to a member who is not an admin', async () => {
        mocks.requireAdminContext.mockRejectedValueOnce(new mocks.AuthorizationError('Only workspace admins can publish, edit or delete company skills.'))
        const result = await saveLibrarySkillAction(skillForm([{ path: 'SKILL.md', body: '---\nname: A\n---' }]))
        expect(result).toEqual({ ok: false, error: 'Only workspace admins can publish, edit or delete company skills.' })
        expect(mocks.publishLibrarySkillRevision).not.toHaveBeenCalled()
    })

    it('publishes the files of the form and pushes them after the response', async () => {
        const result = await saveLibrarySkillAction(skillForm([{ path: 'SKILL.md', body: '---\nname: A\n---' }, { path: 'run.sh', body: new Blob([new Uint8Array([1, 2])]) }], { tags: '["Ops"]' }))
        expect(result).toEqual({ ok: true, skillId: SKILL_A, revision: 1 })
        expect(mocks.publishLibrarySkillRevision).toHaveBeenCalledWith({}, expect.objectContaining({ workspaceId: 7, skillId: null, currentRevision: 0, tags: ['Ops'], files: [expect.objectContaining({ path: 'SKILL.md' }), expect.objectContaining({ path: 'run.sh', bytes: new Uint8Array([1, 2]) })] }))
        expect(mocks.after).toHaveBeenCalledOnce()
    })

    it('refuses a file over the size limit without reading it', async () => {
        const huge = new Blob([new Uint8Array(1)])
        Object.defineProperty(huge, 'size', { value: 11 * 1024 * 1024 })
        const read = vi.spyOn(huge, 'arrayBuffer')
        const result = await saveLibrarySkillAction(skillForm([{ path: 'SKILL.md', body: '---\nname: A\n---' }, { path: 'big.bin', body: huge }]))
        expect(result.ok).toBe(false)
        expect(read).not.toHaveBeenCalled()
        expect(mocks.publishLibrarySkillRevision).not.toHaveBeenCalled()
    })

    it('refuses a body sent as a string, which multipart would have rewritten to CRLF', async () => {
        const form = new FormData()
        form.set('file:0:path', 'SKILL.md')
        form.set('file:0:body', '---\nname: A\n---')
        const result = await saveLibrarySkillAction(form)
        expect(result.ok).toBe(false)
        expect(mocks.publishLibrarySkillRevision).not.toHaveBeenCalled()
    })

    it('refuses tags that are not a list of strings', async () => {
        const result = await saveLibrarySkillAction(skillForm([{ path: 'SKILL.md', body: '---\nname: A\n---' }], { tags: '{nope' }))
        expect(result.ok).toBe(false)
        expect(mocks.publishLibrarySkillRevision).not.toHaveBeenCalled()
    })
})

describe('readZipSkillAction', () => {
    it('refuses a zip over the folder limit without reading it', async () => {
        const zip = new Blob([new Uint8Array(1)])
        Object.defineProperty(zip, 'size', { value: 60 * 1024 * 1024 })
        const form = new FormData()
        form.set('zip', zip)
        const result = await readZipSkillAction(form)
        expect(result.ok).toBe(false)
        expect(mocks.zipToSkillFiles).not.toHaveBeenCalled()
    })
})

describe('readCoworkerSkillAction', () => {
    it('refuses a sealed coworker', async () => {
        mocks.getAgentChatTarget.mockResolvedValueOnce({ conn: {}, engineAgentId: 'eng-a', contentLocked: true })
        const result = await readCoworkerSkillAction({ agentId: AGENT_A, slug: 'notes' })
        expect(result.ok).toBe(false)
        expect(mocks.fetchSkillArchive).not.toHaveBeenCalled()
    })

    it('refuses a library folder and an app skill', async () => {
        expect((await readCoworkerSkillAction({ agentId: AGENT_A, slug: `lib-${SKILL_A}` })).ok).toBe(false)
        mocks.connectorSkillSlugs.mockReturnValueOnce(new Set(['jira-triage']))
        expect((await readCoworkerSkillAction({ agentId: AGENT_A, slug: 'jira-triage' })).ok).toBe(false)
        expect(mocks.fetchSkillArchive).not.toHaveBeenCalled()
    })

    it('is refused to a member who is not an admin', async () => {
        mocks.requireAdminContext.mockRejectedValueOnce(new mocks.AuthorizationError('Only workspace admins can publish, edit or delete company skills.'))
        const result = await readCoworkerSkillAction({ agentId: AGENT_A, slug: 'notes' })
        expect(result.ok).toBe(false)
        expect(mocks.getAgentChatTarget).not.toHaveBeenCalled()
    })

    it('refuses a slug that is not a skill folder name', async () => {
        expect((await readCoworkerSkillAction({ agentId: AGENT_A, slug: '..' })).ok).toBe(false)
        expect((await readCoworkerSkillAction({ agentId: AGENT_A, slug: '../x' })).ok).toBe(false)
        expect(mocks.fetchSkillArchive).not.toHaveBeenCalled()
    })

    it('reads the skill of a coworker the admin manages', async () => {
        const result = await readCoworkerSkillAction({ agentId: AGENT_A, slug: 'notes' })
        expect(result.ok).toBe(true)
        expect(mocks.requireAdminContext).toHaveBeenCalled()
        expect(mocks.getAgentChatTarget).toHaveBeenCalledWith(AGENT_A, 'manage')
        expect(mocks.readSkillArchive).toHaveBeenCalledWith(expect.any(Uint8Array), { stripTopFolder: true })
    })
})

describe('addLibrarySkillToCoworkersAction', () => {
    it('checks manage on every coworker before linking them in the workspace', async () => {
        const result = await addLibrarySkillToCoworkersAction({ skillId: SKILL_A, agentIds: [AGENT_A, AGENT_B] })
        expect(result).toEqual({ ok: true, warnings: [], pending: 0 })
        expect(mocks.assertAgentAccess).toHaveBeenCalledWith(AGENT_A, 'manage')
        expect(mocks.assertAgentAccess).toHaveBeenCalledWith(AGENT_B, 'manage')
        expect(mocks.linkLibrarySkills).toHaveBeenCalledWith({}, 7, [{ agentId: AGENT_A, skillId: SKILL_A }, { agentId: AGENT_B, skillId: SKILL_A }])
        expect(mocks.syncLibrarySkill).toHaveBeenCalledOnce()
        expect(mocks.syncLibrarySkill).toHaveBeenCalledWith(SKILL_A, { agentIds: [AGENT_A, AGENT_B] })
    })

    it('reports the coworkers whose machine did not answer', async () => {
        mocks.syncLibrarySkill.mockResolvedValueOnce({ synced: 1, removed: 0, pending: 1, warnings: [] })
        const result = await addLibrarySkillToCoworkersAction({ skillId: SKILL_A, agentIds: [AGENT_A, AGENT_B] })
        expect(result).toEqual({ ok: true, warnings: [], pending: 1 })
    })

    it('links nothing when one coworker is out of reach', async () => {
        mocks.assertAgentAccess.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('Coworker not found'))
        const result = await addLibrarySkillToCoworkersAction({ skillId: SKILL_A, agentIds: [AGENT_A, AGENT_B] })
        expect(result).toEqual({ ok: false, error: 'Coworker not found' })
        expect(mocks.linkLibrarySkills).not.toHaveBeenCalled()
    })
})

describe('removeOrphanLibrarySkillAction', () => {
    it('refuses a folder whose link is live', async () => {
        mocks.libraryLinksOfAgent.mockResolvedValueOnce([{ skillId: SKILL_A, slug: `lib-${SKILL_A}` }])
        const result = await removeOrphanLibrarySkillAction({ agentId: AGENT_A, slug: `lib-${SKILL_A}` })
        expect(result.ok).toBe(false)
        expect(mocks.deleteSkill).not.toHaveBeenCalled()
    })

    it('removes nothing when the links cannot be read', async () => {
        mocks.libraryLinksOfAgent.mockRejectedValueOnce(new Error('connection reset'))
        const result = await removeOrphanLibrarySkillAction({ agentId: AGENT_A, slug: `lib-${SKILL_A}` })
        expect(result).toEqual({ ok: false, error: 'connection reset' })
        expect(mocks.deleteSkill).not.toHaveBeenCalled()
    })

    it('removes an orphan folder of a coworker the member manages', async () => {
        const result = await removeOrphanLibrarySkillAction({ agentId: AGENT_A, slug: `lib-${SKILL_A}` })
        expect(result).toEqual({ ok: true })
        expect(mocks.getAgentChatTarget).toHaveBeenCalledWith(AGENT_A, 'manage')
        expect(mocks.deleteSkill).toHaveBeenCalledWith({}, 'eng-a', `lib-${SKILL_A}`)
    })
})

describe('unlinkLibrarySkillAction', () => {
    it('checks manage on the coworker before unlinking', async () => {
        mocks.assertAgentAccess.mockRejectedValueOnce(new Error('Only an admin or a manager of this Box can do this'))
        const refused = await unlinkLibrarySkillAction({ agentId: AGENT_A, skillId: SKILL_A })
        expect(refused.ok).toBe(false)
        expect(mocks.markLibrarySkillUnlinked).not.toHaveBeenCalled()

        expect(await unlinkLibrarySkillAction({ agentId: AGENT_A, skillId: SKILL_A })).toEqual({ ok: true })
        expect(mocks.assertAgentAccess).toHaveBeenLastCalledWith(AGENT_A, 'manage')
        expect(mocks.markLibrarySkillUnlinked).toHaveBeenCalledWith({}, AGENT_A, SKILL_A)
    })
})

describe('a skill of another workspace', () => {
    it('cannot be deleted or synced', async () => {
        mocks.getLibrarySkill.mockResolvedValue(null)
        expect(await deleteLibrarySkillAction({ skillId: SKILL_A })).toEqual({ ok: false, error: 'That skill is gone.' })
        expect(await syncLibrarySkillNowAction({ skillId: SKILL_A })).toEqual({ ok: false, error: 'That skill is gone.' })
        expect(mocks.markLibrarySkillDeleting).not.toHaveBeenCalled()
        expect(mocks.syncLibrarySkill).not.toHaveBeenCalled()
        mocks.getLibrarySkill.mockResolvedValue({ id: SKILL_A })
    })
})

describe('a skill that comes from a library', () => {
    const FROM_LIBRARY = 'This skill comes from a library. Edit it in GitHub.'

    it('cannot be edited', async () => {
        mocks.getLibrarySkill.mockResolvedValueOnce({ id: SKILL_A, sourceLibraryId: 'lib-1' })
        const result = await saveLibrarySkillAction(skillForm([{ path: 'SKILL.md', body: '---\nname: A\n---' }], { skillId: SKILL_A, currentRevision: '1' }))
        expect(result).toEqual({ ok: false, error: FROM_LIBRARY })
        expect(mocks.publishLibrarySkillRevision).not.toHaveBeenCalled()
    })

    it('cannot be saved over when the skill is gone', async () => {
        mocks.getLibrarySkill.mockResolvedValueOnce(null)
        const result = await saveLibrarySkillAction(skillForm([{ path: 'SKILL.md', body: '---\nname: A\n---' }], { skillId: SKILL_A, currentRevision: '1' }))
        expect(result).toEqual({ ok: false, error: 'That skill is gone.' })
        expect(mocks.publishLibrarySkillRevision).not.toHaveBeenCalled()
    })

    it('cannot be deleted', async () => {
        mocks.getLibrarySkill.mockResolvedValueOnce({ id: SKILL_A, sourceLibraryId: 'lib-1' })
        expect(await deleteLibrarySkillAction({ skillId: SKILL_A })).toEqual({ ok: false, error: FROM_LIBRARY })
        expect(mocks.markLibrarySkillDeleting).not.toHaveBeenCalled()
    })

    it('names its library and the folder in GitHub', async () => {
        mocks.getLibrarySkill.mockResolvedValueOnce({ id: SKILL_A, sourceLibraryId: 'lib-1' })
        const result = await getLibrarySkillAction({ skillId: SKILL_A })
        expect(result).toMatchObject({ ok: true, source: { libraryId: 'lib-1', libraryName: 'Acme skills', url: 'https://github.com/acme/skills/tree/main/skills/a' } })
        expect(mocks.librarySkillSource).toHaveBeenCalledWith(expect.anything(), 7, SKILL_A, 'lib-1')
    })

    it('has no source when it is an ordinary skill', async () => {
        const result = await getLibrarySkillAction({ skillId: SKILL_A })
        expect(result).toMatchObject({ ok: true, source: null })
        expect(mocks.librarySkillSource).not.toHaveBeenCalled()
    })
})

describe('openLibrarySkillForEditAction', () => {
    it('is refused to a member who is not an admin', async () => {
        mocks.requireAdminContext.mockRejectedValueOnce(new mocks.AuthorizationError('Only workspace admins can publish, edit or delete company skills.'))
        const result = await openLibrarySkillForEditAction({ skillId: SKILL_A })
        expect(result.ok).toBe(false)
        expect(mocks.openLibrarySkillFiles).not.toHaveBeenCalled()
    })

    it("counts the linked coworkers on the admin's own client, like the store does", async () => {
        mocks.openLibrarySkillFiles.mockResolvedValueOnce({ revision: 3, tags: [], files: [] })
        mocks.listLibrarySkillLinks.mockResolvedValueOnce([{ state: 'synced' }, { state: 'removing' }])
        const result = await openLibrarySkillForEditAction({ skillId: SKILL_A })
        expect(result).toMatchObject({ ok: true, linkedCoworkers: 1 })
        expect(mocks.listLibrarySkillLinks).toHaveBeenCalledWith(mocks.memberClient, [{ id: SKILL_A, revision: 3 }])
    })
})
