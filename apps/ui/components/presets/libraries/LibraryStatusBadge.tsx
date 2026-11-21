'use client'

import type { LibraryStatusView } from '@/app/api/_services/skill-library.service'
import { RefreshCwIcon } from '@/lib/icons'
import { Badge } from '@rerun/ui/primitives'

export function LibraryStatusBadge({ state }: { state: LibraryStatusView['state'] }) {
    if (state === 'syncing') {
        return (
            <Badge size="xs" tone="neutral" glow={false} className="font-medium" leading={<RefreshCwIcon className="size-3 animate-spin" />}>
                Syncing…
            </Badge>
        )
    }
    if (state === 'error') {
        return (
            <Badge size="xs" tone="red" glow={false} className="font-medium">
                Can’t sync
            </Badge>
        )
    }
    return (
        <Badge size="xs" tone="green" glow={false} className="font-medium">
            In sync
        </Badge>
    )
}
