import { beforeEach, describe, expect, it, vi } from 'vitest'
import { triggerTask } from '@rerun/cloud/tasks'
import { createServiceRoleClient } from '@/supabase/serviceRole'
import { fakeSupabase, writeMethodOf, type FakeSupabase, type SupabaseCall } from '@/test/supabase-fake'
import { LibraryError } from '@/lib/skill-libraries/errors'
import { readLibraryTarball, type RepoLibrarySnapshot } from '@/lib/skill-libraries/repo-archive'
import type { GithubLibraryClient } from '@/lib/skill-libraries/github'
import { withGithub } from './github-library-access'
import { detachLibrarySkills, publishLibrarySkillRevision, touchLibrarySkillSource } from './library-skill.service'
import { syncLibrarySkill } from './library-skill-sync.service'
import { claimLibrarySync, CLAIM_STALE_MS, effectiveSyncOutcome, runLibrarySync, startLibrarySync, syncDueLibraries } from './skill-library-sync.service'

vi.mock('@rerun/cloud/tasks', async importOriginal => ({ ...(await importOriginal<object>()), triggerTask: vi.fn() }))
vi.mock('@/supabase/serviceRole', () => ({ createServiceRoleClient: vi.fn() }))
vi.mock('./github-library-access', () => ({ withGithub: vi.fn() }))
vi.mock('@/lib/skill-libraries/repo-archive', () => ({ readLibraryTarball: vi.fn() }))
vi.mock('./library-skill.service', () => ({ publishLibrarySkillRevision: vi.fn(), touchLibrarySkillSource: vi.fn(), detachLibrarySkills: vi.fn() }))
vi.mock('./library-skill-sync.service', () => ({ syncLibrarySkill: vi.fn() }))

const encode = (value: string) => new TextEncoder().encode(value)
const SKILL_MD = '---\nname: "Weekly status"\ndescription: "The house format"\n---\n\nbody\n'
const skillFiles = [{ path: 'SKILL.md', bytes: encode(SKILL_MD), executable: false }]
const MANIFEST = 'format: 1\nname: Acme skills\ndescription: The team library\n'

type LibraryRow = {
    id: string
    workspace_id: number
    connection_id: string | null
    repo_owner: string
    repo_name: string
    branch: string
    synced_sha: string | null
    pending_sha: string | null
    pending_adoptions: Record<string, string> | null
    skipped_paths: string[]
    created_by: string | null
    syncing_run_id: string | null
    auto_sync?: boolean
}

let library: LibraryRow
let libraries: LibraryRow[]
let claimRows: { id: string }[]
let syncTrigger: string
let existingSkills: { id: string; name: string; source_path: string; source_hash: string | null; revision: number; tags: string[] }[]
let adoptionTarget: { id: string; revision: number; tags: string[] } | null
let historyBeyondKept: { id: string }[]
let syncInsertError: { message: string } | null
let failingClaimOf: string | null
let db: FakeSupabase
let github: { resolveCommit: ReturnType<typeof vi.fn>; downloadTarball: ReturnType<typeof vi.fn> }

const filterValue = (calls: readonly SupabaseCall[], method: string, column: string) => calls.find(call => call.method === method && call.args[0] === column)?.args[1]
const snapshotWith = (overrides: Partial<RepoLibrarySnapshot> = {}): RepoLibrarySnapshot => ({ manifestText: MANIFEST, skills: [{ path: 'skills/weekly-status', files: skillFiles }], problems: [], coworkers: 0, teams: 0, ...overrides })
const libraryUpdates = () => db.writes('skill_libraries').filter(write => write.method === 'update').map(write => write.payload as Record<string, unknown>)
const releaseOf = (syncId: string) =>
    db.writes('skill_libraries').find(write => (write.payload as Record<string, unknown>).syncing_since === null && write.filters.some(call => call.method === 'eq' && call.args[0] === 'syncing_run_id' && call.args[1] === syncId))
const syncRowClose = () => db.writes('skill_library_syncs').find(write => write.method === 'update' && (write.payload as Record<string, unknown>).stage === 'done')

