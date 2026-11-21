'use server'

import { after } from 'next/server'
import { z } from 'zod'
import { createSkillArchiveTally, isLibrarySkillSlug, MAX_SKILL_FOLDER_BYTES } from '@rerun/contracts'
import { assertAgentAccess, assertSpaceAccess } from '@/app/api/_auth/access'
import { requireAdminContext, requireWorkspaceContext } from '@/app/api/_auth/ownership'
import { getAgentChatTarget } from '@/app/api/_services/chat.service'
import { createCoworkerPresetFromScratch, deleteCoworkerPreset, hireFromPreset, type HireOutcome } from '@/app/api/_services/preset.service'
import {
    getLibrarySkill,
    libraryLinksOfAgent,
    linkLibrarySkills,
    listLibrarySkillLinks,
    listLibrarySkills,
    liveLibrarySkillIds,
    markLibrarySkillDeleting,
    markLibrarySkillUnlinked,
    openLibrarySkillFiles,
    publishLibrarySkillRevision,
    type LibrarySkillLinkView,
    type LibrarySkillView,
} from '@/app/api/_services/library-skill.service'
import { syncAgentLibrarySkills, syncLibrarySkill, type LibrarySyncResult } from '@/app/api/_services/library-skill-sync.service'
import { librarySkillSource, type LibrarySkillSourceView } from '@/app/api/_services/skill-library.service'
import { deleteSkill, fetchSkillArchive } from '@/lib/engine/client'
import { connectorSkillSlugs, readRegistry } from '@/lib/services/registry'
import { readSkillArchive, toEditableFiles, zipToSkillFiles, type EditableSkillFile, type SkillFile } from '@/lib/skills/archive'
import { createClient } from '@/supabase/server'
import { createServiceRoleClient } from '@/supabase/serviceRole'

import type { ActionResult } from './space.actions'

const ADMINS_ONLY = 'Only workspace admins can publish, edit or delete company skills.'
const FROM_LIBRARY = 'This skill comes from a library. Edit it in GitHub.'
const SKILL_GONE = 'That skill is gone.'
const BAD_INPUT = 'The request could not be read. Reload and try again.'

function message(err: unknown, fallback: string): string {
    return err instanceof Error ? err.message : fallback
}

const id = z.string().uuid()
const slug = z.string().min(1).max(200)
const skillIdParams = z.object({ skillId: id })
const coworkerSkillSlug = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,99}$/)
const agentSlugParams = z.object({ agentId: id, slug })
const coworkerSkillParams = z.object({ agentId: id, slug: coworkerSkillSlug })

export type LibrarySkillListEntry = LibrarySkillView & { usedBy: number; pending: number }

// One read of every link, on the member's own client: usedBy and pending are counted from the same
// rows, so neither counts a coworker the member cannot see.
export async function listLibrarySkillsAction(): Promise<ActionResult<{ skills: LibrarySkillListEntry[]; isAdmin: boolean }>> {
    try {
        const ctx = await requireWorkspaceContext()
        const skills = await listLibrarySkills(ctx.supabase, ctx.workspace.id)
        const links = await listLibrarySkillLinks(await createClient(), skills)
        const entries = skills.map(skill => {
            const own = links.filter(link => link.skillId === skill.id && link.state !== 'removing')
            return { ...skill, usedBy: own.length, pending: own.filter(link => link.state !== 'synced').length }
        })
        return { ok: true, skills: entries, isAdmin: ctx.role === 'admin' }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not read the skill library') }
    }
}

export async function getLibrarySkillAction(params: {
    skillId: string
}): Promise<ActionResult<{ skill: LibrarySkillView; links: LibrarySkillLinkView[]; source: LibrarySkillSourceView | null; isAdmin: boolean }>> {
    try {
        const parsed = skillIdParams.safeParse(params)
        if (!parsed.success) return { ok: false, error: SKILL_GONE }
        const ctx = await requireWorkspaceContext()
        const skill = await getLibrarySkill(ctx.supabase, ctx.workspace.id, parsed.data.skillId)
        if (!skill) return { ok: false, error: SKILL_GONE }
        const links = await listLibrarySkillLinks(await createClient(), [skill])
        const source = skill.sourceLibraryId ? await librarySkillSource(ctx.supabase, ctx.workspace.id, skill.id, skill.sourceLibraryId) : null
        return { ok: true, skill, links, source, isAdmin: ctx.role === 'admin' }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not read the skill') }
    }
}

