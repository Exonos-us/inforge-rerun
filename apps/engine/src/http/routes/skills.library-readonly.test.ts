import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

process.env.RERUN_DATA_DIR = mkdtempSync(resolve(tmpdir(), 'rerun-skills-lib-ro-'))
process.env.RERUN_API_KEY = ''

const { beforeEach, describe, expect, it } = await import('vitest')
const { mkdir, readFile, rm, writeFile } = await import('node:fs/promises')
const { createServer } = await import('../server.js')
const { agentConfigSchema } = await import('../../agents/types.js')
const { writeAgentConfig } = await import('../../agents/config-write.js')
const { agentDir, skillDir, skillsDir } = await import('../../config/paths.js')
const { librarySkillSlug } = await import('@rerun/contracts')

const id = 'libro'
const app = createServer()
const SLUG = librarySkillSlug('0b9c3c4e-7f2a-4e51-9a57-6c1d2f0e8a11')
const SKILL_MD = '---\nname: Weekly status\ndescription: d\n---\n\nbody\n'
const json = (body: unknown) => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

beforeEach(async () => {
    await mkdir(agentDir(id), { recursive: true })
    await writeAgentConfig(id, agentConfigSchema.parse({ name: 'lib ro' }))
    await rm(skillsDir(id), { recursive: true, force: true })
    await mkdir(skillDir(id, SLUG), { recursive: true })
    await writeFile(resolve(skillDir(id, SLUG), 'SKILL.md'), SKILL_MD)
    await writeFile(resolve(skillDir(id, SLUG), 'notes.md'), 'n')
})

describe('a library skill on the engine', () => {
    it('cannot be patched', async () => {
        const res = await app.request(`/agents/${id}/skills/${SLUG}`, { method: 'PATCH', ...json({ body: 'changed' }) })
        expect(res.status).toBe(403)
        expect(await readFile(resolve(skillDir(id, SLUG), 'SKILL.md'), 'utf8')).toBe(SKILL_MD)
    })

    it('cannot be overwritten through import', async () => {
        const res = await app.request(`/agents/${id}/skills/import`, { method: 'POST', ...json({ content: SKILL_MD, slug: SLUG, overwrite: true }) })
        expect(res.status).toBe(403)
        expect(await readFile(resolve(skillDir(id, SLUG), 'SKILL.md'), 'utf8')).toBe(SKILL_MD)
    })

    it('cannot be reached through a name that slugifies to its slug', async () => {
        const name = `Lib ${SLUG.slice('lib-'.length)}`
        const imported = await app.request(`/agents/${id}/skills/import`, { method: 'POST', ...json({ content: SKILL_MD, name, overwrite: true }) })
        expect(imported.status).toBe(403)
        const created = await app.request(`/agents/${id}/skills`, { method: 'POST', ...json({ name, description: 'd', body: 'hijack' }) })
        expect(created.status).toBe(403)
        expect(await readFile(resolve(skillDir(id, SLUG), 'SKILL.md'), 'utf8')).toBe(SKILL_MD)
    })

    it('cannot be reached by renaming a normal skill', async () => {
        const name = `Lib ${SLUG.slice('lib-'.length)}`
        await mkdir(skillDir(id, 'plain'), { recursive: true })
        await writeFile(resolve(skillDir(id, 'plain'), 'SKILL.md'), `---\nname: ${name}\ndescription: d\n---\n\nbody\n`)
        const res = await app.request(`/agents/${id}/skills/plain`, { method: 'PATCH', ...json({ body: 'hijack' }) })
        expect(res.status).toBe(403)
        expect(await readFile(resolve(skillDir(id, SLUG), 'SKILL.md'), 'utf8')).toBe(SKILL_MD)
    })

    it('refuses file writes but serves file reads', async () => {
        const read = await app.request(`/agents/${id}/skills/${SLUG}/files/read?path=notes.md`)
        expect(read.status).toBe(200)
        const remove = await app.request(`/agents/${id}/skills/${SLUG}/files?path=notes.md`, { method: 'DELETE' })
        expect(remove.status).toBe(403)
        const write = await app.request(`/agents/${id}/skills/${SLUG}/files`, { method: 'PUT', ...json({ path: 'notes.md', content: 'changed' }) })
        expect(write.status).toBe(403)
        const move = await app.request(`/agents/${id}/skills/${SLUG}/files/move`, { method: 'POST', ...json({ from: 'notes.md', to: 'moved.md' }) })
        expect(move.status).toBe(403)
        expect(await readFile(resolve(skillDir(id, SLUG), 'notes.md'), 'utf8')).toBe('n')
    })

    it('can still be deleted, which is how the library unlinks it', async () => {
        const res = await app.request(`/agents/${id}/skills/${SLUG}`, { method: 'DELETE' })
        expect(res.status).toBe(204)
    })
})
