import { MAX_SKILL_FILE_BYTES, MAX_SKILL_FOLDER_BYTES, MAX_SKILL_REFERENCE_FILES } from './skill.js'

// One entry as a tar reader reports it. `type` is node-tar's entry type ('File', 'Directory',
// 'SymbolicLink', ...); the UI reader maps a zip entry onto the same names.
export type SkillArchiveEntry = { path: string; type: string; size: number }

export const SKILL_ARCHIVE_ROOT_FILE = 'SKILL.md'

// Folders are free in bytes, so the entry count is what stops millions of empty ones.
export const MAX_SKILL_ARCHIVE_ENTRIES = 2 * MAX_SKILL_REFERENCE_FILES + 1

// The .tar.gz of a folder at the limit is larger than the folder: a 512-byte header plus up to 511
// bytes of padding per entry, the end blocks, and gzip's overhead on incompressible files.
export const MAX_SKILL_ARCHIVE_BYTES = MAX_SKILL_FOLDER_BYTES + (MAX_SKILL_ARCHIVE_ENTRIES + 1) * 1024 + 1024 * 1024

export function normalizeSkillArchivePath(path: string): string {
    return path.replace(/^\.\//, '').replace(/\/+$/, '')
}

function pathError(raw: string): string | null {
    if (raw.startsWith('/')) return `"${raw}" is an absolute path`
    if (raw.includes('\\')) return `"${raw}" has a backslash in its path`
    const path = normalizeSkillArchivePath(raw)
    const segments = path.split('/')
    if (segments.some(segment => segment === '' || segment === '..')) return `"${raw}" is not a path inside the skill`
    return null
}

// The engine runs this on every entry before extracting it, and the UI before storing a revision:
// the engine never trusts that the UI already did.
export function skillArchiveEntryError(entry: SkillArchiveEntry): string | null {
    if (normalizeSkillArchivePath(entry.path) === '') return null
    const badPath = pathError(entry.path)
    if (badPath) return badPath
    if (entry.type !== 'File' && entry.type !== 'Directory') return `"${entry.path}": a skill holds only files and folders`
    if (entry.type === 'File' && entry.size > MAX_SKILL_FILE_BYTES) return `"${entry.path}" is too large (max ${MAX_SKILL_FILE_BYTES / 1024 / 1024} MB per file)`
    return null
}

export type SkillArchiveTally = {
    // The first error wins and every later call returns it again, so a caller inside a filter that
    // must not throw can keep calling and check once at the end.
    add(entry: SkillArchiveEntry): string | null
    finish(): string | null
}

export function createSkillArchiveTally(): SkillArchiveTally {
    const paths = new Set<string>()
    let entries = 0
    let bytes = 0
    let error: string | null = null

    return {
        add(entry) {
            if (error) return error
            entries += 1
            if (entries > MAX_SKILL_ARCHIVE_ENTRIES) return (error = `The archive holds more than ${MAX_SKILL_ARCHIVE_ENTRIES} entries (files and folders)`)
            error = skillArchiveEntryError(entry)
            if (error || entry.type !== 'File') return error
            const path = normalizeSkillArchivePath(entry.path)
            if (paths.has(path)) return (error = `"${path}" appears twice in the archive`)
            paths.add(path)
            if (paths.size > MAX_SKILL_REFERENCE_FILES + 1) return (error = `A skill holds at most ${MAX_SKILL_REFERENCE_FILES} files besides SKILL.md`)
            bytes += entry.size
            if (bytes > MAX_SKILL_FOLDER_BYTES) return (error = `The skill is larger than ${MAX_SKILL_FOLDER_BYTES / 1024 / 1024} MB`)
            return null
        },
        finish() {
            if (error) return error
            if (!paths.has(SKILL_ARCHIVE_ROOT_FILE)) return 'The archive needs a SKILL.md at its root'
            return null
        },
    }
}
