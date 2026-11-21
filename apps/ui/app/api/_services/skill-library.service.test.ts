import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createServiceRoleClient } from '@/supabase/serviceRole'
import { fakeSupabase, writeMethodOf, type FakeSupabase, type SupabaseCall } from '@/test/supabase-fake'
import { readLibraryTarball, type RepoLibrarySnapshot } from '@/lib/skill-libraries/repo-archive'
import type { GithubLibraryClient } from '@/lib/skill-libraries/github'
import { withGithub } from './github-library-access'
import { detachLibrarySkills, listLibrarySkillLinks, markLibrarySkillDeleting } from './library-skill.service'
import { CLAIM_STALE_MS, startLibrarySync } from './skill-library-sync.service'
import {
    connectLibrary,
    disconnectLibrary,
    getLibraryDetail,
    getLibrarySync,
    inspectRepository,
    librarySkillSource,
    listSkillLibraries,
    previewLibrary,
    setLibraryAutoSync,
    syncLibraryNow,
} from './skill-library.service'

vi.mock('@/supabase/serviceRole', () => ({ createServiceRoleClient: vi.fn() }))
vi.mock('./github-library-access', () => ({ withGithub: vi.fn(), listGithubAccounts: vi.fn() }))
vi.mock('@/lib/skill-libraries/repo-archive', () => ({ readLibraryTarball: vi.fn() }))
vi.mock('./library-skill.service', () => ({ markLibrarySkillDeleting: vi.fn(), detachLibrarySkills: vi.fn(), listLibrarySkillLinks: vi.fn() }))
vi.mock('./library-skill-sync.service', () => ({ syncLibrarySkill: vi.fn() }))
vi.mock('./skill-library-sync.service', async importActual => {
    const actual = await importActual<typeof import('./skill-library-sync.service')>()
    return { CLAIM_STALE_MS: actual.CLAIM_STALE_MS, ABANDONED_SYNC_ERROR: actual.ABANDONED_SYNC_ERROR, isClaimFresh: actual.isClaimFresh, effectiveSyncOutcome: actual.effectiveSyncOutcome, startLibrarySync: vi.fn() }
})

const encode = (value: string) => new TextEncoder().encode(value)
const skillMd = (name: string) => [{ path: 'SKILL.md', bytes: encode(`---\nname: "${name}"\ndescription: "About ${name}"\n---\n\nbody\n`), executable: false }]
const MANIFEST = 'format: 1\nname: Acme skills\ndescription: The team library\n'
const SHA = 'a'.repeat(40)
const WORKSPACE = 7

type Row = Record<string, unknown>

let libraryRow: Row | null
let storeSkills: Row[]
let adoptable: Row[]
let syncRow: Row | null
let historyRows: Row[]
let connectionRow: Row | null
let insertError: { code: string; message: string } | null
let db: FakeSupabase
let github: Record<string, ReturnType<typeof vi.fn>>

const filterValue = (calls: readonly SupabaseCall[], method: string, column: string) => calls.find(call => call.method === method && call.args[0] === column)?.args[1]
const isSingle = (calls: readonly SupabaseCall[]) => calls.some(call => call.method === 'maybeSingle' || call.method === 'single')
const snapshotWith = (overrides: Partial<RepoLibrarySnapshot> = {}): RepoLibrarySnapshot => ({ manifestText: MANIFEST, skills: [{ path: 'skills/weekly-status', files: skillMd('Weekly status') }], problems: [], coworkers: 2, teams: 1, ...overrides })

