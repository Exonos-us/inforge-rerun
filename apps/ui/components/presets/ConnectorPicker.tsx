'use client'

import { listCatalogServicesAction } from '@/app/api/_actions/services.actions'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { Input } from '@/components/ui/input'
import { useCatalogServices } from '@/hooks/useCatalogServices'
import { serviceIconProps } from '@/lib/services/icons'
import type { ServiceSearchResult } from '@/lib/services/types'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'

// The apps a definition assigns, picked from the catalog: chips to remove, a search to add.
export function ConnectorPicker({ value, onChange, emptyHint, disabled }: { value: string[]; onChange: (slugs: string[]) => void; emptyHint?: string; disabled?: boolean }) {
    const { resolved } = useCatalogServices(value)
    const [picking, setPicking] = useState(false)
    const [query, setQuery] = useState('')
    const [catalog, setCatalog] = useState<ServiceSearchResult[] | null>(null)

    useEffect(() => {
        if (!picking || catalog) return
        listCatalogServicesAction({ limit: 400 })
            .then(setCatalog)
            .catch(() => toast.error('The app catalog did not load.'))
    }, [picking, catalog])

    const matches = (catalog ?? [])
        .filter(service => !value.includes(service.slug))
        .filter(service => !query.trim() || `${service.name} ${service.slug} ${service.category}`.toLowerCase().includes(query.trim().toLowerCase()))
        .slice(0, 6)

    return (
        <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
                {value.map(slug => (
                    <button key={slug} type="button" disabled={disabled} title={`Remove ${resolved.get(slug)?.name ?? slug}`} className="flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs hover:border-foreground/30 disabled:pointer-events-none disabled:opacity-50" onClick={() => onChange(value.filter(other => other !== slug))}>
                        <Icon {...serviceIconProps(resolved.get(slug)?.icon ?? null, 'productivity')} size="xs" />
                        {resolved.get(slug)?.name ?? slug}
                        <span className="text-muted-foreground">✕</span>
                    </button>
                ))}
                <Button size="xs" variant="secondary" disabled={disabled} aria-expanded={picking} onClick={() => setPicking(!picking)}>
                    + Add app
                </Button>
            </div>
            {value.length === 0 && !picking && emptyHint && <p className="rounded-md border border-dashed px-3 py-3 text-xs text-muted-foreground">{emptyHint}</p>}
            {picking && !disabled && (
                <div aria-label="App catalog results" className="flex flex-col gap-1.5 rounded-md border p-3">
                    <Input autoFocus value={query} onChange={e => setQuery(e.target.value)} placeholder="Search the catalog — GitHub, Notion, Stripe…" className="h-8 text-xs" aria-label="Search apps" />
                    {catalog === null ? (
                        <p className="px-1 py-2 text-xs text-muted-foreground">Loading the catalog…</p>
                    ) : matches.length === 0 ? (
                        <p className="px-1 py-2 text-xs text-muted-foreground">Nothing matches.</p>
                    ) : (
                        matches.map(service => (
                            <button
                                key={service.slug}
                                type="button"
                                className="flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted"
                                onClick={() => {
                                    setPicking(false)
                                    setQuery('')
                                    onChange([...value, service.slug])
                                }}
                            >
                                <Icon {...serviceIconProps(service.icon, 'productivity')} size="xs" />
                                <span className="shrink-0 font-medium">{service.name}</span>
                                <span className="truncate text-muted-foreground">{service.summary}</span>
                            </button>
                        ))
                    )}
                </div>
            )}
        </div>
    )
}
