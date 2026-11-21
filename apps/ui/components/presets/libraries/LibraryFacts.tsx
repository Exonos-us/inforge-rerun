'use client'

import { setLibraryAutoSyncAction } from '@/app/api/_actions/skill-library.actions'
import type { SkillLibraryDetail } from '@/app/api/_services/skill-library.service'
import { guarded } from '@/components/presets/action-guard'
import { relativeInSentence } from '@/components/presets/libraries/library-time'
import { LibraryStatusBadge } from '@/components/presets/libraries/LibraryStatusBadge'
import { Field } from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'
import { ExternalLinkIcon } from '@/lib/icons'
import { useId, useState, type ReactNode } from 'react'
import { toast } from 'sonner'

export function LibraryFacts({ library, isAdmin }: { library: SkillLibraryDetail; isAdmin: boolean }) {
    const [autoSync, setAutoSync] = useState(library.autoSync)
    const [saving, setSaving] = useState(false)
    const autoSyncId = useId()

    const toggleAutoSync = async (next: boolean) => {
        setAutoSync(next)
        setSaving(true)
        const result = await guarded(() => setLibraryAutoSyncAction({ libraryId: library.id, autoSync: next }))
        setSaving(false)
        if (result?.ok) return
        setAutoSync(!next)
        if (result) toast.error(result.error)
    }

    return (
        <div className="flex flex-col gap-2">
            <dl className="grid gap-x-4 gap-y-1 rounded-lg border px-3 py-2.5 text-sm min-[560px]:grid-cols-[9rem_minmax(0,1fr)] min-[560px]:gap-y-2.5">
                <Fact term="Repository">
                    <a href={`https://github.com/${library.repo}/tree/${library.branch.split('/').map(encodeURIComponent).join('/')}`} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 font-mono text-xs break-all hover:underline">
                        {library.repo}
                        <ExternalLinkIcon className="size-3 shrink-0 text-muted-foreground" />
                    </a>
                </Fact>
                <Fact term="Branch">
                    <span className="font-mono text-xs break-all">{library.branch}</span>
                </Fact>
                <Fact term="GitHub account">{library.connection ? library.connection.label : <span className="text-destructive/80">Removed</span>}</Fact>
                {!isAdmin && (
                    <Fact term="Keep in sync">
                        <span className="text-xs">{autoSync ? 'Every 15 minutes' : 'Only by hand'}</span>
                    </Fact>
                )}
                <Fact term="Status">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                        <LibraryStatusBadge state={library.status.state} />
                        {library.syncedSha && (
                            <span>
                                at <span className="font-mono">{library.syncedSha.slice(0, 7)}</span>
                                {library.syncedAt && `, ${relativeInSentence(library.syncedAt)}`}
                            </span>
                        )}
                    </span>
                </Fact>
            </dl>
            {isAdmin && (
                <div className="rounded-lg border px-3 py-2.5">
                    <Field orientation="row" label="Keep in sync" htmlFor={autoSyncId} helperText="Checks GitHub every 15 minutes. You can also sync by hand.">
                        <Switch id={autoSyncId} checked={autoSync} disabled={saving} onCheckedChange={next => void toggleAutoSync(next)} />
                    </Field>
                </div>
            )}
        </div>
    )
}

function Fact({ term, children }: { term: string; children: ReactNode }) {
    return (
        <>
            <dt className="pt-1.5 text-xs text-muted-foreground first:pt-0 min-[560px]:pt-0">{term}</dt>
            <dd className="min-w-0">{children}</dd>
        </>
    )
}
