'use client'

import { Button } from '@/components/ui/button'
import { TooltipDisabledReason } from '@/components/ui/tooltip'
import { formatBytes } from '@/lib/files/format'

import { MAX_SKILL_FOLDER_BYTES } from './editor-files'

type LibrarySkillEditorFooterProps = {
    isNew: boolean
    nextRevision: number
    linkedCoworkers: number
    scripts: number
    bytes: number
    saving: boolean
    saveBlockedReason: string | null
    onCancel: () => void
    onSave: () => void
}

function plural(count: number, word: string): string {
    return `${count} ${word}${count === 1 ? '' : 's'}`
}

export function LibrarySkillEditorFooter({ isNew, nextRevision, linkedCoworkers, scripts, bytes, saving, saveBlockedReason, onCancel, onSave }: LibrarySkillEditorFooterProps) {
    const reach = isNew ? 'Publishing revision 1' : `Saving revision ${nextRevision} updates ${plural(linkedCoworkers, 'coworker')}`
    const note = `${reach} · ${plural(scripts, 'script')} · ${formatBytes(bytes)} of ${MAX_SKILL_FOLDER_BYTES / 1024 / 1024} MB`

    return (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t px-4 py-2.5">
            <span className="min-w-0 text-[11px] text-muted-foreground max-sm:basis-full sm:mr-auto">{note}</span>
            <Button size="sm" variant="outline" onClick={onCancel} disabled={saving}>
                Cancel
            </Button>
            <TooltipDisabledReason reason={saveBlockedReason ?? undefined}>
                <Button size="sm" onClick={onSave} loading={saving} disabled={Boolean(saveBlockedReason)}>
                    {isNew ? 'Publish' : `Save revision ${nextRevision}`}
                </Button>
            </TooltipDisabledReason>
        </div>
    )
}
