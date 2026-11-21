'use client'

import type { SkillLibraryCard } from '@/app/api/_services/skill-library.service'
import { relativeInSentence } from '@/components/presets/libraries/library-time'
import { LibraryStatusBadge } from '@/components/presets/libraries/LibraryStatusBadge'
import { SectionTitle, StoreActionCard, StoreCard } from '@/components/presets/store-parts'
import { Button } from '@/components/ui/button'
import { GitHubIcon } from '@rerun/ui/experts'

export function LibrariesSection({ libraries, isAdmin, onOpen, onConnect }: { libraries: SkillLibraryCard[]; isAdmin: boolean; onOpen: (libraryId: string) => void; onConnect?: () => void }) {
    return (
        <section className="flex flex-col gap-2">
            <header className="flex items-center gap-2">
                <SectionTitle label="Libraries" count={libraries.length} />
            </header>
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {libraries.map(library => (
                    <LibraryCard key={library.id} library={library} onOpen={() => onOpen(library.id)} />
                ))}
                {isAdmin && onConnect && <StoreActionCard title="Connect a library" description="A GitHub repository in the Rerun library format." onOpen={onConnect} />}
            </div>
        </section>
    )
}

export function LibrariesLoadError({ onRetry }: { onRetry: () => void }) {
    return (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-dashed px-3 py-2.5">
            <p className="min-w-0 flex-1 text-xs text-muted-foreground">The skill libraries did not load.</p>
            <Button size="sm" variant="outline" onClick={onRetry}>
                Retry
            </Button>
        </div>
    )
}

function LibraryCard({ library, onOpen }: { library: SkillLibraryCard; onOpen: () => void }) {
    return (
        <StoreCard onOpen={onOpen}>
            <div className="flex items-center gap-2.5">
                <span className="grid size-9 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
                    <GitHubIcon className="size-4" />
                </span>
                <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm font-medium">{library.name}</span>
                    <span className="truncate font-mono text-[11px] text-muted-foreground">{library.repo}</span>
                </div>
            </div>
            <p className="line-clamp-2 min-h-8 text-xs text-muted-foreground">{library.description}</p>
            <div className="mt-auto flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 text-[11px] text-muted-foreground">
                <LibraryStatusBadge state={library.status.state} />
                <span className="min-w-0 truncate">
                    {library.branch}
                    {library.syncedSha && <span className="font-mono"> · {library.syncedSha.slice(0, 7)}</span>}
                </span>
                <span>
                    {library.skillCount} skill{library.skillCount === 1 ? '' : 's'}
                </span>
                {library.syncedAt && <span>Synced {relativeInSentence(library.syncedAt)}</span>}
            </div>
        </StoreCard>
    )
}
