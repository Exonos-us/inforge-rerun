import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { extract } from 'tar'
import { createSkillArchiveTally, SKILL_ARCHIVE_ROOT_FILE, type SkillArchiveTally } from '@rerun/contracts'
import { readFolderFiles, type SkillFile } from '@/lib/skills/archive'
import { LibraryError } from './errors'
import { isSkillFolderName, LIBRARY_MANIFEST_FILE, MAX_LIBRARY_MANIFEST_BYTES } from './format'

export const MAX_LIBRARY_KEPT_BYTES = 200 * 1024 * 1024
export const MAX_LIBRARY_SKILLS = 100

export type RepoSkillFolder = { path: string; files: SkillFile[] }
export type RepoSkillProblem = { path: string; reason: string }
export type RepoLibrarySnapshot = { manifestText: string | null; skills: RepoSkillFolder[]; problems: RepoSkillProblem[]; coworkers: number; teams: number }

type FolderState = { tally: SkillArchiveTally; error: string | null }

// The slash is required: a file directly under skills/ (a README) is not a skill folder.
const SKILL_ENTRY = /^skills\/([^/]+)\/(.*)$/
const PRESET_ENTRY = /^(coworkers|teams)\/([^/]+)\//

// A GitHub tarball holds the whole repository under one top folder. Only rerun-library.yaml and
// skills/*/ are kept; everything else (tests, docs, GitHub's pax_global_header) is dropped before
// any rule applies, so a link in docs/ never rejects the library. Each skill folder gets its own
// tally, the limits one uploaded skill has; a folder that breaks them is reported, not fatal.
export async function readLibraryTarball(tarball: Uint8Array): Promise<RepoLibrarySnapshot> {
    const dir = await mkdtemp(join(tmpdir(), 'rerun-library-'))
    try {
        const file = join(dir, 'repo.tar.gz')
        const out = join(dir, 'out')
        await mkdir(out)
        await writeFile(file, tarball)

        const folders = new Map<string, FolderState>()
        const coworkers = new Set<string>()
        const teams = new Set<string>()
        let kept = 0
        let refusal = null as { code: 'too_large' | 'invalid_library'; message: string } | null
        let manifestTooLarge = false

        await extract({
            file,
            cwd: out,
            strip: 1,
            preserveOwner: false,
            // Never throw from here: node-tar calls the filter from its header parser.
            filter: (path, entry) => {
                if (refusal) return false
                // tar 7 hands the filter the original path; it strips only when writing.
                const stripped = path.split('/').slice(1).join('/')
                const type = 'type' in entry ? entry.type : 'File'

                const preset = PRESET_ENTRY.exec(stripped)
                if (preset) {
                    ;(preset[1] === 'coworkers' ? coworkers : teams).add(preset[2])
                    return false
                }
                if (stripped === LIBRARY_MANIFEST_FILE) {
                    if (type !== 'File' || entry.size > MAX_LIBRARY_MANIFEST_BYTES) {
                        manifestTooLarge = true
                        return false
                    }
                    return true
                }
                const skill = SKILL_ENTRY.exec(stripped)
                if (!skill) return false
                const [, folder, rest = ''] = skill
                let state = folders.get(folder)
                if (!state) {
                    if (folders.size >= MAX_LIBRARY_SKILLS) {
                        refusal = { code: 'invalid_library', message: `The library holds more than ${MAX_LIBRARY_SKILLS} skills` }
                        return false
                    }
                    state = { tally: createSkillArchiveTally(), error: isSkillFolderName(folder) ? null : 'Folder names use lowercase letters, digits and hyphens' }
                    folders.set(folder, state)
                }
                if (state.error) return false
                const error = state.tally.add({ path: rest, type, size: entry.size })
                if (error) {
                    state.error = error
                    return false
                }
                if (type === 'File') {
                    kept += entry.size
                    if (kept > MAX_LIBRARY_KEPT_BYTES) {
                        refusal = { code: 'too_large', message: `The library's skills are larger than ${MAX_LIBRARY_KEPT_BYTES / 1024 / 1024} MB` }
                        return false
                    }
                }
                if ('type' in entry) entry.mode = type === 'Directory' || ((entry.mode ?? 0) & 0o111) ? 0o755 : 0o644
                return rest !== ''
            },
        }).catch(err => {
            throw new LibraryError('invalid_library', `The repository archive could not be read: ${err instanceof Error ? err.message : 'unknown error'}`)
        })
        if (refusal) throw new LibraryError(refusal.code, refusal.message)

        const skills: RepoSkillFolder[] = []
        const problems: RepoSkillProblem[] = []
        for (const [folder, state] of [...folders].sort(([a], [b]) => (a < b ? -1 : 1))) {
            const path = `skills/${folder}`
            if (state.error) {
                problems.push({ path, reason: state.error })
                continue
            }
            const files = (await readFolderFiles(join(out, 'skills', folder)).catch(() => [])).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
            // Checked before the tally's own finish(), whose message speaks of an archive root.
            if (!files.some(entry => entry.path === SKILL_ARCHIVE_ROOT_FILE)) {
                problems.push({ path, reason: 'No SKILL.md in this folder' })
                continue
            }
            const error = state.tally.finish()
            if (error) {
                problems.push({ path, reason: error })
                continue
            }
            skills.push({ path, files })
        }

        const manifestText = manifestTooLarge ? '' : await readFile(join(out, LIBRARY_MANIFEST_FILE), 'utf8').catch(() => null)
        return { manifestText, skills, problems, coworkers: coworkers.size, teams: teams.size }
    } finally {
        await rm(dir, { recursive: true, force: true })
    }
}
