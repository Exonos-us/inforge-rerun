'use client'

import type { LibrarySkillListEntry } from '@/app/api/_actions/library-skill.actions'
import type { PresetStoreView } from '@/app/api/_actions/preset.actions'
import type { CoworkerPresetView, TeamPresetView } from '@/app/api/_services/preset.service'
import type { SkillLibraryCard } from '@/app/api/_services/skill-library.service'
import { LibrariesLoadError, LibrariesSection } from '@/components/presets/libraries/LibrariesSection'
import { AddButton, EmptyPitch, Group } from '@/components/connections/AiProvidersPanel'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PanelScroller } from '@/components/ui/panel-list'
import { SearchIcon } from '@/lib/icons'
import { hasArea, PRESET_AREAS, type PresetArea } from '@/lib/presets/areas'
import { useMemo, useState } from 'react'

import { LibrarySkillsSection } from './library/LibrarySkillsSection'
import { matchesLibrarySkill } from './library/library-skill-filter'
import { CoworkerCard, StoreSkeleton, TeamCard } from './store-cards'
import { AreaChip, SectionTitle, StoreActionCard } from './store-parts'

// The store's front page: a search, the area filters, then cards — teams first because they are
// the reason the store exists, then every coworker, then the company's skills. Built to be browsed
// at a hundred cards: the grid scrolls, the search is how you move.
type StoreKind = 'all' | 'teams' | 'coworkers' | 'skills'

export type StoreLibrary = { skills: LibrarySkillListEntry[]; isAdmin: boolean; libraries: SkillLibraryCard[] | null }

type PresetStoreListProps = {
    store: PresetStoreView | null
    onOpenPreset: (presetId: string) => void
    onHireTeam: (teamId: string) => void
    onEditTeam: (teamId: string | null) => void
    onNewTeam: () => void
    onNewCoworker: () => void
    library: StoreLibrary | null
    onOpenSkill: (skillId: string) => void
    onNewSkill?: () => void
    onBuildCoworker?: () => void
    onOpenLibrary: (libraryId: string) => void
    onConnectLibrary?: () => void
    onRetryLibraries: () => void
}

