import { describe, expect, it } from 'vitest'
import { matchesLibrarySkill } from './library-skill-filter'

const skill = { name: 'Weekly status', description: 'The house format for client status', tags: ['Ops', 'client'] }

describe('matchesLibrarySkill', () => {
    it('matches on name, description and tags, case-insensitively', () => {
        expect(matchesLibrarySkill(skill, 'weekly', null)).toBe(true)
        expect(matchesLibrarySkill(skill, 'house format', null)).toBe(true)
        expect(matchesLibrarySkill(skill, 'CLIENT', null)).toBe(true)
        expect(matchesLibrarySkill(skill, 'invoice', null)).toBe(false)
    })

    it('filters by area through the tags, like presets', () => {
        expect(matchesLibrarySkill(skill, '', 'Ops')).toBe(true)
        expect(matchesLibrarySkill(skill, '', 'Engineering')).toBe(false)
    })
})
