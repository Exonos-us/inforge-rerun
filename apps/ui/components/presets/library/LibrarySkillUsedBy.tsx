'use client'

import { syncLibrarySkillNowAction, unlinkLibrarySkillAction } from '@/app/api/_actions/library-skill.actions'
import type { LibrarySkillLinkView, LinkState } from '@/app/api/_services/library-skill.service'
import { guarded } from '@/components/presets/action-guard'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useManageableSpaceIds } from '@/hooks/useBoxAccess'
import { EllipsisIcon } from '@/lib/icons'
import { useBoardStore } from '@/stores/board.store'
import { AgentBuddy } from '@rerun/ui/iso-grid'
import { Badge, PanelRow, type BadgeTone } from '@rerun/ui/primitives'
import { useState } from 'react'
import { toast } from 'sonner'

type LinkBadge = { label: string; tone: BadgeTone; note: string | null }

function linkBadge(link: LibrarySkillLinkView, revision: number): LinkBadge {
    const states: Record<LinkState, LinkBadge> = {
        synced: { label: `Synced r${revision}`, tone: 'green', note: null },
        behind: { label: link.syncedRevision > 0 ? `On r${link.syncedRevision}` : 'Not synced yet', tone: 'orange', note: null },
        offline: { label: 'Offline', tone: 'neutral', note: 'engine offline' },
        'engine-too-old': { label: 'Engine too old', tone: 'red', note: 'engine needs an update' },
        failed: { label: 'Sync failed', tone: 'red', note: link.error },
        removing: { label: 'Removing', tone: 'neutral', note: null },
    }
    return states[link.state]
}

export function LibrarySkillUsedBy({ skillId, revision, links, isAdmin, onChanged }: { skillId: string; revision: number; links: LibrarySkillLinkView[]; isAdmin: boolean; onChanged: () => Promise<void> }) {
    const spaces = useBoardStore(s => s.spaces)
    const manageableSpaceIds = useManageableSpaceIds()
    const liveLinkCount = links.filter(link => link.state !== 'removing').length
    const [syncing, setSyncing] = useState(false)
    const [unlinking, setUnlinking] = useState<ReadonlySet<string>>(new Set())

    const syncNow = async () => {
        setSyncing(true)
        const result = await guarded(() => syncLibrarySkillNowAction({ skillId }))
        if (result && !result.ok) toast.error(result.error)
        if (result?.ok) {
            const { sync } = result
            if (sync.warnings.length > 0) sync.warnings.forEach(warning => toast.warning(warning))
            else if (sync.pending > 0) toast.info(`${sync.pending} coworker${sync.pending === 1 ? '' : 's'} could not be reached. They get the skill as soon as their machine answers.`)
            else toast.success(sync.synced > 0 ? `Synced ${sync.synced} coworker${sync.synced === 1 ? '' : 's'}` : 'Every coworker is up to date')
            await onChanged()
        }
        setSyncing(false)
    }

    const unlink = async (agentId: string) => {
        setUnlinking(current => new Set(current).add(agentId))
        const result = await guarded(() => unlinkLibrarySkillAction({ agentId, skillId }))
        if (result && !result.ok) toast.error(result.error)
        if (result?.ok) await onChanged()
        setUnlinking(current => {
            const next = new Set(current)
            next.delete(agentId)
            return next
        })
    }

    return (
        <div className="flex flex-col gap-2">
            <div className="flex min-h-8 flex-wrap items-center gap-2">
                <p className="min-w-0 flex-1 text-xs text-muted-foreground">{liveLinkCount === 0 ? 'No coworker uses this skill yet.' : 'Every coworker here gets each new revision.'}</p>
                {isAdmin && liveLinkCount > 0 && (
                    <Button size="sm" variant="outline" loading={syncing} onClick={syncNow}>
                        Sync now
                    </Button>
                )}
            </div>
            {links.map(link => {
                const badge = linkBadge(link, revision)
                const spaceName = spaces.find(space => space.id === link.spaceId)?.name
                const description = [spaceName && `Box: ${spaceName}`, badge.note].filter(Boolean).join(' · ')
                return (
                    <PanelRow
                        key={link.agentId}
                        leading={<AgentBuddy agentId={link.agentId} size={28} animated={false} facing="right" />}
                        title={link.agentName}
                        description={description || undefined}
                        actions={
                            <>
                                <Badge size="xs" tone={badge.tone} glow={false} className="max-w-32 truncate">
                                    {badge.label}
                                </Badge>
                                {(isAdmin || manageableSpaceIds.has(link.spaceId)) && link.state !== 'removing' && (
                                    <DropdownMenu>
                                        <DropdownMenuTrigger asChild>
                                            <Button variant="ghost" size="icon-sm" aria-label={`More for ${link.agentName}`} loading={unlinking.has(link.agentId)}>
                                                <EllipsisIcon />
                                            </Button>
                                        </DropdownMenuTrigger>
                                        <DropdownMenuContent align="end">
                                            <DropdownMenuItem variant="destructive" onSelect={() => void unlink(link.agentId)}>
                                                Unlink
                                            </DropdownMenuItem>
                                        </DropdownMenuContent>
                                    </DropdownMenu>
                                )}
                            </>
                        }
                    />
                )
            })}
        </div>
    )
}
