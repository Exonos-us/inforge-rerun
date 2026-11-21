import { beforeEach, describe, expect, it, vi } from 'vitest'

const CONNECTION = '0b9c3c4e-7f2a-4e51-9a57-6c1d2f0e8a11'
const LIBRARY = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f'
const SKILL = '2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a'
const ADMINS_ONLY = 'Only workspace admins can connect or change skill libraries.'
const BAD_INPUT = 'The request could not be read. Reload and try again.'

const mocks = vi.hoisted(() => {
    const ADMINS_ONLY = 'Only workspace admins can connect or change skill libraries.'
    return {
        memberClient: { member: true },
        after: vi.fn(),
        isAdmin: true,
        requireWorkspaceContext: vi.fn(async () => ({ userId: 'u1', workspace: { id: 7 }, role: 'builder', supabase: { service: true } })),
        requireAdminContext: vi.fn(async (message?: string): Promise<{ userId: string; workspace: { id: number }; role: string; supabase: object }> => {
            if (!mocks.isAdmin) throw new Error(message ?? ADMINS_ONLY)
            return { userId: 'u1', workspace: { id: 7 }, role: 'admin', supabase: { service: true } }
        }),
        connectLibrary: vi.fn(async () => ({ libraryId: 'lib-new', syncId: 'sync-1' })),
        disconnectLibrary: vi.fn(async (): Promise<{ removedSkillIds: string[] }> => ({ removedSkillIds: [] })),
        getLibraryDetail: vi.fn(async () => ({ id: 'lib-1' })),
        getLibrarySync: vi.fn(async () => ({ id: 'sync-1' })),
        inspectRepository: vi.fn(async () => ({ branches: ['main'], branch: 'main', library: { name: 'Acme' }, problem: null })),
        listRepositories: vi.fn(async () => ({ login: 'octocat', repositories: [] })),
        listSkillLibraries: vi.fn(async () => []),
        previewLibrary: vi.fn(async () => ({ sha: 'x' })),
        setLibraryAutoSync: vi.fn(async () => {}),
        syncLibraryNow: vi.fn(async () => ({ syncId: 'sync-2' })),
        listGithubAccounts: vi.fn(async () => []),
        syncLibrarySkill: vi.fn(async () => ({ synced: 0, removed: 1, pending: 0, warnings: [] })),
    }
})
vi.mock('next/server', () => ({ after: mocks.after }))
vi.mock('@/app/api/_auth/ownership', () => ({ requireWorkspaceContext: mocks.requireWorkspaceContext, requireAdminContext: mocks.requireAdminContext }))
vi.mock('@/app/api/_services/skill-library.service', () => ({
    connectLibrary: mocks.connectLibrary,
    disconnectLibrary: mocks.disconnectLibrary,
    getLibraryDetail: mocks.getLibraryDetail,
    getLibrarySync: mocks.getLibrarySync,
    inspectRepository: mocks.inspectRepository,
    listRepositories: mocks.listRepositories,
    listSkillLibraries: mocks.listSkillLibraries,
    previewLibrary: mocks.previewLibrary,
    setLibraryAutoSync: mocks.setLibraryAutoSync,
    syncLibraryNow: mocks.syncLibraryNow,
}))
vi.mock('@/app/api/_services/github-library-access', () => ({ listGithubAccounts: mocks.listGithubAccounts }))
vi.mock('@/app/api/_services/library-skill-sync.service', () => ({ syncLibrarySkill: mocks.syncLibrarySkill }))
vi.mock('@/supabase/server', () => ({ createClient: vi.fn(async () => mocks.memberClient) }))

const { connectSkillLibraryAction, disconnectSkillLibraryAction, getLibrarySyncAction, getSkillLibraryAction, inspectGithubRepositoryAction, listSkillLibrariesAction, previewSkillLibraryAction, syncSkillLibraryNowAction } = await import('./skill-library.actions')

const connectParams = {
    connectionId: CONNECTION,
    owner: 'acme',
    repo: 'skills',
    branch: 'main',
    sha: 'a'.repeat(40),
    adoptions: { 'skills/weekly-status': SKILL },
    skippedPaths: ['skills/old'],
    autoSync: true,
}

beforeEach(() => {
    vi.clearAllMocks()
    mocks.isAdmin = true
})

describe('connectSkillLibraryAction', () => {
    it('is refused to a member who is not an admin', async () => {
        mocks.isAdmin = false

        expect(await connectSkillLibraryAction(connectParams)).toEqual({ ok: false, error: ADMINS_ONLY })
        expect(mocks.connectLibrary).not.toHaveBeenCalled()
    })

    it('connects with the session workspace and user', async () => {
        expect(await connectSkillLibraryAction(connectParams)).toEqual({ ok: true, libraryId: 'lib-new', syncId: 'sync-1' })
        expect(mocks.connectLibrary).toHaveBeenCalledWith(7, 'u1', connectParams)
    })

    it.each([
        ['a short sha', { sha: 'abc' }],
        ['an owner with a slash', { owner: 'acme/evil' }],
        ['a path outside skills/', { adoptions: { '../etc': SKILL } }],
        ['an adoption that is not a skill id', { adoptions: { 'skills/a': 'nope' } }],
        ['a skipped path outside skills/', { skippedPaths: ['docs/readme'] }],
    ])('refuses %s without calling the service', async (_case, overrides) => {
        expect(await connectSkillLibraryAction({ ...connectParams, ...overrides })).toEqual({ ok: false, error: BAD_INPUT })
        expect(mocks.connectLibrary).not.toHaveBeenCalled()
    })

    it('passes the service message through', async () => {
        mocks.connectLibrary.mockRejectedValueOnce(new Error('This repository is already connected.'))

        expect(await connectSkillLibraryAction(connectParams)).toEqual({ ok: false, error: 'This repository is already connected.' })
    })
})

