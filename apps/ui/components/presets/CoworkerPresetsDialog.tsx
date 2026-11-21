'use client'

import { listLibrarySkillsAction } from '@/app/api/_actions/library-skill.actions'
import { getPresetStoreAction, type PresetStoreView } from '@/app/api/_actions/preset.actions'
import { listSkillLibrariesAction } from '@/app/api/_actions/skill-library.actions'
import { ConfirmDialog } from '@/components/dialogs/ConfirmDialog'
import { PanelDialogContent } from '@/components/dialogs/PanelDialogContent'
import { Button } from '@/components/ui/button'
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useManageableSpaceIds } from '@/hooks/useBoxAccess'
import { PanelSteps } from '@/components/ui/panel-steps'
import { StoreIcon, XIcon } from '@/lib/icons'
import { useWorkspaceSettingsStore } from '@/stores/workspace-settings.store'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

import { ConnectLibraryDialog } from '@/components/presets/libraries/ConnectLibraryDialog'
import { LibraryDetailPage } from '@/components/presets/libraries/LibraryDetailPage'
import { BuildCoworkerPage } from './library/BuildCoworkerPage'
import type { EditorFile } from './library/editor-files'
import { LibrarySkillDetailPage } from './library/LibrarySkillDetailPage'
import { LibrarySkillEditorPage } from './library/LibrarySkillEditorPage'
import { LibrarySkillSourcePage } from './library/LibrarySkillSourcePage'
import { PresetDetailPage } from './PresetDetailPage'
import { PresetStoreList, type StoreLibrary } from './PresetStoreList'
import { SaveCoworkerPage } from './SaveCoworkerPage'
import { StartProjectPage } from './StartProjectPage'
import { TeamPresetFormPage } from './TeamPresetFormPage'

// The Coworkers Store: saved coworker definitions as cards, the teams made of them, and the two
// ways out — one hire from a coworker's page, or a whole project from the wizard.
type Page = { kind: 'list' } | { kind: 'detail'; presetId: string } | { kind: 'project'; teamId: string | null } | { kind: 'team-form'; teamId: string | null } | { kind: 'save-coworker' } | { kind: 'skill'; skillId: string; fromLibraryId?: string } | { kind: 'skill-new' } | { kind: 'skill-editor'; skillId: string | null; seed: EditorFile[] | null } | { kind: 'build' } | { kind: 'library'; libraryId: string }

const SYNCING_POLL_MS = 5000