beforeEach(() => {
    vi.clearAllMocks()
    libraryRow = {
        id: 'lib-1',
        workspace_id: WORKSPACE,
        name: 'Acme skills',
        description: 'The team library',
        repo_owner: 'acme',
        repo_name: 'skills',
        branch: 'main',
        synced_sha: SHA,
        synced_at: '2026-11-21T10:00:00Z',
        status: 'ok',
        status_detail: null,
        syncing_since: null,
        connection_id: 'conn-1',
        auto_sync: true,
    }
    storeSkills = []
    adoptable = []
    syncRow = null
    historyRows = []
    connectionRow = { id: 'conn-1', label: 'Company GitHub' }
    insertError = null
    db = fakeSupabase((table, calls) => {
        const write = writeMethodOf(calls)
        if (table === 'skill_libraries') {
            if (write === 'insert') return insertError ? { data: null, error: insertError } : { data: { id: 'lib-new' } }
            if (write) return undefined
            return isSingle(calls) ? { data: libraryRow } : { data: libraryRow ? [libraryRow] : [] }
        }
        if (table === 'skill_library_syncs' && !write) return isSingle(calls) ? { data: syncRow } : { data: historyRows }
        if (table === 'global_app_connections') return { data: connectionRow }
        if (table === 'library_skills' && !write) {
            if (filterValue(calls, 'is', 'source_library_id') !== undefined && filterValue(calls, 'in', 'id')) return { data: adoptable }
            return { data: storeSkills }
        }
        return undefined
    })
    vi.mocked(createServiceRoleClient).mockReturnValue(db.client)
    github = {
        getRepository: vi.fn(async () => ({ owner: 'acme', name: 'skills', private: true, defaultBranch: 'trunk', pushedAt: null })),
        listBranches: vi.fn(async () => ['trunk', 'dev']),
        readFile: vi.fn(async () => MANIFEST),
        resolveCommit: vi.fn(async () => ({ sha: SHA, message: 'Add weekly status' })),
        downloadTarball: vi.fn(async () => encode('tarball')),
        getLogin: vi.fn(async () => 'octocat'),
        listRepositories: vi.fn(async () => []),
    }
    vi.mocked(withGithub).mockImplementation(async (_workspaceId, _connectionId, work) => work(github as unknown as GithubLibraryClient))
    vi.mocked(readLibraryTarball).mockResolvedValue(snapshotWith())
    vi.mocked(startLibrarySync).mockResolvedValue({ syncId: 'sync-1', started: true })
    vi.mocked(listLibrarySkillLinks).mockResolvedValue([])
})

describe('listSkillLibraries', () => {
    it('counts each library skills and reads a fresh claim as syncing', async () => {
        libraryRow!.syncing_since = new Date().toISOString()
        storeSkills = [{ source_library_id: 'lib-1' }, { source_library_id: 'lib-1' }, { source_library_id: 'lib-2' }]

        const [card] = await listSkillLibraries(db.client, WORKSPACE)

        expect(card).toMatchObject({ id: 'lib-1', repo: 'acme/skills', skillCount: 2, status: { state: 'syncing' } })
        expect(filterValue(db.chainsOn('skill_libraries')[0], 'eq', 'workspace_id')).toBe(WORKSPACE)
    })

    it('reads a stale claim and an error status as the error', async () => {
        libraryRow!.syncing_since = new Date(Date.now() - CLAIM_STALE_MS - 1000).toISOString()
        libraryRow!.status = 'error'
        libraryRow!.status_detail = { code: 'branch_missing', message: 'The branch "main" is gone.' }

        const [card] = await listSkillLibraries(db.client, WORKSPACE)

        expect(card.status).toEqual({ state: 'error', code: 'branch_missing', message: 'The branch "main" is gone.' })
    })
})

describe('inspectRepository', () => {
    it('reads the manifest on the default branch when none is given', async () => {
        const check = await inspectRepository(WORKSPACE, 'conn-1', 'acme', 'skills')

        expect(check).toEqual({ branches: ['trunk', 'dev'], branch: 'trunk', library: { name: 'Acme skills' }, problem: null })
        expect(github.readFile).toHaveBeenCalledWith('acme', 'skills', 'rerun-library.yaml', 'trunk')
    })

    it('reads the branch it is given', async () => {
        await inspectRepository(WORKSPACE, 'conn-1', 'acme', 'skills', 'dev')

        expect(github.readFile).toHaveBeenCalledWith('acme', 'skills', 'rerun-library.yaml', 'dev')
    })

    it('says why a repository without the file is not a library', async () => {
        github.readFile.mockResolvedValue(null)

        const check = await inspectRepository(WORKSPACE, 'conn-1', 'acme', 'skills')

        expect(check.library).toBeNull()
        expect(check.problem).toContain('No rerun-library.yaml')
    })

    it('says why a library of another format is not readable', async () => {
        github.readFile.mockResolvedValue('format: 2\nname: Future\n')

        const check = await inspectRepository(WORKSPACE, 'conn-1', 'acme', 'skills')

        expect(check.library).toBeNull()
        expect(check.problem).toContain('format 2')
    })
})

