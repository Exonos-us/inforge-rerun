import { describe, expect, it } from 'vitest'
import { isSkillFolderName, parseLibraryManifest, skillContentHash } from './format'

const encode = (text: string) => new TextEncoder().encode(text)

describe('parseLibraryManifest', () => {
    it('reads format, name and description and ignores nested keys', () => {
        const result = parseLibraryManifest('format: 1\nname: Acme\ndescription: "Skills # for Acme"\nmaintainers:\n  - role: Architect\n')
        expect(result).toEqual({ ok: true, manifest: { format: 1, name: 'Acme', description: 'Skills # for Acme' } })
    })

    it('strips a trailing comment from an unquoted value', () => {
        const result = parseLibraryManifest('format: 1   # required\nname: Acme # shown in the store\n')
        expect(result).toMatchObject({ ok: true, manifest: { name: 'Acme' } })
    })

    it('treats a block scalar description as empty rather than ">"', () => {
        const result = parseLibraryManifest('format: 1\nname: Acme\ndescription: >\n  long text\n')
        expect(result).toMatchObject({ ok: true, manifest: { description: '' } })
    })

    it('ignores a byte order mark', () => {
        expect(parseLibraryManifest('\uFEFFformat: 1\nname: Acme\n')).toMatchObject({ ok: true, manifest: { name: 'Acme' } })
    })

    it('says the file is missing', () => {
        expect(parseLibraryManifest(null)).toMatchObject({ ok: false, problem: 'missing' })
    })

    it('refuses a format it does not know', () => {
        expect(parseLibraryManifest('format: 2\nname: Acme\n')).toMatchObject({ ok: false, problem: 'unknown_format' })
    })

    it('needs a format and a name', () => {
        expect(parseLibraryManifest('name: Acme\n')).toMatchObject({ ok: false, problem: 'unreadable' })
        expect(parseLibraryManifest('format: 1\n')).toMatchObject({ ok: false, problem: 'unreadable' })
    })
})

describe('isSkillFolderName', () => {
    it('accepts lowercase words joined by hyphens', () => {
        expect(isSkillFolderName('weekly-status')).toBe(true)
        expect(isSkillFolderName('a1')).toBe(true)
    })

    it('refuses anything else', () => {
        for (const name of ['Weekly', 'weekly_status', '-x', 'x-', 'a--b', '', '.hidden']) expect(isSkillFolderName(name)).toBe(false)
    })
})

describe('skillContentHash', () => {
    const a = { path: 'SKILL.md', bytes: encode('one'), executable: false }
    const b = { path: 'scripts/run.sh', bytes: encode('two'), executable: true }

    it('does not depend on file order', () => {
        expect(skillContentHash([a, b])).toBe(skillContentHash([b, a]))
    })

    it('changes with content, path or the executable bit', () => {
        const base = skillContentHash([a, b])
        expect(skillContentHash([a, { ...b, bytes: encode('three') }])).not.toBe(base)
        expect(skillContentHash([a, { ...b, path: 'scripts/go.sh' }])).not.toBe(base)
        expect(skillContentHash([a, { ...b, executable: false }])).not.toBe(base)
    })
})
