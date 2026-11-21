'use client'

import type { LibrarySyncView } from '@/app/api/_services/skill-library.service'
import { libraryErrorMessage } from '@/components/presets/libraries/library-messages'
import { relativeInSentence } from '@/components/presets/libraries/library-time'
import { SectionTitle } from '@/components/presets/store-parts'
import { Badge, type BadgeTone } from '@rerun/ui/primitives'

const OUTCOMES: Record<string, { label: string; tone: BadgeTone }> = {
    published: { label: 'Published', tone: 'green' },
    unchanged: { label: 'Unchanged', tone: 'neutral' },
    partial: { label: 'Partial', tone: 'orange' },
    failed: { label: 'Failed', tone: 'red' },
}
const RUNNING = { label: 'Running', tone: 'neutral' as BadgeTone }

function plural(count: number, word: string): string {
    return `${count} ${word}${count === 1 ? '' : 's'}`
}

function summarize(sync: LibrarySyncView): string {
    if (!sync.outcome) return 'In progress'
    if (sync.outcome === 'failed') return libraryErrorMessage(sync.error?.code ?? null, sync.error?.message ?? 'The sync failed.')
    const summary = sync.summary
    if (!summary) return 'Nothing changed'
    const parts = [summary.added.length > 0 && `${summary.added.length} added`, summary.updated.length > 0 && `${summary.updated.length} updated`, summary.detached.length > 0 && `${summary.detached.length} no longer in the library`, summary.skipped.length > 0 && `${plural(summary.skipped.length, 'skill')} skipped`].filter(Boolean)
    return parts.length > 0 ? parts.join(' · ') : 'Nothing changed'
}

export function LibrarySyncHistory({ history }: { history: LibrarySyncView[] }) {
    return (
        <section className="flex flex-col gap-2">
            <SectionTitle label="Sync history" count={history.length} />
            {history.length === 0 ? (
                <p className="text-xs text-muted-foreground">No sync has run yet.</p>
            ) : (
                <ul className="flex flex-col divide-y rounded-lg border">
                    {history.map(sync => {
                        const outcome = sync.outcome ? (OUTCOMES[sync.outcome] ?? { label: sync.outcome, tone: 'neutral' as BadgeTone }) : RUNNING
                        return (
                            <li key={sync.id} className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2.5">
                                <span className="w-14 shrink-0 pt-0.5 font-mono text-[11px] text-muted-foreground">{sync.sha ? sync.sha.slice(0, 7) : '-'}</span>
                                <span className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
                                    <span className="truncate text-sm">{sync.message ?? 'No commit read'}</span>
                                    <span className={sync.outcome === 'failed' ? 'text-xs text-destructive/80' : 'text-xs text-muted-foreground'}>
                                        {summarize(sync)} · {relativeInSentence(sync.finishedAt ?? sync.startedAt)}
                                    </span>
                                </span>
                                <Badge size="xs" tone={outcome.tone} glow={false} className="font-medium">
                                    {outcome.label}
                                </Badge>
                            </li>
                        )
                    })}
                </ul>
            )}
        </section>
    )
}
