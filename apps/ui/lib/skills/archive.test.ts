import { randomBytes } from 'node:crypto'
import { link, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { create } from 'tar'
import { describe, expect, it } from 'vitest'
import { zipSync, strToU8 } from 'fflate'
import { MAX_SKILL_FILE_BYTES } from '@rerun/contracts'

import { packSkill, readSkillArchive, toEditableFiles, zipToSkillFiles, type SkillFile } from './archive'

const SKILL_MD = '---\nname: "Weekly status"\ndescription: "The house format"\n---\n\nRun scripts/pull.sh.\n'
const text = (path: string, content: string, executable = false): SkillFile => ({ path, bytes: new TextEncoder().encode(content), executable })

// packSkill validates what it packs, so an archive packSkill would refuse is built raw, the way the
// engine's GET /archive builds one.
async function rawArchive(files: Record<string, string>, extras?: (dir: string) => Promise<void>): Promise<Uint8Array> {
    const dir = await mkdtemp(join(tmpdir(), 'raw-skill-'))
    try {
        for (const [path, content] of Object.entries(files)) {
            await mkdir(dirname(join(dir, path)), { recursive: true })
            await writeFile(join(dir, path), content)
        }
        await extras?.(dir)
        const chunks: Buffer[] = []
        for await (const chunk of create({ gzip: true, cwd: dir, portable: true }, await readdir(dir)) as unknown as AsyncIterable<Buffer>) chunks.push(chunk)
        return new Uint8Array(Buffer.concat(chunks))
    } finally {
        await rm(dir, { recursive: true, force: true })
    }
}

describe('packSkill and readSkillArchive', () => {
    it('round-trips files, binaries and the executable flag', async () => {
        const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff])
        const archive = await packSkill([text('SKILL.md', SKILL_MD), text('scripts/pull.sh', '#!/bin/sh\n', true), { path: 'assets/logo.png', bytes: png, executable: false }])
        const read = await readSkillArchive(archive)

        expect(read.name).toBe('Weekly status')
        expect(read.description).toBe('The house format')
        expect(read.body).toBe('Run scripts/pull.sh.')
        // Sorted by code unit: upper case first, so SKILL.md leads.
        expect(read.manifest).toEqual([
            { path: 'SKILL.md', bytes: SKILL_MD.length, executable: false },
            { path: 'assets/logo.png', bytes: 6, executable: false },
            { path: 'scripts/pull.sh', bytes: 10, executable: true },
        ])
        expect(read.files.find(file => file.path === 'assets/logo.png')?.bytes).toEqual(png)
    })

    it('strips one top folder when asked, which is how an engine export comes in', async () => {
        const nested = await rawArchive({ 'weekly-status/SKILL.md': SKILL_MD, 'weekly-status/notes.md': 'n' })
        const read = await readSkillArchive(nested, { stripTopFolder: true })
        expect(read.manifest.map(entry => entry.path)).toEqual(['SKILL.md', 'notes.md'])
    })

    it('refuses an archive without SKILL.md at its root', async () => {
        const archive = await rawArchive({ 'notes.md': 'n' })
        await expect(readSkillArchive(archive)).rejects.toThrow(/SKILL\.md/)
    })

    it('refuses a SKILL.md with no instructions, which the engine would never load', async () => {
        const archive = await rawArchive({ 'SKILL.md': '---\nname: Hollow\ndescription: Empty\n---\n\n  \n' })
        await expect(readSkillArchive(archive)).rejects.toThrow('SKILL.md needs instructions after its frontmatter')
    })

    it('refuses a symlink and a hardlink entry', async () => {
        const symlinked = await rawArchive({ 'SKILL.md': SKILL_MD }, dir => symlink('SKILL.md', join(dir, 'alias.md')))
        await expect(readSkillArchive(symlinked)).rejects.toThrow(/only files and folders/)
        const hardlinked = await rawArchive({ 'SKILL.md': SKILL_MD }, dir => link(join(dir, 'SKILL.md'), join(dir, 'twin.md')))
        await expect(readSkillArchive(hardlinked)).rejects.toThrow(/only files and folders|appears twice/)
    })

    it('refuses a file over the size limit', async () => {
        const archive = await rawArchive({ 'SKILL.md': SKILL_MD, 'big.bin': randomBytes(MAX_SKILL_FILE_BYTES).toString('hex').slice(0, MAX_SKILL_FILE_BYTES + 1) })
        await expect(readSkillArchive(archive)).rejects.toThrow(/too large/)
    })

    it('refuses two top folders that each hold a SKILL.md when stripping', async () => {
        const archive = await rawArchive({ 'a/SKILL.md': SKILL_MD, 'b/SKILL.md': SKILL_MD })
        await expect(readSkillArchive(archive, { stripTopFolder: true })).rejects.toThrow(/appears twice/)
    })

    it('packs the same files to the same bytes', async () => {
        const files = [text('SKILL.md', SKILL_MD), text('b/two.md', '2'), text('a/one.md', '1')]
        expect(await packSkill(files)).toEqual(await packSkill([...files].reverse()))
    })

    it('refuses to pack a folder without SKILL.md at its root', async () => {
        await expect(packSkill([text('notes.md', 'n')])).rejects.toThrow(/SKILL\.md/)
    })

    it('refuses a path that leaves the skill', async () => {
        await expect(packSkill([text('SKILL.md', SKILL_MD), text('../escape.md', 'x')])).rejects.toThrow(/not a path inside the skill/)
    })
})

describe('zipToSkillFiles', () => {
    it('reads a zip whose skill sits in one top folder, and marks shebang files runnable', () => {
        const zip = zipSync({ 'weekly/SKILL.md': strToU8(SKILL_MD), 'weekly/run.sh': strToU8('#!/bin/sh\n'), 'weekly/notes.md': strToU8('n') })
        const files = zipToSkillFiles(zip)
        expect(files.map(file => [file.path, file.executable]).sort()).toEqual([
            ['SKILL.md', false],
            ['notes.md', false],
            ['run.sh', true],
        ])
    })

    it('refuses an entry whose header claims more than the file limit, without inflating it', () => {
        const zip = zipSync({ 'SKILL.md': strToU8(SKILL_MD), 'big.bin': new Uint8Array(MAX_SKILL_FILE_BYTES + 1) })
        expect(() => zipToSkillFiles(zip)).toThrow(/too large/)
    })

    it('reads a zip with SKILL.md at its root as it is', () => {
        const zip = zipSync({ 'SKILL.md': strToU8(SKILL_MD) })
        expect(zipToSkillFiles(zip).map(file => file.path)).toEqual(['SKILL.md'])
    })
})

describe('toEditableFiles', () => {
    it('keeps text as text and carries a binary as base64', () => {
        const [md, png] = toEditableFiles([text('SKILL.md', SKILL_MD), { path: 'logo.png', bytes: new Uint8Array([0xff, 0xfe, 0x00]), executable: false }])
        expect(md).toEqual({ path: 'SKILL.md', executable: false, text: SKILL_MD, base64: null, bytes: SKILL_MD.length })
        expect(png).toEqual({ path: 'logo.png', executable: false, text: null, base64: '//4A', bytes: 3 })
    })
})