export function CoworkerPresetsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
    const [page, setPage] = useState<Page>({ kind: 'list' })
    const [store, setStore] = useState<PresetStoreView | null>(null)
    const [library, setLibrary] = useState<StoreLibrary | null>(null)
    const libraryFailedRef = useRef(false)
    const [pageDirty, setPageDirty] = useState(false)
    const [pageBusy, setPageBusy] = useState(false)
    const [confirmingClose, setConfirmingClose] = useState(false)
    const [connectOpen, setConnectOpen] = useState(false)
    const [connectKey, setConnectKey] = useState(0)
    const focus = useWorkspaceSettingsStore(s => s.focus)
    const clearFocus = useWorkspaceSettingsStore(s => s.clearFocus)
    const managesABox = useManageableSpaceIds().size > 0

    const loadLibrary = useCallback(async () => {
        const [result, libraries] = await Promise.all([listLibrarySkillsAction().catch(() => null), listSkillLibrariesAction().catch(() => null)])
        if (result?.ok) {
            libraryFailedRef.current = false
            setLibrary({ skills: result.skills, isAdmin: result.isAdmin, libraries: libraries?.ok ? libraries.libraries : null })
            return
        }
        setLibrary(null)
        const alreadyReported = libraryFailedRef.current
        libraryFailedRef.current = true
        if (!alreadyReported) toast.error(result ? result.error : 'The skill library did not load. Reload the page and try again.')
    }, [])

    const load = useCallback(async () => {
        const [result] = await Promise.all([getPresetStoreAction().catch(() => null), loadLibrary()])
        if (!result) {
            toast.error('The store did not load. Reload the page and try again.')
            return
        }
        if (result.ok) setStore(result.state)
        else toast.error(result.error)
    }, [loadLibrary])

    useEffect(() => {
        if (!open) return
        // The board's "Start a project" button lands straight on the wizard; the menu entry on the front page.
        setPage(focus?.librarySkillId ? { kind: 'skill', skillId: focus.librarySkillId } : focus?.page === 'start_project' ? { kind: 'project', teamId: null } : { kind: 'list' })
        // Cleared whatever it asked for, or every later visit would land on the same page again.
        if (focus) clearFocus()
        void load()
        // eslint-disable-next-line react-hooks/exhaustive-deps -- focus is read once at open, not re-acted on
    }, [open, load])

    const anySyncing = library?.libraries?.some(candidate => candidate.status.state === 'syncing') ?? false
    const onList = page.kind === 'list'
    useEffect(() => {
        if (!open || !onList || !anySyncing) return
        const timer = setTimeout(() => void loadLibrary(), SYNCING_POLL_MS)
        return () => clearTimeout(timer)
    }, [open, onList, anySyncing, library, loadLibrary])

    const toList = () => setPage({ kind: 'list' })
    const openConnect = () => {
        setConnectKey(connectKey + 1)
        setConnectOpen(true)
    }
    const close = () => onOpenChange(false)
    // Closing the store with X, Escape or a click outside would drop the editor's or builder's input,
    // and a hire in flight cannot be walked away from.
    const changeOpen = (next: boolean) => {
        if (!next && pageBusy) return
        if (!next && pageDirty) return setConfirmingClose(true)
        onOpenChange(next)
    }
    const preset = page.kind === 'detail' ? (store?.presets.find(candidate => candidate.id === page.presetId) ?? null) : null
    const team = page.kind === 'project' || page.kind === 'team-form' ? (store?.teams.find(candidate => candidate.id === page.teamId) ?? null) : null

    return (
        // A dirty page is not swipeable away on mobile: vaul would refuse the close half-dragged. The
        // sheet then only closes through the X below, which asks first.
        <Dialog open={open} onOpenChange={changeOpen} dismissible={!pageDirty && !pageBusy}>
            <PanelDialogContent className="sm:h-[min(52rem,88dvh)] sm:max-w-5xl" showCloseButton={false}>
                <DialogHeader className="relative border-b px-4 py-4">
                    <Button variant="ghost" size="icon-sm" className="absolute top-2 right-2" disabled={pageBusy} onClick={() => changeOpen(false)}>
                        <XIcon />
                        <span className="sr-only">Close</span>
                    </Button>
                    <div className="flex flex-wrap items-center gap-3">
                        <span className="grid size-9 shrink-0 place-items-center rounded-md bg-muted">
                            <StoreIcon className="size-4.5 text-muted-foreground" />
                        </span>
                        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <DialogTitle>Coworkers Store</DialogTitle>
                            <DialogDescription>Definitions you hire again and again — alone, or as a whole project with its Box and channel.</DialogDescription>
                        </div>
                        {page.kind === 'list' && store && store.presets.length > 0 && (
                            <Button size="sm" className="mr-6" onClick={() => setPage({ kind: 'project', teamId: null })}>
                                Start a project
                            </Button>
                        )}
                    </div>
                </DialogHeader>

                <div className="flex min-h-0 flex-1 flex-col">
                    <PanelSteps stepKey={pageKey(page)} depth={pageDepth(page)}>
                        {page.kind === 'detail' && preset ? (
                            <PresetDetailPage preset={preset} library={library} onBack={toList} reload={load} onHired={close} />
                        ) : page.kind === 'project' && store ? (
                            <StartProjectPage key={page.teamId ?? 'blank'} store={store} team={team} onBack={toList} onDone={close} />
                        ) : page.kind === 'team-form' && store ? (
                            <TeamPresetFormPage store={store} team={team} onBack={toList} reload={load} />
                        ) : page.kind === 'save-coworker' ? (
                            <SaveCoworkerPage store={store} library={library} onBack={toList} onCreated={presetId => setPage({ kind: 'detail', presetId })} reload={load} />
                        ) : page.kind === 'skill' ? (
                            <LibrarySkillDetailPage
                                skillId={page.skillId}
                                onBack={() => (page.fromLibraryId ? setPage({ kind: 'library', libraryId: page.fromLibraryId }) : toList())}
                                reload={load}
                                onEdit={skillId => setPage({ kind: 'skill-editor', skillId, seed: null })}
                                onDeleted={() => {
                                    toList()
                                    void load()
                                }}
                                onOpenLibrary={libraryId => setPage({ kind: 'library', libraryId })}
                            />
                        ) : page.kind === 'library' ? (
                            <LibraryDetailPage libraryId={page.libraryId} onBack={toList} onOpenSkill={skillId => setPage({ kind: 'skill', skillId, fromLibraryId: page.libraryId })} reload={load} />
                        ) : page.kind === 'skill-new' ? (
                            <LibrarySkillSourcePage onBack={toList} onSeed={seed => setPage({ kind: 'skill-editor', skillId: null, seed })} />
                        ) : page.kind === 'skill-editor' ? (
                            <LibrarySkillEditorPage
                                skillId={page.skillId}
                                seed={page.seed}
                                onBack={() => setPage(page.skillId ? { kind: 'skill', skillId: page.skillId } : { kind: 'skill-new' })}
                                onSaved={async skillId => {
                                    await loadLibrary()
                                    setPage({ kind: 'skill', skillId })
                                }}
                                onDirtyChange={setPageDirty}
                            />
                        ) : page.kind === 'build' ? (
                            <BuildCoworkerPage library={library} onBack={toList} onHired={close} onDirtyChange={setPageDirty} onBusyChange={setPageBusy} />
                        ) : (
                            <PresetStoreList store={store} onOpenPreset={presetId => setPage({ kind: 'detail', presetId })} onHireTeam={teamId => setPage({ kind: 'project', teamId })} onEditTeam={teamId => setPage({ kind: 'team-form', teamId })} onNewTeam={() => setPage({ kind: 'team-form', teamId: null })} onNewCoworker={() => setPage({ kind: 'save-coworker' })} library={library} onOpenSkill={skillId => setPage({ kind: 'skill', skillId })} onNewSkill={() => setPage({ kind: 'skill-new' })} onBuildCoworker={managesABox ? () => setPage({ kind: 'build' }) : undefined} onOpenLibrary={libraryId => setPage({ kind: 'library', libraryId })} onConnectLibrary={openConnect} onRetryLibraries={() => void loadLibrary()} />
                        )}
                    </PanelSteps>
                </div>
            </PanelDialogContent>
            <ConnectLibraryDialog key={connectKey} open={connectOpen} onOpenChange={setConnectOpen} onClosed={() => void load()} onOpenLibrary={libraryId => setPage({ kind: 'library', libraryId })} />
            <ConfirmDialog
                open={confirmingClose}
                onOpenChange={setConfirmingClose}
                title="Discard your changes?"
                description="Nothing you typed on this page has been saved. Closing the store drops it."
                confirmLabel="Discard"
                onConfirm={() => {
                    setPageDirty(false)
                    onOpenChange(false)
                }}
            />
        </Dialog>
    )
}

function pageDepth(page: Page): number {
    if (page.kind === 'list') return 0
    if (page.kind === 'skill-editor') return 2
    if (page.kind === 'skill' && page.fromLibraryId) return 2
    return 1
}

function pageKey(page: Page): string {
    if (page.kind === 'detail') return `detail-${page.presetId}`
    if (page.kind === 'project') return `project-${page.teamId ?? 'blank'}`
    if (page.kind === 'team-form') return `team-${page.teamId ?? 'new'}`
    if (page.kind === 'save-coworker') return 'save-coworker'
    if (page.kind === 'skill') return `skill-${page.skillId}`
    if (page.kind === 'skill-new') return 'skill-new'
    if (page.kind === 'skill-editor') return `skill-editor-${page.skillId ?? 'new'}`
    if (page.kind === 'build') return 'build'
    if (page.kind === 'library') return `library-${page.libraryId}`
    return 'list'
}
