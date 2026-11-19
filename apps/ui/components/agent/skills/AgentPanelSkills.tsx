'use client'

import { importSkillAction, listSkillsAction } from '@/app/api/_actions/agent.actions'
import { setAgentSkillSummaries } from '@/hooks/useAgentSkillSummaries'
import { LibrarySkillRowActions } from '@/components/agent/skills/LibrarySkillRowActions'
import { SkillEditor, type SkillReadOnlyReason } from '@/components/agent/skills/SkillEditor'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { TooltipDisabledReason } from '@/components/ui/tooltip'
import { useCanManageAgent } from '@/hooks/useBoxAccess'
import { BOX_MANAGE_REASON } from '@/lib/board/box-access'
import type { EngineSkillWithSource, LibrarySkillPendingState } from '@/lib/engine/types'
import { BlocksIcon, FileTextIcon, FolderUpIcon, Layers, Loader2Icon, PlusIcon, UploadIcon } from '@/lib/icons'
import { EmptyState } from '@/components/ui/empty-state'
import { PanelList, PanelListHeader, PanelScroller } from '@/components/ui/panel-list'
import { PanelRow } from '@/components/ui/panel-row'
import { PanelSteps } from '@/components/ui/panel-steps'
import { SkeletonPanelRows } from '@/components/ui/skeleton'
import { useWorkspaceSettingsStore } from '@/stores/workspace-settings.store'
import { Badge, type BadgeTone } from '@rerun/ui/primitives'
import { MAX_SKILL_FILE_BYTES, readSkillFolders } from '@/lib/skills/folder-import'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

type AgentPanelSkillsProps = {
    agentId: string
    focusSlug?: string | null
    onFocusConsumed?: () => void
}

type View = { mode: 'list' } | { mode: 'create' } | { mode: 'edit'; slug: string; readOnlyReason?: SkillReadOnlyReason }

function readOnlyReasonOf(skill: EngineSkillWithSource): SkillReadOnlyReason | undefined {
    if (skill.library) return { kind: 'library', skillId: skill.library.skillId, linked: skill.library.linked }
    if (skill.fromConnector) return { kind: 'app' }
    return undefined
}

const PENDING_BADGES: Record<LibrarySkillPendingState, { label: string; tone: BadgeTone }> = {
    'not-synced': { label: 'Not synced yet', tone: 'orange' },
    offline: { label: 'Offline', tone: 'neutral' },
    'engine-too-old': { label: 'Engine too old', tone: 'red' },
    failed: { label: 'Sync failed', tone: 'red' },
}

function libraryFooterOf(library: NonNullable<EngineSkillWithSource['library']>): string {
    if (library.pending) return 'Company skill · not on this coworker yet'
    return library.linked ? 'Company skill · read-only' : 'Company skill, no longer linked'
}

function editViewOf(skill: EngineSkillWithSource): View {
    return { mode: 'edit', slug: skill.slug, readOnlyReason: readOnlyReasonOf(skill) }
}