export function PresetStoreList({ store, onOpenPreset, onHireTeam, onEditTeam, onNewTeam, onNewCoworker, library, onOpenSkill, onNewSkill, onBuildCoworker, onOpenLibrary, onConnectLibrary, onRetryLibraries }: PresetStoreListProps) {
    const [query, setQuery] = useState('')
    const [pickedKind, setKind] = useState<StoreKind>('all')
    const kind = pickedKind === 'skills' && !library ? 'all' : pickedKind
    const [area, setArea] = useState<PresetArea | null>(null)

    const needle = query.trim().toLowerCase()
    const showTeams = kind === 'all' || kind === 'teams'
    const showCoworkers = kind === 'all' || kind === 'coworkers'
    const showSkills = kind === 'all' || kind === 'skills'
    const teams = useMemo(() => (store?.teams ?? []).filter(team => showTeams && matchesTeam(team, store?.presets ?? [], needle, area)), [store, showTeams, needle, area])
    const presets = useMemo(() => (store?.presets ?? []).filter(preset => showCoworkers && matchesPreset(preset, needle, area)), [store, showCoworkers, needle, area])
    const skills = useMemo(() => (library?.skills ?? []).filter(skill => showSkills && matchesLibrarySkill(skill, needle, area)), [library, showSkills, needle, area])
    const pendingSyncs = useMemo(() => (library?.skills ?? []).reduce((sum, skill) => sum + skill.pending, 0), [library])
    const canNewSkill = Boolean(library?.isAdmin && onNewSkill)
    const librariesFailed = Boolean(library && library.libraries === null)
    const connectLibrary = library?.isAdmin && !librariesFailed ? onConnectLibrary : undefined
    const libraries = useMemo(() => (library?.libraries ?? []).filter(candidate => showSkills && area === null && matchesLibrary(candidate, needle)), [library, showSkills, area, needle])
    const libraryNames = useMemo(() => new Map((library?.libraries ?? []).map(candidate => [candidate.id, candidate.name])), [library])

    if (!store) return <StoreSkeleton />

    if (store.presets.length === 0 && store.teams.length === 0 && (library?.skills.length ?? 0) === 0 && (library?.libraries?.length ?? 0) === 0 && !librariesFailed) {
        return (
            <PanelScroller className="flex flex-col gap-6 p-4">
                <Group title="Coworkers">
                    <EmptyPitch
                        text="The store is empty. Save a live coworker as a preset: its soul, skills and routines become a definition you can hire again."
                        actions={
                            <div className="flex flex-wrap items-center gap-2">
                                <AddButton label="New coworker" onClick={onNewCoworker} />
                                {onBuildCoworker && <AddButton label="Build from scratch" onClick={onBuildCoworker} />}
                                {canNewSkill && <AddButton label="New skill" onClick={onNewSkill} />}
                                {connectLibrary && <AddButton label="Connect a library" onClick={connectLibrary} />}
                            </div>
                        }
                    />
                </Group>
                <p className="text-xs text-muted-foreground">A preset stores the definition, never credentials and never memory: every hire starts fresh, wired the same way.</p>
            </PanelScroller>
        )
    }

    const filtering = needle !== '' || area !== null

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex flex-col gap-2 border-b px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                    <div className="relative min-w-48 flex-1">
                        <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                        <Input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search teams, coworkers, skills…" className="h-8 pl-8 text-xs" aria-label="Search the store" />
                    </div>
                    <div className="flex rounded-md bg-muted p-0.5">
                        {(library ? (['all', 'teams', 'coworkers', 'skills'] as const) : (['all', 'teams', 'coworkers'] as const)).map(option => (
                            <button key={option} type="button" aria-pressed={kind === option} className={`rounded-[5px] px-2.5 py-1 text-xs capitalize transition-colors ${kind === option ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`} onClick={() => setKind(option)}>
                                {option}
                            </button>
                        ))}
                    </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                    <AreaChip label="All areas" active={area === null} onClick={() => setArea(null)} />
                    {PRESET_AREAS.map(candidate => (
                        <AreaChip key={candidate} label={candidate} active={area === candidate} onClick={() => setArea(area === candidate ? null : candidate)} />
                    ))}
                </div>
            </div>

            <PanelScroller className="flex flex-col gap-5 p-4">
                {teams.length === 0 && presets.length === 0 && skills.length === 0 && libraries.length === 0 && !librariesFailed ? (
                    <div className="flex flex-col items-center gap-3 py-16 text-center">
                        <p className="text-sm text-muted-foreground">
                            Nothing matches{needle ? ` “${query.trim()}”` : ''}
                            {area ? ` in ${area}` : ''}.
                        </p>
                        <div className="flex flex-wrap justify-center gap-2">
                            <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                    setQuery('')
                                    setArea(null)
                                    setKind('all')
                                }}
                            >
                                Clear the search
                            </Button>
                            {showCoworkers && onBuildCoworker && (
                                <Button size="sm" variant="outline" onClick={onBuildCoworker}>
                                    Build from scratch
                                </Button>
                            )}
                        </div>
                    </div>
                ) : (
                    <>
                        {librariesFailed && showSkills && <LibrariesLoadError onRetry={onRetryLibraries} />}
                        {libraries.length > 0 && <LibrariesSection libraries={libraries} isAdmin={library?.isAdmin ?? false} onOpen={onOpenLibrary} onConnect={connectLibrary} />}

                        {(teams.length > 0 || (!filtering && showTeams)) && (
                            <section className="flex flex-col gap-2">
                                <header className="flex items-center gap-2">
                                    <SectionTitle label="Teams" count={teams.length} />
                                    {store.presets.length > 0 && <AddButton label="New team" onClick={onNewTeam} />}
                                </header>
                                {teams.length === 0 ? (
                                    <EmptyPitch text="Bundle coworkers into a squad — hiring one creates the Box, the coworkers and their Slack channel in one go." actions={store.presets.length > 0 ? <AddButton label="New team" onClick={onNewTeam} /> : <span className="text-xs text-muted-foreground">Save a coworker as a preset first.</span>} />
                                ) : (
                                    <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                                        {teams.map(team => (
                                            <TeamCard key={team.id} team={team} presets={store.presets} onEdit={() => onEditTeam(team.id)} onHire={() => onHireTeam(team.id)} />
                                        ))}
                                    </div>
                                )}
                            </section>
                        )}

                        {(presets.length > 0 || (showCoworkers && onBuildCoworker)) && (
                            <section className="flex flex-col gap-2">
                                <header className="flex items-center gap-2">
                                    <SectionTitle label="Coworkers" count={presets.length} />
                                    <AddButton label="New coworker" onClick={onNewCoworker} />
                                </header>
                                <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                                    {onBuildCoworker && <StoreActionCard title="Build from scratch" description="Name a role, pick company skills, hire." onOpen={onBuildCoworker} highlighted />}
                                    {presets.map(preset => (
                                        <CoworkerCard key={preset.id} preset={preset} library={library} onOpen={() => onOpenPreset(preset.id)} />
                                    ))}
                                </div>
                            </section>
                        )}

                        {library && (skills.length > 0 || (!filtering && showSkills && canNewSkill)) && <LibrarySkillsSection skills={skills} pendingSyncs={pendingSyncs} isAdmin={library.isAdmin} libraryNames={libraryNames} onOpen={onOpenSkill} onNew={onNewSkill} onConnect={library.libraries?.length === 0 ? connectLibrary : undefined} />}

                        <p className="text-xs text-muted-foreground">A preset stores the definition, never credentials and never memory: every hire starts fresh, wired the same way.</p>
                    </>
                )}
            </PanelScroller>
        </div>
    )
}

function matchesLibrary(library: SkillLibraryCard, needle: string): boolean {
    if (!needle) return true
    return [library.name, library.repo, library.description].join(' ').toLowerCase().includes(needle)
}

function matchesPreset(preset: CoworkerPresetView, needle: string, area: PresetArea | null): boolean {
    if (area && !hasArea(preset.tags, area)) return false
    if (!needle) return true
    return [preset.name, preset.role, preset.description, ...preset.tags].join(' ').toLowerCase().includes(needle)
}

function matchesTeam(team: TeamPresetView, presets: CoworkerPresetView[], needle: string, area: PresetArea | null): boolean {
    const members = team.members.map(member => presets.find(candidate => candidate.id === member.presetId)).filter(Boolean) as CoworkerPresetView[]
    // A team wears its own tags plus its members' areas: filtering by Engineering finds the squads
    // that contain an engineer even when nobody tagged the team itself.
    if (area && !hasArea(team.tags, area) && !members.some(member => hasArea(member.tags, area))) return false
    if (!needle) return true
    return [team.name, team.description, ...team.tags, ...members.flatMap(member => [member.name, member.role])].join(' ').toLowerCase().includes(needle)
}
