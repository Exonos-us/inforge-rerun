import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { create, extract } from 'tar'
import { unzipSync } from 'fflate'
import { createSkillArchiveTally, normalizeSkillArchivePath, SKILL_ARCHIVE_ROOT_FILE } from '@rerun/contracts'
import { parseSkillMeta, skillMarkdownBody } from '@/lib/presets/skill-markdown'
import { looksExecutable } from '@/lib/skills/folder-import'

// Uint8Array<ArrayBuffer>, not the default ArrayBufferLike: that is what fetch accepts as a body.
export type SkillFile = { path: string; bytes: Uint8Array<ArrayBuffer>; executable: boolean }
export type SkillManifestEntry = { path: string; bytes: number; executable: boolean }
export type ReadSkillArchive = { files: SkillFile[]; manifest: SkillManifestEntry[]; name: string; description: string; body: string }

// The same rules the engine applies on its side; checked here first so the editor can say what is
// wrong before anything is stored.
function validateSkillFiles(files: SkillFile[]): void {
    const tally = createSkillArchiveTally()
    for (const file of files) {
        const error = tally.add({ path: file.path, type: 'File', size: file.bytes.byteLength })
        if (error) throw new Error(error)
    }
    const error = tally.finish()
    if (error) throw new Error(error)
}

async function withTempDir<T>(work: (dir: string) => Promise<T>): Promise<T> {
    const dir = await mkdtemp(join(tmpdir(), 'rerun-skill-'))
    try {
        return await work(dir)
    } finally {
        await rm(dir, { recursive: true, force: true })
    }
}

// The canonical layout: entries at the archive root, never under a top folder.
export async function packSkill(files: SkillFile[]): Promise<Uint8Array<ArrayBuffer>> {
    validateSkillFiles(files)
    return withTempDir(async dir => {
        const folders = new Set<string>()
        for (const file of files) {
            const target = resolve(dir, file.path)
            await mkdir(dirname(target), { recursive: true })
            for (let folder = dirname(target); folder !== dir; folder = dirname(folder)) folders.add(folder)
            await writeFile(target, file.bytes)
            await chmod(target, file.executable ? 0o755 : 0o644)
        }
        for (const folder of folders) await chmod(folder, 0o755)
        const paths = files.map(file => normalizeSkillArchivePath(file.path)).sort()
        const chunks: Buffer[] = []
        for await (const chunk of create({ gzip: true, cwd: dir, portable: true, mtime: new Date(0) }, paths) as unknown as AsyncIterable<Buffer>) chunks.push(chunk)
        return new Uint8Array(Buffer.concat(chunks))
    })
}

export async function readFolderFiles(dir: string, root = dir): Promise<SkillFile[]> {
    const files: SkillFile[] = []
    for (const name of await readdir(dir)) {
        const path = resolve(dir, name)
        const info = await lstat(path)
        if (info.isDirectory()) files.push(...(await readFolderFiles(path, root)))
        else if (info.isFile()) files.push({ path: relative(root, path).split('\\').join('/'), bytes: new Uint8Array(await readFile(path)), executable: (info.mode & 0o111) !== 0 })
    }
    return files
}

export async function readSkillArchive(archive: Uint8Array, options: { stripTopFolder?: boolean } = {}): Promise<ReadSkillArchive> {
    return withTempDir(async dir => {
        const tarball = join(dir, 'in.tar.gz')
        const out = join(dir, 'out')
        await mkdir(out)
        await writeFile(tarball, archive)

        const tally = createSkillArchiveTally()
        let refusal: string | null = null
        await extract({
            file: tarball,
            cwd: out,
            strip: options.stripTopFolder ? 1 : 0,
            preserveOwner: false,
            // Never throw from here: node-tar calls the filter from its header parser.
            filter: (path, entry) => {
                if (refusal) return false
                const stripped = options.stripTopFolder ? path.split('/').slice(1).join('/') : path
                const type = 'type' in entry ? entry.type : 'File'
                const error = tally.add({ path: stripped, type, size: entry.size })
                if (error) refusal = error
                if (error) return false
                if ('type' in entry) entry.mode = type === 'Directory' || ((entry.mode ?? 0) & 0o111) ? 0o755 : 0o644
                return stripped !== ''
            },
        })
        const error = refusal ?? tally.finish()
        if (error) throw new Error(error)

        // By code unit, not localeCompare: SKILL.md leads the manifest, the way a listing shows it.
        const files = (await readFolderFiles(out)).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
        const skillMd = new TextDecoder().decode(files.find(file => file.path === SKILL_ARCHIVE_ROOT_FILE)?.bytes)
        const meta = parseSkillMeta(skillMd, '')
        if (!meta.name.trim()) throw new Error('SKILL.md needs a name in its frontmatter')
        const body = skillMarkdownBody(skillMd)
        // The engine refuses a skill with no instructions, so it would never land on a coworker.
        if (!body) throw new Error('SKILL.md needs instructions after its frontmatter')
        return {
            files,
            manifest: files.map(file => ({ path: file.path, bytes: file.bytes.byteLength, executable: file.executable })),
            name: meta.name.trim(),
            description: meta.description,
            body,
        }
    })
}

// A zip from someone's laptop usually wraps the skill in one folder named after it.
export function zipToSkillFiles(zip: Uint8Array): SkillFile[] {
    const tally = createSkillArchiveTally()
    // fflate allocates each entry at the size its header claims, so the limits are checked before inflating.
    const unzipped = unzipSync(zip, {
        filter: ({ name, originalSize }) => {
            if (name.endsWith('/') || name.split('/').some(part => part === '__MACOSX' || part === '.DS_Store')) return false
            const error = tally.add({ path: name, type: 'File', size: originalSize })
            if (error) throw new Error(error)
            return true
        },
    })
    const entries = Object.entries(unzipped)
    const tops = new Set(entries.map(([path]) => path.split('/')[0]))
    const single = tops.size === 1 ? [...tops][0] : null
    const strip = single && entries.some(([path]) => path === `${single}/${SKILL_ARCHIVE_ROOT_FILE}`) ? `${single}/` : ''
    return entries.map(([path, bytes]) => ({ path: path.slice(strip.length), bytes: new Uint8Array(bytes), executable: looksExecutable(bytes) }))
}

export type EditableSkillFile = { path: string; executable: boolean; text: string | null; base64: string | null; bytes: number }

const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true })

export function toEditableFiles(files: SkillFile[]): EditableSkillFile[] {
    return files.map(file => {
        let text: string | null = null
        try {
            text = STRICT_UTF8.decode(file.bytes)
        } catch {}
        return { path: file.path, executable: file.executable, text, base64: text === null ? Buffer.from(file.bytes).toString('base64') : null, bytes: file.bytes.byteLength }
    })
}
