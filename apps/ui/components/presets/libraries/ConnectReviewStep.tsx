'use client'

import { previewSkillLibraryAction } from '@/app/api/_actions/skill-library.actions'
import type { LibraryPreview, LibraryPreviewSkill } from '@/app/api/_services/skill-library.service'
import { guarded } from '@/components/presets/action-guard'
import { RadioRow } from '@/components/presets/libraries/RadioRow'
import { SectionTitle } from '@/components/presets/store-parts'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { PanelScroller } from '@/components/ui/panel-list'
import { Switch } from '@/components/ui/switch'
import { FileTextIcon } from '@/lib/icons'
import { Badge, Skeleton } from '@rerun/ui/primitives'
import { useEffect, useId, useState } from 'react'

export type ClashChoice = 'replace' | 'skip'

type ConnectReviewStepProps = {
    request: { connectionId: string; owner: string; repo: string; branch: string }
    preview: LibraryPreview | null
    onPreview: (preview: LibraryPreview) => void
    choices: Record<string, ClashChoice>
    onChoice: (path: string, choice: ClashChoice) => void
    autoSync: boolean
    onAutoSync: (autoSync: boolean) => void
}

export function ConnectReviewStep({ request, preview, onPreview, choices, onChoice, autoSync, onAutoSync }: ConnectReviewStepProps) {
    const [error, setError] = useState<string | null>(null)
    const [attempt, setAttempt] = useState(0)
    const autoSyncId = useId()

    useEffect(() => {
        if (preview) return
        let current = true
        void guarded(() => previewSkillLibraryAction(request)).then(result => {
            if (!current) return
            if (!result) return setError('The server did not answer. Try again.')
            if (!result.ok) return setError(result.error)
            onPreview(result.preview)
        })
        return () => {
            current = false
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- the request is fixed for the life of the step
    }, [attempt])

    if (error) {
        return (
            <div className="flex flex-col items-start gap-2 p-4">
                <p className="text-xs text-destructive">{error}</p>
                <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                        setError(null)
                        setAttempt(attempt + 1)
                    }}
                >
                    Try again
                </Button>
            </div>
        )
    }
    if (!preview) return <ReviewSkeleton />

    return (
        <PanelScroller className="flex flex-col gap-4 p-4">
            <div className="flex min-w-0 flex-col gap-0.5">
                <span className="text-sm font-medium break-words">{preview.name}</span>
                <span className="font-mono text-[11px] break-all text-muted-foreground">
                    {request.owner}/{request.repo} · {request.branch} · {preview.sha.slice(0, 7)}
                </span>
                {preview.description && <p className="text-xs text-muted-foreground">{preview.description}</p>}
            </div>

            <section className="flex flex-col gap-2">
                <SectionTitle label="Skills" count={preview.skills.length} />
                {preview.skills.length === 0 ? (
                    <p className="text-xs text-muted-foreground">This library has no skills yet. It is connected all the same and brings them in once they are added.</p>
                ) : (
                    <ul className="flex flex-col divide-y rounded-lg border">
                        {preview.skills.map(skill => (
                            <PreviewSkillRow key={skill.path} skill={skill} choice={choices[skill.path] ?? 'replace'} onChoice={choice => onChoice(skill.path, choice)} />
                        ))}
                    </ul>
                )}
            </section>

            {(preview.coworkers > 0 || preview.teams > 0) && (
                <p className="text-xs text-muted-foreground">
                    Coworkers {preview.coworkers} · Teams {preview.teams}: they come in a later version.
                </p>
            )}

            <div className="rounded-lg border px-3 py-2.5">
                <Field orientation="row" label="Keep in sync" htmlFor={autoSyncId} helperText="Checks GitHub every 15 minutes. You can also sync by hand.">
                    <Switch id={autoSyncId} checked={autoSync} onCheckedChange={onAutoSync} />
                </Field>
            </div>
        </PanelScroller>
    )
}

function PreviewSkillRow({ skill, choice, onChoice }: { skill: LibraryPreviewSkill; choice: ClashChoice; onChoice: (choice: ClashChoice) => void }) {
    return (
        <li className="flex flex-col gap-2 px-3 py-2.5">
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                <FileTextIcon className="size-4 shrink-0 text-muted-foreground" />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-sm font-medium">{skill.name}</span>
                    <span className="truncate font-mono text-[11px] text-muted-foreground">{skill.path}</span>
                </span>
                {skill.clash && !skill.problem && (
                    <Badge size="xs" tone="orange" glow={false} className="font-medium">
                        Already in the store
                    </Badge>
                )}
            </div>
            {skill.problem ? (
                <p className="pl-7 text-xs text-destructive/80">Not brought in: {skill.problem}</p>
            ) : (
                skill.clash && (
                    <div role="radiogroup" aria-label={`What to do with ${skill.clash.name}`} className="flex flex-col gap-1.5 sm:pl-7">
                        <RadioRow checked={choice === 'replace'} title="Replace it with the library version" description="Coworkers keep it. From now on it updates from GitHub." onSelect={() => onChoice('replace')} />
                        <RadioRow checked={choice === 'skip'} title="Skip it" description="Leave the store skill as it is." onSelect={() => onChoice('skip')} />
                    </div>
                )
            )}
        </li>
    )
}

const SKILL_WIDTHS = ['w-40', 'w-32', 'w-48']

function ReviewSkeleton() {
    return (
        <div className="flex flex-col gap-4 p-4">
            <div className="flex flex-col gap-1.5">
                <Skeleton className="h-3.5 w-32" />
                <Skeleton className="h-3 w-64 max-w-full" />
            </div>
            <p className="text-xs text-muted-foreground">Reading the repository…</p>
            <div className="flex flex-col divide-y rounded-lg border">
                {SKILL_WIDTHS.map(width => (
                    <div key={width} className="flex items-center gap-3 px-3 py-2.5">
                        <Skeleton className="size-4" />
                        <div className="flex flex-col gap-1.5">
                            <Skeleton className={`h-3.5 ${width}`} />
                            <Skeleton className="h-3 w-36" />
                        </div>
                    </div>
                ))}
            </div>
            <Skeleton className="h-14 w-full rounded-lg" />
        </div>
    )
}