beforeEach(() => {
    vi.clearAllMocks()
    library = {
        id: 'lib-1',
        workspace_id: 7,
        connection_id: 'conn-1',
        repo_owner: 'acme',
        repo_name: 'skills',
        branch: 'main',
        synced_sha: null,
        pending_sha: null,
        pending_adoptions: null,
        skipped_paths: [],
        created_by: 'user-1',
        syncing_run_id: null,
    }
    libraries = []
    claimRows = [{ id: 'lib-1' }]
    syncTrigger = 'manual'
    existingSkills = []
    adoptionTarget = null
    historyBeyondKept = []
    syncInsertError = null
    failingClaimOf = null
    db = fakeSupabase((table, calls) => {
        const write = writeMethodOf(calls)
        if (table === 'skill_libraries') {
            if (write === 'update' && failingClaimOf && filterValue(calls, 'eq', 'id') === failingClaimOf) throw new Error('database down')
            if (write === 'update') return calls.some(call => call.method === 'select') ? { data: claimRows } : undefined
            return calls.some(call => call.method === 'maybeSingle') ? { data: library } : { data: libraries }
        }
        if (table === 'skill_library_syncs' && write === 'insert') return { error: syncInsertError }
        if (table === 'skill_library_syncs' && !write) {
            if (calls.some(call => call.method === 'range')) return { data: historyBeyondKept }
            return { data: { trigger: syncTrigger } }
        }
        if (table === 'library_skills' && !write) return filterValue(calls, 'eq', 'id') ? { data: adoptionTarget } : { data: existingSkills }
        return undefined
    })
    vi.mocked(createServiceRoleClient).mockReturnValue(db.client)
    github = { resolveCommit: vi.fn(async () => ({ sha: 'sha-new', message: 'Add weekly status' })), downloadTarball: vi.fn(async () => encode('tarball')) }
    vi.mocked(withGithub).mockImplementation(async (_workspaceId, _connectionId, work) => work(github as unknown as GithubLibraryClient))
    vi.mocked(readLibraryTarball).mockResolvedValue(snapshotWith())
    vi.mocked(publishLibrarySkillRevision).mockResolvedValue({ ok: true, skillId: 'skill-new', revision: 1 })
    vi.mocked(syncLibrarySkill).mockResolvedValue({ synced: 1, removed: 0, pending: 0, warnings: [] })
    vi.mocked(triggerTask).mockResolvedValue({ id: 'run' })
})

describe('claimLibrarySync', () => {
    it('claims a free or stale library and opens its sync row', async () => {
        const result = await claimLibrarySync('lib-1', 'manual')

        expect(result.claimed).toBe(true)
        const [claim] = db.chainsOn('skill_libraries').filter(chain => writeMethodOf(chain) === 'update')
        const orFilter = claim.find(call => call.method === 'or')?.args[0]
        expect(orFilter).toContain('syncing_since.is.null')
        expect(db.writes('skill_library_syncs').filter(write => write.method === 'insert')).toEqual([expect.objectContaining({ payload: expect.objectContaining({ id: result.syncId, library_id: 'lib-1', trigger: 'manual' }) })])
    })

    it('returns the running sync when another run holds the claim', async () => {
        claimRows = []
        library.syncing_run_id = 'sync-held'

        await expect(claimLibrarySync('lib-1', 'manual')).resolves.toEqual({ claimed: false, syncId: 'sync-held' })
        expect(db.writes('skill_library_syncs')).toEqual([])
    })

    it('releases its claim when the sync row cannot be written', async () => {
        syncInsertError = { message: 'insert failed' }

        await expect(claimLibrarySync('lib-1', 'manual')).resolves.toEqual({ claimed: false, syncId: null })
        const claimedWith = (db.writes('skill_libraries')[0].payload as { syncing_run_id: string }).syncing_run_id
        expect(releaseOf(claimedWith)).toBeDefined()
    })

    it('closes the abandoned sync row when it takes over a stale claim', async () => {
        library.syncing_run_id = 'sync-dead'

        await claimLibrarySync('lib-1', 'schedule')

        const close = db.writes('skill_library_syncs').find(write => write.method === 'update')
        expect(close?.payload).toMatchObject({ outcome: 'failed', stage: 'done' })
        expect(close?.filters).toEqual(expect.arrayContaining([expect.objectContaining({ method: 'eq', args: ['id', 'sync-dead'] }), expect.objectContaining({ method: 'is', args: ['outcome', null] })]))
    })
})

