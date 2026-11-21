import { mkdir, mkdtemp, rm, symlink, writeFile, chmod } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { create } from 'tar'
import { afterEach, describe, expect, it } from 'vitest'
import { readLibraryTarball } from './repo-archive'

const SKILL_MD = '---\nname: "Weekly status"\ndescription: "x"\n---\n\nbody\n'
const dirs: string[] = []

async function tarball(files: Record<string, string>, extra?: (root: string) => Promise<void>): Promise<Uint8Array> {
    const dir = await mkdtemp(join(tmpdir(), 'repo-fixture-'))
    dirs.push(dir)
    const top = 'acme-lib-abc123'
    for (const [path, content] of Object.entries(files)) {
        const target = join(dir, top, path)
        await mkdir(dirname(target), { recursive: true })
        await writeFile(target, content)
        if (path.endsWith('.sh')) await chmod(target, 0o755)
    }
    await extra?.(join(dir, top))
    const chunks: Buffer[] = []
    for await (const chunk of create({ gzip: true, cwd: dir, portable: true }, [top]) as unknown as AsyncIterable<Buffer>) chunks.push(chunk)
    return new Uint8Array(Buffer.concat(chunks))
}

afterEach(async () => {
    await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

describe('readLibraryTarball', () => {
    it('keeps the manifest and each skill folder, with paths relative to the folder', async () => {
        const snapshot = await readLibraryTarball(
            await tarball({
                'rerun-library.yaml': 'format: 1\nname: Acme\n',
                'skills/weekly-status/SKILL.md': SKILL_MD,
                'skills/weekly-status/scripts/run.sh': '#!/bin/sh\necho hi\n',
                'README.md': 'ignored',
                'tests/weekly-status/ask.sh': 'ignored',
            }),
        )
        expect(snapshot.manifestText).toBe('format: 1\nname: Acme\n')
        expect(snapshot.problems).toEqual([])
        expect(snapshot.skills).toHaveLength(1)
        const [skill] = snapshot.skills
        expect(skill.path).toBe('skills/weekly-status')
        expect(skill.files.map(file => [file.path, file.executable])).toEqual([
            ['SKILL.md', false],
            ['scripts/run.sh', true],
        ])
    })

    it('counts coworkers and teams without reading them', async () => {
        const snapshot = await readLibraryTarball(
            await tarball({
                'rerun-library.yaml': 'format: 1\nname: Acme\n',
                'coworkers/delivery-pm/coworker.yaml': 'name: x',
                'coworkers/delivery-pm/SOUL.md': 'x',
                'coworkers/analyst/coworker.yaml': 'name: y',
                'teams/delivery/team.yaml': 'name: z',
            }),
        )
        expect(snapshot).toMatchObject({ coworkers: 2, teams: 1, skills: [] })
    })

    it('marks only the folder holding a link as invalid, and ignores links elsewhere', async () => {
        const snapshot = await readLibraryTarball(
            await tarball(
                {
                    'rerun-library.yaml': 'format: 1\nname: Acme\n',
                    'skills/good/SKILL.md': SKILL_MD,
                    'skills/bad/SKILL.md': SKILL_MD,
                },
                async root => {
                    await symlink('../good/SKILL.md', join(root, 'skills/bad/link.md'))
                    await mkdir(join(root, 'docs'))
                    await symlink('../README.md', join(root, 'docs/readme-link'))
                },
            ),
        )
        expect(snapshot.skills.map(skill => skill.path)).toEqual(['skills/good'])
        expect(snapshot.problems).toEqual([{ path: 'skills/bad', reason: expect.stringContaining('only files and folders') }])
    })

    it('reports a folder without SKILL.md and a folder with a bad name', async () => {
        const snapshot = await readLibraryTarball(
            await tarball({
                'rerun-library.yaml': 'format: 1\nname: Acme\n',
                'skills/no-skill-md/notes.md': 'x',
                'skills/Bad_Name/SKILL.md': SKILL_MD,
            }),
        )
        expect(snapshot.skills).toEqual([])
        expect(snapshot.problems).toEqual(
            expect.arrayContaining([
                { path: 'skills/no-skill-md', reason: 'No SKILL.md in this folder' },
                { path: 'skills/Bad_Name', reason: expect.stringContaining('lowercase') },
            ]),
        )
    })

    it('ignores a file directly under skills/', async () => {
        const snapshot = await readLibraryTarball(await tarball({ 'rerun-library.yaml': 'format: 1\nname: Acme\n', 'skills/README.md': 'notes', 'skills/a/SKILL.md': SKILL_MD }))
        expect(snapshot.problems).toEqual([])
        expect(snapshot.skills.map(skill => skill.path)).toEqual(['skills/a'])
    })

    it('throws a library error for an archive it cannot read', async () => {
        await expect(readLibraryTarball(new TextEncoder().encode('not a tarball'))).rejects.toMatchObject({ code: 'invalid_library' })
    })

    it('returns a null manifest when the file is missing', async () => {
        const snapshot = await readLibraryTarball(await tarball({ 'skills/a/SKILL.md': SKILL_MD }))
        expect(snapshot.manifestText).toBeNull()
    })
})
