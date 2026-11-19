'use client'

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useBoardStore } from '@/stores/board.store'

export function BoxSelect({ value, onChange, id }: { value: string; onChange: (spaceId: string) => void; id?: string }) {
    const spaces = useBoardStore(state => state.spaces)

    return (
        <Select value={value} onValueChange={onChange}>
            <SelectTrigger id={id} className="w-full">
                <SelectValue placeholder="Pick a Box" />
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
