import { useManageableSpaceIds } from '@/hooks/useBoxAccess'
import { useBoardStore } from '@/stores/board.store'
import { useMemo } from 'react'

// The coworkers the current member may change: the board's agents standing in a Box they manage.
export function useManageableCoworkers() {
    const agents = useBoardStore(s => s.agents)
    const manageable = useManageableSpaceIds()
    return useMemo(() => agents.filter(agent => manageable.has(agent.spaceId)), [agents, manageable])
}
