import { parseSkillMeta } from '@/lib/presets/skill-markdown'
import type { SkillFile } from '@/lib/skills/archive'
import { skillContentHash } from './format'
import type { RepoLibrarySnapshot } from './repo-archive'

export type ExistingLibrarySkill = { id: string; name: string; sourcePath: string; sourceHash: string | null; revision: number; tags: string[] }

export type LibrarySyncStep =
    | { kind: 'create'; path: string; files: SkillFile[]; hash: string }
    | { kind: 'adopt'; path: string; skillId: string; files: SkillFile[]; hash: string }
    | { kind: 'update'; path: string; skillId: string; currentRevision: number; tags: string[]; files: SkillFile[]; hash: string }
    | { kind: 'touch'; path: string; skillId: string; hash: string }
    | { kind: 'detach'; path: string; skillId: string }
    | { kind: 'skip'; path: string; reason: string }

function skillNameOf(files: SkillFile[]): string {
    const skillMd = files.find(file => file.path === 'SKILL.md')
    return skillMd ? parseSkillMeta(new TextDecoder().decode(skillMd.bytes), '').name.trim().toLowerCase() : ''
}

// What one sync does, decided without I/O. A skill is never deleted by a sync: a folder that left
// the repository detaches its skill, which stays in the store as an ordinary one. A folder renamed
// in the repository (same SKILL.md name, new path) moves its skill instead of detaching it, so its
// coworker links stay. Detaches come first: they free the names the creates after them may need.
export function planLibrarySync(input: { snapshot: RepoLibrarySnapshot; existing: ExistingLibrarySkill[]; adoptions: Record<string, string>; skippedPaths: string[] }): LibrarySyncStep[] {
    const skipped = new Set(input.skippedPaths)
    const folders = input.snapshot.skills.filter(folder => !skipped.has(folder.path))
    const byPath = new Map(input.existing.map(skill => [skill.sourcePath, skill]))
    const present = new Set(input.snapshot.skills.map(folder => folder.path))
    const problemPaths = new Set(input.snapshot.problems.map(problem => problem.path))
    const leaving = input.existing.filter(skill => !present.has(skill.sourcePath) && !problemPaths.has(skill.sourcePath))
    const leavingByName = new Map(leaving.map(skill => [skill.name.trim().toLowerCase(), skill]))
    const moved = new Set<string>()

    const steps: LibrarySyncStep[] = []
    const publishing: LibrarySyncStep[] = []
    for (const folder of folders) {
        const hash = skillContentHash(folder.files)
        const existing = byPath.get(folder.path)
        const candidate = existing ? undefined : leavingByName.get(skillNameOf(folder.files))
        const renamedFrom = candidate && !moved.has(candidate.id) ? candidate : undefined
        if (existing) {
            publishing.push(existing.sourceHash === hash ? { kind: 'touch', path: folder.path, skillId: existing.id, hash } : { kind: 'update', path: folder.path, skillId: existing.id, currentRevision: existing.revision, tags: existing.tags, files: folder.files, hash })
        } else if (renamedFrom) {
            moved.add(renamedFrom.id)
            publishing.push({ kind: 'update', path: folder.path, skillId: renamedFrom.id, currentRevision: renamedFrom.revision, tags: renamedFrom.tags, files: folder.files, hash })
        } else if (input.adoptions[folder.path]) {
            publishing.push({ kind: 'adopt', path: folder.path, skillId: input.adoptions[folder.path], files: folder.files, hash })
        } else {
            publishing.push({ kind: 'create', path: folder.path, files: folder.files, hash })
        }
    }

    for (const skill of leaving) if (!moved.has(skill.id)) steps.push({ kind: 'detach', path: skill.sourcePath, skillId: skill.id })
    steps.push(...publishing)
    for (const problem of input.snapshot.problems) steps.push({ kind: 'skip', path: problem.path, reason: problem.reason })
    return steps
}
