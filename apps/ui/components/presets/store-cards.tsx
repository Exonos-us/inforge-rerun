'use client'

import type { CoworkerPresetView, TeamPresetView } from '@/app/api/_services/preset.service'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { hasArea, PRESET_AREAS } from '@/lib/presets/areas'

import { presetGlyph } from './preset-icons'
import type { StoreLibrary } from './PresetStoreList'
import { StoreCard, TagRow } from './store-parts'

export function presetLibrarySkillCount(preset: CoworkerPresetView, library: StoreLibrary | null | undefined): number {
    return library ? preset.librarySkillIds.filter(id => library.skills.some(skill => skill.id === id)).length : preset.librarySkillIds.length
}

export function presetSkillCount(preset: CoworkerPresetView, library: StoreLibrary | null | undefined): number {
    return preset.summary.skills.length + preset.authoredSkills.length + presetLibrarySkillCount(preset, library)
}

export function CoworkerCard({ preset, library, onOpen }: { preset: CoworkerPresetView; library: StoreLibrary | null; onOpen: () => void }) {
    const skills = presetSkillCount(preset, library)
    const routines = preset.summary.schedules.length
    const counts = [skills ? `${skills} skill${skills === 1 ? '' : 's'}` : null, routines ? `${routines} routine${routines === 1 ? '' : 's'}` : null].filter(Boolean).join(' · ')

    return (
        <StoreCard onOpen={onOpen}>
            <div className="flex items-center gap-2.5">
                <span className="grid size-9 shrink-0 place-items-center rounded-md bg-muted text-lg">{presetGlyph(preset.icon)}</span>
                <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{preset.name}</div>
                    <div className="truncate text-[11px] text-muted-foreground">{preset.role || 'Coworker'}</div>
                </div>
            </div>
            <p className="line-clamp-2 min-h-8 text-xs text-muted-foreground">{preset.description || 'No description yet — write the card’s pitch on its page.'}</p>
            <TagRow tags={preset.tags} />
            <div className="mt-auto flex items-center gap-2 pt-0.5">
                <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">{counts}</span>
                <Button
                    size="xs"
                    variant="secondary"
                    onClick={event => {
                        event.stopPropagation()
                        onOpen()
                    }}
                >
                    Open
                </Button>
            </div>
        </StoreCard>
    )
}

export function TeamCard({ team, presets, onEdit, onHire }: { team: TeamPresetView; presets: CoworkerPresetView[]; onEdit: () => void; onHire: () => void }) {
    const members = team.members.map(member => ({ member, preset: presets.find(candidate => candidate.id === member.presetId) }))
    const seats = team.members.reduce((sum, member) => sum + member.count, 0)
    const summary = members.map(({ member, preset }) => `${member.count > 1 ? `${member.count} × ` : ''}${preset?.role || preset?.name || 'Missing preset'}`).join(' · ')
    // The card wears the team's own tags, padded with its members' areas so an untagged team still says what it is.
    const memberAreas = PRESET_AREAS.filter(candidate => members.some(({ preset }) => preset && hasArea(preset.tags, candidate)) && !hasArea(team.tags, candidate))
    const tags = [...team.tags, ...memberAreas]

    return (
        <StoreCard onOpen={onEdit} className="bg-gradient-to-b from-muted/40 to-card">
            <div className="flex items-center gap-2.5">
                <TeamFacepile team={team} presets={presets} />
                <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{team.name}</div>
                    <div className="truncate text-[11px] text-muted-foreground">{summary || 'Empty team'}</div>
                </div>
            </div>
            {team.description && <p className="line-clamp-2 text-xs text-muted-foreground">{team.description}</p>}
            <TagRow tags={tags} />
            <div className="mt-auto flex items-center gap-2 pt-0.5">
                <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
                    {seats} coworker{seats === 1 ? '' : 's'}
                </span>
                <Button
                    size="xs"
                    variant="secondary"
                    onClick={event => {
                        event.stopPropagation()
                        onEdit()
                    }}
                >
                    Edit
                </Button>
                <Button
                    size="xs"
                    onClick={event => {
                        event.stopPropagation()
                        onHire()
                    }}
                >
                    Hire team
                </Button>
            </div>
        </StoreCard>
    )
}

function TeamFacepile({ team, presets }: { team: TeamPresetView; presets: CoworkerPresetView[] }) {
    const glyphs = team.members.flatMap(member => {
        const preset = presets.find(candidate => candidate.id === member.presetId)
        return Array.from({ length: member.count }, () => presetGlyph(preset?.icon ?? null))
    })
    return (
        <span className="flex shrink-0">
            {glyphs.slice(0, 5).map((glyph, index) => (
                <span key={index} className={`grid size-8 place-items-center rounded-full border-2 border-background bg-muted text-base ${index > 0 ? '-ml-2.5' : ''}`}>
                    {glyph}
                </span>
            ))}
        </span>
    )
}

export function StoreSkeleton() {
    return (
        <div className="flex flex-col gap-4 p-4">
            <div className="flex items-center gap-2">
                <Skeleton className="h-8 flex-1" />
                <Skeleton className="h-8 w-40" />
            </div>
            <div className="flex gap-1.5">
                {Array.from({ length: 6 }, (_, index) => (
                    <Skeleton key={index} className="h-5 w-16 rounded-full" />
                ))}
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {Array.from({ length: 6 }, (_, index) => (
                    <div key={index} className="space-y-2 rounded-lg border p-3">
                        <div className="flex items-center gap-2.5">
                            <Skeleton className="size-9 rounded-md" />
                            <div className="flex-1 space-y-1.5">
                                <Skeleton className="h-3.5 w-24" />
                                <Skeleton className="h-2.5 w-16" />
                            </div>
                        </div>
                        <Skeleton className="h-8 w-full" />
                        <Skeleton className="h-4 w-28 rounded-full" />
                    </div>
                ))}
            </div>
        </div>
    )
}
