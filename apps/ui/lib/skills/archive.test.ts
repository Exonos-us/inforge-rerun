import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { create } from 'tar'
import { describe, expect, it } from 'vitest'
import { zipSync, strToU8 } from 'fflate'

import { packSkill, readSkillArchive, toEditableFiles, zipToSkillFiles, type SkillFile } from './archive'

const SKILL_MD = '---\nname: "Weekly status"\ndescription: "The house format"\n---\n\nRun scripts/pull.sh.\n'
const text = (path: string, content: string, executable = false): SkillFile => ({ path, bytes: new TextEncoder().encode(content), executable })

// packSkill validates what it packs, so an archive packSkill would refuse is built raw, the way the
// engine's GET /archive builds one.
async function rawArchive(files: Record<string, string>): Promise<Uint8Array> {
    const dir = await mkdtemp(join(tmpdir(), 'raw-skill-'))
    try {
        for (const [path, content] of Object.entries(files)) {
            await mkdir(dirname(join(dir, path)), { recursive: true })
            await writeFile(join(dir, path), content)
        }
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
