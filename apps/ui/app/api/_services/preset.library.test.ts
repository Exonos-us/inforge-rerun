import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeSupabase, type FakeSupabase } from '@/test/supabase-fake'

const SKILL_A = '0b9c3c4e-7f2a-4e51-9a57-6c1d2f0e8a11'
const SKILL_GONE = '5d0f1b2a-3c4d-4e5f-8a9b-0c1d2e3f4a5b'
const LIB_SLUG = `lib-${SKILL_A}`

const mocks = vi.hoisted(() => ({
    createServiceRoleClient: vi.fn(),
    createAgent: vi.fn(async (params: { name: string }) => ({ id: `agent-${params.name}`, name: params.name, engine_agent_id: `engine-${params.name}`, disabled_at: null })),
    deriveUniqueHandles: vi.fn(async (_s: unknown, _w: number, names: string[]) => names.map(name => name.toLowerCase())),
    findFreeCellsInSpace: vi.fn(async (_s: unknown, _id: string, count: number) => Array.from({ length: count }, (_, index) => ({ col: index, row: 0 }))),
    createBoxesBatch: vi.fn(async () => [{ ok: true, spaceId: 'box-1' }]),
    syncAgentLibrarySkills: vi.fn(async () => ({ synced: 1, removed: 0, pending: 0, warnings: [] as string[] })),
}))
vi.mock('@/supabase/serviceRole', () => ({ createServiceRoleClient: mocks.createServiceRoleClient }))
vi.mock('@/app/api/_services/agent.service', () => ({ createAgent: mocks.createAgent, deriveUniqueHandles: mocks.deriveUniqueHandles, findFreeCellsInSpace: mocks.findFreeCellsInSpace, importAgent: vi.fn() }))
vi.mock('@/app/api/_services/box.service', () => ({ createBoxesBatch: mocks.createBoxesBatch }))
vi.mock('@/app/api/_services/chat.service', () => ({ resolveAgentTarget: vi.fn() }))
vi.mock('@/app/api/_services/client.service', () => ({ applyClientExtras: vi.fn(), getClient: vi.fn(async () => null) }))
vi.mock('@/app/api/_services/space.service', () => ({ getSpaceConnection: vi.fn() }))
vi.mock('@/app/api/_services/slack.service', () => ({ bindCoworker: vi.fn(), connectionForWorkspace: vi.fn(async () => null), invitePrivateChannelCreator: vi.fn(), slackChannels: vi.fn() }))
vi.mock('./library-skill-sync.service', () => ({ syncAgentLibrarySkills: mocks.syncAgentLibrarySkills }))

import { hireFromPreset, hireTeam, presetExcludedPaths } from './preset.service'

const presetRow = { id: 'p1', archive_path: null, soul: 'You plan.', description: '', skills: [], routines: [], knowledge: [], connector_slugs: [], hires: 0, library_skill_ids: [SKILL_A, SKILL_GONE] }
const actor = { kind: 'user', userId: 'u1', workspaceId: 7 } as never
let db: FakeSupabase

beforeEach(() => {
    vi.clearAllMocks()
    db = fakeSupabase((table, calls) => {
        if (calls.some(call => ['insert', 'update', 'upsert', 'delete'].includes(call.method))) return { data: null, error: null }
        if (table === 'coworker_presets') return { data: [presetRow] }
        if (table === 'library_skills') return { data: [{ id: SKILL_A }] }
        if (table === 'spaces') return { data: null }
        if (table === 'agents') return { data: [{ id: 'agent-PM' }, { id: 'agent-PM2' }] }
        return { data: [] }
    })
    mocks.createServiceRoleClient.mockReturnValue(db.client)
})

