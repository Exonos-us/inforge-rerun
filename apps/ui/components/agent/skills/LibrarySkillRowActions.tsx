'use client'

import { removeOrphanLibrarySkillAction, unlinkLibrarySkillAction } from '@/app/api/_actions/library-skill.actions'
import { ConfirmDialog } from '@/components/dialogs/ConfirmDialog'
import { guarded } from '@/components/presets/action-guard'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { TooltipDisabledReason } from '@/components/ui/tooltip'
import type { EngineSkillWithSource } from '@/lib/engine/types'
import { EllipsisIcon, Link2OffIcon, StoreIcon } from '@/lib/icons'
import { useWorkspaceSettingsStore } from '@/stores/workspace-settings.store'
import { useState, type MouseEvent, type ReactNode } from 'react'
import { toast } from 'sonner'

type LibrarySkillRowActionsProps = {
    agentId: string
    slug: string
    library: NonNullable<EngineSkillWithSource['library']>
    manageReason: string | undefined
    onChanged: () => void
}

export function LibrarySkillRowActions({ agentId, slug, library, manageReason, onChanged }: LibrarySkillRowActionsProps) {
    const openLibrarySkill = useWorkspaceSettingsStore(s => s.openLibrarySkill)
    const [confirming, setConfirming] = useState(false)
    const [pending, setPending] = useState(false)
    const { skillId, name, linked } = library

    const run = async (event: MouseEvent<HTMLButtonElement>) => {
        event.preventDefault()
        setPending(true)
        const result = await guarded(() => (linked ? unlinkLibrarySkillAction({ agentId, skillId }) : removeOrphanLibrarySkillAction({ agentId, slug }))).finally(() => setPending(false))
        if (!result) return
        if (!result.ok) {
            toast.error(result.error)
            return
        }
        setConfirming(false)
        onChanged()
    }

    const confirmDialog = (
        <ConfirmDialog
            open={confirming}
            onOpenChange={setConfirming}
            pending={pending}
            title={linked ? `Unlink ${name}?` : `Remove ${name}?`}
            description={linked ? 'The coworker loses this skill and stops receiving its new revisions. The skill stays in the library, and you can add it back from there.' : 'The leftover copy of this company skill is deleted from the coworker. The library is not touched.'}
            confirmLabel={linked ? 'Unlink' : 'Remove'}
            onConfirm={run}
        />
    )

    if (!linked) {
        return (
            <StopRowActivation>
                <TooltipDisabledReason reason={manageReason}>
                    <Button size="xs" variant="ghost" className="text-muted-foreground" disabled={!!manageReason} onClick={() => setConfirming(true)}>
                        Remove
                    </Button>
                </TooltipDisabledReason>
                {confirmDialog}
            </StopRowActivation>
        )
    }

    return (
        <StopRowActivation>
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <Button size="icon-xs" variant="ghost" aria-label={`Actions for ${name}`}>
                        <EllipsisIcon />
                    </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-auto">
                    <DropdownMenuItem className="whitespace-nowrap" onSelect={() => openLibrarySkill(skillId)}>
                        <StoreIcon /> Open in library
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem className="whitespace-nowrap" variant="destructive" disabled={!!manageReason} onSelect={() => setConfirming(true)}>
                        <Link2OffIcon /> Unlink
                    </DropdownMenuItem>
                    {manageReason && <p className="max-w-56 px-2 pb-1.5 text-xs text-muted-foreground">{manageReason}</p>}
                </DropdownMenuContent>
            </DropdownMenu>
            {confirmDialog}
        </StopRowActivation>
    )
}

// The row is a button, and React bubbles events out of portals: without this, a click in the menu
// or the confirmation would also open the skill.
function StopRowActivation({ children }: { children: ReactNode }) {
    return (
        <span className="contents" onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
            {children}
        </span>
    )
}
