'use client'

import type { LibrarySyncView } from '@/app/api/_services/skill-library.service'
import { libraryErrorMessage, skippedReason } from '@/components/presets/libraries/library-messages'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Spinner } from '@/components/ui/spinner'
import { CheckIcon, CircleIcon, TriangleAlertIcon } from '@/lib/icons'
import { cn } from '@/lib/utils'

const STAGES = [
    { stage: 'fetching', label: 'Fetching the branch' },
    { stage: 'reading', label: 'Reading the library' },
    { stage: 'publishing', label: 'Publishing its skills' },
    { stage: 'updating', label: 'Updating the coworkers that use them' },
] as const

export function LibrarySyncProgress({ sync, error }: { sync: LibrarySyncView | null; error: string | null }) {
    if (error) {
        return (
            <Alert variant="danger" beam={false}>
                <TriangleAlertIcon />
                <AlertDescription className="text-xs">{error}</AlertDescription>
            </Alert>
        )
    }
    if (sync?.outcome === 'failed') {
        return (
            <Alert variant="danger" beam={false}>
                <TriangleAlertIcon />
                <AlertTitle className="text-xs">The library could not be read</AlertTitle>
                <AlertDescription className="text-xs">{libraryErrorMessage(sync.error?.code ?? null, sync.error?.message ?? 'The sync failed.')}</AlertDescription>
            </Alert>
        )
    }

    const finished = Boolean(sync?.outcome)
    const reached = finished
        ? STAGES.length
        : Math.max(
              0,
              STAGES.findIndex(entry => entry.stage === sync?.stage)
          )
    const brought = (sync?.summary?.added.length ?? 0) + (sync?.summary?.updated.length ?? 0)
    const skipped = sync?.summary?.skipped ?? []

    return (
        <div className="flex flex-col gap-3">
            <ol className="flex flex-col divide-y rounded-lg border">
                {STAGES.map((entry, index) => {
                    const done = index < reached
                    const running = !finished && index === reached
                    return (
                        <li key={entry.stage} className={cn('flex items-center gap-3 px-3 py-2.5 text-sm', !done && !running && 'text-muted-foreground')}>
                            {done ? <CheckIcon className="size-4 shrink-0 text-emerald-500" /> : running ? <Spinner className="size-4 shrink-0" /> : <CircleIcon className="size-4 shrink-0 text-muted-foreground/40" />}
                            <span className="min-w-0 flex-1">{entry.label}</span>
                            {entry.stage === 'fetching' && done && sync?.sha && <span className="font-mono text-[11px] text-muted-foreground">{sync.sha.slice(0, 7)}</span>}
                        </li>
                    )
                })}
            </ol>
            {finished && (
                <p className="text-sm">
                    Connected. {brought} skill{brought === 1 ? '' : 's'} added.
                </p>
            )}
            {finished && skipped.length > 0 && (
                <Alert variant="warning" beam={false}>
                    <TriangleAlertIcon />
                    <AlertTitle className="text-xs">
                        {skipped.length} skill{skipped.length === 1 ? ' was' : 's were'} not brought in
                    </AlertTitle>
                    <AlertDescription>
                        <ul className="flex flex-col gap-1 text-xs">
                            {skipped.map(entry => (
                                <li key={entry.path} className="break-words">
                                    <code className="font-mono text-[11px]">{entry.path}</code>: {skippedReason(entry.reason)}
                                </li>
                            ))}
                        </ul>
                    </AlertDescription>
                </Alert>
            )}
        </div>
    )
}
