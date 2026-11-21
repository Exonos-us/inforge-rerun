'use client'

import { connectSkillLibraryAction } from '@/app/api/_actions/skill-library.actions'
import type { LibraryPreview, LibraryRepoCheck } from '@/app/api/_services/skill-library.service'
import { PanelDialogContent } from '@/components/dialogs/PanelDialogContent'
import { guarded } from '@/components/presets/action-guard'
import { ConnectAccountStep } from '@/components/presets/libraries/ConnectAccountStep'
import { ConnectRepositoryStep, type PickedRepository } from '@/components/presets/libraries/ConnectRepositoryStep'
import { ConnectReviewStep, type ClashChoice } from '@/components/presets/libraries/ConnectReviewStep'
import { LibrarySyncProgress } from '@/components/presets/libraries/LibrarySyncProgress'
import { useLibrarySync } from '@/components/presets/libraries/useLibrarySync'
import { Button } from '@/components/ui/button'
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { PanelScroller } from '@/components/ui/panel-list'
import { PanelSteps } from '@/components/ui/panel-steps'
import { StepperBar } from '@rerun/ui/steps'
import { useState } from 'react'
import { toast } from 'sonner'

type Step = 'account' | 'repository' | 'review' | 'progress'

const WIZARD: Step[] = ['account', 'repository', 'review']
const STEPPER_GROUPS = [
    { label: '1. Account', count: 1 },
    { label: '2. Repository', count: 1 },
    { label: '3. Review', count: 1 },
] as const

type ConnectLibraryDialogProps = {
    open: boolean
    onOpenChange: (open: boolean) => void
    onClosed: () => void
    onOpenLibrary: (libraryId: string) => void
}

export function ConnectLibraryDialog({ open, onOpenChange, onClosed, onOpenLibrary }: ConnectLibraryDialogProps) {
    const [step, setStep] = useState<Step>('account')
    const [connectionId, setConnectionId] = useState<string | null>(null)
    const [repo, setRepo] = useState<PickedRepository | null>(null)
    const [branch, setBranch] = useState<string | null>(null)
    const [check, setCheck] = useState<LibraryRepoCheck | null>(null)
    const [inspecting, setInspecting] = useState(false)
    const [preview, setPreview] = useState<LibraryPreview | null>(null)
    const [choices, setChoices] = useState<Record<string, ClashChoice>>({})
    const [autoSync, setAutoSync] = useState(true)
    const [connecting, setConnecting] = useState(false)
    const [connected, setConnected] = useState<{ libraryId: string; syncId: string | null } | null>(null)
    const { sync, error: syncError } = useLibrarySync(connected?.syncId ?? null)
    const finished = Boolean(connected && (!connected.syncId || sync?.outcome || syncError))

    const close = () => {
        if (connecting) return
        if (connected && !finished) toast.info('Connecting continues in the background')
        onOpenChange(false)
        if (connected) onClosed()
    }

    const chooseAccount = (next: string) => {
        if (next === connectionId) return
        setConnectionId(next)
        setRepo(null)
        setBranch(null)
        setCheck(null)
        setPreview(null)
    }

    const connect = async () => {
        if (!connectionId || !repo || !branch || !preview) return
        const adoptions: Record<string, string> = {}
        const skippedPaths: string[] = []
        for (const skill of preview.skills) {
            if (!skill.clash || skill.problem) continue
            if ((choices[skill.path] ?? 'replace') === 'replace') adoptions[skill.path] = skill.clash.skillId
            else skippedPaths.push(skill.path)
        }
        setConnecting(true)
        const result = await guarded(() => connectSkillLibraryAction({ connectionId, owner: repo.owner, repo: repo.name, branch, sha: preview.sha, adoptions, skippedPaths, autoSync }))
        setConnecting(false)
        if (!result) return
        if (!result.ok) return void toast.error(result.error)
        setConnected({ libraryId: result.libraryId, syncId: result.syncId })
        setStep('progress')
    }

    const wizardIndex = WIZARD.indexOf(step)
    const canContinue = step === 'account' ? Boolean(connectionId) : step === 'repository' ? Boolean(check?.library) && !inspecting : Boolean(preview)

    return (
        <Dialog open={open} onOpenChange={next => (next ? onOpenChange(true) : close())} dismissible={!connecting}>
            <PanelDialogContent className="sm:max-w-xl">
                <DialogHeader className="gap-3 border-b px-4 py-4">
                    <div className="flex flex-col gap-0.5 pr-6">
                        <DialogTitle>{step === 'progress' ? `Connecting ${preview?.name ?? 'the library'}` : 'Connect a library'}</DialogTitle>
                        <DialogDescription>Skills from a GitHub repository, kept in sync with it.</DialogDescription>
                    </div>
                    {step !== 'progress' && <StepperBar count={WIZARD.length} current={wizardIndex} groups={STEPPER_GROUPS} />}
                </DialogHeader>

                <div className="flex min-h-0 flex-1 flex-col">
                    <PanelSteps stepKey={step} depth={step === 'progress' ? WIZARD.length : wizardIndex}>
                        {step === 'account' ? (
                            <ConnectAccountStep selected={connectionId} onSelect={chooseAccount} />
                        ) : step === 'repository' && connectionId ? (
                            <ConnectRepositoryStep
                                connectionId={connectionId}
                                repo={repo}
                                branch={branch}
                                check={check}
                                onInspectingChange={setInspecting}
                                onChange={next => {
                                    setRepo(next.repo)
                                    setBranch(next.branch)
                                    setCheck(next.check)
                                    setPreview(null)
                                    setChoices({})
                                }}
                            />
                        ) : step === 'review' && connectionId && repo && branch ? (
                            <ConnectReviewStep request={{ connectionId, owner: repo.owner, repo: repo.name, branch }} preview={preview} onPreview={setPreview} choices={choices} onChoice={(path, choice) => setChoices(previous => ({ ...previous, [path]: choice }))} autoSync={autoSync} onAutoSync={setAutoSync} />
                        ) : (
                            <PanelScroller className="p-4">{connected?.syncId ? <LibrarySyncProgress sync={sync} error={syncError} /> : <p className="text-sm">Connected. Its skills come in with the next sync.</p>}</PanelScroller>
                        )}
                    </PanelSteps>
                </div>

                <div className="flex flex-wrap justify-end gap-2 border-t px-4 py-3 max-sm:[&>button]:flex-1">
                    {step === 'progress' ? (
                        <>
                            <Button size="sm" variant="outline" onClick={close}>
                                Close
                            </Button>
                            {connected && finished && (
                                <Button
                                    size="sm"
                                    onClick={() => {
                                        close()
                                        onOpenLibrary(connected.libraryId)
                                    }}
                                >
                                    Open library
                                </Button>
                            )}
                        </>
                    ) : (
                        <>
                            <Button size="sm" variant="outline" disabled={connecting || inspecting} onClick={() => (wizardIndex === 0 ? close() : setStep(WIZARD[wizardIndex - 1]))}>
                                {wizardIndex === 0 ? 'Cancel' : 'Back'}
                            </Button>
                            {step === 'review' ? (
                                <Button size="sm" disabled={!canContinue} loading={connecting} onClick={() => void connect()}>
                                    Connect library
                                </Button>
                            ) : (
                                <Button size="sm" disabled={!canContinue} onClick={() => setStep(WIZARD[wizardIndex + 1])}>
                                    Continue
                                </Button>
                            )}
                        </>
                    )}
                </div>
            </PanelDialogContent>
        </Dialog>
    )
}
