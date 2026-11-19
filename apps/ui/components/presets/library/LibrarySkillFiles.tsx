'use client'

import { formatBytes } from '@/lib/files/format'
import { CodeIcon, FileIcon, FileTextIcon, ImageIcon, TerminalIcon } from '@/lib/icons'
import type { SkillManifestEntry } from '@/lib/skills/archive'
import { Badge, PanelRow } from '@rerun/ui/primitives'
import type { ComponentType } from 'react'

type FileKind = { icon: ComponentType<{ className?: string }>; label: string }

const IMAGE = /\.(png|jpe?g|gif|webp|svg|ico|bmp)$/i
const TEXT = /\.(md|mdx|txt|csv|json|ya?ml|toml|html?|xml)$/i
const CODE: Record<string, string> = { py: 'Python', sh: 'Shell', bash: 'Shell', js: 'JavaScript', mjs: 'JavaScript', ts: 'TypeScript', rb: 'Ruby', go: 'Go', php: 'PHP' }

function fileKind(entry: SkillManifestEntry): FileKind {
    if (entry.path === 'SKILL.md') return { icon: FileTextIcon, label: 'Instructions the agent reads' }
    const language = CODE[entry.path.split('.').pop()?.toLowerCase() ?? '']
    if (entry.executable) return { icon: TerminalIcon, label: language ?? 'Executable' }
    if (language) return { icon: CodeIcon, label: language }
    if (IMAGE.test(entry.path)) return { icon: ImageIcon, label: 'Image, kept byte for byte' }
    if (TEXT.test(entry.path)) return { icon: FileTextIcon, label: 'Text' }
    return { icon: FileIcon, label: 'Binary, kept byte for byte' }
}

function byPath(a: SkillManifestEntry, b: SkillManifestEntry): number {
    if (a.path === 'SKILL.md') return -1
    if (b.path === 'SKILL.md') return 1
    return a.path.localeCompare(b.path)
}

export function LibrarySkillFiles({ manifest }: { manifest: SkillManifestEntry[] }) {
    return (
        <div className="flex flex-col gap-1.5">
            {[...manifest].sort(byPath).map(entry => {
                const kind = fileKind(entry)
                return (
                    <PanelRow
                        key={entry.path}
                        className="py-2.5"
                        leading={
                            <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
                                <kind.icon className="size-4" />
                            </span>
                        }
                        title={<span className="font-mono text-xs whitespace-normal [overflow-wrap:anywhere]">{entry.path}</span>}
                        description={
                            <span className="flex flex-wrap items-center gap-1.5">
                                {kind.label}
                                {entry.executable && (
                                    <Badge size="xs" tone="orange" glow={false}>
                                        runs
                                    </Badge>
                                )}
                            </span>
                        }
                        actions={<span className="text-[11px] text-muted-foreground tabular-nums">{formatBytes(entry.bytes)}</span>}
                    />
                )
            })}
        </div>
    )
}
