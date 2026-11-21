'use client'

import { getSkillLibraryAction, syncSkillLibraryNowAction } from '@/app/api/_actions/skill-library.actions'
import type { SkillLibraryDetail } from '@/app/api/_services/skill-library.service'
import { guarded } from '@/components/presets/action-guard'
import { DisconnectLibraryDialog } from '@/components/presets/libraries/DisconnectLibraryDialog'
import { LibraryErrorBanner } from '@/components/presets/libraries/LibraryErrorBanner'
import { LibraryFacts } from '@/components/presets/libraries/LibraryFacts'
import { LibrarySyncHistory } from '@/components/presets/libraries/LibrarySyncHistory'
import { useLibrarySync } from '@/components/presets/libraries/useLibrarySync'
import { SectionTitle } from '@/components/presets/store-parts'
import { Button } from '@/components/ui/button'
import { ChevronLeftIcon, RefreshCwIcon } from '@/lib/icons'
import { GitHubIcon } from '@rerun/ui/experts'
import { EmptyState, Skeleton } from '@rerun/ui/primitives'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { toast } from 'sonner'

type State = { status: 'loading' } | { status: 'error'; error: string } | { status: 'ready'; library: SkillLibraryDetail; isAdmin: boolean }

const SYNCING_POLL_MS = 5000

async function fetchLibrary(libraryId: string): Promise<State> {
    const result = await guarded(() => getSkillLibraryAction({ libraryId }))
    if (!result) return { status: 'error', error: 'The server did not answer. Reload the page and try again.' }
    if (!result.ok) return { status: 'error', error: result.error }
    return { status: 'ready', library: result.library, isAdmin: result.isAdmin }
}

type LibraryDetailPageProps = {
    libraryId: string
    onBack: () => void
    onOpenSkill: (skillId: string) => void
    reload: () => Promise<void>
}

