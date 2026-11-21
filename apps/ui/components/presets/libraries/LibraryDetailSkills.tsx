'use client'

import type { SkillLibraryDetail } from '@/app/api/_services/skill-library.service'
import { SectionTitle } from '@/components/presets/store-parts'
import { Badge } from '@rerun/ui/primitives'

export function LibraryDetailSkills({ skills, onOpen }: { skills: SkillLibraryDetail['skills']; onOpen: (skillId: string) => void }) {
    return (
        <section className="flex flex-col gap-2">
            <SectionTitle label="Skills" count={skills.length} />
            {skills.length === 0 ? (
                <p className="text-xs text-muted-foreground">No skill has come in from this library yet.</p>
            ) : (
                <ul className="flex flex-col divide-y rounded-lg border">
                    {skills.map(skill => (
                        <li key={skill.id}>
                            <button type="button" onClick={() => onOpen(skill.id)} className="flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-left transition-colors outline-none hover:bg-muted/40 focus-visible:bg-muted/60">
                                <span className="flex min-w-0 flex-1 basis-40 flex-col gap-0.5">
                                    <span className="truncate text-sm font-medium">{skill.name}</span>
                                    <span className="truncate font-mono text-[11px] text-muted-foreground">{skill.path}</span>
                                </span>
                                <span className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                                    {skill.pending > 0 && (
                                        <Badge size="xs" tone="orange" glow={false} className="font-medium">
                                            To sync
                                        </Badge>
                                    )}
                                    {skill.usedBy > 0 ? `Used by ${skill.usedBy}` : 'Not used yet'}
                                </span>
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </section>
    )
}