const saveFieldsSchema = z.object({
    skillId: id.nullable(),
    currentRevision: z.coerce.number().int().min(0),
    tags: z.array(z.string().trim().min(1).max(40)).max(20),
})

function parseJson(raw: FormDataEntryValue | null, fallback: unknown): unknown {
    if (typeof raw !== 'string') return fallback
    try {
        return JSON.parse(raw)
    } catch {
        return undefined
    }
}

// A body is always a Blob: multipart encoding rewrites every newline of a string field to CRLF,
// which breaks a script's shebang, so a string body is refused rather than stored altered.
const formFileSchema = z.object({ path: z.string().min(1).max(1024), body: z.instanceof(Blob), executable: z.boolean() })

// The browser sends the whole file set as Blobs, each with its executable flag, under
// `file:<index>:path`, `file:<index>:exec`, `file:<index>:body`. Every entry is checked against the
// archive limits on its declared size before a single Blob is read.
async function filesFromForm(form: FormData): Promise<{ ok: true; files: SkillFile[] } | { ok: false; error: string }> {
    const tally = createSkillArchiveTally()
    const entries: z.infer<typeof formFileSchema>[] = []
    for (let index = 0; form.has(`file:${index}:path`); index += 1) {
        const entry = formFileSchema.safeParse({ path: form.get(`file:${index}:path`), body: form.get(`file:${index}:body`), executable: form.get(`file:${index}:exec`) === '1' })
        if (!entry.success) return { ok: false, error: BAD_INPUT }
        const error = tally.add({ path: entry.data.path, type: 'File', size: entry.data.body.size })
        if (error) return { ok: false, error }
        entries.push(entry.data)
    }
    const error = tally.finish()
    if (error) return { ok: false, error }
    const files: SkillFile[] = []
    for (const entry of entries) {
        files.push({ path: entry.path, bytes: new Uint8Array(await entry.body.arrayBuffer()), executable: entry.executable })
    }
    return { ok: true, files }
}

export async function saveLibrarySkillAction(form: FormData): Promise<ActionResult<{ skillId: string; revision: number }>> {
    try {
        const ctx = await requireAdminContext(ADMINS_ONLY)
        const fields = saveFieldsSchema.safeParse({
            skillId: form.get('skillId') || null,
            currentRevision: form.get('currentRevision') ?? 0,
            tags: parseJson(form.get('tags'), []),
        })
        if (!fields.success) return { ok: false, error: 'The skill could not be read from the form. Reload and try again.' }
        if (fields.data.skillId) {
            const existing = await getLibrarySkill(ctx.supabase, ctx.workspace.id, fields.data.skillId)
            if (!existing) return { ok: false, error: SKILL_GONE }
            if (existing.sourceLibraryId) return { ok: false, error: FROM_LIBRARY }
        }
        const read = await filesFromForm(form)
        if (!read.ok) return read
        const tags = [...new Set(fields.data.tags)]
        const result = await publishLibrarySkillRevision(ctx.supabase, { workspaceId: ctx.workspace.id, userId: ctx.userId, ...fields.data, tags, files: read.files })
        if (!result.ok) return { ok: false, error: result.error }
        // The response does not wait for every engine; after() keeps the push from being cut off.
        after(() => syncLibrarySkill(result.skillId).then(() => undefined, () => undefined))
        return { ok: true, skillId: result.skillId, revision: result.revision }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not publish the skill') }
    }
}

// An uploaded .zip becomes the file set the editor holds, for the admin to review before saving.
export async function readZipSkillAction(form: FormData): Promise<ActionResult<{ files: EditableSkillFile[] }>> {
    try {
        await requireAdminContext(ADMINS_ONLY)
        const zip = form.get('zip')
        if (!(zip instanceof Blob)) return { ok: false, error: 'Choose a .zip file.' }
        if (zip.size > MAX_SKILL_FOLDER_BYTES) return { ok: false, error: `The .zip is larger than ${MAX_SKILL_FOLDER_BYTES / 1024 / 1024} MB` }
        return { ok: true, files: toEditableFiles(zipToSkillFiles(new Uint8Array(await zip.arrayBuffer()))) }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not read the .zip') }
    }
}