describe('effectiveSyncOutcome', () => {
    const now = Date.parse('2026-11-21T12:00:00Z')

    it('reads a row nobody closed as failed once its claim would be stale', () => {
        const startedAt = new Date(now - CLAIM_STALE_MS - 1000).toISOString()
        expect(effectiveSyncOutcome({ outcome: null, started_at: startedAt }, now)).toEqual({ outcome: 'failed', abandoned: true })
    })

    it('reads a younger open row as still running', () => {
        const startedAt = new Date(now - 60_000).toISOString()
        expect(effectiveSyncOutcome({ outcome: null, started_at: startedAt }, now)).toEqual({ outcome: null, abandoned: false })
    })
})

describe('runLibrarySync', () => {
    it('publishes a new folder as a new skill and pushes it', async () => {
        const outcome = await runLibrarySync('lib-1', 'sync-1')

        expect(outcome).toBe('published')
        expect(publishLibrarySkillRevision).toHaveBeenCalledWith(db.client, expect.objectContaining({ workspaceId: 7, userId: 'user-1', skillId: null, currentRevision: 0, source: expect.objectContaining({ libraryId: 'lib-1', path: 'skills/weekly-status', sha: 'sha-new', hash: expect.any(String) }) }))
        expect(syncLibrarySkill).toHaveBeenCalledWith('skill-new')
        expect(syncRowClose()?.payload).toMatchObject({ outcome: 'published', sha: 'sha-new', commit_message: 'Add weekly status', summary: { added: ['Weekly status'], updated: [], detached: [], skipped: [] } })
        expect(libraryUpdates()).toContainEqual(expect.objectContaining({ status: 'ok', synced_sha: 'sha-new', pending_sha: null, pending_adoptions: null }))
        expect(libraryUpdates()).toContainEqual(expect.objectContaining({ name: 'Acme skills', description: 'The team library' }))
    })

    it('refreshes its claim before touching GitHub, so queue time does not count against it', async () => {
        await runLibrarySync('lib-1', 'sync-1')

        const refresh = db.writes('skill_libraries').find(write => 'syncing_since' in (write.payload as object) && !('syncing_run_id' in (write.payload as object)) && (write.payload as Record<string, unknown>).syncing_since)
        expect(refresh?.filters).toContainEqual(expect.objectContaining({ method: 'eq', args: ['syncing_run_id', 'sync-1'] }))
    })

    it('exits without touching GitHub when another sync took over its claim', async () => {
        claimRows = []

        await expect(runLibrarySync('lib-1', 'sync-1')).resolves.toBe('failed')
        expect(withGithub).not.toHaveBeenCalled()
        expect(syncRowClose()?.payload).toMatchObject({ outcome: 'failed', error: { code: 'unavailable', message: 'Another sync took over.' } })
    })

    it('skips a folder whose name is taken and keeps the library ok', async () => {
        vi.mocked(publishLibrarySkillRevision).mockResolvedValue({ ok: false, error: 'taken', code: 'name_taken' })

        await expect(runLibrarySync('lib-1', 'sync-1')).resolves.toBe('partial')
        expect(syncRowClose()?.payload).toMatchObject({ outcome: 'partial', summary: { skipped: [{ path: 'skills/weekly-status', reason: 'name_taken' }] } })
        expect(libraryUpdates()).toContainEqual(expect.objectContaining({ status: 'ok' }))
        expect(syncLibrarySkill).not.toHaveBeenCalled()
    })

    it('stops at the commit when a scheduled run finds nothing new', async () => {
        syncTrigger = 'schedule'
        library.synced_sha = 'sha-new'

        await expect(runLibrarySync('lib-1', 'sync-1')).resolves.toBe('unchanged')
        expect(github.downloadTarball).not.toHaveBeenCalled()
        expect(publishLibrarySkillRevision).not.toHaveBeenCalled()
        expect(syncRowClose()?.payload).toMatchObject({ outcome: 'unchanged' })
    })

    it('falls back to the branch when the pinned commit is gone', async () => {
        library.pending_sha = 'sha-gone'
        github.resolveCommit.mockImplementation(async (_owner: string, _repo: string, ref: string) => {
            if (ref === 'sha-gone') throw new LibraryError('not_found', 'gone')
            return { sha: 'sha-head', message: 'head' }
        })

        await expect(runLibrarySync('lib-1', 'sync-1')).resolves.toBe('published')
        expect(github.resolveCommit).toHaveBeenCalledWith('acme', 'skills', 'main')
        expect(github.downloadTarball).toHaveBeenCalledWith('acme', 'skills', 'sha-head')
        expect(libraryUpdates()).toContainEqual(expect.objectContaining({ synced_sha: 'sha-head', pending_sha: null }))
    })

    it('marks the library in error when its branch is gone and touches no skill', async () => {
        github.resolveCommit.mockRejectedValue(new LibraryError('not_found', 'gone'))

        await expect(runLibrarySync('lib-1', 'sync-1')).resolves.toBe('failed')
        expect(libraryUpdates()).toContainEqual(expect.objectContaining({ status: 'error', status_detail: expect.objectContaining({ code: 'branch_missing' }) }))
        expect(publishLibrarySkillRevision).not.toHaveBeenCalled()
        expect(detachLibrarySkills).not.toHaveBeenCalled()
        expect(syncRowClose()?.payload).toMatchObject({ outcome: 'failed', error: expect.objectContaining({ code: 'branch_missing' }) })
    })

    it('refuses a repository without a manifest', async () => {
        vi.mocked(readLibraryTarball).mockResolvedValue(snapshotWith({ manifestText: null }))

        await expect(runLibrarySync('lib-1', 'sync-1')).resolves.toBe('failed')
        expect(libraryUpdates()).toContainEqual(expect.objectContaining({ status: 'error', status_detail: expect.objectContaining({ code: 'invalid_library' }) }))
        expect(publishLibrarySkillRevision).not.toHaveBeenCalled()
    })

    it('leaves the library status alone when GitHub rate limits the run', async () => {
        github.resolveCommit.mockRejectedValue(new LibraryError('rate_limited', 'slow down'))

        await expect(runLibrarySync('lib-1', 'sync-1')).resolves.toBe('failed')
        expect(libraryUpdates().some(update => 'status' in update)).toBe(false)
        expect(syncRowClose()?.payload).toMatchObject({ outcome: 'failed', error: expect.objectContaining({ code: 'rate_limited' }) })
    })

    it('marks the library in error when its archive cannot be read', async () => {
        vi.mocked(readLibraryTarball).mockRejectedValue(new LibraryError('invalid_library', 'not a tarball'))

        await expect(runLibrarySync('lib-1', 'sync-1')).resolves.toBe('failed')
        expect(libraryUpdates()).toContainEqual(expect.objectContaining({ status: 'error', status_detail: expect.objectContaining({ code: 'invalid_library' }) }))
    })

    it('keeps the commit on the sync row when its archive cannot be read', async () => {
        vi.mocked(readLibraryTarball).mockRejectedValue(new LibraryError('invalid_library', 'not a tarball'))

        await runLibrarySync('lib-1', 'sync-1')

        expect(syncRowClose()?.payload).toMatchObject({ outcome: 'failed', sha: 'sha-new', commit_message: 'Add weekly status' })
    })

    it('keeps the commit on the sync row when its download fails', async () => {
        github.downloadTarball.mockRejectedValue(new LibraryError('too_large', 'too big'))

        await runLibrarySync('lib-1', 'sync-1')

        expect(syncRowClose()?.payload).toMatchObject({ outcome: 'failed', sha: 'sha-new', commit_message: 'Add weekly status', error: expect.objectContaining({ code: 'too_large' }) })
    })

    it('marks the library in error when a step fails for a reason of ours', async () => {
        existingSkills = [{ id: 'skill-old', name: 'Old one', source_path: 'skills/old-one', source_hash: 'h', revision: 2, tags: [] }]
        vi.mocked(detachLibrarySkills).mockRejectedValue(new Error('detach write failed'))

        await expect(runLibrarySync('lib-1', 'sync-1')).resolves.toBe('failed')
        expect(libraryUpdates()).toContainEqual(expect.objectContaining({ status: 'error', status_detail: { code: 'sync_failed', message: 'detach write failed' } }))
    })

    it('marks the library in error when publishing throws', async () => {
        vi.mocked(publishLibrarySkillRevision).mockRejectedValue(new TypeError('boom'))

        await expect(runLibrarySync('lib-1', 'sync-1')).resolves.toBe('failed')
        expect(libraryUpdates()).toContainEqual(expect.objectContaining({ status: 'error', status_detail: expect.objectContaining({ code: 'sync_failed' }) }))
    })

    it('writes the library state only while it still holds the claim', async () => {
        await runLibrarySync('lib-1', 'sync-1')

        const stateWrites = db.writes('skill_libraries').filter(write => !('syncing_since' in (write.payload as object)))
        expect(stateWrites.length).toBeGreaterThanOrEqual(2)
        for (const write of stateWrites) expect(write.filters).toContainEqual(expect.objectContaining({ method: 'eq', args: ['syncing_run_id', 'sync-1'] }))
    })

    it('writes the error status only while it still holds the claim', async () => {
        vi.mocked(readLibraryTarball).mockRejectedValue(new LibraryError('invalid_library', 'not a tarball'))

        await runLibrarySync('lib-1', 'sync-1')

        const errorWrite = db.writes('skill_libraries').find(write => (write.payload as Record<string, unknown>).status === 'error')
        expect(errorWrite?.filters).toContainEqual(expect.objectContaining({ method: 'eq', args: ['syncing_run_id', 'sync-1'] }))
    })

    it('releases its claim when the library or its sync row is gone', async () => {
        library = null as unknown as LibraryRow

        await expect(runLibrarySync('lib-1', 'sync-1')).resolves.toBe('failed')
        expect(releaseOf('sync-1')).toBeDefined()
        expect(withGithub).not.toHaveBeenCalled()
    })

    it('warns and carries on when pushing a skill to its coworkers fails', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        vi.mocked(syncLibrarySkill).mockRejectedValue(new Error('engine asleep'))

        await expect(runLibrarySync('lib-1', 'sync-1')).resolves.toBe('published')
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('skill-new'), 'engine asleep')
        warn.mockRestore()
    })

    it('skips a folder whose chosen adoption target is no longer available', async () => {
        library.pending_adoptions = { 'skills/weekly-status': 'skill-9' }
        adoptionTarget = null

        await expect(runLibrarySync('lib-1', 'sync-1')).resolves.toBe('partial')
        expect(publishLibrarySkillRevision).not.toHaveBeenCalled()
        expect(syncRowClose()?.payload).toMatchObject({ summary: { added: [], skipped: [{ path: 'skills/weekly-status', reason: 'adoption_unavailable' }] } })
    })

    it('releases only its own claim', async () => {
        await runLibrarySync('lib-1', 'sync-1')

        const release = db.writes('skill_libraries').find(write => (write.payload as Record<string, unknown>).syncing_since === null)
        expect(release?.payload).toEqual({ syncing_since: null, syncing_run_id: null })
        expect(release?.filters).toEqual(expect.arrayContaining([expect.objectContaining({ method: 'eq', args: ['syncing_run_id', 'sync-1'] })]))
    })

    it('adopts the skill the admin chose to replace, keeping its revision and tags', async () => {
        library.pending_adoptions = { 'skills/weekly-status': 'skill-9' }
        adoptionTarget = { id: 'skill-9', revision: 3, tags: ['Ops'] }
        vi.mocked(publishLibrarySkillRevision).mockResolvedValue({ ok: true, skillId: 'skill-9', revision: 4 })

        await runLibrarySync('lib-1', 'sync-1')

        expect(publishLibrarySkillRevision).toHaveBeenCalledWith(db.client, expect.objectContaining({ skillId: 'skill-9', currentRevision: 3, tags: ['Ops'] }))
        const targetRead = db.chainsOn('library_skills').find(chain => filterValue(chain, 'eq', 'id') === 'skill-9')
        expect(targetRead).toEqual(expect.arrayContaining([expect.objectContaining({ method: 'eq', args: ['workspace_id', 7] }), expect.objectContaining({ method: 'is', args: ['source_library_id', null] }), expect.objectContaining({ method: 'is', args: ['deleting_at', null] })]))
        expect(syncRowClose()?.payload).toMatchObject({ summary: { added: [], updated: ['Weekly status'] } })
        expect(libraryUpdates()).toContainEqual(expect.objectContaining({ pending_adoptions: null }))
    })

    it('detaches a skill whose folder left the repository before publishing the rest', async () => {
        existingSkills = [{ id: 'skill-old', name: 'Old one', source_path: 'skills/old-one', source_hash: 'h', revision: 2, tags: [] }]
        const order: string[] = []
        vi.mocked(detachLibrarySkills).mockImplementation(async () => void order.push('detach'))
        vi.mocked(publishLibrarySkillRevision).mockImplementation(async () => {
            order.push('publish')
            return { ok: true, skillId: 'skill-new', revision: 1 }
        })

        await expect(runLibrarySync('lib-1', 'sync-1')).resolves.toBe('published')
        expect(detachLibrarySkills).toHaveBeenCalledWith(db.client, ['skill-old'])
        expect(order).toEqual(['detach', 'publish'])
        expect(syncRowClose()?.payload).toMatchObject({ summary: { detached: ['skills/old-one'] } })
    })

    it('only moves the commit of an unchanged skill', async () => {
        const { skillContentHash } = await import('@/lib/skill-libraries/format')
        existingSkills = [{ id: 'skill-1', name: 'Weekly status', source_path: 'skills/weekly-status', source_hash: skillContentHash(skillFiles), revision: 2, tags: [] }]

        await expect(runLibrarySync('lib-1', 'sync-1')).resolves.toBe('unchanged')
        expect(touchLibrarySkillSource).toHaveBeenCalledWith(db.client, 'skill-1', 'sha-new')
        expect(publishLibrarySkillRevision).not.toHaveBeenCalled()
    })

    it('prunes the history past the newest 50 rows', async () => {
        historyBeyondKept = [{ id: 'old-1' }, { id: 'old-2' }]

        await runLibrarySync('lib-1', 'sync-1')

        const read = db.chainsOn('skill_library_syncs').find(chain => chain.some(call => call.method === 'range'))
        expect(read?.find(call => call.method === 'range')?.args[0]).toBe(50)
        const prune = db.chainsOn('skill_library_syncs').find(chain => writeMethodOf(chain) === 'delete')
        expect(prune).toEqual(expect.arrayContaining([expect.objectContaining({ method: 'in', args: ['id', ['old-1', 'old-2']] })]))
    })
})

