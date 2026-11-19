import { MAX_SKILL_FOLDER_BYTES, normalizeSkillArchivePath, skillArchiveEntryError } from '@rerun/contracts'
import type { EditableSkillFile } from '@/lib/skills/archive'
import type { SkillFolderFile } from '@/lib/skills/folder-import'

// A text file is edited as a string; anything else is carried as the Blob it arrived as.
export type EditorFile = { path: string; executable: boolean; text: string | null; blob: Blob | null }

export const SKILL_MD = 'SKILL.md'
export { MAX_SKILL_FOLDER_BYTES }

const quote = (value: string) => JSON.stringify(value.replace(/\s+/g, ' ').trim())

export function blankSkill(): EditorFile[] {
    return [{ path: SKILL_MD, executable: false, text: `---\nname: ${quote('')}\ndescription: ${quote('')}\n---\n\n`, blob: null }]
}

function base64ToBlob(base64: string): Blob {
    const binary = atob(base64)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
    return new Blob([bytes])
}

export function fromEditableFiles(files: EditableSkillFile[]): EditorFile[] {
    return files.map(file => ({ path: file.path, executable: file.executable, text: file.text, blob: file.base64 === null ? null : base64ToBlob(file.base64) }))
}

const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true })

export function fromFolderFiles(files: SkillFolderFile[]): EditorFile[] {
    return files.map(file => {
        try {
            return { path: file.path, executable: file.executable, text: STRICT_UTF8.decode(file.bytes), blob: null }
        } catch {
            return { path: file.path, executable: file.executable, text: null, blob: new Blob([file.bytes]) }
        }
    })
}

export function toSaveForm(params: { skillId: string | null; currentRevision: number; tags: string[]; files: EditorFile[] }): FormData {
    const form = new FormData()
    if (params.skillId) form.set('skillId', params.skillId)
    form.set('currentRevision', String(params.currentRevision))
    form.set('tags', JSON.stringify(params.tags))
    params.files.forEach((file, index) => {
        form.set(`file:${index}:path`, file.path)
        form.set(`file:${index}:exec`, file.executable ? '1' : '0')
        // A string field would go out with every newline rewritten to CRLF by multipart encoding.
        form.set(`file:${index}:body`, file.text !== null ? new Blob([file.text], { type: 'text/plain' }) : (file.blob ?? new Blob([])))
    })
    return form
}

const FRONTMATTER = /^(---[ \t]*\r?\n)((?:.*\n)*?)(---[ \t]*\r?)(?=\n|$)/

// A key's value spans its own line and the indented lines under it (a block scalar, a folded plain
// scalar). Trailing blank lines belong to whatever follows.
function keyExtent(lines: string[], key: string): { start: number; end: number } | null {
    const start = lines.findIndex(line => line.startsWith(`${key}:`))
    if (start < 0) return null
    let end = start + 1
    while (end < lines.length && (/^\s/.test(lines[end]) || lines[end].trim() === '')) end += 1
    while (end > start + 1 && lines[end - 1].trim() === '') end -= 1
    return { start, end }
}

function setFrontmatterKey(lines: string[], key: string, value: string, insertAt: number): string[] {
    const line = `${key}: ${quote(value)}`
    const extent = keyExtent(lines, key)
    if (!extent) return [...lines.slice(0, insertAt), line, ...lines.slice(insertAt)]
    const carriageReturn = lines[extent.start].endsWith('\r') ? '\r' : ''
    return [...lines.slice(0, extent.start), line + carriageReturn, ...lines.slice(extent.end)]
}

type SkillMeta = { name: string; description: string }

// Only the lines of the keys given change, written as JSON scalars (what parseSkillMeta reads back
// exactly). Every other frontmatter key and the body stay byte for byte.
export function withSkillMeta(text: string, meta: Partial<SkillMeta>): string {
    const match = FRONTMATTER.exec(text)
    if (!match) return withSkillMeta(`---\n---\n\n${text}`, meta)
    const [whole, opening, inner, closing] = match
    let lines = inner.split('\n').slice(0, -1)
    if (meta.name !== undefined) lines = setFrontmatterKey(lines, 'name', meta.name, 0)
    if (meta.description !== undefined) lines = setFrontmatterKey(lines, 'description', meta.description, lines.findIndex(line => line.startsWith('name:')) + 1)
    return `${opening}${lines.map(line => `${line}\n`).join('')}${closing}${text.slice(whole.length)}`
}

export function withFrontmatter(files: EditorFile[], meta: Partial<SkillMeta>): EditorFile[] {
    return files.map(file => (file.path === SKILL_MD ? { ...file, text: withSkillMeta(file.text ?? '', meta) } : file))
}

const pathKey = (path: string) => path.toLowerCase()

function assertFree(files: EditorFile[], path: string, except?: string) {
    const taken = files.find(file => file.path !== except && pathKey(file.path) === pathKey(path))
    if (taken) throw new Error(taken.path === path ? `${path} already exists` : `${taken.path} already exists, and names differing only in case clash on most disks`)
}

export function checkedPath(raw: string): string {
    const path = normalizeSkillArchivePath(raw.trim())
    if (!path) throw new Error('Give the file a name.')
    if (path.split('/').includes('.')) throw new Error(`"${path}" is not a path inside the skill`)
    const error = skillArchiveEntryError({ path, type: 'File', size: 0 })
    if (error) throw new Error(error)
    return path
}

export function renameEditorFile(files: EditorFile[], from: string, to: string): EditorFile[] {
    if (from === to) return files
    if (from === SKILL_MD) throw new Error('SKILL.md keeps its name: it is what makes the folder a skill.')
    const path = checkedPath(to)
    if (path === from) return files
    assertFree(files, path, from)
    return files.map(file => (file.path === from ? { ...file, path } : file))
}

export function addEmptyEditorFile(files: EditorFile[], rawPath: string): { files: EditorFile[]; path: string } {
    const path = checkedPath(rawPath)
    assertFree(files, path)
    return { files: [...files, { path, executable: false, text: '', blob: null }], path }
}

// An upload replaces a file of the same path, the way copying into a folder does.
export function mergeEditorFiles(files: EditorFile[], incoming: EditorFile[]): EditorFile[] {
    const replaced = new Map(incoming.map(file => [file.path, file]))
    const kept = files.map(file => replaced.get(file.path) ?? file)
    return [...kept, ...incoming.filter(file => !files.some(existing => existing.path === file.path))]
}

// Every edit makes a new file object, so typing re-measures only the file being typed in.
const measuredBytes = new WeakMap<EditorFile, number>()
const utf8 = new TextEncoder()

export function editorFileBytes(file: EditorFile): number {
    if (file.text === null) return file.blob?.size ?? 0
    const cached = measuredBytes.get(file)
    if (cached !== undefined) return cached
    const bytes = utf8.encode(file.text).byteLength
    measuredBytes.set(file, bytes)
    return bytes
}

export function sortedEditorFiles(files: EditorFile[]): EditorFile[] {
    return [...files].sort((a, b) => (a.path === SKILL_MD ? -1 : b.path === SKILL_MD ? 1 : a.path.localeCompare(b.path)))
}