describe('previewLibrary', () => {
    it('offers Replace for a store skill of the same name and refuses one from another library', async () => {
        vi.mocked(readLibraryTarball).mockResolvedValue(
            snapshotWith({
                skills: [
                    { path: 'skills/weekly-status', files: skillMd('Weekly status') },
                    { path: 'skills/release-notes', files: skillMd('Release notes') },
                    { path: 'skills/fresh', files: skillMd('Fresh') },
                ],
                problems: [{ path: 'skills/broken', reason: 'No SKILL.md in this folder' }],
            })
        )
        storeSkills = [
            { id: 'skill-store', name: '  weekly STATUS ', source_library_id: null },
            { id: 'skill-other', name: 'Release notes', source_library_id: 'lib-other' },
        ]

        const preview = await previewLibrary(WORKSPACE, 'conn-1', 'acme', 'skills', 'main')

        expect(preview).toMatchObject({ sha: SHA, message: 'Add weekly status', name: 'Acme skills', description: 'The team library', coworkers: 2, teams: 1 })
        const byPath = Object.fromEntries(preview.skills.map(skill => [skill.path, skill]))
        expect(byPath['skills/weekly-status']).toMatchObject({ name: 'Weekly status', description: 'About Weekly status', clash: { skillId: 'skill-store', name: '  weekly STATUS ' }, problem: null })
        expect(byPath['skills/release-notes']).toMatchObject({ clash: null, problem: 'A skill with this name comes from another library' })
        expect(byPath['skills/fresh']).toMatchObject({ clash: null, problem: null })
        expect(byPath['skills/broken']).toMatchObject({ name: 'broken', problem: 'No SKILL.md in this folder' })
        expect(github.downloadTarball).toHaveBeenCalledWith('acme', 'skills', SHA)
        const read = db.chainsOn('library_skills')[0]
        expect(filterValue(read, 'eq', 'workspace_id')).toBe(WORKSPACE)
        expect(filterValue(read, 'is', 'deleting_at')).toBeNull()
    })

    it('flags a later folder whose skill name another folder already uses', async () => {
        vi.mocked(readLibraryTarball).mockResolvedValue(
            snapshotWith({
                skills: [
                    { path: 'skills/a-status', files: skillMd('Weekly status') },
                    { path: 'skills/b-status', files: skillMd(' weekly STATUS') },
                ],
            })
        )

        const preview = await previewLibrary(WORKSPACE, 'conn-1', 'acme', 'skills', 'main')

        expect(preview.skills).toEqual([
            expect.objectContaining({ path: 'skills/a-status', problem: null }),
            expect.objectContaining({ path: 'skills/b-status', problem: 'Another folder in this library uses the same name' }),
        ])
    })

    it('refuses a repository that is not a valid library', async () => {
        vi.mocked(readLibraryTarball).mockResolvedValue(snapshotWith({ manifestText: null }))

        await expect(previewLibrary(WORKSPACE, 'conn-1', 'acme', 'skills', 'main')).rejects.toMatchObject({ code: 'invalid_library' })
    })
})

const connectInput = (overrides: Partial<Parameters<typeof connectLibrary>[2]> = {}) => ({
    connectionId: 'conn-1',
    owner: 'acme',
    repo: 'skills',
    branch: 'main',
    sha: SHA,
    adoptions: {},
    skippedPaths: ['skills/old'],
    autoSync: true,
    ...overrides,
})