describe('inspectGithubRepositoryAction', () => {
    it('refuses a repository name that is not one', async () => {
        expect(await inspectGithubRepositoryAction({ connectionId: CONNECTION, owner: 'acme', repo: 'a b' })).toEqual({ ok: false, error: BAD_INPUT })
        expect(mocks.inspectRepository).not.toHaveBeenCalled()
    })
})

describe('branch names', () => {
    it.each(['../../../../user', 'main/../x', 'a//b', '/main', 'main/', 'main.', 'a@{1}', 'a b', ''])('refuses %j everywhere a branch is accepted', async branch => {
        expect(await connectSkillLibraryAction({ ...connectParams, branch })).toEqual({ ok: false, error: BAD_INPUT })
        expect(await previewSkillLibraryAction({ connectionId: CONNECTION, owner: 'acme', repo: 'skills', branch })).toEqual({ ok: false, error: BAD_INPUT })
        expect(await inspectGithubRepositoryAction({ connectionId: CONNECTION, owner: 'acme', repo: 'skills', branch })).toEqual({ ok: false, error: BAD_INPUT })
        expect(mocks.connectLibrary).not.toHaveBeenCalled()
        expect(mocks.previewLibrary).not.toHaveBeenCalled()
        expect(mocks.inspectRepository).not.toHaveBeenCalled()
    })

    it.each(['main', 'feature/x', 'release-1.2', 'user_name/fix.v2'])('accepts %j', async branch => {
        expect(await previewSkillLibraryAction({ connectionId: CONNECTION, owner: 'acme', repo: 'skills', branch })).toMatchObject({ ok: true })
    })
})

describe('disconnectSkillLibraryAction', () => {
    it('pushes each removed skill after the response', async () => {
        mocks.disconnectLibrary.mockResolvedValueOnce({ removedSkillIds: ['s1', 's2'] })

        expect(await disconnectSkillLibraryAction({ libraryId: LIBRARY, skills: 'remove' })).toEqual({ ok: true, removed: 2 })
        expect(mocks.disconnectLibrary).toHaveBeenCalledWith(7, LIBRARY, 'remove')
        expect(mocks.syncLibrarySkill).not.toHaveBeenCalled()
        expect(mocks.after).toHaveBeenCalledTimes(1)

        await (mocks.after.mock.calls[0][0] as () => Promise<void>)()
        expect(mocks.syncLibrarySkill).toHaveBeenCalledWith('s1')
        expect(mocks.syncLibrarySkill).toHaveBeenCalledWith('s2')
    })

    it('schedules nothing when the skills are kept', async () => {
        expect(await disconnectSkillLibraryAction({ libraryId: LIBRARY, skills: 'keep' })).toEqual({ ok: true, removed: 0 })
        expect(mocks.after).not.toHaveBeenCalled()
    })

    it('refuses an unknown choice', async () => {
        expect(await disconnectSkillLibraryAction({ libraryId: LIBRARY, skills: 'burn' as 'keep' })).toEqual({ ok: false, error: BAD_INPUT })
        expect(mocks.disconnectLibrary).not.toHaveBeenCalled()
    })

    it('is refused to a member who is not an admin', async () => {
        mocks.isAdmin = false

        expect(await disconnectSkillLibraryAction({ libraryId: LIBRARY, skills: 'keep' })).toEqual({ ok: false, error: ADMINS_ONLY })
    })
})

describe('syncSkillLibraryNowAction', () => {
    it('is refused to a member who is not an admin', async () => {
        mocks.isAdmin = false

        expect(await syncSkillLibraryNowAction({ libraryId: LIBRARY })).toEqual({ ok: false, error: ADMINS_ONLY })
        expect(mocks.syncLibraryNow).not.toHaveBeenCalled()
    })
})

describe('member reads', () => {
    it('lists libraries for a member and says they are not an admin', async () => {
        expect(await listSkillLibrariesAction()).toEqual({ ok: true, libraries: [], isAdmin: false })
    })

    it('reads a library page with the member client for usage counts', async () => {
        expect(await getSkillLibraryAction({ libraryId: LIBRARY })).toEqual({ ok: true, library: { id: 'lib-1' }, isAdmin: false })
        expect(mocks.getLibraryDetail).toHaveBeenCalledWith({ service: true }, mocks.memberClient, 7, LIBRARY)
    })

    it('reads a sync scoped to the session workspace', async () => {
        expect(await getLibrarySyncAction({ syncId: 'not-a-uuid' })).toEqual({ ok: false, error: BAD_INPUT })
        expect(await getLibrarySyncAction({ syncId: LIBRARY })).toEqual({ ok: true, sync: { id: 'sync-1' } })
        expect(mocks.getLibrarySync).toHaveBeenCalledWith({ service: true }, 7, LIBRARY)
    })
})