export function AgentPanelSkills({ agentId, focusSlug, onFocusConsumed }: AgentPanelSkillsProps) {
    const [skills, setSkills] = useState<EngineSkillWithSource[]>([])
    const [loading, setLoading] = useState(true)
    const [view, setView] = useState<View>({ mode: 'list' })
    const [importing, setImporting] = useState(false)
    const [importError, setImportError] = useState<string | null>(null)
    const [importNotice, setImportNotice] = useState<string | null>(null)
    const fileInputRef = useRef<HTMLInputElement>(null)
    const folderInputRef = useRef<HTMLInputElement>(null)
    const canManage = useCanManageAgent(agentId)
    const openLibrarySkill = useWorkspaceSettingsStore(s => s.openLibrarySkill)
    const manageReason = canManage ? undefined : BOX_MANAGE_REASON

    // Kept in refs rather than in load's deps: the slug is honoured once, and the callback comes
    // inline from the panel, so a fresh identity on every render would refetch forever.
    const requestedSlugRef = useRef(focusSlug ?? null)
    const consumeRequestedRef = useRef(onFocusConsumed)
    useEffect(() => {
        consumeRequestedRef.current = onFocusConsumed
    })

    const load = useCallback(async () => {
        setLoading(true)
        const list = await listSkillsAction(agentId)
        setSkills(list)
        setAgentSkillSummaries(agentId, list.filter(skill => !skill.library?.pending))
        // Resolved here rather than in an effect: the row carries the readOnly flag, so the drill-in
        // has to wait for the list anyway.
        const requested = requestedSlugRef.current
        if (requested) {
            requestedSlugRef.current = null
            consumeRequestedRef.current?.()
            const skill = list.find(s => s.slug === requested)
            if (skill) setView(editViewOf(skill))
            else toast.error('Skill not found', { description: requested })
        }
        setLoading(false)
    }, [agentId])

    useEffect(() => {
        load()
    }, [load])

    const handleUploadFile = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0]
        if (fileInputRef.current) fileInputRef.current.value = ''
        if (!file) return
        setImportError(null)
        setImportNotice(null)
        if (file.size > MAX_SKILL_FILE_BYTES) {
            setImportError('File is too large (max 10 MB)')
            return
        }
        setImporting(true)
        const result = await importSkillAction(agentId, await file.text())
        setImporting(false)
        if (result.success) load()
        else setImportError(result.error ?? 'Failed to import skill')
    }, [agentId, load])

    const handleUploadFolder = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(e.target.files ?? [])
        if (folderInputRef.current) folderInputRef.current.value = ''
        if (!files.length) return
        setImportError(null)
        setImportNotice(null)
        setImporting(true)
        try {
            const folders = await readSkillFolders(files)
            const failures: string[] = []
            let imported = 0
            let skipped = 0
            for (const folder of folders) {
                const result = await importSkillAction(agentId, folder.content, folder.files)
                if (result.success) {
                    imported += 1
                    skipped += folder.skipped.length
                } else {
                    failures.push(`${folder.name}: ${result.error ?? 'failed to import'}`)
                }
            }
            if (imported) {
                const notice = [`Imported ${imported} skill${imported === 1 ? '' : 's'}`]
                if (skipped) notice.push(`skipped ${skipped} non-text file${skipped === 1 ? '' : 's'}`)
                setImportNotice(notice.join(', '))
            }
            if (failures.length) setImportError(failures.join('\n'))
            load()
        } catch (err) {
            setImportError(err instanceof Error ? err.message : 'Failed to read the folder')
        } finally {
            setImporting(false)
        }
    }, [agentId, load])

    const actionButtons = (
        <div className="flex items-center gap-1.5">
            <DropdownMenu>
                <TooltipDisabledReason reason={manageReason}>
                    <DropdownMenuTrigger asChild>
                        <Button size="sm" variant="outline" disabled={importing || !canManage}>
                            {importing ? <Loader2Icon className="size-3.5 mr-1 animate-spin" /> : <UploadIcon className="size-3.5 mr-1" />} Upload
                        </Button>
                    </DropdownMenuTrigger>
                </TooltipDisabledReason>
                <DropdownMenuContent align="end">
                    <DropdownMenuItem className="whitespace-nowrap" onSelect={() => fileInputRef.current?.click()}>
                        <FileTextIcon />
                        Markdown file
                    </DropdownMenuItem>
                    <DropdownMenuItem className="whitespace-nowrap" onSelect={() => folderInputRef.current?.click()}>
                        <FolderUpIcon />
                        Skill folder
                    </DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>
            <TooltipDisabledReason reason={manageReason}>
                <Button size="sm" variant="outline" disabled={!canManage} onClick={() => setView({ mode: 'create' })}>
                    <PlusIcon className="size-3.5 mr-1" /> New
                </Button>
            </TooltipDisabledReason>
        </div>
    )

    if (view.mode !== 'list') {
        return (
            <PanelSteps stepKey={view.mode === 'create' ? 'create' : `edit:${view.slug}`} depth={1}>
                <SkillEditor
                    agentId={agentId}
                    slug={view.mode === 'edit' ? view.slug : undefined}
                    readOnlyReason={view.mode === 'edit' ? view.readOnlyReason : undefined}
                    onDone={() => { setView({ mode: 'list' }); load() }}
                    onBack={() => setView({ mode: 'list' })}
                />
            </PanelSteps>
        )
    }

    if (loading) {
        return (
            <PanelSteps stepKey="list" depth={0}>
                <SkeletonPanelRows rows={5} badge />
            </PanelSteps>
        )
    }

    return (
        <PanelSteps stepKey="list" depth={0}>
            <div className="flex flex-col h-full">
                <input ref={fileInputRef} type="file" accept=".md,.markdown" className="hidden" onChange={handleUploadFile} />
                <input ref={folderInputRef} type="file" multiple className="hidden" onChange={handleUploadFolder} {...{ webkitdirectory: '' }} />
                <PanelListHeader count={skills.length} noun="skill">
                    {actionButtons}
                </PanelListHeader>
                {importError && <p className="px-3 py-2 text-xs text-destructive border-b border-border whitespace-pre-line">{importError}</p>}
                {importNotice && <p className="px-3 py-2 text-xs text-muted-foreground border-b border-border">{importNotice}</p>}

                {skills.length === 0 ? (
                    <EmptyState
                        icon={Layers}
                        title="No skills yet"
                        description="Skills are reusable step-by-step instructions your coworker learns, so it performs recurring tasks the same way every time."
                        action={actionButtons}
                    />
                ) : (
                    <PanelScroller>
                        <PanelList>
                            {skills.map(skill => (
                                <PanelRow
                                    key={skill.slug}
                                    onClick={() => (skill.library?.pending ? openLibrarySkill(skill.library.skillId) : setView(editViewOf(skill)))}
                                    title={skill.library?.name ?? skill.name}
                                    description={skill.description}
                                    footer={skill.library ? libraryFooterOf(skill.library) : undefined}
                                    actions={skill.library ? <LibrarySkillRowActions agentId={agentId} slug={skill.slug} library={skill.library} manageReason={manageReason} onChanged={load} /> : undefined}
                                    meta={
                                        <>
                                            {skill.library?.linked && (
                                                <Badge size="xs" tone="green" glow={false} className="font-medium">
                                                    Company
                                                </Badge>
                                            )}
                                            {skill.library?.pending && (
                                                <Badge size="xs" tone={PENDING_BADGES[skill.library.pending].tone} glow={false}>
                                                    {PENDING_BADGES[skill.library.pending].label}
                                                </Badge>
                                            )}
                                            {skill.files.length > 0 && (
                                                <Badge size="xs" tone="neutral" glow={false} leading={<FileTextIcon className="size-2.5" />}>
                                                    {skill.files.length}
                                                </Badge>
                                            )}
                                            {skill.fromConnector && (
                                                <Badge size="xs" tone="neutral" glow={false} leading={<BlocksIcon className="size-2.5" />}>
                                                    App
                                                </Badge>
                                            )}
                                        </>
                                    }
                                />
                            ))}
                        </PanelList>
                    </PanelScroller>
                )}
            </div>
        </PanelSteps>
    )
}
