'use client'

import { readCoworkerSkillAction, readZipSkillAction } from '@/app/api/_actions/library-skill.actions'
import { guarded } from '@/components/presets/action-guard'
import { StoreCard } from '@/components/presets/store-parts'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useManageableCoworkers } from '@/hooks/useManageableCoworkers'
import { ChevronLeftIcon, PencilLine, TriangleAlertIcon, UploadIcon, UserRoundIcon, type LucideIcon } from '@/lib/icons'
import { readSkillFolderFiles } from '@/lib/skills/folder-import'
import { cn } from '@/lib/utils'
import { useRef, useState } from 'react'

import { blankSkill, fromEditableFiles, fromFolderFiles, type EditorFile } from './editor-files'
import { CoworkerSkillPicker } from './CoworkerSkillPicker'

type Source = 'coworker' | 'upload' | 'write'
type Picked = { agentId: string; slug: string }

export function LibrarySkillSourcePage({ onBack, onSeed }: { onBack: () => void; onSeed: (seed: EditorFile[]) => void }) {
    const coworkers = useManageableCoworkers()
    const [chosenSource, setChosenSource] = useState<Source | null>(null)
    // The board fills in after mount: until a card is clicked, the default follows the coworkers.
    const source = chosenSource ?? (coworkers.length > 0 ? 'coworker' : 'write')
    const [picked, setPicked] = useState<Picked | null>(null)
    const [busy, setBusy] = useState<'continue' | 'upload' | null>(null)
    const [error, setError] = useState<string | null>(null)
    const folderInput = useRef<HTMLInputElement>(null)
    const zipInput = useRef<HTMLInputElement>(null)

    const choose = (next: Source) => {
        setChosenSource(next)
        setPicked(null)
        setError(null)
    }

    const fromCoworker = async () => {
        if (!picked) return
        setBusy('continue')
        const result = await guarded(() => readCoworkerSkillAction(picked))
        setBusy(null)
        if (!result) return
        if (!result.ok) return setError(result.error)
        onSeed(fromEditableFiles(result.files))
    }

    const fromFolder = async (list: FileList | null) => {
        if (!list?.length) return
        setBusy('upload')
        try {
            onSeed(fromFolderFiles(await readSkillFolderFiles(list)))
        } catch (err) {
            setError(err instanceof Error ? err.message : 'That folder could not be read.')
        } finally {
            setBusy(null)
        }
    }

    const fromZip = async (zip: File | undefined) => {
        if (!zip) return
        setBusy('upload')
        const form = new FormData()
        form.set('zip', zip)
        const result = await guarded(() => readZipSkillAction(form))
        setBusy(null)
        if (!result) return
        if (!result.ok) return setError(result.error)
        onSeed(fromEditableFiles(result.files))
    }

    const canContinue = source === 'write' || (source === 'coworker' && picked !== null)

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex items-center gap-3 border-b px-3 py-2.5">
                <Button aria-label="Back to the store" variant="ghost" size="icon-sm" className="shrink-0" onClick={onBack}>
                    <ChevronLeftIcon className="size-4" />
                </Button>
                <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm font-medium">New skill</span>
                    <span className="truncate text-[11px] text-muted-foreground">Published to everyone in the workspace.</span>
                </div>
            </div>

            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
                <div className="grid gap-2.5 sm:grid-cols-3" role="radiogroup" aria-label="Where the skill comes from">
                    <SourceCard icon={UserRoundIcon} title="From a coworker" description="Promote a skill one of your coworkers already uses." active={source === 'coworker'} onOpen={() => choose('coworker')} />
                    <SourceCard icon={UploadIcon} title="Upload" description="A skill folder or a .zip with SKILL.md at its root." active={source === 'upload'} onOpen={() => choose('upload')} />
                    <SourceCard icon={PencilLine} title="Write it here" description="Start from an empty SKILL.md and add files." active={source === 'write'} onOpen={() => choose('write')} />
                </div>

                {source === 'coworker' && <CoworkerSkillPicker coworkers={coworkers} picked={picked} onPick={setPicked} />}

                {source === 'upload' && (
                    <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed p-6 text-center">
                        <p className="max-w-sm text-xs text-muted-foreground">The folder keeps every file, scripts and images included. A .zip may hold the skill at its root or inside one folder.</p>
                        <div className="flex flex-wrap justify-center gap-2">
                            <Button size="sm" variant="outline" loading={busy === 'upload'} onClick={() => folderInput.current?.click()}>
                                Choose a folder
                            </Button>
                            <Button size="sm" variant="outline" disabled={busy === 'upload'} onClick={() => zipInput.current?.click()}>
                                Choose a .zip
                            </Button>
                        </div>
                        <input
                            ref={folderInput}
                            type="file"
                            hidden
                            {...{ webkitdirectory: '' }}
                            onChange={event => {
                                void fromFolder(event.currentTarget.files)
                                event.currentTarget.value = ''
                            }}
                        />
                        <input
                            ref={zipInput}
                            type="file"
                            accept=".zip,application/zip"
                            hidden
                            onChange={event => {
                                void fromZip(event.currentTarget.files?.[0])
                                event.currentTarget.value = ''
                            }}
                        />
                    </div>
                )}

                {source === 'write' && <p className="text-xs text-muted-foreground">The editor opens on an empty SKILL.md: give it a name and say when to use it, then write the instructions and add any file it needs.</p>}

                {error && (
                    <Alert variant="danger" beam={false}>
                        <TriangleAlertIcon />
                        <AlertDescription className="text-xs">{error}</AlertDescription>
                    </Alert>
                )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t px-4 py-2.5">
                <span className="min-w-0 text-[11px] text-muted-foreground max-sm:basis-full sm:mr-auto">You can review and edit every file before publishing.</span>
                <Button size="sm" variant="outline" onClick={onBack}>
                    Cancel
                </Button>
                <Button size="sm" disabled={!canContinue} loading={busy === 'continue'} onClick={() => (source === 'write' ? onSeed(blankSkill()) : void fromCoworker())}>
                    Continue
                </Button>
            </div>
        </div>
    )
}

function SourceCard({ icon: Icon, title, description, active, onOpen }: { icon: LucideIcon; title: string; description: string; active: boolean; onOpen: () => void }) {
    return (
        <StoreCard onOpen={onOpen} highlighted={active} className={cn('gap-1.5', active && 'bg-muted/40')}>
            <div className="flex items-center gap-2.5" role="radio" aria-checked={active}>
                <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
                    <Icon className="size-4" />
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{title}</span>
            </div>
            <p className="text-xs text-muted-foreground max-sm:hidden">{description}</p>
        </StoreCard>
    )
}
