'use client'

import { getLibrarySkillAction } from '@/app/api/_actions/library-skill.actions'
import type { LibrarySkillLinkView, LibrarySkillView } from '@/app/api/_services/library-skill.service'
import type { LibrarySkillSourceView } from '@/app/api/_services/skill-library.service'
import { guarded } from '@/components/presets/action-guard'
import { AddLibrarySkillDialog } from '@/components/presets/library/AddLibrarySkillDialog'
import { DeleteLibrarySkillDialog } from '@/components/presets/library/DeleteLibrarySkillDialog'
import { LibrarySkillFiles } from '@/components/presets/library/LibrarySkillFiles'
import { LibrarySourceBanner } from '@/components/presets/library/LibrarySourceBanner'
import { LibrarySkillUsedBy } from '@/components/presets/library/LibrarySkillUsedBy'
import { TagRow } from '@/components/presets/store-parts'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useManageableCoworkers } from '@/hooks/useManageableCoworkers'
import { COMPACT_PROSE } from '@/lib/compact-prose'
import { relativeDate } from '@/lib/data/friendly-columns'
import { ChevronLeftIcon, FileTextIcon, TriangleAlertIcon } from '@/lib/icons'
import { Markdown } from '@rerun/ui/markdown'
import { EmptyState, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from '@rerun/ui/primitives'
import { useCallback, useEffect, useState, type ReactNode } from 'react'

type Loaded = { skill: LibrarySkillView; links: LibrarySkillLinkView[]; source: LibrarySkillSourceView | null; isAdmin: boolean }
type State = { status: 'loading' } | { status: 'error'; error: string } | ({ status: 'ready' } & Loaded)

async function fetchSkill(skillId: string): Promise<State> {
    const result = await guarded(() => getLibrarySkillAction({ skillId }))
    if (!result) return { status: 'error', error: 'The server did not answer. Reload the page and try again.' }
    if (!result.ok) return { status: 'error', error: result.error }
    return { status: 'ready', skill: result.skill, links: result.links, source: result.source, isAdmin: result.isAdmin }
}

type LibrarySkillDetailPageProps = {
    skillId: string
    onBack: () => void
    reload: () => Promise<void>
    onEdit?: (skillId: string) => void
    onDeleted?: () => void
    onOpenLibrary?: (libraryId: string) => void
}

export function LibrarySkillDetailPage({ skillId, onBack, reload, onEdit, onDeleted, onOpenLibrary }: LibrarySkillDetailPageProps) {
    const [state, setState] = useState<State>({ status: 'loading' })
    const [dialog, setDialog] = useState<'add' | 'delete' | null>(null)
    const canAddToCoworker = useManageableCoworkers().length > 0

    const load = useCallback(async () => setState(await fetchSkill(skillId)), [skillId])

    useEffect(() => {
        let current = true
        void fetchSkill(skillId).then(next => current && setState(next))
        return () => {
            current = false
        }
    }, [skillId])

    const refresh = async () => {
        await Promise.all([load(), reload()])
    }

    if (state.status === 'loading') return <LibrarySkillDetailSkeleton onBack={onBack} />
    if (state.status === 'error') {
        return (
            <PageFrame onBack={onBack} title="Skill">
                <EmptyState
                    icon={FileTextIcon}
                    title="This skill could not be opened"
                    description={state.error}
                    action={
                        <Button size="sm" variant="outline" onClick={() => void load()}>
                            Try again
                        </Button>
                    }
                />
            </PageFrame>
        )
    }

    const { skill, links, source, isAdmin } = state
    const scripts = skill.manifest.filter(entry => entry.executable)
    const liveLinks = links.filter(link => link.state !== 'removing')

    return (
        <PageFrame
            onBack={onBack}
            title={skill.name}
            subtitle={`Revision ${skill.revision} · updated ${relativeDate(skill.updatedAt).toLowerCase()}`}
            tags={skill.tags}
            actions={
                isAdmin && source ? (
                    <>
                        <span className="text-xs text-muted-foreground">Edit in GitHub</span>
                        <Button size="sm" variant="outline" disabled>
                            Edit
                        </Button>
                    </>
                ) : (
                    isAdmin &&
                    (onEdit || onDeleted) && (
                        <>
                            {onEdit && (
                                <Button size="sm" variant="outline" onClick={() => onEdit(skill.id)}>
                                    Edit
                                </Button>
                            )}
                            {onDeleted && (
                                <Button size="sm" variant="destructive" onClick={() => setDialog('delete')}>
                                    Delete
                                </Button>
                            )}
                        </>
                    )
                )
            }
            footer={
                canAddToCoworker && (
                    <Button size="sm" className="max-sm:w-full" onClick={() => setDialog('add')}>
                        Add to a coworker…
                    </Button>
                )
            }
        >
            <AddLibrarySkillDialog open={dialog === 'add'} onOpenChange={open => setDialog(open ? 'add' : null)} skill={skill} links={links} onAdded={refresh} />
            {onDeleted && !source && <DeleteLibrarySkillDialog open={dialog === 'delete'} onOpenChange={open => setDialog(open ? 'delete' : null)} skill={skill} links={links} onDeleted={onDeleted} />}
            <div className="flex flex-col gap-3 p-4">
                {source && <LibrarySourceBanner source={source} onOpenLibrary={onOpenLibrary} />}
                {scripts.length > 0 && (
                    <Alert variant="warning" beam={false}>
                        <TriangleAlertIcon />
                        <AlertTitle className="text-xs">
                            Runs {scripts.length} script{scripts.length === 1 ? '' : 's'} on every coworker that uses it
                        </AlertTitle>
                        <AlertDescription className="flex flex-wrap gap-1 text-xs">
                            {scripts.map(entry => (
                                <code key={entry.path} className="rounded bg-muted px-1 py-0.5 font-mono text-[11px] break-all">
                                    {entry.path}
                                </code>
                            ))}
                        </AlertDescription>
                    </Alert>
                )}

                <Tabs defaultValue="instructions" className="gap-3">
                    <TabsList className="h-9 w-full justify-start overflow-x-auto border-b [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                        <TabsTrigger value="instructions" className="text-xs">
                            Instructions
                        </TabsTrigger>
                        <TabsTrigger value="files" className="gap-1.5 text-xs">
                            Files <TabCount count={skill.manifest.length} />
                        </TabsTrigger>
                        <TabsTrigger value="used-by" className="gap-1.5 text-xs">
                            Used by <TabCount count={liveLinks.length} />
                        </TabsTrigger>
                    </TabsList>
                    <TabsContent value="instructions">{skill.body.trim() ? <Markdown content={skill.body} className={COMPACT_PROSE} /> : <p className="text-xs text-muted-foreground">This skill has no instructions yet.</p>}</TabsContent>
                    <TabsContent value="files">
                        <LibrarySkillFiles manifest={skill.manifest} />
                    </TabsContent>
                    <TabsContent value="used-by">
                        <LibrarySkillUsedBy skillId={skill.id} revision={skill.revision} links={links} isAdmin={isAdmin} onChanged={refresh} />
                    </TabsContent>
                </Tabs>
            </div>
        </PageFrame>
    )
}

function TabCount({ count }: { count: number }) {
    return <span className="rounded-full bg-muted px-1.5 text-[10px] text-muted-foreground tabular-nums">{count}</span>
}

type PageFrameProps = { onBack: () => void; title: ReactNode; subtitle?: ReactNode; tags?: string[]; actions?: ReactNode; footer?: ReactNode; children: ReactNode }

function PageFrame({ onBack, title, subtitle, tags, actions, footer, children }: PageFrameProps) {
    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex flex-wrap items-center gap-3 border-b px-3 py-2.5">
                <Button aria-label="Back to the store" variant="ghost" size="icon-sm" className="shrink-0" onClick={onBack}>
                    <ChevronLeftIcon className="size-4" />
                </Button>
                <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
                    <FileTextIcon className="size-4" />
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="truncate text-sm font-medium">{title}</span>
                    {subtitle && <span className="truncate text-[11px] text-muted-foreground">{subtitle}</span>}
                    {tags && <TagRow tags={tags} />}
                </div>
                {actions && <div className="flex shrink-0 flex-wrap items-center gap-2 max-sm:w-full max-sm:justify-end">{actions}</div>}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
            {footer && <div className="flex flex-wrap justify-end gap-2 border-t px-4 py-2.5">{footer}</div>}
        </div>
    )
}

const ROW_WIDTHS = ['w-24', 'w-40', 'w-32', 'w-44']

function LibrarySkillDetailSkeleton({ onBack }: { onBack: () => void }) {
    return (
        <PageFrame onBack={onBack} title={<Skeleton className="h-3.5 w-40" />} subtitle={<Skeleton className="mt-0.5 h-3 w-56" />}>
            <div className="flex flex-col gap-3 p-4">
                <div className="flex h-9 items-center gap-4 border-b px-3">
                    <Skeleton className="h-3 w-20" />
                    <Skeleton className="h-3 w-12" />
                    <Skeleton className="h-3 w-16" />
                </div>
                <div className="flex flex-col gap-2">
                    {ROW_WIDTHS.map((width, i) => (
                        <Skeleton key={i} className={`h-3 ${width}`} />
                    ))}
                    <Skeleton className="h-3 w-full" />
                    <Skeleton className="h-3 w-5/6" />
                </div>
            </div>
        </PageFrame>
    )
}
