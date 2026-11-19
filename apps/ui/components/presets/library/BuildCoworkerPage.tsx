'use client'

import { buildCoworkerAction } from '@/app/api/_actions/library-skill.actions'
import { ConfirmDialog } from '@/components/dialogs/ConfirmDialog'
import { guarded } from '@/components/presets/action-guard'
import { BoxSelect, useManageableSpaces } from '@/components/presets/BoxSelect'
import { ConnectorPicker } from '@/components/presets/ConnectorPicker'
import type { StoreLibrary } from '@/components/presets/PresetStoreList'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { TooltipDisabledReason } from '@/components/ui/tooltip'
import { ChevronLeftIcon, TriangleAlertIcon } from '@/lib/icons'
import { useBoardStore } from '@/stores/board.store'
import { useSession } from '@/supabase/session/SessionProvider'
import { PanelScroller } from '@rerun/ui/primitives'
import { useLayoutEffect, useState, type ReactNode } from 'react'
import { toast } from 'sonner'

import { BuildSkillChecklist } from './BuildSkillChecklist'

type BuildCoworkerPageProps = {
    library: StoreLibrary | null
    onBack: () => void
    onHired: () => void
    onDirtyChange: (dirty: boolean) => void
    onBusyChange: (busy: boolean) => void
}

function plural(count: number, word: string): string {
    return `${count} ${word}${count === 1 ? '' : 's'}`
}

