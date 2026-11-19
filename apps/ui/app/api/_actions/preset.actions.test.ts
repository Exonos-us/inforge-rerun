import { beforeEach, describe, expect, it, vi } from 'vitest'

const SKILL_A = '0b9c3c4e-7f2a-4e51-9a57-6c1d2f0e8a11'
const SKILL_OTHER_WORKSPACE = '5d0f1b2a-3c4d-4e5f-8a9b-0c1d2e3f4a5b'

const mocks = vi.hoisted(() => ({
    supabase: {},
    updateCoworkerPreset: vi.fn(async () => undefined),
    liveLibrarySkillIds: vi.fn(async (_supabase: unknown, _workspaceId: number, ids: string[]) => ids.filter(id => id === '0b9c3c4e-7f2a-4e51-9a57-6c1d2f0e8a11')),
}))
vi.mock('@/app/api/_auth/ownership', () => ({ requireWorkspaceContext: vi.fn(async () => ({ supabase: mocks.supabase, workspace: { id: 7 }, userId: 'u1' })) }))
vi.mock('@/app/api/_auth/access', () => ({ actorFromContext: vi.fn(), assertAgentAccess: vi.fn(), assertSpaceAccess: vi.fn() }))
vi.mock('@/app/api/_services/library-skill.service', () => ({ liveLibrarySkillIds: mocks.liveLibrarySkillIds }))
vi.mock('@/app/api/_services/project-knowledge.service', () => ({ linkProjectKnowledge: vi.fn() }))
vi.mock('@/app/api/_services/slack.service', () => ({ connectionForWorkspace: vi.fn() }))
vi.mock('@/app/api/_services/preset.service', () => ({ updateCoworkerPreset: mocks.updateCoworkerPreset }))

import { updatePresetAction } from './preset.actions'

beforeEach(() => vi.clearAllMocks())

describe('updatePresetAction', () => {
    it('keeps only well-formed, deduplicated, live library skills of the workspace', async () => {
        const result = await updatePresetAction({ presetId: 'p1', librarySkillIds: [SKILL_A, SKILL_A, 'not-a-uuid', SKILL_OTHER_WORKSPACE] })

        expect(result).toEqual({ ok: true })
        expect(mocks.liveLibrarySkillIds).toHaveBeenCalledWith(mocks.supabase, 7, [SKILL_A, SKILL_OTHER_WORKSPACE])
        expect(mocks.updateCoworkerPreset).toHaveBeenCalledWith(7, 'p1', { librarySkillIds: [SKILL_A] })
    })

    it('treats a payload that is not a list as no library skill', async () => {
        await updatePresetAction({ presetId: 'p1', librarySkillIds: 'nope' as never })

        expect(mocks.updateCoworkerPreset).toHaveBeenCalledWith(7, 'p1', { librarySkillIds: [] })
    })

    it('leaves the links alone when the patch does not name them', async () => {
        await updatePresetAction({ presetId: 'p1', name: 'PM' })

        expect(mocks.liveLibrarySkillIds).not.toHaveBeenCalled()
        expect(mocks.updateCoworkerPreset).toHaveBeenCalledWith(7, 'p1', { name: 'PM' })
    })
})
