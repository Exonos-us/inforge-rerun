'use client'

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useManageableSpaceIds } from '@/hooks/useBoxAccess'
import { useBoardStore } from '@/stores/board.store'

export function useManageableSpaces() {
    const spaces = useBoardStore(state => state.spaces)
    const manageableIds = useManageableSpaceIds()
    return spaces.filter(space => manageableIds.has(space.id))
}

// Hiring writes into the Box, so only the Boxes the caller manages are offered.
export function BoxSelect({ value, onChange, id, disabled }: { value: string; onChange: (spaceId: string) => void; id?: string; disabled?: boolean }) {
    const spaces = useManageableSpaces()
    const noneManageable = spaces.length === 0

    return (
        <Select value={value} onValueChange={onChange} disabled={disabled || noneManageable}>
            <SelectTrigger id={id} className="w-full">
                <SelectValue placeholder={noneManageable ? 'No Box you can manage' : 'Pick a Box'} />
            </SelectTrigger>
            <SelectContent>
                {spaces.map(space => (
                    <SelectItem key={space.id} value={space.id}>
                        {space.name?.trim() || 'Unnamed Box'}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    )
}
