'use client'

import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { formatBytes } from '@/lib/files/format'
import { FileIcon, FileTextIcon, FolderIcon, ImageIcon, PlusIcon, TerminalIcon, UploadIcon } from '@/lib/icons'
import { cn } from '@/lib/utils'
import { Badge } from '@rerun/ui/primitives'
import { useRef, useState } from 'react'

import { editorFileBytes, sortedEditorFiles, type EditorFile } from './editor-files'

const IMAGE = /\.(png|jpe?g|gif|webp|svg|ico|bmp)$/i

const GLYPH = 'size-3.5 shrink-0 text-muted-foreground'

function FileGlyph({ file }: { file: EditorFile }) {
    if (file.executable) return <TerminalIcon className={GLYPH} />
    if (file.text !== null) return <FileTextIcon className={GLYPH} />
    return IMAGE.test(file.path) ? <ImageIcon className={GLYPH} /> : <FileIcon className={GLYPH} />
}

function folderOf(path: string): string {
    const at = path.lastIndexOf('/')
    return at < 0 ? '' : path.slice(0, at)
}

type SkillFileTreeProps = {
    files: EditorFile[]
    selected: string
    onSelect: (path: string) => void
    onAddFile: (path: string) => string | null
    onUpload: (files: FileList, asFolder: boolean) => void
}

export function SkillFileTree({ files, selected, onSelect, onAddFile, onUpload }: SkillFileTreeProps) {
    const [draft, setDraft] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const filesInput = useRef<HTMLInputElement>(null)
    const folderInput = useRef<HTMLInputElement>(null)

    const sorted = sortedEditorFiles(files)
    const folders = [...new Set(sorted.map(file => folderOf(file.path)))]

    const submitDraft = () => {
        if (draft === null) return
        const failure = onAddFile(draft)
        setError(failure)
        if (!failure) setDraft(null)
    }

    const picked = (input: HTMLInputElement | null, asFolder: boolean) => {
        if (input?.files?.length) onUpload(input.files, asFolder)
        if (input) input.value = ''
    }

    return (
        <div className="flex min-w-0 flex-col gap-2 md:w-64 md:shrink-0">
            <ul className="flex flex-col gap-px rounded-lg border p-1" aria-label="Files">
                {folders.map(folder => (
                    <li key={folder || '/'}>
                        {folder && (
                            <div className="flex items-center gap-2 px-2 pt-1.5 pb-1 text-[11px] text-muted-foreground">
                                <FolderIcon className="size-3.5 shrink-0" />
                                <span className="truncate font-mono">{folder}</span>
                            </div>
                        )}
                        <ul className="flex flex-col gap-px">
                            {sorted
                                .filter(file => folderOf(file.path) === folder)
                                .map(file => (
                                    <TreeRow key={file.path} file={file} indent={Boolean(folder)} selected={file.path === selected} onSelect={() => onSelect(file.path)} />
                                ))}
                        </ul>
                    </li>
                ))}
            </ul>

            {draft !== null ? (
                <div className="flex flex-col gap-1.5">
                    <div className="flex items-center gap-1.5">
                        <Input
                            autoFocus
                            aria-label="New file path"
                            className="h-8 flex-1 font-mono text-xs"
                            placeholder="scripts/run.sh"
                            value={draft}
                            onChange={event => setDraft(event.target.value)}
                            onKeyDown={event => {
                                if (event.key === 'Enter') submitDraft()
                                if (event.key === 'Escape') setDraft(null)
                            }}
                        />
                        <Button size="sm" variant="secondary" onClick={submitDraft} disabled={!draft.trim()}>
                            Add
                        </Button>
                    </div>
                    {error && <p className="text-[11px] text-destructive">{error}</p>}
                </div>
            ) : (
                <div className="flex flex-wrap gap-1.5">
                    <Button size="sm" variant="outline" onClick={() => (setDraft(''), setError(null))}>
                        <PlusIcon className="size-3.5" /> File
                    </Button>
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <Button size="sm" variant="outline">
                                <UploadIcon className="size-3.5" /> Upload
                            </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start" className="w-auto">
                            <DropdownMenuItem onSelect={() => filesInput.current?.click()}>Files…</DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => folderInput.current?.click()}>A folder…</DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                    <input ref={filesInput} type="file" multiple hidden aria-label="Upload files into the skill" onChange={event => picked(event.currentTarget, false)} />
                    <input ref={folderInput} type="file" hidden aria-label="Upload a folder into the skill" {...{ webkitdirectory: '' }} onChange={event => picked(event.currentTarget, true)} />
                </div>
            )}
        </div>
    )
}

function TreeRow({ file, indent, selected, onSelect }: { file: EditorFile; indent: boolean; selected: boolean; onSelect: () => void }) {
    const name = indent ? file.path.slice(file.path.lastIndexOf('/') + 1) : file.path
    return (
        <li>
            <button
                type="button"
                aria-current={selected || undefined}
                className={cn('flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-muted', indent && 'pl-6', selected && 'bg-muted font-medium')}
                onClick={onSelect}
            >
                <FileGlyph file={file} />
                <span className="min-w-0 flex-1 truncate font-mono">{name}</span>
                {file.executable ? (
                    <Badge size="xs" tone="orange" glow={false}>
                        runs
                    </Badge>
                ) : (
                    <span className="shrink-0 text-[10px] text-muted-foreground tabular-nums">{formatBytes(editorFileBytes(file))}</span>
                )}
            </button>
        </li>
    )
}
