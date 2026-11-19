import { describe, expect, it, vi } from 'vitest'

vi.mock('@trigger.dev/sdk/v3', async () => (await import('@/test/trigger-sdk')).triggerSdkMock())
const { syncPendingLibrarySkills } = vi.hoisted(() => ({ syncPendingLibrarySkills: vi.fn(async () => ({ skills: 2, synced: 3, removed: 1, pending: 0, warnings: ['w'] })) }))
vi.mock('@/app/api/_services/library-skill-sync.service', () => ({ syncPendingLibrarySkills }))

import { runLibrarySkillSync } from './library-skill-sync'

describe('runLibrarySkillSync', () => {
    it('reports what the catch-up did', async () => {
        await expect(runLibrarySkillSync()).resolves.toEqual({ skills: 2, synced: 3, removed: 1, pending: 0 })
    })
})