export function BuildCoworkerPage({ library, onBack, onHired, onDirtyChange, onBusyChange }: BuildCoworkerPageProps) {
    const { workspace } = useSession()
    const manageableSpaces = useManageableSpaces()
    const [name, setName] = useState('')
    const [role, setRole] = useState('')
    const [personality, setPersonality] = useState('')
    const [skillIds, setSkillIds] = useState<ReadonlySet<string>>(new Set())
    const [connectorSlugs, setConnectorSlugs] = useState<string[]>([])
    const [spaceId, setSpaceId] = useState('')
    const [saveToStore, setSaveToStore] = useState(false)
    const [hiring, setHiring] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [confirmingLeave, setConfirmingLeave] = useState(false)

    const dirty = Boolean(name.trim() || role.trim() || personality.trim() || skillIds.size > 0 || connectorSlugs.length > 0)

    // A layout effect: the store reads it on the very next keypress, Escape included.
    useLayoutEffect(() => {
        onDirtyChange(dirty || hiring)
        return () => onDirtyChange(false)
    }, [dirty, hiring, onDirtyChange])

    useLayoutEffect(() => {
        onBusyChange(hiring)
        return () => onBusyChange(false)
    }, [hiring, onBusyChange])

    const skills = library?.skills ?? []
    const pickedSkills = skills.filter(skill => skillIds.has(skill.id))
    const trimmedName = name.trim()
    const hireBlockedReason = manageableSpaces.length === 0 ? 'You don’t manage any Box. Ask an admin.' : !trimmedName ? 'Give the coworker a name.' : !spaceId ? 'Pick the Box it works in.' : null
    const leave = () => {
        if (hiring) return
        if (dirty) setConfirmingLeave(true)
        else onBack()
    }

    const toggleSkill = (skillId: string) =>
        setSkillIds(current => {
            const next = new Set(current)
            if (next.has(skillId)) next.delete(skillId)
            else next.add(skillId)
            return next
        })

    const hire = async () => {
        setHiring(true)
        setError(null)
        const result = await guarded(() => buildCoworkerAction({ name: trimmedName, role, personality, skillIds: pickedSkills.map(skill => skill.id), connectorSlugs, spaceId, saveToStore }))
        setHiring(false)
        if (!result) return
        if (!result.ok) return setError(result.error)
        const { outcome } = result
        if (outcome.agents.length === 0) return setError(outcome.failed[0]?.error ?? 'The coworker could not be hired.')
        for (const warning of outcome.warnings) toast.warning(warning)
        toast.success(`${trimmedName} is hired.`)
        if (workspace) void useBoardStore.getState().hydrate(workspace.id)
        onHired()
    }

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex items-center gap-3 border-b px-3 py-2.5">
                <Button aria-label="Back to the store" variant="ghost" size="icon-sm" className="shrink-0" onClick={leave} disabled={hiring}>
                    <ChevronLeftIcon className="size-4" />
                </Button>
                <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm font-medium">Build a coworker</span>
                    <span className="truncate text-[11px] text-muted-foreground">Start from company skills instead of a saved coworker.</span>
                </div>
            </div>

            <PanelScroller className="flex flex-col gap-6 p-4">
                <BuildStep number={1} title="Who it is">
                    <div className="grid gap-3 sm:grid-cols-2">
                        <Input id="build-name" label="Name" value={name} onChange={event => setName(event.target.value)} placeholder="Delivery PM" maxLength={80} disabled={hiring} />
                        <Input id="build-role" label="Role" value={role} onChange={event => setRole(event.target.value)} placeholder="Project manager" maxLength={200} disabled={hiring} />
                    </div>
                    <Textarea id="build-personality" label="Personality" optional helperText="Becomes the coworker’s SOUL.md." rows={3} value={personality} onChange={event => setPersonality(event.target.value)} placeholder="Calm, precise, writes short updates and flags risks early." maxLength={20_000} disabled={hiring} />
                </BuildStep>

                <BuildStep number={2} title="Company skills" count={skillIds.size > 0 ? `${skillIds.size} picked` : undefined}>
                    {library ? <BuildSkillChecklist skills={skills} picked={skillIds} disabled={hiring} onToggle={toggleSkill} /> : <p className="rounded-md border border-dashed px-3 py-3 text-xs text-muted-foreground">The skill library did not load. The coworker can still be hired without company skills.</p>}
                    {pickedSkills.length > 0 && <p className="text-xs text-muted-foreground">Linked to the library: later edits to these skills reach this coworker too.</p>}
                </BuildStep>

                <BuildStep number={3} title="Connectors">
                    <ConnectorPicker value={connectorSlugs} onChange={setConnectorSlugs} disabled={hiring} />
                    <p className="text-xs text-muted-foreground">Assigned, not set up: the coworker asks for each app’s keys on its own card.</p>
                </BuildStep>

                <BuildStep number={4} title="Where it works">
                    <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
                        <Field label="Box" htmlFor="build-space">
                            <BoxSelect id="build-space" value={spaceId} onChange={setSpaceId} disabled={hiring} />
                        </Field>
                        <Field orientation="row" label="Also save to the store" helperText="Hire it again later from the store.">
                            <Switch checked={saveToStore} onCheckedChange={setSaveToStore} disabled={hiring} aria-label="Also save to the store" />
                        </Field>
                    </div>
                </BuildStep>
            </PanelScroller>

            {error && (
                <Alert variant="danger" beam={false} className="mx-4 mb-2.5 w-auto">
                    <TriangleAlertIcon />
                    <AlertDescription className="text-xs">{error}</AlertDescription>
                </Alert>
            )}
            <div className="flex flex-wrap items-center justify-end gap-2 border-t px-4 py-2.5">
                <span className="min-w-0 text-[11px] text-muted-foreground max-sm:basis-full sm:mr-auto">
                    {plural(pickedSkills.length, 'linked skill')} · {plural(connectorSlugs.length, 'connector')}
                </span>
                <Button size="sm" variant="outline" onClick={leave} disabled={hiring}>
                    Cancel
                </Button>
                <TooltipDisabledReason reason={hireBlockedReason ?? undefined}>
                    <Button size="sm" className="max-w-full min-w-0" onClick={() => void hire()} loading={hiring} disabled={Boolean(hireBlockedReason)}>
                        <span className="truncate">{trimmedName ? `Hire ${trimmedName}` : 'Hire'}</span>
                    </Button>
                </TooltipDisabledReason>
            </div>

            <ConfirmDialog open={confirmingLeave} onOpenChange={setConfirmingLeave} title="Discard this coworker?" description="Nothing has been hired yet. Leaving drops the name, the picked skills and the connectors." confirmLabel="Discard" onConfirm={onBack} />
        </div>
    )
}

function BuildStep({ number, title, count, children }: { number: number; title: string; count?: string; children: ReactNode }) {
    return (
        <section className="flex flex-col gap-3">
            <h3 className="flex items-center gap-2 text-sm font-medium">
                <span className="grid size-5 shrink-0 place-items-center rounded-full bg-muted text-[11px] text-muted-foreground tabular-nums">{number}</span>
                {title}
                {count && <span className="text-xs font-normal text-muted-foreground">{count}</span>}
            </h3>
            {children}
        </section>
    )
}
