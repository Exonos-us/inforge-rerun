'use client'

import type { LibraryRepoCheck } from '@/app/api/_services/skill-library.service'
import { relativeInSentence } from '@/components/presets/libraries/library-time'
import { Spinner } from '@/components/ui/spinner'
import { BookIcon, LockIcon } from '@/lib/icons'
import type { GithubRepository } from '@/lib/skill-libraries/github'
import { cn } from '@/lib/utils'
import { Badge, Skeleton } from '@rerun/ui/primitives'

type RepositoryListProps = {
    repositories: GithubRepository[]
    selected: { owner: string; name: string } | null
    inspecting: boolean
    check: LibraryRepoCheck | null
    problem: string | null
    emptyHint: string
    onPick: (repo: { owner: string; name: string }) => void
}

export function RepositoryList({ repositories, selected, inspecting, check, problem, emptyHint, onPick }: RepositoryListProps) {
    if (repositories.length === 0) return <p className="rounded-lg border border-dashed p-4 text-xs text-muted-foreground">{emptyHint}</p>

    return (
        <div role="radiogroup" aria-label="Repository" className="flex min-h-32 flex-1 sm:min-h-40 flex-col divide-y overflow-y-auto rounded-lg border">
            {repositories.map(repository => {
                const isSelected = selected?.owner === repository.owner && selected.name === repository.name
                const RepoIcon = repository.private ? LockIcon : BookIcon
                return (
                    <button key={`${repository.owner}/${repository.name}`} type="button" role="radio" aria-checked={isSelected} onClick={() => onPick({ owner: repository.owner, name: repository.name })} className={cn('flex w-full min-w-0 shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2.5 text-left transition-colors outline-none focus-visible:bg-muted/60', isSelected ? 'bg-primary/5 shadow-[inset_3px_0_0_var(--primary)]' : 'hover:bg-muted/40')}>
                        <RepoIcon className="size-4 shrink-0 text-muted-foreground" />
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="truncate text-sm font-medium">{repository.name}</span>
                            <span className="text-[11px] text-muted-foreground">
                                {repository.private ? 'Private' : 'Public'}
                                {repository.pushedAt && ` · updated ${relativeInSentence(repository.pushedAt)}`}
                            </span>
                        </span>
                        {isSelected && <RepositoryCheck inspecting={inspecting} check={check} problem={problem} />}
                    </button>
                )
            })}
        </div>
    )
}

function RepositoryCheck({ inspecting, check, problem }: { inspecting: boolean; check: LibraryRepoCheck | null; problem: string | null }) {
    if (inspecting) return <Spinner className="size-4 shrink-0 text-muted-foreground" />
    if (check?.library) {
        return (
            <Badge size="xs" tone="green" glow={false} className="max-w-full font-medium">
                <span className="truncate">Rerun library · {check.library.name}</span>
            </Badge>
        )
    }
    const reason = problem ?? check?.problem
    if (!reason) return null
    return <span className="w-full pl-7 text-xs text-destructive/80 sm:w-auto sm:max-w-60 sm:pl-0">{reason}</span>
}

const NAME_WIDTHS = ['w-36', 'w-28', 'w-44', 'w-32']

export function RepositoryListSkeleton() {
    return (
        <div className="flex min-h-32 flex-1 sm:min-h-40 flex-col divide-y overflow-hidden rounded-lg border">
            {NAME_WIDTHS.map(width => (
                <div key={width} className="flex items-center gap-3 px-3 py-2.5">
                    <Skeleton className="size-4" />
                    <div className="flex flex-col gap-1.5">
                        <Skeleton className={`h-3.5 ${width}`} />
                        <Skeleton className="h-3 w-24" />
                    </div>
                </div>
            ))}
        </div>
    )
}
