'use client'

import { TagsEditor } from '@/components/presets/TagsEditor'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { parseSkillMeta } from '@/lib/presets/skill-markdown'

import { SKILL_MD, withFrontmatter, type EditorFile } from './editor-files'

type LibrarySkillDetailsTabProps = {
    files: EditorFile[]
    tags: string[]
    onFilesChange: (files: EditorFile[]) => void
    onTagsChange: (tags: string[]) => void
}

export function readSkillMeta(files: EditorFile[]): { name: string; description: string } {
    return parseSkillMeta(files.find(file => file.path === SKILL_MD)?.text ?? '', '')
}

// Name and description live in SKILL.md's frontmatter; tags live on the library row only.
export function LibrarySkillDetailsTab({ files, tags, onFilesChange, onTagsChange }: LibrarySkillDetailsTabProps) {
    const meta = readSkillMeta(files)

    return (
        <div className="flex max-w-2xl flex-col gap-4">
            <Input id="library-skill-name" label="Name" placeholder="Write a status report" value={meta.name} onChange={event => onFilesChange(withFrontmatter(files, { ...meta, name: event.target.value }))} />
            <Textarea
                id="library-skill-description"
                label="When to use it"
                helperText="The coworker reads this to decide when the skill applies."
                placeholder="When someone asks for the weekly status of a project…"
                className="min-h-24 text-sm"
                value={meta.description}
                onChange={event => onFilesChange(withFrontmatter(files, { ...meta, description: event.target.value }))}
            />
            <TagsEditor tags={tags} onChange={onTagsChange} idPrefix="library-skill" />
            <p className="text-xs text-muted-foreground">The instructions themselves are the body of SKILL.md, in the Files tab.</p>
        </div>
    )
}
