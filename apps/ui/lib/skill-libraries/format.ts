import { createHash } from 'node:crypto'
import type { SkillFile } from '@/lib/skills/archive'

export const LIBRARY_MANIFEST_FILE = 'rerun-library.yaml'
export const LIBRARY_FORMAT_VERSION = 1
export const MAX_LIBRARY_MANIFEST_BYTES = 64 * 1024

const SKILL_FOLDER_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export type LibraryManifest = { format: number; name: string; description: string }
export type LibraryManifestResult = { ok: true; manifest: LibraryManifest } | { ok: false; problem: 'missing' | 'unreadable' | 'unknown_format'; detail: string }

// Only top-level scalars are read: the format has nested keys (maintainers) this version ignores,
// and a full YAML parser is not worth a dependency for three fields.
function scalar(raw: string): string {
    const value = raw.trim()
    const quote = value[0]
    if (quote === '"' || quote === "'") {
        const end = value.indexOf(quote, 1)
        return end > 0 ? value.slice(1, end) : value.slice(1)
    }
    const bare = value.replace(/\s+#.*$/, '').trim()
    return bare === '>' || bare === '|' || bare.startsWith('>-') || bare.startsWith('|-') ? '' : bare
}

export function parseLibraryManifest(text: string | null): LibraryManifestResult {
    if (text === null) return { ok: false, problem: 'missing', detail: `No ${LIBRARY_MANIFEST_FILE} at the root of the repository` }
    const fields = new Map<string, string>()
    for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
        const match = /^([A-Za-z][\w-]*):(.*)$/.exec(line)
        if (match) fields.set(match[1], scalar(match[2]))
    }
    const rawFormat = fields.get('format')
    const format = Number(rawFormat)
    if (!rawFormat || !Number.isInteger(format)) return { ok: false, problem: 'unreadable', detail: `${LIBRARY_MANIFEST_FILE} needs "format: ${LIBRARY_FORMAT_VERSION}"` }
    if (format !== LIBRARY_FORMAT_VERSION) return { ok: false, problem: 'unknown_format', detail: `This library uses format ${format}; this Rerun reads format ${LIBRARY_FORMAT_VERSION}` }
    const name = fields.get('name') ?? ''
    if (!name) return { ok: false, problem: 'unreadable', detail: `${LIBRARY_MANIFEST_FILE} needs a name` }
    return { ok: true, manifest: { format, name: name.slice(0, 100), description: (fields.get('description') ?? '').slice(0, 500) } }
}

export function isSkillFolderName(name: string): boolean {
    return SKILL_FOLDER_NAME.test(name)
}

const sha256 = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex')

// Same files, same hash, whatever order the tarball listed them in: a sync republishes a skill
// only when this changes.
export function skillContentHash(files: SkillFile[]): string {
    const lines = files
        .map(file => `${file.path}\0${file.executable ? 1 : 0}\0${sha256(file.bytes)}`)
        .sort()
        .join('\n')
    return sha256(lines)
}