export function LibraryDetailPage({ libraryId, onBack, onOpenSkill, reload }: LibraryDetailPageProps) {
    const [state, setState] = useState<State>({ status: 'loading' })
    const [syncId, setSyncId] = useState<string | null>(null)
    const [starting, setStarting] = useState(false)
    const [disconnecting, setDisconnecting] = useState(false)
    const load = useCallback(async () => setState(await fetchLibrary(libraryId)), [libraryId])
    useLibrarySync(syncId, (_sync, error) => {
        if (error) toast.error(error)
        setSyncId(null)
        void Promise.all([load(), reload()])
    })

    useEffect(() => {
        let current = true
        void fetchLibrary(libraryId).then(next => current && setState(next))
        return () => {
            current = false
        }
    }, [libraryId])

    const syncing = state.status === 'ready' && state.library.status.state === 'syncing'
    useEffect(() => {
        if (!syncing || syncId) return
        const timer = setTimeout(() => void load(), SYNCING_POLL_MS)
        return () => clearTimeout(timer)
    }, [syncing, syncId, state, load])

    const syncNow = async () => {
        setStarting(true)
        const result = await guarded(() => syncSkillLibraryNowAction({ libraryId }))
        setStarting(false)
        if (!result) return
        if (!result.ok) return void toast.error(result.error)
        setSyncId(result.syncId)
        await load()
    }

    if (state.status === 'loading') return <LibraryDetailSkeleton onBack={onBack} />
    if (state.status === 'error') {
        return (
            <PageFrame onBack={onBack} title="Library">
                <EmptyState
                    icon={GitHubIcon}
                    title="This library could not be opened"
                    description={state.error}
                    action={
                        <Button size="sm" variant="outline" onClick={() => void load()}>
                            Try again
                        </Button>
                    }
                />
            </PageFrame>
        )
    }

    const { library, isAdmin } = state

    return (
        <PageFrame
            onBack={onBack}
            title={library.name}
            subtitle={library.description}
            actions={
                isAdmin && (
                    <Button size="sm" variant="outline" disabled={syncing || Boolean(syncId)} loading={starting} onClick={() => void syncNow()}>
                        <RefreshCwIcon className={syncing || syncId ? 'animate-spin' : undefined} />
                        Sync now
                    </Button>
                )
            }
            footer={
                isAdmin && (
                    <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive max-sm:w-full" onClick={() => setDisconnecting(true)}>
                        Disconnect library
                    </Button>
                )
            }
        >
            <DisconnectLibraryDialog
                open={disconnecting}
                onOpenChange={setDisconnecting}
                library={library}
                onDisconnected={() => {
                    onBack()
                    void reload()
                }}
            />
            <div className="flex flex-col gap-5 p-4">
                {library.status.state === 'error' && <LibraryErrorBanner status={library.status} syncedSha={library.syncedSha} isAdmin={isAdmin} onDisconnect={() => setDisconnecting(true)} />}
                <LibraryFacts key={String(library.autoSync)} library={library} isAdmin={isAdmin} />
                <section className="flex flex-col gap-2">
                    <SectionTitle label="Skills" count={library.skills.length} />
                    {library.skills.length === 0 ? (
                        <p className="text-xs text-muted-foreground">No skill has come in from this library yet.</p>
                    ) : (
                        <ul className="flex flex-col divide-y rounded-lg border">
                            {library.skills.map(skill => (
                                <li key={skill.id}>
                                    <button type="button" onClick={() => onOpenSkill(skill.id)} className="flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2.5 text-left transition-colors outline-none hover:bg-muted/40 focus-visible:bg-muted/60">
                                        <span className="flex min-w-0 flex-1 basis-40 flex-col gap-0.5">
                                            <span className="truncate text-sm font-medium">{skill.name}</span>
                                            <span className="truncate font-mono text-[11px] text-muted-foreground">{skill.path}</span>
                                        </span>
                                        <span className="text-[11px] text-muted-foreground">{skill.usedBy > 0 ? `Used by ${skill.usedBy}` : 'Not used yet'}</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </section>
                <LibrarySyncHistory history={library.history} />
            </div>
        </PageFrame>
    )
}

type PageFrameProps = { onBack: () => void; title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; footer?: ReactNode; children: ReactNode }

function PageFrame({ onBack, title, subtitle, actions, footer, children }: PageFrameProps) {
    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex flex-wrap items-center gap-3 border-b px-3 py-2.5">
                <Button aria-label="Back to the store" variant="ghost" size="icon-sm" className="shrink-0" onClick={onBack}>
                    <ChevronLeftIcon className="size-4" />
                </Button>
                <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
                    <GitHubIcon className="size-4" />
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="truncate text-sm font-medium">{title}</span>
                    {subtitle && <span className="line-clamp-2 text-[11px] text-muted-foreground">{subtitle}</span>}
                </div>
                {actions && <div className="flex shrink-0 flex-wrap items-center gap-2 max-sm:w-full max-sm:justify-end">{actions}</div>}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
            {footer && <div className="flex flex-wrap justify-start gap-2 border-t px-4 py-2.5">{footer}</div>}
        </div>
    )
}

const ROW_WIDTHS = ['w-32', 'w-24', 'w-28', 'w-36']

function LibraryDetailSkeleton({ onBack }: { onBack: () => void }) {
    return (
        <PageFrame onBack={onBack} title={<Skeleton className="h-3.5 w-32" />} subtitle={<Skeleton className="mt-0.5 h-3 w-64 max-w-full" />}>
            <div className="flex flex-col gap-5 p-4">
                <div className="grid gap-x-4 gap-y-2.5 rounded-lg border px-3 py-2.5 min-[560px]:grid-cols-[9rem_minmax(0,1fr)]">
                    {ROW_WIDTHS.map(width => (
                        <div key={width} className="contents">
                            <Skeleton className="h-3 w-20" />
                            <Skeleton className={`h-3.5 ${width}`} />
                        </div>
                    ))}
                </div>
                <div className="flex flex-col gap-2">
                    <Skeleton className="h-3 w-16" />
                    <div className="flex flex-col divide-y rounded-lg border">
                        {ROW_WIDTHS.slice(0, 2).map(width => (
                            <div key={width} className="flex flex-col gap-1.5 px-3 py-2.5">
                                <Skeleton className={`h-3.5 ${width}`} />
                                <Skeleton className="h-3 w-40" />
                            </div>
                        ))}
                    </div>
                </div>
            </div>
        </PageFrame>
    )
}
