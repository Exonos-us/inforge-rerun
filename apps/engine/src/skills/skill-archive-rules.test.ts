import { describe, expect, it } from 'vitest'
import { createSkillArchiveTally, isLibrarySkillSlug, librarySkillSlug, MAX_SKILL_FILE_BYTES, MAX_SKILL_ARCHIVE_ENTRIES, MAX_SKILL_FOLDER_BYTES, MAX_SKILL_REFERENCE_FILES, skillArchiveEntryError } from '@rerun/contracts'

const file = (path: string, size = 10) => ({ path, type: 'File', size })

describe('skillArchiveEntryError', () => {
    it('accepts plain files and directories at any depth', () => {
        expect(skillArchiveEntryError(file('SKILL.md'))).toBeNull()
        expect(skillArchiveEntryError(file('scripts/pull.py'))).toBeNull()
        expect(skillArchiveEntryError({ path: 'scripts/', type: 'Directory', size: 0 })).toBeNull()
    })

    it.each(['/etc/passwd', '../x', 'a/../../x', 'a\\b', 'a//b'])('refuses the path %s', path => {
        expect(skillArchiveEntryError(file(path))).toMatch(/path/i)
    })

    it.each(['SymbolicLink', 'Link', 'CharacterDevice', 'BlockDevice', 'FIFO'])('refuses a %s entry', type => {
        expect(skillArchiveEntryError({ path: 'x', type, size: 0 })).toMatch(/only files and folders/i)
    })

    it('refuses a file over the per-file limit', () => {
        expect(skillArchiveEntryError(file('big.bin', MAX_SKILL_FILE_BYTES + 1))).toMatch(/too large/i)
    })
})

describe('createSkillArchiveTally', () => {
    it('passes a folder with SKILL.md at its root', () => {
        const tally = createSkillArchiveTally()
        expect(tally.add(file('SKILL.md'))).toBeNull()
        expect(tally.add(file('scripts/a.sh'))).toBeNull()
        expect(tally.finish()).toBeNull()
    })

    it('needs SKILL.md at the root, not deeper', () => {
        const tally = createSkillArchiveTally()
        tally.add(file('skill/SKILL.md'))
        expect(tally.finish()).toMatch(/SKILL\.md/)
    })

    it('refuses the same path twice', () => {
        const tally = createSkillArchiveTally()
        tally.add(file('SKILL.md'))
        expect(tally.add(file('./SKILL.md'))).toMatch(/twice/i)
    })

    it('refuses too many files', () => {
        const tally = createSkillArchiveTally()
        let error: string | null = null
        for (let index = 0; index <= MAX_SKILL_REFERENCE_FILES + 1 && !error; index += 1) error = tally.add(file(`f${index}.md`))
        expect(error).toMatch(/files/i)
    })

    it('counts folders too, so empty directories cannot pile up', () => {
        const tally = createSkillArchiveTally()
        let error: string | null = null
        for (let index = 0; index <= MAX_SKILL_ARCHIVE_ENTRIES && !error; index += 1) error = tally.add({ path: `d${index}/`, type: 'Directory', size: 0 })
        expect(error).toMatch(/entries/i)
        expect(tally.finish()).toMatch(/entries/i)
    })

    it('refuses a folder over the total limit, counted as entries arrive', () => {
        const tally = createSkillArchiveTally()
        const chunk = MAX_SKILL_FILE_BYTES
        let error: string | null = null
        for (let index = 0; index * chunk <= MAX_SKILL_FOLDER_BYTES && !error; index += 1) error = tally.add(file(`part${index}.bin`, chunk))
        expect(error).toMatch(/MB/)
    })
})

describe('isLibrarySkillSlug', () => {
    it('matches only lib-<uuid>', () => {
        const slug = librarySkillSlug('0b9c3c4e-7f2a-4e51-9a57-6c1d2f0e8a11')
        expect(slug).toBe('lib-0b9c3c4e-7f2a-4e51-9a57-6c1d2f0e8a11')
        expect(isLibrarySkillSlug(slug)).toBe(true)
        expect(isLibrarySkillSlug('lib-checks')).toBe(false)
        expect(isLibrarySkillSlug('weekly-status')).toBe(false)
    })
})
