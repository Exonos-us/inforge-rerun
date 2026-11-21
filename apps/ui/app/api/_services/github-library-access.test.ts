import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeSupabase, type FakeSupabase, type SupabaseResult } from '@/test/supabase-fake'
import { LibraryError } from '@/lib/skill-libraries/errors'

const mocks = vi.hoisted(() => ({
    db: null as unknown,
    ensureGlobalOauthAccess: vi.fn(async (_row: { id: string; oauth: unknown }) => ({ accessToken: 'oauth-token' })),
    markGlobalNeedsReconnect: vi.fn(async (_id: string) => {}),
    githubLibraryClient: vi.fn((token: string) => ({ token })),
}))
vi.mock('@/supabase/serviceRole', () => ({ createServiceRoleClient: () => (mocks.db as FakeSupabase).client }))
vi.mock('@/app/api/_services/global-apps.service', () => ({ ensureGlobalOauthAccess: mocks.ensureGlobalOauthAccess, markGlobalNeedsReconnect: mocks.markGlobalNeedsReconnect }))
vi.mock('@/lib/skill-libraries/github', () => ({ githubLibraryClient: mocks.githubLibraryClient }))

import { listGithubAccounts, withGithub } from './github-library-access'

function connectionRow(overrides: Record<string, unknown> = {}) {
    return { id: 'conn-1', kind: 'oauth', status: 'connected', secrets: {}, oauth: { token: 'x' }, ...overrides }
}

function useConnections(result: SupabaseResult) {
    mocks.db = fakeSupabase(table => (table === 'global_app_connections' ? result : undefined))
    return mocks.db as FakeSupabase
}

const work = vi.fn(async (github: unknown) => github)

beforeEach(() => vi.clearAllMocks())

describe('withGithub', () => {
    it('uses the access token of an OAuth connection, looked up inside the workspace', async () => {
        const db = useConnections({ data: connectionRow() })
        await withGithub(7, 'conn-1', work)

        expect(mocks.githubLibraryClient).toHaveBeenCalledWith('oauth-token')
        const eqs = db.calls.filter(call => call.method === 'eq').map(call => call.args)
        expect(eqs).toEqual(expect.arrayContaining([['id', 'conn-1'], ['workspace_id', 7], ['service_slug', 'github']]))
    })

    it('uses the GITHUB_PAT secret of a key connection', async () => {
        useConnections({ data: connectionRow({ kind: 'key', oauth: null, secrets: { GITHUB_PAT: 'pat-token' } }) })
        await withGithub(7, 'conn-1', work)

        expect(mocks.githubLibraryClient).toHaveBeenCalledWith('pat-token')
        expect(mocks.ensureGlobalOauthAccess).not.toHaveBeenCalled()
    })

    it('says the connection was removed when there is no row', async () => {
        useConnections({ data: null })
        await expect(withGithub(7, 'conn-1', work)).rejects.toMatchObject({ code: 'connection_removed' })
    })

    it('says the account needs reconnecting without refreshing a token', async () => {
        useConnections({ data: connectionRow({ status: 'needs_reconnect' }) })
        await expect(withGithub(7, 'conn-1', work)).rejects.toMatchObject({ code: 'needs_reconnect' })
        expect(mocks.ensureGlobalOauthAccess).not.toHaveBeenCalled()
    })

    it('flags the connection when its token cannot be refreshed', async () => {
        useConnections({ data: connectionRow() })
        mocks.ensureGlobalOauthAccess.mockRejectedValueOnce(new Error('expired'))
        await expect(withGithub(7, 'conn-1', work)).rejects.toMatchObject({ code: 'needs_reconnect' })
        expect(mocks.markGlobalNeedsReconnect).toHaveBeenCalledWith('conn-1')
    })

    it('refuses a Composio connection', async () => {
        useConnections({ data: connectionRow({ kind: 'composio', oauth: null }) })
        await expect(withGithub(7, 'conn-1', work)).rejects.toMatchObject({ code: 'unsupported_account' })
    })

    it('flags the connection when GitHub answers unauthorized, and rethrows', async () => {
        useConnections({ data: connectionRow() })
        const unauthorized = new LibraryError('unauthorized', 'Bad credentials')
        await expect(withGithub(7, 'conn-1', async () => Promise.reject(unauthorized))).rejects.toBe(unauthorized)
        expect(mocks.markGlobalNeedsReconnect).toHaveBeenCalledWith('conn-1')
    })

    it('does not flag the connection for another failure', async () => {
        useConnections({ data: connectionRow() })
        await expect(withGithub(7, 'conn-1', async () => Promise.reject(new LibraryError('not_found', 'No repo')))).rejects.toMatchObject({ code: 'not_found' })
        expect(mocks.markGlobalNeedsReconnect).not.toHaveBeenCalled()
    })
})

describe('listGithubAccounts', () => {
    it('lists OAuth and key connections that finished connecting, oldest first', async () => {
        const db = useConnections({
            data: [
                { id: 'a', label: 'work', status: 'connected', kind: 'oauth' },
                { id: 'b', label: 'half', status: 'connecting', kind: 'oauth' },
                { id: 'c', label: 'bot', status: 'needs_reconnect', kind: 'key' },
            ],
        })
        const accounts = await listGithubAccounts(7)

        expect(accounts).toEqual([
            { id: 'a', label: 'work', status: 'connected' },
            { id: 'c', label: 'bot', status: 'needs_reconnect' },
        ])
        const eqs = db.calls.filter(call => call.method === 'eq').map(call => call.args)
        expect(eqs).toEqual(expect.arrayContaining([['workspace_id', 7], ['service_slug', 'github']]))
        expect(db.calls).toEqual(expect.arrayContaining([expect.objectContaining({ method: 'in', args: ['kind', ['oauth', 'key']] }), expect.objectContaining({ method: 'order', args: ['created_at', { ascending: true }] })]))
    })
})
