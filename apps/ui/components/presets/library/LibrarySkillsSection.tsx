'use client'

import type { LibrarySkillListEntry } from '@/app/api/_actions/library-skill.actions'
import { SectionTitle, StoreActionCard, StoreCard, TagRow } from '@/components/presets/store-parts'
import { FileTextIcon } from '@/lib/icons'
import { GitHubIcon } from '@rerun/ui/experts'
import { Badge } from '@rerun/ui/primitives'

type LibrarySkillsSectionProps = {
    skills: LibrarySkillListEntry[]
    pendingSyncs: number
    isAdmin: boolean
    libraryNames: Map<string, string>
    onOpen: (skillId: string) => void
    onNew?: () => void
    onConnect?: () => void
}

export function LibrarySkillsSection({ skills, pendingSyncs, isAdmin, libraryNames, onOpen, onNew, onConnect }: LibrarySkillsSectionProps) {
    return (
        <section className="flex flex-col gap-2">
            <header className="flex flex-wrap items-center gap-2">
                <SectionTitle label="Skills" count={skills.length} />
                {isAdmin && pendingSyncs > 0 && (
                    <Badge size="xs" tone="orange" glow={false} className="ml-auto">
                        {pendingSyncs} to sync
                    </Badge>
                )}
            </header>
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {isAdmin && onNew && <StoreActionCard title="New skill" description="Admins only. Every coworker that links it gets your edits." onOpen={onNew} />}
                {isAdmin && onConnect && <StoreActionCard title="Connect a library" description="Bring skills from a GitHub repository and keep them in sync." icon={<GitHubIcon className="size-4" />} onOpen={onConnect} />}
                {skills.map(skill => (
                    <LibrarySkillCard key={skill.id} skill={skill} isAdmin={isAdmin} libraryName={skill.sourceLibraryId ? libraryNames.get(skill.sourceLibraryId) : undefined} onOpen={() => onOpen(skill.id)} />
                ))}
            </div>
        </section>
    )
}

function LibrarySkillCard({ skill, isAdmin, libraryName, onOpen }: { skill: LibrarySkillListEntry; isAdmin: boolean; libraryName?: string; onOpen: () => void }) {
    return (
        <StoreCard onOpen={onOpen}>
            <div className="flex items-center gap-2.5">
                <span className="grid size-9 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
                    <FileTextIcon className="size-4" />
                </span>
                <div className="min-w-0 flex-1 truncate text-sm font-medium">{skill.name}</div>
            </div>
            <p className="line-clamp-2 min-h-8 text-xs text-muted-foreground">{skill.description}</p>
            <TagRow tags={skill.tags} />
            <div className="mt-auto flex flex-wrap items-center gap-2 pt-0.5 text-[11px] text-muted-foreground">
                <span>{skill.usedBy > 0 ? `Used by ${skill.usedBy}` : 'Not used yet'}</span>
                {libraryName && (
                    <Badge size="xs" tone="neutral" glow={false} className="max-w-full min-w-0 font-medium" leading={<GitHubIcon className="size-3 shrink-0" />}>
                        <span className="truncate">{libraryName}</span>
                    </Badge>
                )}
                {isAdmin && skill.pending > 0 && (
                    <Badge size="xs" tone="orange" glow={false}>
                        {skill.pending} to sync
                    </Badge>
                )}
            </div>
        </StoreCard>
    )
}
