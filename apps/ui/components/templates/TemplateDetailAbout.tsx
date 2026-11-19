'use client'

import { ChevronDownIcon, ChevronUpIcon } from '@/lib/icons'
import { COMPACT_PROSE } from '@/lib/compact-prose'
import { cn } from '@/lib/utils'
import { Markdown } from '@rerun/ui/markdown'
import { Badge } from '@rerun/ui/primitives'
import { useEffect, useRef, useState } from 'react'

const COLLAPSED_HEIGHT = 208

export function TemplateDetailAbout({ content }: { content: string }) {
    const contentRef = useRef<HTMLDivElement>(null)
    const [contentHeight, setContentHeight] = useState(0)
    const [expanded, setExpanded] = useState(false)

    useEffect(() => {
        const el = contentRef.current
        if (!el) return
        const measure = () => setContentHeight(el.offsetHeight)
        measure()
        const observer = new ResizeObserver(measure)
        observer.observe(el)
        return () => observer.disconnect()
    }, [])

    const overflows = contentHeight > COLLAPSED_HEIGHT
    const collapsed = overflows && !expanded

    return (
        <div className="flex flex-col">
            <div className={cn('overflow-hidden transition-[max-height] duration-300 ease-out', collapsed && '[mask-image:linear-gradient(to_bottom,black_calc(100%-3rem),transparent)]')} style={{ maxHeight: overflows ? (collapsed ? COLLAPSED_HEIGHT : contentHeight) : COLLAPSED_HEIGHT }}>
                <div ref={contentRef}>
                    <Markdown content={content} className={COMPACT_PROSE} />
                </div>
            </div>
            {overflows && (
                <button type="button" aria-expanded={expanded} onClick={() => setExpanded(open => !open)} className="mt-2 self-center opacity-80 transition-opacity hover:opacity-100">
                    <Badge tone="neutral" size="xs" glow={false} trailing={expanded ? <ChevronUpIcon className="size-3" /> : <ChevronDownIcon className="size-3" />}>
                        {expanded ? 'Show less' : 'Show more'}
                    </Badge>
                </button>
            )}
        </div>
    )
}
