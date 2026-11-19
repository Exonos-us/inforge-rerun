import { agentArchivePlanSchema, type AgentArchivePlan } from '@rerun/contracts'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ planAgentArchive: vi.fn(), fetchAgentArchive: vi.fn() }))
vi.mock('@/lib/engine/client', () => ({ planAgentArchive: mocks.planAgentArchive, fetchAgentArchive: mocks.fetchAgentArchive }))

import { captureAgentArchive } from './capture-archive'

const LIB = 'skills/lib-0b9c3c4e-7f2a-4e51-9a57-6c1d2f0e8a11'
const conn = { host: 'h', apiKey: 'k' } as never

function plan(paths: string[]): AgentArchivePlan {
    return agentArchivePlanSchema.parse({
        agentId: 'a1',
        name: 'scout',
        provider: 'rerun',
        model: 'm',
        totalBytes: paths.length,
        files: paths.map(path => ({ path, bytes: 1 })),
    })
}

beforeEach(() => {
    vi.clearAllMocks()
    mocks.fetchAgentArchive.mockResolvedValue(new Response(new Uint8Array([1, 2, 3])))
})

describe('captureAgentArchive', () => {
    it('leaves company library skill folders out even when the caller kept them', async () => {
        mocks.planAgentArchive.mockImplementation(async (_conn: unknown, _id: string, exclude: string[]) =>
            plan(['SOUL.md', `${LIB}/SKILL.md`, `${LIB}/run.sh`, 'skills/lib-checks/SKILL.md'].filter(path => !exclude.includes(path))),
        )

        const captured = await captureAgentArchive(conn, 'engine-1', ['memory/a.md'])

        const expected = ['memory/a.md', `${LIB}/SKILL.md`, `${LIB}/run.sh`]
        expect(captured.excluded).toEqual(expected)
        expect(mocks.fetchAgentArchive).toHaveBeenCalledWith(conn, 'engine-1', expected)
        expect(captured.plan.files.map(file => file.path)).toEqual(['SOUL.md', 'skills/lib-checks/SKILL.md'])
    })

    it('plans once when the agent holds no library skill', async () => {
        mocks.planAgentArchive.mockResolvedValue(plan(['SOUL.md']))

        const captured = await captureAgentArchive(conn, 'engine-1', [])

        expect(mocks.planAgentArchive).toHaveBeenCalledTimes(1)
        expect(captured.excluded).toEqual([])
        expect(mocks.fetchAgentArchive).toHaveBeenCalledWith(conn, 'engine-1', [])
    })
})