describe('connectLibrary', () => {
    it('inserts the library pinned to the reviewed commit and starts its first sync', async () => {
        adoptable = [{ id: 'skill-store' }]

        const result = await connectLibrary(WORKSPACE, 'user-1', connectInput({ adoptions: { 'skills/weekly-status': 'skill-store' } }))

        expect(result).toEqual({ libraryId: 'lib-new', syncId: 'sync-1' })
        expect(withGithub).toHaveBeenCalledWith(WORKSPACE, 'conn-1', expect.any(Function))
        expect(github.resolveCommit).toHaveBeenCalledWith('acme', 'skills', SHA)
        expect(github.readFile).toHaveBeenCalledWith('acme', 'skills', 'rerun-library.yaml', SHA)
        const [insert] = db.writes('skill_libraries')
        expect(insert.payload).toEqual(
            expect.objectContaining({
                workspace_id: WORKSPACE,
                connection_id: 'conn-1',
                repo_owner: 'acme',
                repo_name: 'skills',
                branch: 'main',
                name: 'Acme skills',
                description: 'The team library',
                auto_sync: true,
                pending_sha: SHA,
                pending_adoptions: { 'skills/weekly-status': 'skill-store' },
                skipped_paths: ['skills/old'],
                created_by: 'user-1',
            })
        )
        expect(startLibrarySync).toHaveBeenCalledWith('lib-new', 'connect')
        const adoptionRead = db.chainsOn('library_skills')[0]
        expect(filterValue(adoptionRead, 'eq', 'workspace_id')).toBe(WORKSPACE)
        expect(filterValue(adoptionRead, 'is', 'source_library_id')).toBeNull()
        expect(filterValue(adoptionRead, 'is', 'deleting_at')).toBeNull()
    })

    it('refuses an adoption whose skill is not an ordinary skill of this workspace', async () => {
        adoptable = []

        await expect(connectLibrary(WORKSPACE, 'user-1', connectInput({ adoptions: { 'skills/weekly-status': 'skill-elsewhere' } }))).rejects.toThrow(/no longer available/)
        expect(db.writes('skill_libraries')).toEqual([])
        expect(startLibrarySync).not.toHaveBeenCalled()
    })

    it('refuses two folders replacing the same skill', async () => {
        adoptable = [{ id: 'skill-store' }]

        await expect(connectLibrary(WORKSPACE, 'user-1', connectInput({ adoptions: { 'skills/a': 'skill-store', 'skills/b': 'skill-store' } }))).rejects.toThrow(/no longer available/)
    })

    it('refuses a commit whose manifest is not a valid library', async () => {
        github.readFile.mockResolvedValue(null)

        await expect(connectLibrary(WORKSPACE, 'user-1', connectInput())).rejects.toMatchObject({ code: 'invalid_library' })
        expect(db.writes('skill_libraries')).toEqual([])
    })

    it('says a repository is already connected on the unique index', async () => {
        insertError = { code: '23505', message: 'duplicate key value violates unique constraint "skill_libraries_workspace_repo_idx"' }

        await expect(connectLibrary(WORKSPACE, 'user-1', connectInput())).rejects.toThrow('This repository is already connected.')
        expect(startLibrarySync).not.toHaveBeenCalled()
    })
})

describe('connectLibrary when the first sync cannot start', () => {
    it('keeps the library and returns no sync', async () => {
        vi.mocked(startLibrarySync).mockRejectedValue(new Error('database down'))
        vi.spyOn(console, 'warn').mockImplementation(() => {})

        await expect(connectLibrary(WORKSPACE, 'user-1', connectInput())).resolves.toEqual({ libraryId: 'lib-new', syncId: null })
    })
})

describe('syncLibraryNow', () => {
    it('starts a manual sync', async () => {
        await expect(syncLibraryNow(WORKSPACE, 'lib-1')).resolves.toEqual({ syncId: 'sync-1' })
        expect(startLibrarySync).toHaveBeenCalledWith('lib-1', 'manual')
    })

    it('returns the running sync when the claim is held', async () => {
        vi.mocked(startLibrarySync).mockResolvedValue({ syncId: 'sync-running', started: false })

        await expect(syncLibraryNow(WORKSPACE, 'lib-1')).resolves.toEqual({ syncId: 'sync-running' })
    })
})

