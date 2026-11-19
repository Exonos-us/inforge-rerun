'use client'

import { updatePresetAction } from '@/app/api/_actions/preset.actions'
import type { CoworkerPresetView } from '@/app/api/_services/preset.service'
import { Group } from '@/components/connections/AiProvidersPanel'
import { guarded } from '@/components/presets/action-guard'
import type { StoreLibrary } from '@/components/presets/PresetStoreList'
import { Button } from '@/components/ui/button'
import { PanelRow } from '@/components/ui/panel-row'
import { Badge } from '@rerun/ui/primitives'
import { useState } from 'react'
import { toast } from 'sonner'

import { BuildSkillChecklist } from './BuildSkillChecklist'

type PresetLibrarySkillsPickerProps = {
    preset: CoworkerPresetView
    library: StoreLibrary | null
    reload: () => Promise<void>
}

export function PresetLibrarySkillsPicker({ preset, library, reload }: PresetLibrarySkillsPickerProps) {
    const [draft, setDraft] = useState<Set<string> | null>(null)
    const [saving, setSaving] = useState(false)
    const linked = (library?.skills ?? []).filter(skill => preset.librarySkillIds.includes(skill.id))

    const toggle = (skillId: string) => {
        if (!draft) return
        const next = new Set(draft)
        if (next.has(skillId)) next.delete(skillId)
        else next.add(skillId)
        setDraft(next)
    }

    const save = async () => {
        if (!draft) return
        setSaving(true)
        const result = await guarded(() => updatePresetAction({ presetId: preset.id, librarySkillIds: [...draft] }))
        setSaving(false)
        if (!result) return
        if (!result.ok) return toast.error(result.error)
        await reload()
        setDraft(null)
    }

    return (
        <Group
            title="Company skills"
            addMenu={
                library &&
                !draft && (
                    <Button size="xs" variant="secondary" onClick={() => setDraft(new Set(preset.librarySkillIds))}>
                        {linked.length ? 'Change skills' : '+ Choose skills'}
                    </Button>
                )
            }
        >
            {!library ? (
                <p className="rounded-md border border-dashed px-3 py-3 text-xs text-muted-foreground">The skill library did not load, so the company skills of this coworker cannot be shown. Reload the page and try again.</p>
            ) : draft ? (
                <div className="flex flex-col gap-3 rounded-md border p-3">
                    <BuildSkillChecklist skills={library.skills} picked={draft} disabled={saving} onToggle={toggle} />
                    <div className="flex flex-wrap justify-end gap-2">
                        <Button size="sm" variant="ghost" disabled={saving} onClick={() => setDraft(null)}>
                            Cancel
                        </Button>
                        <Button size="sm" loading={saving} onClick={save}>
                            Save company skills
                        </Button>
                    </div>
                </div>
            ) : linked.length ? (
                linked.map(skill => (
                    <PanelRow
                        key={skill.id}
                        title={skill.name}
                        description={skill.description || undefined}
                        meta={
                            <Badge size="xs" tone="green" glow={false} className="font-medium">
                                Company
                            </Badge>
                        }
                    />
                ))
            ) : (
                <p className="rounded-md border border-dashed px-3 py-3 text-xs text-muted-foreground">No company skill. Pick some from the library and every hire gets them, kept up to date as the library changes.</p>
            )}
        </Group>
    )
}