// A coworker's own skill, promoted into the library. A sealed (purchased) coworker's skills, an
// app's skills and library skills are never offered: the UI hides them and this refuses them.
export async function readCoworkerSkillAction(params: { agentId: string; slug: string }): Promise<ActionResult<{ files: EditableSkillFile[] }>> {
    try {
        await requireAdminContext(ADMINS_ONLY)
        const parsed = coworkerSkillParams.safeParse(params)
        if (!parsed.success) return { ok: false, error: BAD_INPUT }
        const { agentId, slug: skillSlug } = parsed.data
        if (isLibrarySkillSlug(skillSlug)) return { ok: false, error: 'This is already a company skill.' }
        const { conn, engineAgentId, contentLocked } = await getAgentChatTarget(agentId, 'manage')
        if (contentLocked) return { ok: false, error: "This coworker's skills are sealed: they cannot be copied into the library." }
        if (connectorSkillSlugs(await readRegistry(conn, engineAgentId)).has(skillSlug)) return { ok: false, error: 'This skill belongs to an app and cannot be published.' }
        const read = await readSkillArchive(new Uint8Array(await fetchSkillArchive(conn, engineAgentId, skillSlug)), { stripTopFolder: true })
        return { ok: true, files: toEditableFiles(read.files) }
    } catch (err) {
        return { ok: false, error: message(err, "Could not read that coworker's skill") }
    }
}

export async function openLibrarySkillForEditAction(params: { skillId: string }): Promise<ActionResult<{ revision: number; tags: string[]; files: EditableSkillFile[]; linkedCoworkers: number }>> {
    try {
        const ctx = await requireAdminContext(ADMINS_ONLY)
        const parsed = skillIdParams.safeParse(params)
        if (!parsed.success) return { ok: false, error: SKILL_GONE }
        const opened = await openLibrarySkillFiles(ctx.supabase, ctx.workspace.id, parsed.data.skillId)
        if (!opened) return { ok: false, error: SKILL_GONE }
        const links = await listLibrarySkillLinks(await createClient(), [{ id: parsed.data.skillId, revision: opened.revision }])
        return { ok: true, ...opened, linkedCoworkers: links.filter(link => link.state !== 'removing').length }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not open the skill') }
    }
}

export async function syncLibrarySkillNowAction(params: { skillId: string }): Promise<ActionResult<{ sync: LibrarySyncResult }>> {
    try {
        const ctx = await requireAdminContext(ADMINS_ONLY)
        const parsed = skillIdParams.safeParse(params)
        if (!parsed.success || !(await getLibrarySkill(ctx.supabase, ctx.workspace.id, parsed.data.skillId))) return { ok: false, error: SKILL_GONE }
        return { ok: true, sync: await syncLibrarySkill(parsed.data.skillId, { force: true }) }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not sync the skill') }
    }
}

export async function deleteLibrarySkillAction(params: { skillId: string }): Promise<ActionResult<{ sync: LibrarySyncResult }>> {
    try {
        const ctx = await requireAdminContext(ADMINS_ONLY)
        const parsed = skillIdParams.safeParse(params)
        const skill = parsed.success ? await getLibrarySkill(ctx.supabase, ctx.workspace.id, parsed.data.skillId) : null
        if (!parsed.success || !skill) return { ok: false, error: SKILL_GONE }
        if (skill.sourceLibraryId) return { ok: false, error: FROM_LIBRARY }
        await markLibrarySkillDeleting(ctx.supabase, ctx.workspace.id, parsed.data.skillId)
        return { ok: true, sync: await syncLibrarySkill(parsed.data.skillId) }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not delete the skill') }
    }
}

const addToCoworkersParams = z.object({ skillId: id, agentIds: z.array(id).min(1).max(200) })

