'use client'

import type { LibrarySkillListEntry } from '@/app/api/_actions/library-skill.actions'
import { AreaChip } from '@/components/presets/store-parts'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { SearchIcon } from '@/lib/icons'
import { PRESET_AREAS, type PresetArea } from '@/lib/presets/areas'
import { cn } from '@/lib/utils'
import { Badge } from '@rerun/ui/primitives'
import { useState } from 'react'

import { matchesLibrarySkill } from './library-skill-filter'

type BuildSkillChecklistProps = {
    skills: LibrarySkillListEntry[]
    picked: ReadonlySet<string>
    disabled: boolean
    onToggle: (skillId: string) => void
}

export function BuildSkillChecklist({ skills, picked, disabled, onToggle }: BuildSkillChecklistProps) {
    const [query, setQuery] = useState('')
    const [area, setArea] = useState<PresetArea | null>(null)
    const needle = query.trim()
    const visible = skills.filter(skill => matchesLibrarySkill(skill, needle, area))

    if (skills.length === 0) return <p className="rounded-md border border-dashed px-3 py-3 text-xs text-muted-foreground">The library has no skill yet. An admin publishes them from the store’s Skills section.</p>

    return (
        <div className="flex flex-col gap-2">
            <div className="relative">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input aria-label="Search skills" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search skills…" className="h-8 pl-8 text-xs" />
            </div>
            <div className="flex flex-wrap items-center gap-1.5 max-sm:hidden">
                <AreaChip label="All areas" active={area === null} onClick={() => setArea(null)} />
                {PRESET_AREAS.map(candidate => (
                    <AreaChip key={candidate} label={candidate} active={area === candidate} onClick={() => setArea(area === candidate ? null : candidate)} />
                ))}
            </div>
            <div className="flex flex-col gap-1">
                {visible.length === 0 ? (
                    <p className="py-3 text-center text-xs text-muted-foreground">No skill matches{needle ? ` “${needle}”` : ''}{area ? ` in ${area}` : ''}.</p>
                ) : (
                    visible.map(skill => <SkillCheckRow key={skill.id} skill={skill} checked={picked.has(skill.id)} disabled={disabled} onToggle={() => onToggle(skill.id)} />)
                )}
            </div>
        </div>
    )
}

function SkillCheckRow({ skill, checked, disabled, onToggle }: { skill: LibrarySkillListEntry; checked: boolean; disabled: boolean; onToggle: () => void }) {
    const scripts = skill.manifest.filter(entry => entry.executable).length

    return (
        <label className={cn('flex w-full items-center gap-3 rounded-md border border-transparent px-2 py-2 transition-colors', disabled ? 'cursor-not-allowed opacity-55' : 'cursor-pointer hover:bg-foreground/5', checked && 'border-primary/40 bg-primary/5')}>
            <Checkbox size="sm" checked={checked} disabled={disabled} onCheckedChange={onToggle} />
            <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm font-medium">{skill.name}</span>
                <span className="line-clamp-2 text-xs text-muted-foreground">{skill.description}</span>
            </span>
            <span className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                {scripts > 0 && (
                    <Badge size="xs" tone="neutral" glow={false} className="max-sm:hidden">
                        {scripts} script{scripts === 1 ? '' : 's'}
                    </Badge>
                )}
                {checked && (
                    <Badge size="xs" tone="brand" glow={false}>
                        linked
                    </Badge>
                )}
            </span>
        </label>
    )
}
