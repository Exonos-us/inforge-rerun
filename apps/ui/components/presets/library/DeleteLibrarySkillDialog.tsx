'use client'

import { deleteLibrarySkillAction } from '@/app/api/_actions/library-skill.actions'
import type { LibrarySkillLinkView, LibrarySkillView } from '@/app/api/_services/library-skill.service'
import { guarded } from '@/components/presets/action-guard'
import { Spinner } from '@/components/ui/spinner'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { useBoardStore } from '@/stores/board.store'
import { useState, type MouseEvent } from 'react'
import { toast } from 'sonner'

const LISTED_COWORKERS = 5

type DeleteLibrarySkillDialogProps = {
    open: boolean
    onOpenChange: (open: boolean) => void
    skill: LibrarySkillView
    links: LibrarySkillLinkView[]
    onDeleted: () => void
}

export function DeleteLibrarySkillDialog({ open, onOpenChange, skill, links, onDeleted }: DeleteLibrarySkillDialogProps) {
    const onlineMap = useBoardStore(s => s.agentOnlineMap)
    const [deleting, setDeleting] = useState(false)

    const liveLinks = links.filter(link => link.state !== 'removing')
    const count = liveLinks.length
    const listed = liveLinks.slice(0, LISTED_COWORKERS)
    const isOffline = (link: LibrarySkillLinkView) => link.state === 'offline' || onlineMap[link.agentId] === false

    const remove = async (event: MouseEvent<HTMLButtonElement>) => {
        event.preventDefault()
        setDeleting(true)
        const result = await guarded(() => deleteLibrarySkillAction({ skillId: skill.id }))
        setDeleting(false)
        if (!result) return
        if (!result.ok) {
            toast.error(result.error)
            return
        }
        if (result.sync.warnings.length > 0) result.sync.warnings.forEach(warning => toast.warning(warning))
        else if (result.sync.pending > 0) toast.info(`“${skill.name}” is deleted. ${result.sync.pending} coworker${result.sync.pending === 1 ? '' : 's'} lose it once their machine is back online.`)
        else toast.success(`“${skill.name}” is deleted`)
        onOpenChange(false)
        onDeleted()
    }

    return (
        <AlertDialog open={open} onOpenChange={next => !deleting && onOpenChange(next)}>
            <AlertDialogContent>
                <AlertDialogHeader className="min-w-0">
                    <AlertDialogTitle className="break-words">Delete “{skill.name}”?</AlertDialogTitle>
                    <AlertDialogDescription>{count === 0 ? 'No coworker uses it. It leaves the store at once. This can’t be undone.' : `It is removed from ${count} coworker${count === 1 ? '' : 's'} and leaves the store at once. This can’t be undone.`}</AlertDialogDescription>
                </AlertDialogHeader>
                {count > 0 && (
                    <ul className="flex max-h-60 min-w-0 flex-col divide-y overflow-y-auto rounded-md border text-left">
                        {listed.map(link => (
                            <li key={link.agentId} className="flex min-w-0 flex-col gap-0.5 px-3 py-2">
                                <span className="truncate text-sm font-medium">{link.agentName}</span>
                                {isOffline(link) && <span className="text-xs text-muted-foreground">Offline: removed once its machine is back online</span>}
                            </li>
                        ))}
                        {count > LISTED_COWORKERS && <li className="px-3 py-2 text-xs text-muted-foreground">and {count - LISTED_COWORKERS} more</li>}
                    </ul>
                )}
                <AlertDialogFooter className="flex-wrap">
                    <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
                    <AlertDialogAction variant="destructive" disabled={deleting} onClick={event => void remove(event)}>
                        {deleting && <Spinner data-icon="inline-start" />}
                        {deleting ? 'Deleting…' : count === 0 ? 'Delete' : `Remove from ${count} and delete`}
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    )
}
