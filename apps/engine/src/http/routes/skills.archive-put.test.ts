import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

process.env.RERUN_DATA_DIR = mkdtempSync(resolve(tmpdir(), 'rerun-skills-archive-put-'))
process.env.RERUN_API_KEY = ''

const { afterEach, beforeAll, describe, expect, it } = await import('vitest')
const { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, utimes, writeFile } = await import('node:fs/promises')
const { create, extract } = await import('tar')
const { createServer } = await import('../server.js')
const { agentConfigSchema } = await import('../../agents/types.js')
const { writeAgentConfig } = await import('../../agents/config-write.js')
const { agentDir, skillDir, skillsDir } = await import('../../config/paths.js')
const { MAX_SKILL_FILE_BYTES, librarySkillSlug } = await import('@rerun/contracts')

const id = 'archiveput'
const app = createServer()
const SLUG = librarySkillSlug('0b9c3c4e-7f2a-4e51-9a57-6c1d2f0e8a11')
const SKILL_MD = '---\nname: Weekly status\ndescription: The house format\n---\n\nRun scripts/pull.sh.\n'

async function folder(files: Record<string, string | Buffer>, executable: string[] = []): Promise<string> {
    const dir = await mkdtemp(resolve(tmpdir(), 'skill-src-'))
    for (const [path, content] of Object.entries(files)) {
        await mkdir(resolve(dir, path, '..'), { recursive: true })
        await writeFile(resolve(dir, path), content)
    }
    for (const path of executable) await chmod(resolve(dir, path), 0o755)
    return dir
}

async function packRoot(dir: string): Promise<Buffer> {
    const entries = await readdir(dir)
    const chunks: Buffer[] = []
    for await (const chunk of create({ gzip: true, cwd: dir, portable: true }, entries) as unknown as AsyncIterable<Buffer>) chunks.push(chunk)
    return Buffer.concat(chunks)
}

function put(slug: string, body: Buffer) {
    return app.request(`/agents/${id}/skills/${slug}/archive`, { method: 'PUT', headers: { 'content-type': 'application/gzip' }, body })
}

async function listedSlugs(): Promise<string[]> {
    const res = await app.request(`/agents/${id}/skills`)
    return ((await res.json()) as { skills: { slug: string }[] }).skills.map(skill => skill.slug)
}

beforeAll(async () => {
    await mkdir(agentDir(id), { recursive: true })
    await writeAgentConfig(id, agentConfigSchema.parse({ name: 'archive put' }))
})

afterEach(async () => {
    await rm(skillsDir(id), { recursive: true, force: true })
    await rm(resolve(agentDir(id), '.skill-staging'), { recursive: true, force: true })
})

