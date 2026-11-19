import { z } from 'zod'

export const MAX_SKILL_REFERENCE_FILES = 200
export const MAX_SKILL_FILE_BYTES = 10 * 1024 * 1024
export const MAX_SKILL_FOLDER_BYTES = 50 * 1024 * 1024

export const skillSchema = z.object({
    slug: z.string(),
    name: z.string(),
    description: z.string().default(''),
    body: z.string().default(''),
    files: z.array(z.string()).default([]),
})
export type Skill = z.infer<typeof skillSchema>

export const skillFilePayloadSchema = z.object({
    path: z.string().min(1),
    content: z.string(),
})
export type SkillFilePayload = z.infer<typeof skillFilePayloadSchema>

export const skillsListSchema = z.object({ skills: z.array(skillSchema) })

// The shelf the composer's `/` menu offers: no body, no file list.
export const skillSummarySchema = skillSchema.pick({ slug: true, name: true, description: true })
export type SkillSummary = z.infer<typeof skillSummarySchema>
export const skillSummariesViewSchema = z.object({ skills: z.array(skillSummarySchema) })
export type SkillSummariesView = z.infer<typeof skillSummariesViewSchema>

// A skill installed by a connector is the connector's, not the agent's: rewriting it is lost at
// the next install, and deleting it leaves the connector's footprint pointing at nothing.
export function connectorSkillReadOnlyError(slug: string, service: string): string {
    return `Skill "${slug}" belongs to the ${service} app and is read-only. Reconfigure or reinstall that app to change it, or create a skill of your own instead.`
}

const LIBRARY_SKILL_SLUG = /^lib-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

// A company library skill lands on each linked coworker under its library id, so a rename never
// moves the folder. The match is exact: an agent's own skill named "Lib checks" is `lib-checks`
// and stays the agent's.
export function librarySkillSlug(skillId: string): string {
    return `lib-${skillId}`
}

export function isLibrarySkillSlug(slug: string): boolean {
    return LIBRARY_SKILL_SLUG.test(slug)
}

export function librarySkillIdOf(slug: string): string | null {
    return isLibrarySkillSlug(slug) ? slug.slice('lib-'.length) : null
}

// The library pushes over these folders on every revision, so an edit made on the coworker would
// be lost silently while the library still reads it as synced.
export function librarySkillReadOnlyError(slug: string): string {
    return `Skill "${slug}" belongs to your company's skill library and is read-only here. Edit it in the library, or copy it into a skill of your own.`
}
