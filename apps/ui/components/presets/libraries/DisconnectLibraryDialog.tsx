'use client'

import { disconnectSkillLibraryAction } from '@/app/api/_actions/skill-library.actions'
import type { SkillLibraryDetail } from '@/app/api/_services/skill-library.service'
import { guarded } from '@/components/presets/action-guard'
import { RadioRow } from '@/components/presets/libraries/RadioRow'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Spinner } from '@/components/ui/spinner'
import { useState, type MouseEvent } from 'react'
import { toast } from 'sonner'

type DisconnectLibraryDialogProps = {
    open: boolean
    onOpenChange: (open: boolean) => void
    library: SkillLibraryDetail
    onDisconnected: () => void
}

function describe(library: SkillLibraryDetail): string {
    const count = library.skills.length
    if (count === 0) return 'No skill comes from this library yet.'
    const uses = library.skills.reduce((sum, skill) => sum + skill.usedBy, 0)
    const from = count === 1 ? '1 skill comes from this library' : `${count} skills come from this library`
    if (uses === 0) return `${from}, and no coworker uses ${count === 1 ? 'it' : 'them'}.`
    if (count === 1) return `${from}, and ${uses} coworker${uses === 1 ? ' uses' : 's use'} it.`
    return `${from}, and coworkers use them in ${uses} places.`
}

export function DisconnectLibraryDialog({ open, onOpenChange, library, onDisconnected }: DisconnectLibraryDialogProps) {
    const [skills, setSkills] = useState<'keep' | 'remove'>('keep')
    const [disconnecting, setDisconnecting] = useState(false)
    const count = library.skills.length

    const disconnect = async (event: MouseEvent<HTMLButtonElement>) => {
        event.preventDefault()
        setDisconnecting(true)
        const result = await guarded(() => disconnectSkillLibraryAction({ libraryId: library.id, skills }))
        setDisconnecting(false)
        if (!result) return
        if (!result.ok) return void toast.error(result.error)
        toast.success(skills === 'remove' ? `The ${library.name} library is disconnected and its skills are removed` : `The ${library.name} library is disconnected. Its skills stay in the store.`)
        onOpenChange(false)
        onDisconnected()
    }

    return (
        <AlertDialog open={open} onOpenChange={next => !disconnecting && onOpenChange(next)}>
            <AlertDialogContent>
                <AlertDialogHeader className="min-w-0">
                    <AlertDialogTitle className="break-words">Disconnect the {library.name} library?</AlertDialogTitle>
                    <AlertDialogDescription>{describe(library)}</AlertDialogDescription>
                </AlertDialogHeader>
                {count > 0 && (
                    <div role="radiogroup" aria-label="What happens to its skills" className="flex min-w-0 flex-col gap-2 text-left">
                        <RadioRow checked={skills === 'keep'} title="Keep its skills in the store" description="They stop updating from GitHub and can be edited here again." onSelect={() => setSkills('keep')} />
                        <RadioRow checked={skills === 'remove'} title="Remove its skills" description="Coworkers using them lose them." onSelect={() => setSkills('remove')} />
                    </div>
                )}
                <AlertDialogFooter className="flex-wrap">
                    <AlertDialogCancel disabled={disconnecting}>Cancel</AlertDialogCancel>
                    <AlertDialogAction variant="destructive" disabled={disconnecting} onClick={event => void disconnect(event)}>
                        {disconnecting && <Spinner data-icon="inline-start" />}
                        {disconnecting ? 'Disconnecting…' : 'Disconnect'}
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    )
}
