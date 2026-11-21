import { describe, expect, it, vi } from 'vitest'

vi.mock('@trigger.dev/sdk/v3', async () => (await import('@/test/trigger-sdk')).triggerSdkMock())
const { runLibrarySync, syncDueLibraries } = vi.hoisted(() => ({
    runLibrarySync: vi.fn(async () => 'published'),
    syncDueLibraries: vi.fn(async () => ({ libraries: 3, started: 2 })),
}))
vi.mock('@/app/api/_services/skill-library-sync.service', () => ({ runLibrarySync, syncDueLibraries }))

import { runSkillLibrarySchedule, runSkillLibrarySyncTask } from './skill-library-sync'

describe('runSkillLibrarySyncTask', () => {
    it('runs the sync the caller already claimed', async () => {
        await expect(runSkillLibrarySyncTask({ libraryId: 'lib-1', syncId: 'sync-1' })).resolves.toEqual({ outcome: 'published' })
        expect(runLibrarySync).toHaveBeenCalledWith('lib-1', 'sync-1')
    })
})

describe('runSkillLibrarySchedule', () => {
    it('reports how many libraries were due and started', async () => {
        await expect(runSkillLibrarySchedule()).resolves.toEqual({ libraries: 3, started: 2 })
    })
})
