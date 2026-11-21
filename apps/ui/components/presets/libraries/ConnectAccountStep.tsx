'use client'

import { listGithubAccountsAction } from '@/app/api/_actions/skill-library.actions'
import type { GithubAccount } from '@/app/api/_services/github-library-access'
import { guarded } from '@/components/presets/action-guard'
import { openGlobalApps } from '@/components/presets/libraries/library-messages'
import { RadioRow } from '@/components/presets/libraries/RadioRow'
import { Button } from '@/components/ui/button'
import { PanelScroller } from '@/components/ui/panel-list'
import { PlusIcon } from '@/lib/icons'
import { Badge, Skeleton } from '@rerun/ui/primitives'
import { useEffect, useState } from 'react'

type State = { status: 'loading' } | { status: 'error'; error: string } | { status: 'ready'; accounts: GithubAccount[] }

export function ConnectAccountStep({ selected, onSelect }: { selected: string | null; onSelect: (connectionId: string) => void }) {
    const [state, setState] = useState<State>({ status: 'loading' })
    const [attempt, setAttempt] = useState(0)

    useEffect(() => {
        let current = true
        void guarded(() => listGithubAccountsAction()).then(result => {
            if (!current) return
            if (!result) return setState({ status: 'error', error: 'The server did not answer. Try again.' })
            if (!result.ok) return setState({ status: 'error', error: result.error })
            setState({ status: 'ready', accounts: result.accounts })
            const usable = result.accounts.filter(account => account.status === 'connected')
            if (!selected && usable.length === 1) onSelect(usable[0].id)
        })
        return () => {
            current = false
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- the accounts load once per visit to the step
    }, [attempt])

    return (
        <PanelScroller className="flex flex-col gap-2 p-4">
            {state.status === 'loading' ? (
                <AccountSkeleton />
            ) : state.status === 'error' ? (
                <div className="flex flex-col items-start gap-2 rounded-lg border p-3">
                    <p className="text-xs text-destructive">{state.error}</p>
                    <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                            setState({ status: 'loading' })
                            setAttempt(attempt + 1)
                        }}
                    >
                        Try again
                    </Button>
                </div>
            ) : (
                <>
                    {state.accounts.length === 0 ? (
                        <p className="text-xs text-muted-foreground">No GitHub account is connected to this workspace yet. Connect one in Global apps, then come back here.</p>
                    ) : (
                        <div role="radiogroup" aria-label="GitHub account" className="flex flex-col gap-2">
                            {state.accounts.map(account => (
                                <RadioRow
                                    key={account.id}
                                    checked={selected === account.id}
                                    disabled={account.status === 'needs_reconnect'}
                                    title={account.label}
                                    trailing={
                                        account.status === 'needs_reconnect' && (
                                            <Badge size="xs" tone="red" glow={false} className="font-medium">
                                                Reconnect
                                            </Badge>
                                        )
                                    }
                                    onSelect={() => onSelect(account.id)}
                                />
                            ))}
                        </div>
                    )}
                    <button type="button" onClick={openGlobalApps} className="flex w-full items-start gap-3 rounded-lg border border-dashed px-3 py-2.5 text-left transition-colors outline-none hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50">
                        <PlusIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                        <span className="flex min-w-0 flex-col gap-0.5">
                            <span className="text-sm font-medium">Connect another GitHub account</span>
                            <span className="text-xs text-muted-foreground">Opens Global apps. Reopen the store and Connect a library once it is connected.</span>
                        </span>
                    </button>
                </>
            )}
        </PanelScroller>
    )
}

const LABEL_WIDTHS = ['w-28', 'w-40']

function AccountSkeleton() {
    return (
        <>
            {LABEL_WIDTHS.map(width => (
                <div key={width} className="flex items-start gap-3 rounded-lg border px-3 py-2.5">
                    <Skeleton className="mt-0.5 size-4 rounded-full" />
                    <Skeleton className={`h-3.5 ${width}`} />
                </div>
            ))}
            <div className="flex items-start gap-3 rounded-lg border border-dashed px-3 py-2.5">
                <Skeleton className="mt-0.5 size-4" />
                <div className="flex flex-col gap-1.5">
                    <Skeleton className="h-3.5 w-52" />
                    <Skeleton className="h-3 w-72 max-w-full" />
                </div>
            </div>
        </>
    )
}
