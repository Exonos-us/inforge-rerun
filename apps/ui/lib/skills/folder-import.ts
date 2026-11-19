import { MAX_SKILL_FILE_BYTES, MAX_SKILL_FOLDER_BYTES, MAX_SKILL_REFERENCE_FILES } from '@rerun/contracts'

export { MAX_SKILL_FILE_BYTES, MAX_SKILL_FOLDER_BYTES, MAX_SKILL_REFERENCE_FILES } from '@rerun/contracts'

export const SKILL_ENTRY = 'SKILL.md'
const IGNORED_NAMES = new Set(['.DS_Store', 'Thumbs.db'])
export const SKILL_TEXT_EXTENSIONS = new Set(['md', 'markdown', 'txt', 'json', 'yaml', 'yml', 'csv', 'tsv', 'js', 'mjs', 'ts', 'py', 'rb', 'sh', 'sql', 'html', 'css', 'xml', 'toml', 'ini', 'env'])

export type SkillFolderImport = {
    name: string
    content: string
    files: { path: string; content: string }[]
    skipped: string[]
}

type Entry = { file: File; path: string }

export function extensionOf(path: string): string {
    return path.split('/').pop()?.split('.').pop()?.toLowerCase() ?? ''
}

export function isTextSkillFile(path: string): boolean {
    return SKILL_TEXT_EXTENSIONS.has(extensionOf(path))
}

function rootOf(path: string): string {
    return path.slice(0, -SKILL_ENTRY.length).replace(/\/$/, '')
}

function skillRoots(entries: Entry[]): string[] {
    const roots = entries
        .filter(entry => entry.path === SKILL_ENTRY || entry.path.endsWith(`/${SKILL_ENTRY}`))
        .map(entry => rootOf(entry.path))
        .sort((a, b) => a.length - b.length)
    return roots.filter((root, index) => !roots.slice(0, index).some(parent => root.startsWith(parent ? `${parent}/` : '')))
}

async function readSkillAt(root: string, entries: Entry[]): Promise<SkillFolderImport> {
    const prefix = root ? `${root}/` : ''
    const owned = entries.filter(entry => entry.path.startsWith(prefix)).map(entry => ({ ...entry, path: entry.path.slice(prefix.length) }))
    const skill = owned.find(entry => entry.path === SKILL_ENTRY)!
    const kept = owned.filter(entry => entry.path !== SKILL_ENTRY && isTextSkillFile(entry.path))
    const skipped = owned.filter(entry => !isTextSkillFile(entry.path)).map(entry => entry.path)
    const name = root.split('/').pop() || 'skill'

    if (kept.length > MAX_SKILL_REFERENCE_FILES) throw new Error(`${name} has too many reference files (max ${MAX_SKILL_REFERENCE_FILES})`)

    let total = 0
    for (const entry of [skill, ...kept]) {
        if (entry.file.size > MAX_SKILL_FILE_BYTES) throw new Error(`${name}/${entry.path} is too large (max 10 MB per file)`)
        total += entry.file.size
    }
    if (total > MAX_SKILL_FOLDER_BYTES) throw new Error(`${name} is too large (max 50 MB per skill)`)

    const files = await Promise.all(kept.map(async entry => ({ path: entry.path, content: await entry.file.text() })))
    return { name, content: await skill.file.text(), files, skipped }
}

// Files an OS drops into folders on its own (Finder, Explorer): never part of a skill.
export function isIgnoredSkillPath(path: string): boolean {
    return path.split('/').some(part => IGNORED_NAMES.has(part))
}

function toEntries(fileList: FileList | File[]): Entry[] {
    return Array.from(fileList)
        .map(file => ({ file, path: file.webkitRelativePath || file.name }))
        .filter(entry => entry.path && !isIgnoredSkillPath(entry.path))
}

export async function readSkillFolders(fileList: FileList | File[]): Promise<SkillFolderImport[]> {
    const entries = toEntries(fileList)

    const roots = skillRoots(entries)
    if (!roots.length) throw new Error('No SKILL.md found in this folder')

    return Promise.all(roots.map(root => readSkillAt(root, entries)))
}

// A browser cannot read a file's mode, so a file starting with a shebang is taken as runnable. The
// editor lets an admin change it either way.
export function looksExecutable(bytes: Uint8Array): boolean {
    return bytes[0] === 0x23 && bytes[1] === 0x21
}

export type SkillFolderFile = { path: string; bytes: Uint8Array<ArrayBuffer>; executable: boolean }

// The library stores a skill as a whole folder, binaries included. One skill per upload: the first
// SKILL.md root found, as the picker offers one folder at a time.
export async function readSkillFolderFiles(fileList: FileList | File[]): Promise<SkillFolderFile[]> {
    const entries = toEntries(fileList)
    const [root] = skillRoots(entries)
    if (root === undefined) throw new Error('No SKILL.md found in this folder')
    const prefix = root ? `${root}/` : ''
    return Promise.all(
        entries
            .filter(entry => entry.path.startsWith(prefix))
            .map(async entry => {
                const bytes = new Uint8Array(await entry.file.arrayBuffer())
                return { path: entry.path.slice(prefix.length), bytes, executable: looksExecutable(bytes) }
            })
    )
}

// Files added to an open skill, with no SKILL.md of their own: each keeps its path inside the
// picked folder, or its bare name when picked one by one.
export async function readLooseSkillFiles(fileList: FileList | File[], asFolder: boolean): Promise<SkillFolderFile[]> {
    const picked = Array.from(fileList)
        .map(file => ({ file, path: (asFolder && file.webkitRelativePath) || file.name }))
        .filter(entry => !isIgnoredSkillPath(entry.path))
    return Promise.all(
        picked.map(async entry => {
            const bytes = new Uint8Array(await entry.file.arrayBuffer())
            return { path: entry.path, bytes, executable: looksExecutable(bytes) }
        })
    )
}
