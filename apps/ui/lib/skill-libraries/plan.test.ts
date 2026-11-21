import { describe, expect, it } from 'vitest'
import { planLibrarySync, type ExistingLibrarySkill } from './plan'
import type { RepoLibrarySnapshot } from './repo-archive'

const file = (text: string) => ({ path: 'SKILL.md', bytes: new TextEncoder().encode(text), executable: false })
const snapshot = (skills: Record<string, string>, problems: { path: string; reason: string }[] = []): RepoLibrarySnapshot => ({
    manifestText: 'format: 1\nname: Acme\n',
    skills: Object.entries(skills).map(([path, text]) => ({ path, files: [file(text)] })),
    problems,
    coworkers: 0,
    teams: 0,
})
const hashes = { same: '' }

describe('planLibrarySync', () => {
    it('creates a folder it has never seen', () => {
        const plan = planLibrarySync({ snapshot: snapshot({ 'skills/a': 'one' }), existing: [], adoptions: {}, skippedPaths: [] })
        expect(plan).toEqual([{ kind: 'create', path: 'skills/a', files: expect.any(Array), hash: expect.any(String) }])
    })

    it('adopts the skill the admin chose to replace', () => {
        const plan = planLibrarySync({ snapshot: snapshot({ 'skills/a': 'one' }), existing: [], adoptions: { 'skills/a': 'skill-9' }, skippedPaths: [] })
        expect(plan).toEqual([{ kind: 'adopt', path: 'skills/a', skillId: 'skill-9', files: expect.any(Array), hash: expect.any(String) }])
    })

    it('updates a changed skill with its revision and tags, and only touches an unchanged one', () => {
        const first = planLibrarySync({ snapshot: snapshot({ 'skills/a': 'one' }), existing: [], adoptions: {}, skippedPaths: [] })[0]
        hashes.same = first.kind === 'create' ? first.hash : ''
        const existing: ExistingLibrarySkill[] = [
            { id: 's-a', name: 'A', sourcePath: 'skills/a', sourceHash: hashes.same, revision: 3, tags: ['ops'] },
            { id: 's-b', name: 'B', sourcePath: 'skills/b', sourceHash: 'old', revision: 1, tags: [] },
        ]
        const plan = planLibrarySync({ snapshot: snapshot({ 'skills/a': 'one', 'skills/b': 'two' }), existing, adoptions: {}, skippedPaths: [] })
        expect(plan).toEqual([
            { kind: 'touch', path: 'skills/a', skillId: 's-a', hash: hashes.same },
            { kind: 'update', path: 'skills/b', skillId: 's-b', currentRevision: 1, tags: [], files: expect.any(Array), hash: expect.any(String) },
        ])
    })

    it('detaches a skill whose folder left the repository', () => {
        const existing: ExistingLibrarySkill[] = [{ id: 's-gone', name: 'Gone', sourcePath: 'skills/gone', sourceHash: 'h', revision: 2, tags: [] }]
        expect(planLibrarySync({ snapshot: snapshot({}), existing, adoptions: {}, skippedPaths: [] })).toEqual([{ kind: 'detach', path: 'skills/gone', skillId: 's-gone' }])
    })

    it('moves a skill whose folder was renamed, keeping its id', () => {
        const md = '---\nname: "Weekly"\ndescription: "x"\n---\n\nbody\n'
        const existing: ExistingLibrarySkill[] = [{ id: 's-w', name: 'Weekly', sourcePath: 'skills/old-name', sourceHash: 'h', revision: 4, tags: ['ops'] }]
        const plan = planLibrarySync({ snapshot: snapshot({ 'skills/new-name': md }), existing, adoptions: {}, skippedPaths: [] })
        expect(plan).toEqual([{ kind: 'update', path: 'skills/new-name', skillId: 's-w', currentRevision: 4, tags: ['ops'], files: expect.any(Array), hash: expect.any(String) }])
    })

    it('lets only one new folder claim a leaving skill with the same name', () => {
        const md = '---\nname: "Weekly"\ndescription: "x"\n---\n\nbody\n'
        const existing: ExistingLibrarySkill[] = [{ id: 's-w', name: ' Weekly ', sourcePath: 'skills/old-name', sourceHash: 'h', revision: 4, tags: [] }]
        const plan = planLibrarySync({ snapshot: snapshot({ 'skills/copy-a': md, 'skills/copy-b': md }), existing, adoptions: {}, skippedPaths: [] })
        expect(plan.map(step => step.kind).sort()).toEqual(['create', 'update'])
    })

    it('puts detaches before creates', () => {
        const existing: ExistingLibrarySkill[] = [{ id: 's-x', name: 'X', sourcePath: 'skills/x', sourceHash: 'h', revision: 1, tags: [] }]
        const plan = planLibrarySync({ snapshot: snapshot({ 'skills/y': 'other' }), existing, adoptions: {}, skippedPaths: [] })
        expect(plan.map(step => step.kind)).toEqual(['detach', 'create'])
    })

    it('leaves out the folders the admin skipped at connect', () => {
        expect(planLibrarySync({ snapshot: snapshot({ 'skills/a': 'one' }), existing: [], adoptions: {}, skippedPaths: ['skills/a'] })).toEqual([])
    })

    it('keeps a skill whose folder is invalid, and reports why', () => {
        const existing: ExistingLibrarySkill[] = [{ id: 's-bad', name: 'Bad', sourcePath: 'skills/bad', sourceHash: 'h', revision: 2, tags: [] }]
        const plan = planLibrarySync({ snapshot: snapshot({}, [{ path: 'skills/bad', reason: 'too large' }]), existing, adoptions: {}, skippedPaths: [] })
        expect(plan).toEqual([{ kind: 'skip', path: 'skills/bad', reason: 'too large' }])
    })
})
