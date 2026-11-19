'use client'

import { TagsEditor } from '@/components/presets/TagsEditor'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { parseSkillMeta } from '@/lib/presets/skill-markdown'

import { SKILL_MD, type EditorFile } from './editor-files'

type SkillMeta = { name: string; description: string }

type LibrarySkillDetailsTabProps = {
    meta: SkillMeta
    tags: string[]
    onMetaChange: (meta: SkillMeta) => void
    onTagsChange: (tags: string[]) => void
}

export function readSkillMeta(files: EditorFile[]): SkillMeta {
    return parseSkillMeta(files.find(file => file.path === SKILL_MD)?.text ?? '', '')
}

// Name and description live in SKILL.md's frontmatter; tags live on the library row only.
export function LibrarySkillDetailsTab({ meta, tags, onMetaChange, onTagsChange }: LibrarySkillDetailsTabProps) {
    return (
        <div className="flex max-w-2xl flex-col gap-4">
            <Input id="library-skill-name" label="Name" placeholder="Write a status report" value={meta.name} onChange={event => onMetaChange({ ...meta, name: event.target.value })} />
            <Textarea
                id="library-skill-description"
                label="When to use it"
                helperText="The coworker reads this to decide when the skill applies."
                placeholder="When someone asks for the weekly status of a project…"
                className="min-h-24 text-sm"
                value={meta.description}
                onChange={event => onMetaChange({ ...meta, description: event.target.value })}
            />
            <TagsEditor tags={tags} onChange={onTagsChange} idPrefix="library-skill" />
            <p className="text-xs text-muted-foreground">The instructions themselves are the body of SKILL.md, in the Files tab.</p>
        </div>
    )
}
