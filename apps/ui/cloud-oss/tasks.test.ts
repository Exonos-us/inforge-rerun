import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@trigger.dev/sdk/v3', async () => (await import('@/test/trigger-sdk')).triggerSdkMock())
const state = vi.hoisted(() => ({ running: 0, peak: 0, release: [] as (() => void)[] }))
vi.mock('@/app/api/_services/skill-library-sync.service', () => ({
    syncDueLibraries: vi.fn(),
    runLibrarySync: async () => {
        state.running += 1
        state.peak = Math.max(state.peak, state.running)
        await new Promise<void>(resolve => state.release.push(resolve))
        state.running -= 1
        return 'unchanged'
    },
}))

import { triggerTaskAndWait } from './tasks'

afterEach(() => vi.useRealTimers())

describe('self-hosted skill-library-sync', () => {
    it('runs at most two syncs at once and starts the third when one ends', async () => {
        const runs = [1, 2, 3].map(n => triggerTaskAndWait('skill-library-sync', { libraryId: `lib-${n}`, syncId: `sync-${n}` }))
        await vi.waitFor(() => expect(state.release).toHaveLength(2))
        await new Promise(resolve => setTimeout(resolve, 20))
        expect(state.running).toBe(2)
        expect(state.release).toHaveLength(2)

        state.release[0]()
        await vi.waitFor(() => expect(state.release).toHaveLength(3))
        expect(state.peak).toBe(2)

        state.release[1]()
        state.release[2]()
        await expect(Promise.all(runs)).resolves.toEqual(Array(3).fill({ ok: true, output: { outcome: 'unchanged' } }))
    })

    it('releases the slot of a hung run after ten minutes so the next one starts', async () => {
        state.release.length = 0
        vi.useFakeTimers()
        const runs = [1, 2, 3].map(n => triggerTaskAndWait('skill-library-sync', { libraryId: `lib-${n}`, syncId: `sync-${n}` }))
        await vi.advanceTimersByTimeAsync(0)
        expect(state.release).toHaveLength(2)

        await vi.advanceTimersByTimeAsync(600_000)

        expect(state.release).toHaveLength(3)
        await expect(runs[0]).resolves.toMatchObject({ ok: false })
        state.release.forEach(release => release())
    })
})
