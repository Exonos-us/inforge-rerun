import { MAX_SKILL_FOLDER_BYTES, normalizeSkillArchivePath, skillArchiveEntryError } from '@rerun/contracts'
import { skillMarkdownBody } from '@/lib/presets/skill-markdown'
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
        form.set(`file:${index}:body`, file.text ?? file.blob ?? '')
    })
    return form
}

// JSON scalars, the encoding authoredSkillMarkdown writes and parseSkillMeta reads back exactly.
export function withFrontmatter(files: EditorFile[], meta: { name: string; description: string }): EditorFile[] {
    return files.map(file => (file.path === SKILL_MD ? { ...file, text: `---\nname: ${quote(meta.name)}\ndescription: ${quote(meta.description)}\n---\n\n${skillMarkdownBody(file.text ?? '')}\n` } : file))
}

export function checkedPath(raw: string): string {
    const path = normalizeSkillArchivePath(raw.trim())
    if (!path) throw new Error('Give the file a name.')
    const error = skillArchiveEntryError({ path, type: 'File', size: 0 })
    if (error) throw new Error(error)
    return path
}

export function renameEditorFile(files: EditorFile[], from: string, to: string): EditorFile[] {
    if (from === to) return files
    if (from === SKILL_MD) throw new Error('SKILL.md keeps its name: it is what makes the folder a skill.')
    const path = checkedPath(to)
    if (path === from) return files
    if (files.some(file => file.path === path)) throw new Error(`${path} already exists`)
    return files.map(file => (file.path === from ? { ...file, path } : file))
}

export function addEmptyEditorFile(files: EditorFile[], rawPath: string): { files: EditorFile[]; path: string } {
    const path = checkedPath(rawPath)
    if (files.some(file => file.path === path)) throw new Error(`${path} already exists`)
    return { files: [...files, { path, executable: false, text: '', blob: null }], path }
}

// An upload replaces a file of the same path, the way copying into a folder does.
export function mergeEditorFiles(files: EditorFile[], incoming: EditorFile[]): EditorFile[] {
    const replaced = new Map(incoming.map(file => [file.path, file]))
    const kept = files.map(file => replaced.get(file.path) ?? file)
    return [...kept, ...incoming.filter(file => !files.some(existing => existing.path === file.path))]
}

export function editorFileBytes(file: EditorFile): number {
    if (file.text !== null) return new TextEncoder().encode(file.text).byteLength
    return file.blob?.size ?? 0
}

export function sortedEditorFiles(files: EditorFile[]): EditorFile[] {
    return [...files].sort((a, b) => (a.path === SKILL_MD ? -1 : b.path === SKILL_MD ? 1 : a.path.localeCompare(b.path)))
}
