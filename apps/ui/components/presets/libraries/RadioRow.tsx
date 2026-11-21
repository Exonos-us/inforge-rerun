'use client'

import { cn } from '@/lib/utils'
import type { ReactNode } from 'react'

type RadioRowProps = {
    checked: boolean
    disabled?: boolean
    title: ReactNode
    description?: ReactNode
    trailing?: ReactNode
    onSelect: () => void
}

export function RadioRow({ checked, disabled, title, description, trailing, onSelect }: RadioRowProps) {
    return (
        <button type="button" role="radio" aria-checked={checked} disabled={disabled} onClick={onSelect} className={cn('flex w-full min-w-0 items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60', checked ? 'border-primary/50 bg-primary/5' : 'hover:bg-muted/40')}>
            <span className={cn('mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border', checked ? 'border-primary' : 'border-muted-foreground/40')}>{checked && <span className="size-2 rounded-full bg-primary" />}</span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-sm font-medium break-words">{title}</span>
                {description && <span className="text-xs text-muted-foreground">{description}</span>}
            </span>
            {trailing && <span className="shrink-0">{trailing}</span>}
        </button>
    )
}
