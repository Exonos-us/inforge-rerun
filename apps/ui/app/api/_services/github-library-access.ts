import { ensureGlobalOauthAccess, markGlobalNeedsReconnect } from '@/app/api/_services/global-apps.service'
import { LibraryError } from '@/lib/skill-libraries/errors'
import { githubLibraryClient, type GithubLibraryClient } from '@/lib/skill-libraries/github'
import { createServiceRoleClient } from '@/supabase/serviceRole'
import { selectMany, selectMaybeSingle } from '@/supabase/supabase-helpers'

// The token is read here, on the server, and never leaves it: not to the browser, not to an engine.

export const GITHUB_SLUG = 'github'

export type GithubAccount = { id: string; label: string; status: 'connected' | 'needs_reconnect' }

export async function listGithubAccounts(workspaceId: number): Promise<GithubAccount[]> {
    const { data } = await selectMany(createServiceRoleClient(), 'global_app_connections', ['id', 'label', 'status', 'kind'] as const, { workspace_id: workspaceId, service_slug: GITHUB_SLUG, kind: ['oauth', 'key'] }, { column: 'created_at' })
    return (data ?? []).filter(row => row.status !== 'connecting').map(row => ({ id: row.id, label: row.label, status: row.status === 'needs_reconnect' ? 'needs_reconnect' : 'connected' }))
}

async function githubToken(workspaceId: number, connectionId: string): Promise<string> {
    const { data: row } = await selectMaybeSingle(createServiceRoleClient(), 'global_app_connections', ['id', 'kind', 'status', 'secrets', 'oauth'] as const, { id: connectionId, workspace_id: workspaceId, service_slug: GITHUB_SLUG })
    if (!row) throw new LibraryError('connection_removed', 'The GitHub account this library used was removed.')
    if (row.status === 'needs_reconnect') throw new LibraryError('needs_reconnect', 'The GitHub account needs to be reconnected.')
    if (row.kind === 'key') {
        const token = (row.secrets as Record<string, unknown> | null)?.GITHUB_PAT
        if (typeof token === 'string' && token) return token
        throw new LibraryError('unsupported_account', 'This GitHub account has no token.')
    }
    if (row.kind === 'oauth') {
        try {
            return (await ensureGlobalOauthAccess({ id: row.id, oauth: row.oauth })).accessToken
        } catch {
            await markGlobalNeedsReconnect(row.id)
            throw new LibraryError('needs_reconnect', 'The GitHub account needs to be reconnected.')
        }
    }
    throw new LibraryError('unsupported_account', 'This kind of GitHub account cannot read libraries.')
}

export async function withGithub<T>(workspaceId: number, connectionId: string, work: (github: GithubLibraryClient) => Promise<T>): Promise<T> {
    const github = githubLibraryClient(await githubToken(workspaceId, connectionId))
    try {
        return await work(github)
    } catch (err) {
        if (err instanceof LibraryError && err.code === 'unauthorized') await markGlobalNeedsReconnect(connectionId)
        throw err
    }
}