describe('getLibrarySync', () => {
    it('reads a run nobody closed for longer than the claim as failed', async () => {
        syncRow = { id: 'sync-1', library_id: 'lib-1', trigger: 'connect', stage: 'publishing', outcome: null, sha: null, commit_message: null, summary: null, error: null, started_at: new Date(Date.now() - CLAIM_STALE_MS - 1000).toISOString(), finished_at: null }

        const view = await getLibrarySync(db.client, WORKSPACE, 'sync-1')

        expect(view).toMatchObject({ id: 'sync-1', outcome: 'failed', stage: 'done', error: { code: 'unavailable', message: expect.stringContaining('stopped before it finished') } })
        const libraryRead = db.chainsOn('skill_libraries')[0]
        expect(filterValue(libraryRead, 'eq', 'id')).toBe('lib-1')
        expect(filterValue(libraryRead, 'eq', 'workspace_id')).toBe(WORKSPACE)
    })

    it('refuses a sync of a library outside the workspace', async () => {
        syncRow = { id: 'sync-1', library_id: 'lib-1', trigger: 'connect', stage: 'queued', outcome: null, started_at: new Date().toISOString() }
        libraryRow = null

        await expect(getLibrarySync(db.client, WORKSPACE, 'sync-1')).rejects.toThrow('That sync is gone.')
    })
})

describe('getLibraryDetail', () => {
    it('lists the skills with their users, the account and the history', async () => {
        storeSkills = [{ id: 'skill-1', name: 'Weekly status', source_path: 'skills/weekly-status', revision: 3 }]
        historyRows = [{ id: 'sync-1', library_id: 'lib-1', trigger: 'schedule', stage: 'done', outcome: 'unchanged', sha: SHA, commit_message: 'x', summary: null, error: null, started_at: new Date().toISOString(), finished_at: new Date().toISOString() }]
        const memberClient = fakeSupabase().client
        vi.mocked(listLibrarySkillLinks).mockResolvedValue([
            { skillId: 'skill-1', agentId: 'a1', agentName: 'A', spaceId: 's', syncedRevision: 3, state: 'synced', error: null },
            { skillId: 'skill-1', agentId: 'a2', agentName: 'B', spaceId: 's', syncedRevision: 3, state: 'removing', error: null },
        ])

        const detail = await getLibraryDetail(db.client, memberClient, WORKSPACE, 'lib-1')

        expect(detail).toMatchObject({ id: 'lib-1', connection: { id: 'conn-1', label: 'Company GitHub' }, autoSync: true, skillCount: 1, skills: [{ id: 'skill-1', name: 'Weekly status', path: 'skills/weekly-status', usedBy: 1, pending: 1 }], history: [{ id: 'sync-1', outcome: 'unchanged' }] })
        expect(listLibrarySkillLinks).toHaveBeenCalledWith(memberClient, [{ id: 'skill-1', revision: 3 }])
        expect(filterValue(db.chainsOn('global_app_connections')[0], 'eq', 'workspace_id')).toBe(WORKSPACE)
    })

    it('counts the links of each skill that are not synced yet', async () => {
        storeSkills = [
            { id: 'skill-1', name: 'Weekly status', source_path: 'skills/weekly-status', revision: 3 },
            { id: 'skill-2', name: 'Release notes', source_path: 'skills/release-notes', revision: 1 },
        ]
        historyRows = []
        vi.mocked(listLibrarySkillLinks).mockResolvedValue([
            { skillId: 'skill-1', agentId: 'a1', agentName: 'A', spaceId: 's', syncedRevision: 2, state: 'behind', error: null },
            { skillId: 'skill-1', agentId: 'a2', agentName: 'B', spaceId: 's', syncedRevision: 0, state: 'failed', error: null },
            { skillId: 'skill-2', agentId: 'a1', agentName: 'A', spaceId: 's', syncedRevision: 1, state: 'synced', error: null },
        ])

        const detail = await getLibraryDetail(db.client, fakeSupabase().client, WORKSPACE, 'lib-1')

        expect(detail.skills.map(skill => [skill.id, skill.usedBy, skill.pending])).toEqual([
            ['skill-1', 2, 2],
            ['skill-2', 1, 0],
        ])
    })
})

