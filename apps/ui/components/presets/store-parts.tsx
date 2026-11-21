'use client'

import { PlusIcon } from '@/lib/icons'
import { tagTone } from '@/lib/presets/areas'
import { cn } from '@/lib/utils'
import { Badge } from '@rerun/ui/primitives'
import type { ReactNode } from 'react'

export function SectionTitle({ label, count }: { label: string; count: number }) {
    return (
        <span className="flex items-center gap-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            {label}
            <span className="rounded-full bg-muted px-1.5 text-[10px] tabular-nums normal-case">{count}</span>
        </span>
    )
}

export function AreaChip({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
    return (
        <button type="button" aria-pressed={active} className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${active ? 'border-foreground bg-foreground text-background' : 'text-muted-foreground hover:text-foreground'}`} onClick={onClick}>
            {label}
        </button>
    )
}

export function TagRow({ tags }: { tags: string[] }) {
    if (tags.length === 0) return null
    return (
        <div className="flex flex-wrap gap-1">
            {tags.slice(0, 4).map(tag => (
                <Badge key={tag} size="xs" tone={tagTone(tag)}>
                    {tag}
                </Badge>
            ))}
            {tags.length > 4 && <span className="text-[10px] text-muted-foreground">+{tags.length - 4}</span>}
        </div>
    )
}

export function StoreCard({ onOpen, dashed, highlighted, className, children }: { onOpen: () => void; dashed?: boolean; highlighted?: boolean; className?: string; children: ReactNode }) {
    return (
        <div
            role="button"
            tabIndex={0}
            className={cn('flex min-w-0 cursor-pointer flex-col gap-2 rounded-lg border p-3 transition-colors hover:border-foreground/25', dashed ? 'border-dashed bg-transparent' : 'bg-card', highlighted && 'border-primary/50', className)}
            onClick={onOpen}
            onKeyDown={event => {
                if (event.target !== event.currentTarget) return
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    onOpen()
                }
            }}
        >
            {children}
        </div>
    )
}

export function StoreActionCard({ title, description, onOpen, highlighted, icon }: { title: string; description: string; onOpen: () => void; highlighted?: boolean; icon?: ReactNode }) {
    return (
        <StoreCard onOpen={onOpen} dashed highlighted={highlighted}>
            <div className="flex items-center gap-2.5">
                <span className="grid size-9 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
                    {icon ?? <PlusIcon className="size-4" />}
                </span>
                <div className="min-w-0 flex-1 truncate text-sm font-medium">{title}</div>
            </div>
            <p className="line-clamp-2 text-xs text-muted-foreground">{description}</p>
        </StoreCard>
    )
}
