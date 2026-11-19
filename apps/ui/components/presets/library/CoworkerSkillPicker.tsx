'use client'

import { listSkillsAction } from '@/app/api/_actions/agent.actions'
import { guarded } from '@/components/presets/action-guard'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useTemplateContentLock } from '@/hooks/useTemplateContentLock'
import type { IsoAgent } from '@/lib/board/types'
import type { EngineSkillWithSource } from '@/lib/engine/types'
import { CheckIcon, FileTextIcon, TriangleAlertIcon, UserRoundIcon } from '@/lib/icons'
import { cn } from '@/lib/utils'
import { Badge, EmptyState, PanelRow, Skeleton } from '@rerun/ui/primitives'
import { useEffect, useState } from 'react'

type Picked = { agentId: string; slug: string }
type Listing = { agentId: string; skills: EngineSkillWithSource[] | null }

function filesLabel(skill: EngineSkillWithSource): string {
    if (skill.files.length === 0) return 'SKILL.md only'
    return `SKILL.md + ${skill.files.length} file${skill.files.length === 1 ? '' : 's'}`
}

export function CoworkerSkillPicker({ coworkers, picked, onPick }: { coworkers: IsoAgent[]; picked: Picked | null; onPick: (picked: Picked | null) => void }) {
    const [chosenId, setChosenId] = useState<string | null>(null)
    const [listing, setListing] = useState<Listing | null>(null)
    const [attempt, setAttempt] = useState(0)
    // The board fills in after mount, so the first coworker is read on every render, not once.
    const agentId = coworkers.some(coworker => coworker.id === chosenId) ? chosenId : (coworkers[0]?.id ?? null)
    const locked = useTemplateContentLock(agentId ?? '')

    useEffect(() => {
        if (!agentId) return
        let current = true
        void guarded(() => listSkillsAction(agentId)).then(skills => current && setListing({ agentId, skills: skills && skills.filter(skill => !skill.library) }))
        return () => {
            current = false
        }
    }, [agentId, attempt])

    if (coworkers.length === 0) return <EmptyState icon={UserRoundIcon} title="No coworker you can manage" description="Only the coworkers in a Box you manage can lend a skill." />

    const loaded = listing?.agentId === agentId ? listing : null
    const skills = loaded?.skills

    return (
        <div className="flex flex-col gap-3">
            <Field label="Coworker" htmlFor="library-skill-coworker">
                <Select
                    value={agentId ?? undefined}
                    onValueChange={next => {
                        setChosenId(next)
                        onPick(null)
                    }}
                >
                    <SelectTrigger id="library-skill-coworker" className="w-full sm:max-w-sm">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        {coworkers.map(coworker => (
                            <SelectItem key={coworker.id} value={coworker.id}>
                                {coworker.name}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </Field>

            {loaded === null ? (
                <div className="flex flex-col gap-1.5">
                    {['w-28', 'w-36', 'w-24'].map(width => (
                        <div key={width} className="flex items-center gap-3 rounded-lg border p-3">
                            <Skeleton className="size-5 rounded-full" />
                            <div className="flex flex-1 flex-col gap-1.5">
                                <Skeleton className={`h-3.5 ${width}`} />
                                <Skeleton className="h-3 w-40" />
                            </div>
                        </div>
                    ))}
                </div>
            ) : !skills ? (
                <EmptyState
                    icon={TriangleAlertIcon}
                    title="The skills could not be read"
                    description="The coworker's machine did not answer."
                    action={
                        <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                                setListing(null)
                                setAttempt(previous => previous + 1)
                            }}
                        >
                            Try again
                        </Button>
                    }
                />
            ) : skills.length === 0 ? (
                <EmptyState icon={FileTextIcon} title="No skill to publish" description="This coworker has no skill of its own yet." />
            ) : (
                <div className="flex flex-col gap-1.5" role="radiogroup" aria-label="Skills">
                    {skills.map(skill => {
                        const blocked = locked ? 'Sealed' : skill.fromConnector ? 'app' : null
                        const isPicked = picked?.agentId === agentId && picked.slug === skill.slug
                        return (
                            <PanelRow
                                key={skill.slug}
                                className={cn('py-2.5', isPicked && 'border-primary/50 bg-muted/40')}
                                disabled={Boolean(blocked)}
                                onClick={blocked || !agentId ? undefined : () => onPick({ agentId, slug: skill.slug })}
                                leading={
                                    <span role="radio" aria-checked={isPicked} aria-label={skill.name} className={cn('grid size-5 shrink-0 place-items-center rounded-full border', isPicked && 'border-primary bg-primary text-primary-foreground')}>
                                        {isPicked && <CheckIcon className="size-3" />}
                                    </span>
                                }
                                title={<span className="font-mono text-xs">{skill.slug}</span>}
                                description={locked ? "This coworker's skills are sealed and can't be published" : skill.fromConnector ? 'Installed by an app, can’t be published' : filesLabel(skill)}
                                actions={
                                    blocked && (
                                        <Badge size="xs" tone="neutral" glow={false}>
                                            {blocked}
                                        </Badge>
                                    )
                                }
                            />
                        )
                    })}
                </div>
            )}
        </div>
    )
}
