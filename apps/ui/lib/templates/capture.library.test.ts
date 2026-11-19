import { agentArchivePlanSchema } from '@rerun/contracts'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeSupabase } from '@/test/supabase-fake'

const mocks = vi.hoisted(() => ({ planAgentArchive: vi.fn() }))
vi.mock('@/lib/engine/client', () => ({ planAgentArchive: mocks.planAgentArchive, patchAgent: vi.fn() }))
vi.mock('@/lib/agents/capture-archive', () => ({ archiveWarnings: vi.fn(), captureAgentArchive: vi.fn(), isMissingRoute: () => false, STALE_EXPORT_HINT: '' }))
vi.mock('@/app/api/_services/space.service', () => ({ getSpaceConnection: vi.fn(async () => ({})) }))
vi.mock('@/lib/storage/private', () => ({ removePrivateFiles: vi.fn(), uploadPrivateFile: vi.fn() }))
vi.mock('@/lib/services/registry', () => ({ connectorSkillSlugs: vi.fn(), readRegistry: vi.fn() }))
vi.mock('./connectors', () => ({ resolveAgentConnectors: vi.fn() }))
vi.mock('./write', () => ({ pingTemplateRevalidate: vi.fn() }))

import { planCapture } from './capture'

const LIB_SLUG = 'lib-0b9c3c4e-7f2a-4e51-9a57-6c1d2f0e8a11'

beforeEach(() => vi.clearAllMocks())

describe('planCapture', () => {
    it('never offers a company library skill to the review, so it cannot be ticked back in', async () => {
        mocks.planAgentArchive.mockResolvedValue(
            agentArchivePlanSchema.parse({
                agentId: 'engine-1',
                name: 'scout',
                provider: 'rerun',
                model: 'm',
                totalBytes: 130,
                files: [
                    { path: 'SOUL.md', bytes: 10 },
                    { path: `skills/${LIB_SLUG}/SKILL.md`, bytes: 100 },
                    { path: 'skills/lib-checks/SKILL.md', bytes: 20 },
                ],
                skills: [
                    { slug: LIB_SLUG, name: 'Weekly status' },
                    { slug: 'lib-checks', name: 'Lib checks' },
                ],
            }),
        )
        const db = fakeSupabase(table => (table === 'agents' ? { data: [{ id: 'row-1', engine_agent_id: 'engine-1' }] } : undefined))

        const [plan] = await planCapture(db.client, 'space-1', ['row-1'])

        expect(plan.agentRowId).toBe('row-1')
        expect(plan.files.map(file => file.path)).toEqual(['SOUL.md', 'skills/lib-checks/SKILL.md'])
        expect(plan.totalBytes).toBe(30)
        expect(plan.skills.map(skill => skill.slug)).toEqual(['lib-checks'])
    })
})