describe('startLibrarySync', () => {
    it('closes the sync row and releases the claim when the task cannot be triggered', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        vi.mocked(triggerTask).mockRejectedValue(new Error('trigger down'))

        const result = await startLibrarySync('lib-1', 'manual')

        expect(result.started).toBe(false)
        const close = db.writes('skill_library_syncs').find(write => write.method === 'update')
        expect(close?.payload).toMatchObject({ stage: 'done', outcome: 'failed', error: expect.objectContaining({ code: 'unavailable' }) })
        expect(close?.filters).toContainEqual(expect.objectContaining({ method: 'eq', args: ['id', result.syncId] }))
        expect(releaseOf(result.syncId!)).toBeDefined()
        warn.mockRestore()
    })
})

describe('syncDueLibraries', () => {
    it('carries on with the next library when one fails to start', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        libraries = [
            { ...library, id: 'lib-bad' },
            { ...library, id: 'lib-1' },
        ]
        failingClaimOf = 'lib-bad'

        await expect(syncDueLibraries()).resolves.toEqual({ libraries: 2, started: 1 })
        expect(triggerTask).toHaveBeenCalledTimes(1)
        expect(triggerTask).toHaveBeenCalledWith('skill-library-sync', expect.objectContaining({ libraryId: 'lib-1' }), expect.anything())
        warn.mockRestore()
    })

    it('starts one task per claimed library with a connection', async () => {
        libraries = [
            { ...library, id: 'lib-1' },
            { ...library, id: 'lib-2', connection_id: null },
        ]

        await expect(syncDueLibraries()).resolves.toEqual({ libraries: 2, started: 1 })
        const claims = db.chainsOn('skill_libraries').filter(chain => writeMethodOf(chain) === 'update')
        expect(claims.map(chain => filterValue(chain, 'eq', 'id'))).toEqual(['lib-1'])
        const [insert] = db.writes('skill_library_syncs').filter(write => write.method === 'insert')
        const syncId = (insert.payload as { id: string }).id
        expect(insert.payload).toMatchObject({ trigger: 'schedule' })
        expect(triggerTask).toHaveBeenCalledWith('skill-library-sync', { libraryId: 'lib-1', syncId }, { idempotencyKey: syncId })
    })

    it('triggers nothing when another run holds the claim', async () => {
        libraries = [{ ...library, id: 'lib-1' }]
        claimRows = []

        await expect(syncDueLibraries()).resolves.toEqual({ libraries: 1, started: 0 })
        expect(triggerTask).not.toHaveBeenCalled()
    })
})
