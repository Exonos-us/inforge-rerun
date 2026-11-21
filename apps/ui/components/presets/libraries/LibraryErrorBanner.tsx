'use client'

import type { LibraryStatusView } from '@/app/api/_services/skill-library.service'
import { libraryErrorAction, libraryErrorMessage, openGlobalApps } from '@/components/presets/libraries/library-messages'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { TriangleAlertIcon } from '@/lib/icons'

type LibraryErrorBannerProps = {
    status: LibraryStatusView
    syncedSha: string | null
    isAdmin: boolean
    onDisconnect: () => void
}

export function LibraryErrorBanner({ status, syncedSha, isAdmin, onDisconnect }: LibraryErrorBannerProps) {
    const action = isAdmin ? libraryErrorAction(status.code) : null

    return (
        <Alert variant="danger" beam={false}>
            <TriangleAlertIcon />
            <AlertTitle className="text-xs">Can’t sync</AlertTitle>
            <AlertDescription className="flex flex-col gap-2 text-xs">
                <p>
                    {libraryErrorMessage(status.code, status.message ?? 'The last sync failed.')}{' '}
                    {syncedSha ? (
                        <>
                            Skills stay as they were at <span className="font-mono">{syncedSha.slice(0, 7)}</span>.
                        </>
                    ) : (
                        'No skill has come in yet.'
                    )}
                </p>
                {action && (
                    <div className="flex flex-wrap gap-2">
                        {action === 'reconnect' ? (
                            <Button size="sm" variant="outline" onClick={openGlobalApps}>
                                Reconnect
                            </Button>
                        ) : (
                            <Button size="sm" variant="outline" onClick={onDisconnect}>
                                Disconnect
                            </Button>
                        )}
                    </div>
                )}
            </AlertDescription>
        </Alert>
    )
}