export async function addLibrarySkillToCoworkersAction(params: { skillId: string; agentIds: string[] }): Promise<ActionResult<{ warnings: string[]; pending: number }>> {
    try {
        const parsed = addToCoworkersParams.safeParse(params)
        if (!parsed.success) return { ok: false, error: BAD_INPUT }
        const ctx = await requireWorkspaceContext()
        const [skillId] = await liveLibrarySkillIds(ctx.supabase, ctx.workspace.id, [parsed.data.skillId])
        if (!skillId) return { ok: false, error: SKILL_GONE }
        const agentIds = [...new Set(parsed.data.agentIds)]
        for (const agentId of agentIds) await assertAgentAccess(agentId, 'manage')
        await linkLibrarySkills(ctx.supabase, ctx.workspace.id, agentIds.map(agentId => ({ agentId, skillId })))
        const { warnings, pending } = await syncLibrarySkill(skillId, { agentIds })
        return { ok: true, warnings, pending }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not add the skill') }
    }
}

const unlinkParams = z.object({ agentId: id, skillId: id })

export async function unlinkLibrarySkillAction(params: { agentId: string; skillId: string }): Promise<ActionResult> {
    try {
        const parsed = unlinkParams.safeParse(params)
        if (!parsed.success) return { ok: false, error: BAD_INPUT }
        const ctx = await requireWorkspaceContext()
        await assertAgentAccess(parsed.data.agentId, 'manage')
        await markLibrarySkillUnlinked(ctx.supabase, parsed.data.agentId, parsed.data.skillId)
        await syncAgentLibrarySkills(parsed.data.agentId)
        return { ok: true }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not unlink the skill') }
    }
}

// A library folder with no link row, left by a path this design missed or a deleted skill.
export async function removeOrphanLibrarySkillAction(params: { agentId: string; slug: string }): Promise<ActionResult> {
    try {
        const parsed = agentSlugParams.safeParse(params)
        if (!parsed.success || !isLibrarySkillSlug(parsed.data.slug)) return { ok: false, error: 'Only a company skill folder can be removed here.' }
        const { conn, engineAgentId } = await getAgentChatTarget(parsed.data.agentId, 'manage')
        // A folder whose link is live is not an orphan: removing it would leave a row reading synced.
        const linked = await libraryLinksOfAgent(createServiceRoleClient(), parsed.data.agentId)
        if (linked.some(link => link.slug === parsed.data.slug)) return { ok: false, error: 'This company skill is linked: unlink it instead.' }
        await deleteSkill(conn, engineAgentId, parsed.data.slug)
        return { ok: true }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not remove the skill') }
    }
}

const buildParams = z.object({
    name: z.string().trim().min(1, 'The coworker needs a name.').max(80),
    role: z.string().trim().max(200),
    personality: z.string().trim().max(20_000),
    skillIds: z.array(id).max(200),
    connectorSlugs: z.array(slug).max(100),
    spaceId: id,
    saveToStore: z.boolean(),
})

// The builder: a from-scratch preset carrying the picked library skills, hired at once. With
// saveToStore off the preset is deleted afterwards, whether the hire succeeded or failed.
export async function buildCoworkerAction(params: { name: string; role: string; personality: string; skillIds: string[]; connectorSlugs: string[]; spaceId: string; saveToStore: boolean }): Promise<ActionResult<{ outcome: HireOutcome }>> {
    const parsed = buildParams.safeParse(params)
    if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? BAD_INPUT }
    const input = parsed.data
    let presetId: string | null = null
    let workspaceId: number | null = null
    try {
        const ctx = await requireWorkspaceContext()
        workspaceId = ctx.workspace.id
        const { actor } = await assertSpaceAccess(input.spaceId, 'manage')
        const preset = await createCoworkerPresetFromScratch({
            workspaceId: ctx.workspace.id,
            name: input.name,
            role: input.role,
            description: '',
            soul: input.personality,
            tags: [],
            connectorSlugs: [...new Set(input.connectorSlugs)],
            librarySkillIds: await liveLibrarySkillIds(ctx.supabase, ctx.workspace.id, [...new Set(input.skillIds)]),
            createdBy: ctx.userId,
        })
        presetId = preset.id
        const outcome = await hireFromPreset({ workspaceId: ctx.workspace.id, actor, spaceId: input.spaceId, roster: { presetId: preset.id, name: input.name, icon: null }, answers: [] })
        return { ok: true, outcome }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not hire the coworker') }
    } finally {
        if (presetId && workspaceId !== null && !input.saveToStore) await deleteCoworkerPreset(workspaceId, presetId).catch(() => {})
    }
}
