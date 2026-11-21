'use server'

import { after } from 'next/server'
import { z } from 'zod'
import { requireAdminContext, requireWorkspaceContext } from '@/app/api/_auth/ownership'
import { listGithubAccounts, type GithubAccount } from '@/app/api/_services/github-library-access'
import { syncLibrarySkill } from '@/app/api/_services/library-skill-sync.service'
import {
    connectLibrary,
    disconnectLibrary,
    getLibraryDetail,
    getLibrarySync,
    inspectRepository,
    listRepositories,
    listSkillLibraries,
    previewLibrary,
    setLibraryAutoSync,
    syncLibraryNow,
    type LibraryPreview,
    type LibraryRepoCheck,
    type LibrarySyncView,
    type SkillLibraryCard,
    type SkillLibraryDetail,
} from '@/app/api/_services/skill-library.service'
import type { GithubRepository } from '@/lib/skill-libraries/github'
import { createClient } from '@/supabase/server'

import type { ActionResult } from './space.actions'

const ADMINS_ONLY = 'Only workspace admins can connect or change skill libraries.'
const BAD_INPUT = 'The request could not be read. Reload and try again.'

function message(err: unknown, fallback: string): string {
    return err instanceof Error ? err.message : fallback
}

const id = z.string().uuid()
const githubName = z.string().regex(/^[A-Za-z0-9_.-]{1,100}$/)
// A git ref name: no '..', '//', '@{', leading slash, or trailing slash or dot.
const branch = z
    .string()
    .min(1)
    .max(255)
    .regex(/^(?!\/|.*(?:\.\.|\/\/|@\{))[A-Za-z0-9._\/-]+(?<![\/.])$/)
const skillPath = z.string().regex(/^skills\/[a-z0-9-]+$/)

const connectionParams = z.object({ connectionId: id })
const repositoryParams = z.object({ connectionId: id, owner: githubName, repo: githubName, branch: branch.optional() })
const previewParams = z.object({ connectionId: id, owner: githubName, repo: githubName, branch })
const connectParams = z.object({
    connectionId: id,
    owner: githubName,
    repo: githubName,
    branch,
    sha: z.string().regex(/^[0-9a-f]{40}$/),
    adoptions: z.record(skillPath, id),
    skippedPaths: z.array(skillPath).max(100),
    autoSync: z.boolean(),
})
const libraryParams = z.object({ libraryId: id })
const syncParams = z.object({ syncId: id })
const autoSyncParams = z.object({ libraryId: id, autoSync: z.boolean() })
const disconnectParams = z.object({ libraryId: id, skills: z.enum(['keep', 'remove']) })

export async function listSkillLibrariesAction(): Promise<ActionResult<{ libraries: SkillLibraryCard[]; isAdmin: boolean }>> {
    try {
        const ctx = await requireWorkspaceContext()
        return { ok: true, libraries: await listSkillLibraries(ctx.supabase, ctx.workspace.id), isAdmin: ctx.role === 'admin' }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not read the libraries') }
    }
}

export async function listGithubAccountsAction(): Promise<ActionResult<{ accounts: GithubAccount[] }>> {
    try {
        const ctx = await requireAdminContext(ADMINS_ONLY)
        return { ok: true, accounts: await listGithubAccounts(ctx.workspace.id) }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not read the GitHub accounts') }
    }
}

export async function listGithubRepositoriesAction(params: { connectionId: string }): Promise<ActionResult<{ login: string; repositories: GithubRepository[] }>> {
    try {
        const ctx = await requireAdminContext(ADMINS_ONLY)
        const parsed = connectionParams.safeParse(params)
        if (!parsed.success) return { ok: false, error: BAD_INPUT }
        return { ok: true, ...(await listRepositories(ctx.workspace.id, parsed.data.connectionId)) }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not read the repositories') }
    }
}

export async function inspectGithubRepositoryAction(params: { connectionId: string; owner: string; repo: string; branch?: string }): Promise<ActionResult<{ check: LibraryRepoCheck }>> {
    try {
        const ctx = await requireAdminContext(ADMINS_ONLY)
        const parsed = repositoryParams.safeParse(params)
        if (!parsed.success) return { ok: false, error: BAD_INPUT }
        const { connectionId, owner, repo, branch: chosen } = parsed.data
        return { ok: true, check: await inspectRepository(ctx.workspace.id, connectionId, owner, repo, chosen) }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not read the repository') }
    }
}

export async function previewSkillLibraryAction(params: { connectionId: string; owner: string; repo: string; branch: string }): Promise<ActionResult<{ preview: LibraryPreview }>> {
    try {
        const ctx = await requireAdminContext(ADMINS_ONLY)
        const parsed = previewParams.safeParse(params)
        if (!parsed.success) return { ok: false, error: BAD_INPUT }
        const { connectionId, owner, repo, branch: chosen } = parsed.data
        return { ok: true, preview: await previewLibrary(ctx.workspace.id, connectionId, owner, repo, chosen) }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not read the library') }
    }
}

export async function connectSkillLibraryAction(params: z.input<typeof connectParams>): Promise<ActionResult<{ libraryId: string; syncId: string | null }>> {
    try {
        const ctx = await requireAdminContext(ADMINS_ONLY)
        const parsed = connectParams.safeParse(params)
        if (!parsed.success) return { ok: false, error: BAD_INPUT }
        return { ok: true, ...(await connectLibrary(ctx.workspace.id, ctx.userId, parsed.data)) }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not connect the library') }
    }
}

export async function getSkillLibraryAction(params: { libraryId: string }): Promise<ActionResult<{ library: SkillLibraryDetail; isAdmin: boolean }>> {
    try {
        const parsed = libraryParams.safeParse(params)
        if (!parsed.success) return { ok: false, error: BAD_INPUT }
        const ctx = await requireWorkspaceContext()
        const library = await getLibraryDetail(ctx.supabase, await createClient(), ctx.workspace.id, parsed.data.libraryId)
        return { ok: true, library, isAdmin: ctx.role === 'admin' }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not read the library') }
    }
}

export async function getLibrarySyncAction(params: { syncId: string }): Promise<ActionResult<{ sync: LibrarySyncView }>> {
    try {
        const parsed = syncParams.safeParse(params)
        if (!parsed.success) return { ok: false, error: BAD_INPUT }
        const ctx = await requireWorkspaceContext()
        return { ok: true, sync: await getLibrarySync(ctx.supabase, ctx.workspace.id, parsed.data.syncId) }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not read the sync') }
    }
}

export async function syncSkillLibraryNowAction(params: { libraryId: string }): Promise<ActionResult<{ syncId: string }>> {
    try {
        const ctx = await requireAdminContext(ADMINS_ONLY)
        const parsed = libraryParams.safeParse(params)
        if (!parsed.success) return { ok: false, error: BAD_INPUT }
        return { ok: true, ...(await syncLibraryNow(ctx.workspace.id, parsed.data.libraryId)) }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not start the sync') }
    }
}

export async function setLibraryAutoSyncAction(params: { libraryId: string; autoSync: boolean }): Promise<ActionResult> {
    try {
        const ctx = await requireAdminContext(ADMINS_ONLY)
        const parsed = autoSyncParams.safeParse(params)
        if (!parsed.success) return { ok: false, error: BAD_INPUT }
        await setLibraryAutoSync(ctx.workspace.id, parsed.data.libraryId, parsed.data.autoSync)
        return { ok: true }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not change the library') }
    }
}

export async function disconnectSkillLibraryAction(params: { libraryId: string; skills: 'keep' | 'remove' }): Promise<ActionResult<{ removed: number }>> {
    try {
        const ctx = await requireAdminContext(ADMINS_ONLY)
        const parsed = disconnectParams.safeParse(params)
        if (!parsed.success) return { ok: false, error: BAD_INPUT }
        const { removedSkillIds } = await disconnectLibrary(ctx.workspace.id, parsed.data.libraryId, parsed.data.skills)
        if (removedSkillIds.length > 0) after(() => Promise.all(removedSkillIds.map(skillId => syncLibrarySkill(skillId).catch(() => undefined))).then(() => undefined))
        return { ok: true, removed: removedSkillIds.length }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not disconnect the library') }
    }
}