describe('PUT /agents/:id/skills/:slug/archive', () => {
    it('creates the folder with its files, binaries and executable bit', async () => {
        const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff])
        const src = await folder({ 'SKILL.md': SKILL_MD, 'scripts/pull.sh': '#!/bin/sh\necho hi\n', 'assets/logo.png': png }, ['scripts/pull.sh'])
        const res = await put(SLUG, await packRoot(src))
        expect(res.status).toBe(201)
        expect(await listedSlugs()).toEqual([SLUG])
        expect((await stat(resolve(skillDir(id, SLUG), 'scripts/pull.sh'))).mode & 0o111).not.toBe(0)
        expect(await readFile(resolve(skillDir(id, SLUG), 'assets/logo.png'))).toEqual(png)
    })

    it('replaces the whole folder on the next revision, dropping files the new one lacks', async () => {
        await put(SLUG, await packRoot(await folder({ 'SKILL.md': SKILL_MD, 'old.md': 'gone soon' })))
        const res = await put(SLUG, await packRoot(await folder({ 'SKILL.md': SKILL_MD.replace('pull.sh', 'pull2.sh') })))
        expect(res.status).toBe(200)
        expect(await readdir(skillDir(id, SLUG))).toEqual(['SKILL.md'])
    })

    it('leaves runnable files at 755 and the rest at 644, whatever the archive said', async () => {
        const src = await folder({ 'SKILL.md': SKILL_MD, 'run.sh': '#!/bin/sh\n', 'open.md': 'x' })
        await chmod(resolve(src, 'run.sh'), 0o777)
        await chmod(resolve(src, 'open.md'), 0o666)
        await put(SLUG, await packRoot(src))
        expect((await stat(resolve(skillDir(id, SLUG), 'run.sh'))).mode & 0o7777).toBe(0o755)
        expect((await stat(resolve(skillDir(id, SLUG), 'open.md'))).mode & 0o7777).toBe(0o644)
    })

    it('round-trips what GET /archive exports, bytes and executable bit, once its top folder is stripped', async () => {
        const created = await app.request(`/agents/${id}/skills/import`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: SKILL_MD, files: [{ path: 'notes.md', content: 'n' }, { path: 'run.sh', content: '#!/bin/sh\n' }] }) })
        const ownSlug = ((await created.json()) as { slug: string }).slug
        await chmod(resolve(skillDir(id, ownSlug), 'run.sh'), 0o755)
        const exported = Buffer.from(await (await app.request(`/agents/${id}/skills/${ownSlug}/archive`)).arrayBuffer())
        const unpacked = await mkdtemp(resolve(tmpdir(), 'skill-export-'))
        await writeFile(resolve(unpacked, 'x.tar.gz'), exported)
        await extract({ file: resolve(unpacked, 'x.tar.gz'), cwd: unpacked })
        const res = await put(SLUG, await packRoot(resolve(unpacked, ownSlug)))
        expect(res.status).toBe(201)
        expect((await readdir(skillDir(id, SLUG))).sort()).toEqual(['SKILL.md', 'notes.md', 'run.sh'])
        expect(await readFile(resolve(skillDir(id, SLUG), 'notes.md'), 'utf8')).toBe('n')
        expect((await stat(resolve(skillDir(id, SLUG), 'run.sh'))).mode & 0o111).not.toBe(0)
    })

    it('answers 400, not 500, to a body that is not a gzip archive', async () => {
        const res = await put(SLUG, Buffer.from('not an archive'))
        expect(res.status).toBe(400)
        expect(await listedSlugs()).toEqual([])
    })

    it('refuses a slug that is not a library skill', async () => {
        const res = await put('weekly-status', await packRoot(await folder({ 'SKILL.md': SKILL_MD })))
        expect(res.status).toBe(400)
        expect(await listedSlugs()).toEqual([])
    })

    it.each([
        ['no SKILL.md at the root', async () => folder({ 'inner/SKILL.md': SKILL_MD })],
        ['a symlink', async () => {
            const dir = await folder({ 'SKILL.md': SKILL_MD })
            await symlink('/etc/passwd', resolve(dir, 'passwd'))
            return dir
        }],
        ['a file over the per-file limit', async () => folder({ 'SKILL.md': SKILL_MD, 'big.bin': Buffer.alloc(MAX_SKILL_FILE_BYTES + 1) })],
        // parseSkillMarkdown reads frontmatter leniently (`name: [` parses), but it refuses a SKILL.md
        // without a name.
        ['a SKILL.md without a name', async () => folder({ 'SKILL.md': '---\ndescription: d\n---\nbody' })],
    ])('refuses %s and leaves the previous folder untouched', async (_label, make) => {
        await put(SLUG, await packRoot(await folder({ 'SKILL.md': SKILL_MD, 'keep.md': 'kept' })))
        const res = await put(SLUG, await packRoot(await make()))
        expect(res.status).toBe(400)
        expect((await readdir(skillDir(id, SLUG))).sort()).toEqual(['SKILL.md', 'keep.md'])
        expect(await listedSlugs()).toEqual([SLUG])
    })

    it('leaves nothing in skills/ or in staging after a refused upload', async () => {
        await put(SLUG, await packRoot(await folder({ 'inner/SKILL.md': SKILL_MD })))
        expect(await listedSlugs()).toEqual([])
        const staging = await readdir(resolve(agentDir(id), '.skill-staging')).catch(() => [])
        expect(staging).toEqual([])
    })

    it('cleans upload leftovers older than 10 minutes and nothing else', async () => {
        const staging = resolve(agentDir(id), '.skill-staging')
        await mkdir(resolve(staging, 'put-old'), { recursive: true })
        await mkdir(resolve(staging, 'put-new'), { recursive: true })
        await mkdir(resolve(staging, 'other-writer'), { recursive: true })
        const longAgo = new Date(Date.now() - 11 * 60 * 1000)
        await utimes(resolve(staging, 'put-old'), longAgo, longAgo)

        await put(SLUG, await packRoot(await folder({ 'SKILL.md': SKILL_MD })))

        expect((await readdir(staging)).sort()).toEqual(['other-writer', 'put-new'])
    })
})