describe('disconnectLibrary', () => {
    beforeEach(() => {
        storeSkills = [{ id: 'skill-1' }, { id: 'skill-2' }]
    })

    it('keeps the skills as ordinary skills, then deletes the library', async () => {
        await expect(disconnectLibrary(WORKSPACE, 'lib-1', 'keep')).resolves.toEqual({ removedSkillIds: [] })

        expect(detachLibrarySkills).toHaveBeenCalledWith(db.client, ['skill-1', 'skill-2'])
        expect(markLibrarySkillDeleting).not.toHaveBeenCalled()
        const [remove] = db.writes('skill_libraries')
        expect(remove.method).toBe('delete')
        expect(remove.filters).toEqual(expect.arrayContaining([expect.objectContaining({ args: ['id', 'lib-1'] }), expect.objectContaining({ args: ['workspace_id', WORKSPACE] })]))
    })

    it('refuses while a sync holds the claim', async () => {
        libraryRow!.syncing_since = new Date().toISOString()

        await expect(disconnectLibrary(WORKSPACE, 'lib-1', 'remove')).rejects.toThrow('A sync is running. Try again in a moment.')
        expect(markLibrarySkillDeleting).not.toHaveBeenCalled()
        expect(detachLibrarySkills).not.toHaveBeenCalled()
        expect(db.writes('skill_libraries')).toEqual([])
    })

    it('goes ahead over a stale claim', async () => {
        libraryRow!.syncing_since = new Date(Date.now() - CLAIM_STALE_MS - 1000).toISOString()

        await expect(disconnectLibrary(WORKSPACE, 'lib-1', 'keep')).resolves.toEqual({ removedSkillIds: [] })
    })

    it('marks every skill deleting and returns them to push', async () => {
        await expect(disconnectLibrary(WORKSPACE, 'lib-1', 'remove')).resolves.toEqual({ removedSkillIds: ['skill-1', 'skill-2'] })

        expect(markLibrarySkillDeleting).toHaveBeenCalledWith(db.client, WORKSPACE, 'skill-1')
        expect(markLibrarySkillDeleting).toHaveBeenCalledWith(db.client, WORKSPACE, 'skill-2')
        expect(detachLibrarySkills).not.toHaveBeenCalled()
        expect(db.writes('skill_libraries')[0].method).toBe('delete')
    })
})

describe('a library outside the workspace', () => {
    beforeEach(() => {
        libraryRow = null
    })

    it.each([
        ['getLibraryDetail', () => getLibraryDetail(db.client, fakeSupabase().client, WORKSPACE, 'lib-1')],
        ['syncLibraryNow', () => syncLibraryNow(WORKSPACE, 'lib-1')],
        ['setLibraryAutoSync', () => setLibraryAutoSync(WORKSPACE, 'lib-1', false)],
        ['disconnectLibrary', () => disconnectLibrary(WORKSPACE, 'lib-1', 'keep')],
    ])('%s says the library is gone', async (_name, call) => {
        await expect(call()).rejects.toThrow('That library is gone.')
        const read = db.chainsOn('skill_libraries')[0]
        expect(filterValue(read, 'eq', 'id')).toBe('lib-1')
        expect(filterValue(read, 'eq', 'workspace_id')).toBe(WORKSPACE)
        expect(db.writes('skill_libraries')).toEqual([])
        expect(startLibrarySync).not.toHaveBeenCalled()
    })
})

describe('setLibraryAutoSync', () => {
    it('writes the toggle scoped to the workspace', async () => {
        await setLibraryAutoSync(WORKSPACE, 'lib-1', false)

        const [update] = db.writes('skill_libraries')
        expect(update.payload).toMatchObject({ auto_sync: false })
        expect(update.filters).toEqual(expect.arrayContaining([expect.objectContaining({ args: ['workspace_id', WORKSPACE] })]))
    })
})

describe('librarySkillSource', () => {
    it('links the folder at the synced commit', async () => {
        storeSkills = [{ source_path: 'skills/weekly-status', source_sha: SHA }]
        db = fakeSupabase((table, calls) => {
            if (table === 'library_skills') return { data: { source_path: 'skills/weekly-status', source_sha: SHA } }
            if (table === 'skill_libraries') return { data: filterValue(calls, 'eq', 'workspace_id') === WORKSPACE ? libraryRow : null }
            return undefined
        })

        await expect(librarySkillSource(db.client, WORKSPACE, 'skill-1', 'lib-1')).resolves.toEqual({
            libraryId: 'lib-1',
            libraryName: 'Acme skills',
            repo: 'acme/skills',
            path: 'skills/weekly-status',
            sha: SHA,
            url: `https://github.com/acme/skills/tree/${SHA}/skills/weekly-status`,
        })
    })
})
