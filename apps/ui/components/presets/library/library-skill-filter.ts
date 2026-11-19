import { hasArea, type PresetArea } from '@/lib/presets/areas'

export function matchesLibrarySkill(skill: { name: string; description: string; tags: string[] }, needle: string, area: PresetArea | null): boolean {
    if (area && !hasArea(skill.tags, area)) return false
    if (!needle) return true
    return [skill.name, skill.description, ...skill.tags].join(' ').toLowerCase().includes(needle.toLowerCase())
}
