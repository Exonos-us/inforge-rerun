import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

process.env.RERUN_DATA_DIR = mkdtempSync(resolve(tmpdir(), 'rerun-skills-archive-put-'))
process.env.RERUN_API_KEY = ''

const { afterEach, beforeAll, describe, expect, it } = await import('vitest')
const { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, utimes, writeFile } = await import('node:fs/promises')
const { create, extract } = await import('tar')
const { gzipSync } = await import('node:zlib')
const { randomBytes } = await import('node:crypto')
const { createServer } = await import('../server.js')
const { agentConfigSchema } = await import('../../agents/types.js')
const { writeAgentConfig } = await import('../../agents/config-write.js')
const { agentDir, skillDir, skillsDir } = await import('../../config/paths.js')
const { MAX_SKILL_ARCHIVE_BYTES, MAX_SKILL_FILE_BYTES, MAX_SKILL_FOLDER_BYTES, librarySkillSlug } = await import('@rerun/contracts')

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

function tarEntry(name: string, type: '0' | '1', content = '', linkname = ''): Buffer {
    const header = Buffer.alloc(512)
    header.write(name, 0)
    header.write('0000644\0', 100)
    header.write('0000000\0', 108)
    header.write('0000000\0', 116)
    header.write(`${Buffer.byteLength(content).toString(8).padStart(11, '0')}\0`, 124)
    header.write('00000000000\0', 136)
    header.write('        ', 148)
    header.write(type, 156)
    header.write(linkname, 157)
    header.write('ustar\0', 257)
    header.write('00', 263)
    const checksum = header.reduce((sum, byte) => sum + byte, 0)
    header.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148)
    const padded = Buffer.alloc(Math.ceil(Buffer.byteLength(content) / 512) * 512)
    padded.write(content)
    return Buffer.concat([header, padded])
}

function handBuiltArchive(entries: Buffer[]): Buffer {
    return gzipSync(Buffer.concat([...entries, Buffer.alloc(1024)]))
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

    it('takes the archive of an incompressible folder right at the size limit', async () => {
        const files: Record<string, string | Buffer> = { 'SKILL.md': SKILL_MD }
        let left = MAX_SKILL_FOLDER_BYTES - Buffer.byteLength(SKILL_MD)
        for (let index = 0; left > 0; index += 1) {
            const size = Math.min(MAX_SKILL_FILE_BYTES, left)
            files[`data/${index}.bin`] = randomBytes(size)
            left -= size
        }
        const archive = await packRoot(await folder(files))
        expect(archive.length).toBeGreaterThan(MAX_SKILL_FOLDER_BYTES)

        const res = await put(SLUG, archive)
        expect(res.status).toBe(201)
        expect(await listedSlugs()).toEqual([SLUG])
    }, 60_000)

    it('answers 413 to a body over the limit declared by content-length', async () => {
        const res = await put(SLUG, Buffer.alloc(MAX_SKILL_ARCHIVE_BYTES + 1))
        expect(res.status).toBe(413)
        expect(await res.json()).toEqual({ error: 'Skill archive is too large (max 50 MB)' })
        expect(await listedSlugs()).toEqual([])
    })

    it('answers 413 to a streamed body that has no content-length', async () => {
        const chunk = new Uint8Array(1024 * 1024)
        let sent = 0
        const body = new ReadableStream<Uint8Array>({
            pull(controller) {
                if (sent > MAX_SKILL_ARCHIVE_BYTES / chunk.length + 1) return controller.close()
                sent += 1
                controller.enqueue(chunk)
            },
        })
        const res = await app.request(`/agents/${id}/skills/${SLUG}/archive`, { method: 'PUT', headers: { 'content-type': 'application/gzip' }, body, duplex: 'half' } as RequestInit)
        expect(res.status).toBe(413)
        expect(await listedSlugs()).toEqual([])
    })

    it('serializes concurrent uploads to the same slug: both succeed and one whole revision remains', async () => {
        const first = await packRoot(await folder({ 'SKILL.md': SKILL_MD, 'a.md': 'a' }))
        const second = await packRoot(await folder({ 'SKILL.md': SKILL_MD, 'b.md': 'b' }))
        const responses = await Promise.all([put(SLUG, first), put(SLUG, second), put(SLUG, first), put(SLUG, second)])
        expect(responses.map(res => res.status).sort()).toEqual([200, 200, 200, 201])
        const files = (await readdir(skillDir(id, SLUG))).sort()
        expect([['SKILL.md', 'a.md'], ['SKILL.md', 'b.md']]).toContainEqual(files)
        expect(await readdir(resolve(agentDir(id), '.skill-staging'))).toEqual([])
    })

    it.each([
        ['a path traversal entry', () => [tarEntry('SKILL.md', '0', SKILL_MD), tarEntry('../escape.txt', '0', 'pwned')]],
        ['a hardlink entry', () => [tarEntry('SKILL.md', '0', SKILL_MD), tarEntry('link', '1', '', '/etc/passwd')]],
    ])('refuses %s with 400 and writes nothing outside the skill folder', async (_label, entries) => {
        const res = await put(SLUG, handBuiltArchive(entries()))
        expect(res.status).toBe(400)
        expect(await lstat(resolve(skillsDir(id), 'escape.txt')).catch(() => null)).toBeNull()
        expect(await lstat(resolve(agentDir(id), '.skill-staging', 'escape.txt')).catch(() => null)).toBeNull()
        expect(await lstat(resolve(agentDir(id), 'escape.txt')).catch(() => null)).toBeNull()
        expect(await listedSlugs()).toEqual([])
    })
})