describe('library skills on a preset', () => {
    it('a single hire links the live library skills and syncs them', async () => {
        await hireFromPreset({ workspaceId: 7, actor, spaceId: 's1', roster: { presetId: 'p1', name: 'PM', icon: null }, answers: [] })

        const [upsert] = db.writes('agent_library_skills')
        expect(upsert.payload).toEqual([{ agent_id: 'agent-PM', skill_id: SKILL_A, synced_revision: 0, last_error: null, removing: false }])
        expect(mocks.syncAgentLibrarySkills).toHaveBeenCalledWith('agent-PM')
    })

    it('reads only live library skills of the hiring workspace', async () => {
        await hireFromPreset({ workspaceId: 7, actor, spaceId: 's1', roster: { presetId: 'p1', name: 'PM', icon: null }, answers: [] })

        const [skillRead] = db.chainsOn('library_skills')
        expect(skillRead).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ method: 'eq', args: ['workspace_id', 7] }),
                expect.objectContaining({ method: 'is', args: ['deleting_at', null] }),
                expect.objectContaining({ method: 'in', args: ['id', [SKILL_A, SKILL_GONE]] }),
            ]),
        )
    })

    it('a link that fails to write leaves the hire standing with a warning', async () => {
        db = fakeSupabase((table, calls) => {
            if (table === 'agent_library_skills' && calls.some(call => call.method === 'upsert')) return { data: null, error: { message: 'boom' } }
            if (calls.some(call => ['insert', 'update', 'upsert', 'delete'].includes(call.method))) return { data: null, error: null }
            if (table === 'coworker_presets') return { data: [presetRow] }
            if (table === 'library_skills') return { data: [{ id: SKILL_A }] }
            if (table === 'spaces') return { data: null }
            if (table === 'agents') return { data: [{ id: 'agent-PM' }] }
            return { data: [] }
        })
        mocks.createServiceRoleClient.mockReturnValue(db.client)

        const outcome = await hireFromPreset({ workspaceId: 7, actor, spaceId: 's1', roster: { presetId: 'p1', name: 'PM', icon: null }, answers: [] })

        expect(outcome.agents).toEqual([expect.objectContaining({ id: 'agent-PM' })])
        expect(outcome.warnings).toContain('"PM" did not get its company skills yet: they arrive with the next sync.')
        expect(mocks.syncAgentLibrarySkills).not.toHaveBeenCalled()
    })

    it('a team hire links them for every member', async () => {
        await hireTeam({ workspaceId: 7, userId: 'u1', userEmail: null, actor, spaceName: 'Acme', roster: [{ presetId: 'p1', name: 'PM', icon: null }, { presetId: 'p1', name: 'PM2', icon: null }], channel: null, answers: [], clientId: null })

        const payloads = db.writes('agent_library_skills').map(write => write.payload)
        expect(payloads).toEqual([
            [expect.objectContaining({ agent_id: 'agent-PM', skill_id: SKILL_A })],
            [expect.objectContaining({ agent_id: 'agent-PM2', skill_id: SKILL_A })],
        ])
        expect(mocks.syncAgentLibrarySkills).toHaveBeenCalledWith('agent-PM')
        expect(mocks.syncAgentLibrarySkills).toHaveBeenCalledWith('agent-PM2')
    })

    it('a sync warning reaches the hire outcome without failing it', async () => {
        mocks.syncAgentLibrarySkills.mockResolvedValueOnce({ synced: 0, removed: 0, pending: 1, warnings: ['"PM" did not get "Weekly status".'] })
        const outcome = await hireFromPreset({ workspaceId: 7, actor, spaceId: 's1', roster: { presetId: 'p1', name: 'PM', icon: null }, answers: [] })
        expect(outcome.warnings).toContain('"PM" did not get "Weekly status".')
    })
})

describe('presetExcludedPaths', () => {
    it('leaves library skill folders out of a capture, and only those', () => {
        const plan = { files: [{ path: `skills/${LIB_SLUG}/SKILL.md` }, { path: `skills/${LIB_SLUG}/run.sh` }, { path: 'skills/lib-checks/SKILL.md' }, { path: 'SOUL.md' }] } as never
        const excluded = presetExcludedPaths(plan)
        expect(excluded).toEqual(expect.arrayContaining([`skills/${LIB_SLUG}/SKILL.md`, `skills/${LIB_SLUG}/run.sh`]))
        expect(excluded).not.toContain('skills/lib-checks/SKILL.md')
        expect(excluded).not.toContain('SOUL.md')
    })
})
