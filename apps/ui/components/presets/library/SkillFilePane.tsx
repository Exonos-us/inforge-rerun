'use client'

import { ConfirmDialog } from '@/components/dialogs/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { formatBytes } from '@/lib/files/format'
import { Badge } from '@rerun/ui/primitives'
import { useRef, useState } from 'react'

import { editorFileBytes, SKILL_MD, type EditorFile } from './editor-files'

type SkillFilePaneProps = {
    file: EditorFile
    onChange: (next: EditorFile) => void
    onRename: (to: string) => string | null
    onRemove: () => void
}

export function SkillFilePane({ file, onChange, onRename, onRemove }: SkillFilePaneProps) {
    const [renaming, setRenaming] = useState<string | null>(null)
    const [renameError, setRenameError] = useState<string | null>(null)
    const replaceInput = useRef<HTMLInputElement>(null)
    const isEntry = file.path === SKILL_MD

    const submitRename = () => {
        if (renaming === null) return
        const failure = onRename(renaming)
        setRenameError(failure)
        if (!failure) setRenaming(null)
    }

    return (
        <div className="flex min-w-0 flex-1 flex-col gap-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <code className="min-w-0 flex-1 basis-40 font-mono text-xs [overflow-wrap:anywhere]">{file.path}</code>
                {file.executable && (
                    <Badge size="xs" tone="orange" glow={false}>
                        runs
                    </Badge>
                )}
                {!isEntry && (
                    <div className="flex flex-wrap items-center gap-2">
                        <Field orientation="row" label="Runnable" htmlFor="skill-file-runnable" className="gap-2">
                            <Switch checked={file.executable} onCheckedChange={executable => onChange({ ...file, executable })} id="skill-file-runnable" />
                        </Field>
                        <Button size="sm" variant="outline" onClick={() => (setRenaming(file.path), setRenameError(null))}>
                            Rename
                        </Button>
                        <ConfirmDialog title={`Remove ${file.path}?`} description="The file leaves this draft. Nothing changes on any coworker until you save." confirmLabel="Remove" onConfirm={onRemove}>
                            <Button size="sm" variant="outline" className="text-destructive">
                                Remove
                            </Button>
                        </ConfirmDialog>
                    </div>
                )}
            </div>

            {renaming !== null && (
                <div className="flex flex-col gap-1.5">
                    <div className="flex items-center gap-1.5">
                        <Input
                            autoFocus
                            aria-label="New path"
                            className="h-8 flex-1 font-mono text-xs"
                            value={renaming}
                            onChange={event => setRenaming(event.target.value)}
                            onKeyDown={event => {
                                if (event.key === 'Enter') submitRename()
                                if (event.key === 'Escape') setRenaming(null)
                            }}
                        />
                        <Button size="sm" variant="secondary" onClick={submitRename}>
                            Rename
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setRenaming(null)}>
                            Cancel
                        </Button>
                    </div>
                    {renameError && <p className="text-[11px] text-destructive">{renameError}</p>}
                </div>
            )}

            {file.text !== null ? (
                <Textarea
                    aria-label={`Contents of ${file.path}`}
                    spellCheck={false}
                    className="min-h-64 flex-1 resize-y font-mono text-xs leading-relaxed md:min-h-80"
                    value={file.text}
                    onChange={event => onChange({ ...file, text: event.target.value })}
                />
            ) : (
                <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed p-4">
                    <p className="min-w-0 flex-1 basis-48 text-xs text-muted-foreground">Binary file, {formatBytes(editorFileBytes(file))}. It is kept byte for byte; replace it with another file from disk.</p>
                    <Button size="sm" variant="outline" onClick={() => replaceInput.current?.click()}>
                        Replace
                    </Button>
                    <input
                        ref={replaceInput}
                        type="file"
                        hidden
                        onChange={event => {
                            const picked = event.currentTarget.files?.[0]
                            if (picked) onChange({ ...file, text: null, blob: picked })
                            event.currentTarget.value = ''
                        }}
                    />
                </div>
            )}
        </div>
    )
}
