'use client'

import { openLibrarySkillForEditAction, saveLibrarySkillAction } from '@/app/api/_actions/library-skill.actions'
import { ConfirmDialog } from '@/components/dialogs/ConfirmDialog'
import { guarded } from '@/components/presets/action-guard'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ChevronLeftIcon, FileTextIcon, TriangleAlertIcon } from '@/lib/icons'
import { looksExecutable, readSkillFolderFiles, type SkillFolderFile } from '@/lib/skills/folder-import'
import { EmptyState, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from '@rerun/ui/primitives'
import { useEffect, useState, type ReactNode } from 'react'

import { addEmptyEditorFile, checkedPath, editorFileBytes, fromEditableFiles, fromFolderFiles, MAX_SKILL_FOLDER_BYTES, mergeEditorFiles, renameEditorFile, SKILL_MD, toSaveForm, type EditorFile } from './editor-files'
import { LibrarySkillDetailsTab, readSkillMeta } from './LibrarySkillDetailsTab'
import { LibrarySkillEditorFooter } from './LibrarySkillEditorFooter'
import { SkillFilePane } from './SkillFilePane'
import { SkillFileTree } from './SkillFileTree'

type Draft = { files: EditorFile[]; tags: string[]; revision: number; linkedCoworkers: number }
type Load = { status: 'loading' } | { status: 'error'; error: string } | { status: 'ready' }

type LibrarySkillEditorPageProps = {
    skillId: string | null
    seed: EditorFile[] | null
    onBack: () => void
    onSaved: (skillId: string) => Promise<void>
}

function failure(err: unknown): string {
    return err instanceof Error ? err.message : 'That did not work.'
}

async function filesFromDisk(list: FileList, asFolder: boolean): Promise<EditorFile[]> {
    const picked = Array.from(list)
    if (asFolder && picked.some(file => file.webkitRelativePath.split('/').pop() === SKILL_MD)) return fromFolderFiles(await readSkillFolderFiles(list))
    const read: SkillFolderFile[] = await Promise.all(
        picked.map(async file => {
            const bytes = new Uint8Array(await file.arrayBuffer())
            return { path: (asFolder && file.webkitRelativePath) || file.name, bytes, executable: looksExecutable(bytes) }
        })
    )
    return fromFolderFiles(read)
}

export function LibrarySkillEditorPage({ skillId, seed, onBack, onSaved }: LibrarySkillEditorPageProps) {
    const [load, setLoad] = useState<Load>(skillId ? { status: 'loading' } : { status: 'ready' })
    const [draft, setDraft] = useState<Draft>({ files: seed ?? [], tags: [], revision: 0, linkedCoworkers: 0 })
    const [selected, setSelected] = useState(SKILL_MD)
    const [dirty, setDirty] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [saving, setSaving] = useState(false)
    const [confirmingLeave, setConfirmingLeave] = useState(false)

    useEffect(() => {
        if (!skillId) return
        let current = true
        void guarded(() => openLibrarySkillForEditAction({ skillId })).then(result => {
            if (!current) return
            if (!result) return setLoad({ status: 'error', error: 'The server did not answer. Reload the page and try again.' })
            if (!result.ok) return setLoad({ status: 'error', error: result.error })
            setDraft({ files: fromEditableFiles(result.files), tags: result.tags, revision: result.revision, linkedCoworkers: result.linkedCoworkers })
            setLoad({ status: 'ready' })
        })
        return () => {
            current = false
        }
    }, [skillId])

    const isNew = skillId === null
    const title = isNew ? 'New skill' : 'Edit skill'
    const leave = () => (dirty ? setConfirmingLeave(true) : onBack())

    if (load.status === 'loading') return <LibrarySkillEditorSkeleton title={title} onBack={onBack} />
    if (load.status === 'error') {
        return (
            <EditorFrame title={title} onBack={onBack}>
                <EmptyState icon={FileTextIcon} title="This skill could not be opened" description={load.error} />
            </EditorFrame>
        )
    }

    const { files, tags, revision, linkedCoworkers } = draft
    const meta = readSkillMeta(files)
    const bytes = files.reduce((total, file) => total + editorFileBytes(file), 0)
    const scripts = files.filter(file => file.executable).length
    const current = files.find(file => file.path === selected) ?? files[0]
    const saveBlockedReason = !meta.name.trim() ? 'Give the skill a name in Details.' : bytes > MAX_SKILL_FOLDER_BYTES ? `The skill is larger than ${MAX_SKILL_FOLDER_BYTES / 1024 / 1024} MB.` : null

    const change = (next: Partial<Draft>) => {
        setDraft(previous => ({ ...previous, ...next }))
        setDirty(true)
    }

    const upload = async (list: FileList, asFolder: boolean) => {
        try {
            const incoming = await filesFromDisk(list, asFolder)
            change({ files: mergeEditorFiles(files, incoming) })
            if (incoming[0]) setSelected(incoming[0].path)
            setError(null)
        } catch (err) {
            setError(failure(err))
        }
    }

    const save = async () => {
        setSaving(true)
        setError(null)
        const result = await guarded(() => saveLibrarySkillAction(toSaveForm({ skillId, currentRevision: revision, tags, files })))
        if (result?.ok) {
            setDirty(false)
            await onSaved(result.skillId)
            return
        }
        setSaving(false)
        if (result) setError(result.error)
    }

    return (
        <EditorFrame
            title={title}
            subtitle={[meta.name.trim() || 'Untitled', isNew ? 'not published yet' : `revision ${revision}`].join(' · ')}
            onBack={leave}
            footer={
                <>
                    {error && (
                        <Alert variant="danger" beam={false} className="mx-4 mb-2.5 w-auto">
                            <TriangleAlertIcon />
                            <AlertDescription className="text-xs">{error}</AlertDescription>
                        </Alert>
                    )}
                    <LibrarySkillEditorFooter
                        isNew={isNew}
                        nextRevision={revision + 1}
                        linkedCoworkers={linkedCoworkers}
                        scripts={scripts}
                        bytes={bytes}
                        saving={saving}
                        saveBlockedReason={saveBlockedReason}
                        onCancel={leave}
                        onSave={save}
                    />
                </>
            }
        >
            <Tabs defaultValue={isNew && !seed?.some(file => file.path !== SKILL_MD) ? 'details' : 'files'} className="gap-3 p-4">
                <TabsList className="h-9 w-full justify-start border-b">
                    <TabsTrigger value="details" className="text-xs">
                        Details
                    </TabsTrigger>
                    <TabsTrigger value="files" className="gap-1.5 text-xs">
                        Files <span className="rounded-full bg-muted px-1.5 text-[10px] text-muted-foreground tabular-nums">{files.length}</span>
                    </TabsTrigger>
                </TabsList>
                <TabsContent value="details">
                    <LibrarySkillDetailsTab files={files} tags={tags} onFilesChange={next => change({ files: next })} onTagsChange={next => change({ tags: next })} />
                </TabsContent>
                <TabsContent value="files" className="flex flex-col gap-4 md:flex-row md:items-start">
                    <SkillFileTree
                        files={files}
                        selected={current?.path ?? SKILL_MD}
                        onSelect={setSelected}
                        onAddFile={path => {
                            try {
                                const added = addEmptyEditorFile(files, path)
                                change({ files: added.files })
                                setSelected(added.path)
                                return null
                            } catch (err) {
                                return failure(err)
                            }
                        }}
                        onUpload={(list, asFolder) => void upload(list, asFolder)}
                    />
                    {current && (
                        <SkillFilePane
                            key={current.path}
                            file={current}
                            onChange={next => change({ files: files.map(file => (file.path === current.path ? next : file)) })}
                            onRename={to => {
                                try {
                                    const renamed = renameEditorFile(files, current.path, to)
                                    if (renamed !== files) change({ files: renamed })
                                    setSelected(checkedPath(to))
                                    return null
                                } catch (err) {
                                    return failure(err)
                                }
                            }}
                            onRemove={() => {
                                change({ files: files.filter(file => file.path !== current.path) })
                                setSelected(SKILL_MD)
                            }}
                        />
                    )}
                </TabsContent>
            </Tabs>

            <ConfirmDialog
                open={confirmingLeave}
                onOpenChange={setConfirmingLeave}
                title="Discard your changes?"
                description="Nothing you changed in this editor has been saved. Leaving drops every edit, and the published skill stays as it was."
                confirmLabel="Discard"
                onConfirm={onBack}
            />
        </EditorFrame>
    )
}

function EditorFrame({ title, subtitle, onBack, footer, children }: { title: string; subtitle?: ReactNode; onBack: () => void; footer?: ReactNode; children: ReactNode }) {
    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex items-center gap-3 border-b px-3 py-2.5">
                <Button aria-label="Back" variant="ghost" size="icon-sm" className="shrink-0" onClick={onBack}>
                    <ChevronLeftIcon className="size-4" />
                </Button>
                <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm font-medium">{title}</span>
                    {subtitle && <span className="truncate text-[11px] text-muted-foreground">{subtitle}</span>}
                </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
            {footer}
        </div>
    )
}

const TREE_WIDTHS = ['w-20', 'w-32', 'w-28', 'w-24']

function LibrarySkillEditorSkeleton({ title, onBack }: { title: string; onBack: () => void }) {
    return (
        <EditorFrame title={title} subtitle={<Skeleton className="mt-0.5 h-3 w-48" />} onBack={onBack}>
            <div className="flex flex-col gap-3 p-4">
                <div className="flex h-9 items-center gap-4 border-b px-3">
                    <Skeleton className="h-3 w-12" />
                    <Skeleton className="h-3 w-14" />
                </div>
                <div className="flex flex-col gap-4 md:flex-row">
                    <div className="flex flex-col gap-1 rounded-lg border p-1 md:w-64">
                        {TREE_WIDTHS.map((width, i) => (
                            <div key={i} className="flex items-center gap-2 px-2 py-1.5">
                                <Skeleton className="size-3.5" />
                                <Skeleton className={`h-3 ${width}`} />
                            </div>
                        ))}
                    </div>
                    <div className="flex flex-1 flex-col gap-3">
                        <Skeleton className="h-4 w-40" />
                        <Skeleton className="h-64 w-full md:h-80" />
                    </div>
                </div>
            </div>
        </EditorFrame>
    )
}
