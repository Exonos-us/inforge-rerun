'use client'

import { addLibrarySkillToCoworkersAction } from '@/app/api/_actions/library-skill.actions'
import type { LibrarySkillLinkView, LibrarySkillView } from '@/app/api/_services/library-skill.service'
import { guarded } from '@/components/presets/action-guard'
import { PanelDialogContent } from '@/components/dialogs/PanelDialogContent'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useManageableCoworkers } from '@/hooks/useManageableCoworkers'
import { UNNAMED_BOX_LABEL, type IsoAgent } from '@/lib/board/types'
import { SearchIcon, TriangleAlertIcon, UserRoundIcon } from '@/lib/icons'
import { cn } from '@/lib/utils'
import { useBoardStore } from '@/stores/board.store'
import { AgentBuddy } from '@rerun/ui/iso-grid'
import { EmptyState, PanelScroller } from '@rerun/ui/primitives'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

type AddLibrarySkillDialogProps = {
    open: boolean
    onOpenChange: (open: boolean) => void
    skill: LibrarySkillView
    links: LibrarySkillLinkView[]
    onAdded: () => Promise<void>
}

function plural(count: number, word: string): string {
    return `${count} ${word}${count === 1 ? '' : 's'}`
}

export function AddLibrarySkillDialog({ open, onOpenChange, skill, links, onAdded }: AddLibrarySkillDialogProps) {
    const coworkers = useManageableCoworkers()
    const spaces = useBoardStore(s => s.spaces)
    const [query, setQuery] = useState('')
    const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
    const [adding, setAdding] = useState(false)

    const alreadyLinked = useMemo(() => new Set(links.filter(link => link.state !== 'removing').map(link => link.agentId)), [links])
    const scripts = skill.manifest.filter(entry => entry.executable)
    const needle = query.trim().toLowerCase()
    const boxName = (agent: IsoAgent) => spaces.find(space => space.id === agent.spaceId)?.name || UNNAMED_BOX_LABEL
    const matching = needle ? coworkers.filter(agent => agent.name.toLowerCase().includes(needle) || boxName(agent).toLowerCase().includes(needle)) : coworkers
    const visible = [...matching.filter(agent => !alreadyLinked.has(agent.id)), ...matching.filter(agent => alreadyLinked.has(agent.id))]
    const pickedCoworkers = visible.filter(agent => picked.has(agent.id) && !alreadyLinked.has(agent.id))
    const pickedIds = pickedCoworkers.map(agent => agent.id)

    const changeOpen = (next: boolean) => {
        if (adding) return
        if (!next) {
            setQuery('')
            setPicked(new Set())
        }
        onOpenChange(next)
    }

    const toggle = (agentId: string) =>
        setPicked(current => {
            const next = new Set(current)
            if (next.has(agentId)) next.delete(agentId)
            else next.add(agentId)
            return next
        })

    const add = async () => {
        setAdding(true)
        const result = await guarded(() => addLibrarySkillToCoworkersAction({ skillId: skill.id, agentIds: pickedIds }))
        setAdding(false)
        if (!result) return
        if (!result.ok) {
            toast.error(result.error)
            return
        }
        for (const warning of result.warnings) toast.warning(warning)
        if (result.warnings.length === 0 && result.pending > 0) toast.info(`Added to ${plural(pickedIds.length, 'coworker')}. ${unreachedNote(result.pending, pickedIds.length)}`)
        else if (result.warnings.length === 0) toast.success(`Added to ${plural(pickedIds.length, 'coworker')}`)
        changeOpen(false)
        await onAdded()
    }

    return (
        <Dialog open={open} onOpenChange={changeOpen}>
            <PanelDialogContent className="sm:h-[min(36rem,88dvh)] sm:max-w-lg">
                <DialogHeader className="border-b px-4 py-4 pr-10">
                    <DialogTitle className="truncate">Add “{skill.name}”</DialogTitle>
                    <DialogDescription>Linked: future edits reach these coworkers too.</DialogDescription>
                </DialogHeader>

                {coworkers.length === 0 ? (
                    <EmptyState icon={UserRoundIcon} title="No coworker you can manage" description="Only the coworkers in a Box you manage can be given a skill." />
                ) : (
                    <>
                        <div className="border-b px-3 py-2">
                            <div className="relative">
                                <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                                <Input aria-label="Search coworkers" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search coworkers…" className="h-8 pl-8 text-xs" />
                            </div>
                        </div>
                        <PanelScroller className="flex flex-col gap-1 p-3">
                            {visible.length === 0 ? (
                                <p className="py-4 text-center text-xs text-muted-foreground">No coworker matches “{query.trim()}”.</p>
                            ) : (
                                visible.map(agent => {
                                    const linked = alreadyLinked.has(agent.id)
                                    return <CoworkerCheckRow key={agent.id} agent={agent} detail={linked ? 'Already has it' : `Box: ${boxName(agent)}`} checked={linked || picked.has(agent.id)} disabled={linked || adding} onToggle={() => toggle(agent.id)} />
                                })
                            )}
                        </PanelScroller>
                        {scripts.length > 0 && pickedCoworkers.length > 0 && (
                            <div className="border-t px-3 py-2">
                                <Alert variant="warning" beam={false}>
                                    <TriangleAlertIcon />
                                    <AlertTitle className="line-clamp-2 text-xs">
                                        Runs {plural(scripts.length, 'script')} on {pickedCoworkers.map(agent => agent.name).join(', ')}
                                    </AlertTitle>
                                    <AlertDescription className="text-xs">
                                        <span className="flex max-h-16 flex-wrap gap-1 overflow-y-auto">
                                            {scripts.map(entry => (
                                                <code key={entry.path} className="rounded bg-muted px-1 py-0.5 font-mono text-[11px] break-all">
                                                    {entry.path}
                                                </code>
                                            ))}
                                        </span>
                                        <span className="max-sm:hidden">Through each coworker’s shell tool, with its connectors.</span>
                                    </AlertDescription>
                                </Alert>
                            </div>
                        )}
                    </>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2 border-t px-4 py-3">
                    <Button size="sm" variant="outline" disabled={adding} onClick={() => changeOpen(false)}>
                        Cancel
                    </Button>
                    <Button size="sm" disabled={pickedIds.length === 0} loading={adding} onClick={() => void add()}>
                        {pickedIds.length === 0 ? 'Add' : `Add to ${plural(pickedIds.length, 'coworker')}`}
                    </Button>
                </div>
            </PanelDialogContent>
        </Dialog>
    )
}

type CoworkerCheckRowProps = { agent: IsoAgent; detail: string; checked: boolean; disabled: boolean; onToggle: () => void }

function CoworkerCheckRow({ agent, detail, checked, disabled, onToggle }: CoworkerCheckRowProps) {
    return (
        <label className={cn('flex items-center gap-3 rounded-md border border-transparent px-2 py-2 transition-colors', disabled ? 'cursor-not-allowed opacity-55' : 'cursor-pointer hover:bg-foreground/5', checked && !disabled && 'border-primary/40 bg-primary/5')}>
            <Checkbox size="sm" checked={checked} disabled={disabled} onCheckedChange={onToggle} />
            <AgentBuddy agentId={agent.id} size={28} animated={false} facing="right" />
            <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm font-medium">{agent.name}</span>
                <span className="truncate text-xs text-muted-foreground">{detail}</span>
            </span>
        </label>
    )
}

function unreachedNote(pending: number, added: number): string {
    if (pending >= added) return added === 1 ? 'Its machine could not be reached yet: it gets the skill as soon as the machine answers.' : 'Their machines could not be reached yet: they get the skill as soon as their machine answers.'
    return `${pending} of them could not be reached yet: ${pending === 1 ? 'it gets' : 'they get'} the skill as soon as their machine answers.`
}
