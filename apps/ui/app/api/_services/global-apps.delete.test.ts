import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fakeSupabase, type FakeSupabase } from '@/test/supabase-fake'

vi.mock('@/supabase/serviceRole', () => ({ createServiceRoleClient: vi.fn() }))
vi.mock('@/lib/composio/client', () => ({ deleteConnectedAccount: vi.fn() }))

const { createServiceRoleClient } = await import('@/supabase/serviceRole')
const { deleteGlobalConnection } = await import('./global-apps.service')

let db: FakeSupabase

beforeEach(() => {
    db = fakeSupabase((table, calls) => {
        if (table === 'global_app_connections' && !calls.some(call => call.method === 'delete')) return { data: { id: 'conn-1', workspace_id: 7, composio_account_id: null } }
        return undefined
    })
    vi.mocked(createServiceRoleClient).mockReturnValue(db.client)
})

describe('deleteGlobalConnection', () => {
    it('puts the libraries that used the connection in error before deleting it', async () => {
        await deleteGlobalConnection({ workspaceId: 7, connectionId: 'conn-1' })

        const [update] = db.writes('skill_libraries')
        expect(update.method).toBe('update')
        expect(update.payload).toMatchObject({ status: 'error', status_detail: { code: 'connection_removed' } })
        expect(update.filters.map(call => [call.method, call.args])).toEqual([
            ['eq', ['connection_id', 'conn-1']],
            ['eq', ['workspace_id', 7]],
        ])

        const order = db.calls.filter(call => call.method === 'update' || call.method === 'delete').map(call => call.table)
        expect(order).toEqual(['skill_libraries', 'global_app_connections'])
    })
})
