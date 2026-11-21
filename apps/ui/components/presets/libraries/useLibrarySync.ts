'use client'

import { getLibrarySyncAction } from '@/app/api/_actions/skill-library.actions'
import type { LibrarySyncView } from '@/app/api/_services/skill-library.service'
import { useEffect, useRef, useState } from 'react'

const POLL_MS = 2000
const MISSED_POLLS_TOLERATED = 5

// The server reports a run that died as failed, so polling always ends on an outcome. A run of
// unanswered polls ends it too, with an error the caller shows.
export function useLibrarySync(syncId: string | null, onSettled?: (sync: LibrarySyncView | null, error: string | null) => void): { sync: LibrarySyncView | null; error: string | null } {
    const onSettledRef = useRef(onSettled)
    useEffect(() => {
        onSettledRef.current = onSettled
    })
    const [state, setState] = useState<{ syncId: string | null; sync: LibrarySyncView | null; error: string | null }>({ syncId, sync: null, error: null })
    const current = state.syncId === syncId ? state : { syncId, sync: null, error: null }

    useEffect(() => {
        if (!syncId) return
        let alive = true
        let missed = 0
        let timer: ReturnType<typeof setTimeout> | undefined

        const poll = async () => {
            const result = await getLibrarySyncAction({ syncId }).catch(() => null)
            if (!alive) return
            if (result?.ok) {
                missed = 0
                setState({ syncId, sync: result.sync, error: null })
                if (result.sync.outcome) return onSettledRef.current?.(result.sync, null)
            } else if (++missed >= MISSED_POLLS_TOLERATED) {
                const error = result ? result.error : 'The sync could not be followed. Reload the page to see how it ended.'
                setState(previous => ({ syncId, sync: previous.syncId === syncId ? previous.sync : null, error }))
                return onSettledRef.current?.(null, error)
            }
            timer = setTimeout(() => void poll(), POLL_MS)
        }

        void poll()
        return () => {
            alive = false
            clearTimeout(timer)
        }
    }, [syncId])

    return { sync: current.sync, error: current.error }
}
