import { describe, expect, it } from 'vitest'

import { addEmptyEditorFile, blankSkill, editorFileBytes, fromEditableFiles, fromFolderFiles, mergeEditorFiles, renameEditorFile, sortedEditorFiles, toSaveForm, withFrontmatter, type EditorFile } from './editor-files'

const files: EditorFile[] = [
    { path: 'SKILL.md', executable: false, text: '---\nname: "Weekly"\ndescription: "Old"\n---\n\nbody\n', blob: null },
    { path: 'run.sh', executable: true, text: '#!/bin/sh\n', blob: null },
    { path: 'logo.png', executable: false, text: null, blob: new Blob([new Uint8Array([1, 2])]) },
]

describe('toSaveForm', () => {
    it('writes every file with its flag, and the skill id, revision and tags', () => {
        const form = toSaveForm({ skillId: 's1', currentRevision: 4, tags: ['Ops'], files })
        expect(form.get('skillId')).toBe('s1')
        expect(form.get('currentRevision')).toBe('4')
        expect(form.get('tags')).toBe('["Ops"]')
        expect(form.get('file:1:path')).toBe('run.sh')
        expect(form.get('file:1:exec')).toBe('1')
        expect(form.get('file:2:body')).toBeInstanceOf(Blob)
        expect(form.has('file:3:path')).toBe(false)
    })

    it('leaves the skill id out for a new skill', () => {
        expect(toSaveForm({ skillId: null, currentRevision: 0, tags: [], files }).has('skillId')).toBe(false)
    })
})

describe('withFrontmatter', () => {
    it('rewrites name and description in SKILL.md and keeps the body', () => {
        const next = withFrontmatter(files, { name: 'Weekly status', description: 'The house format' })
        expect(next[0].text).toBe('---\nname: "Weekly status"\ndescription: "The house format"\n---\n\nbody\n')
        expect(next[1]).toBe(files[1])
    })
})

describe('renameEditorFile', () => {
    it('refuses a path that leaves the skill or already exists', () => {
        expect(() => renameEditorFile(files, 'run.sh', '../run.sh')).toThrow()
        expect(() => renameEditorFile(files, 'run.sh', 'logo.png')).toThrow(/exists/)
        expect(renameEditorFile(files, 'run.sh', 'scripts/run.sh')[1].path).toBe('scripts/run.sh')
    })

    it('does nothing when the name does not change, and never renames SKILL.md', () => {
        expect(renameEditorFile(files, 'run.sh', 'run.sh')).toBe(files)
        expect(() => renameEditorFile(files, 'SKILL.md', 'README.md')).toThrow(/SKILL\.md/)
    })
})

describe('adding files', () => {
    it('adds an empty text file at a checked path', () => {
        const added = addEmptyEditorFile(files, ' scripts/pull.py ')
        expect(added.path).toBe('scripts/pull.py')
        expect(added.files.at(-1)).toEqual({ path: 'scripts/pull.py', executable: false, text: '', blob: null })
        expect(() => addEmptyEditorFile(files, 'run.sh')).toThrow(/exists/)
        expect(() => addEmptyEditorFile(files, '')).toThrow()
    })

    it('replaces an uploaded file of the same path and appends the new ones', () => {
        const merged = mergeEditorFiles(files, [
            { path: 'run.sh', executable: false, text: 'echo', blob: null },
            { path: 'new.txt', executable: false, text: 'x', blob: null },
        ])
        expect(merged.map(file => file.path)).toEqual(['SKILL.md', 'run.sh', 'logo.png', 'new.txt'])
        expect(merged[1].text).toBe('echo')
    })

    it('measures text in UTF-8 bytes and binaries by their Blob', () => {
        expect(editorFileBytes({ path: 'a', executable: false, text: 'é', blob: null })).toBe(2)
        expect(editorFileBytes(files[2])).toBe(2)
    })

    it('keeps SKILL.md first and sorts the rest by path', () => {
        expect(sortedEditorFiles([files[1], files[2], files[0]]).map(file => file.path)).toEqual(['SKILL.md', 'logo.png', 'run.sh'])
    })
})

describe('the shapes files arrive in', () => {
    it('turns a base64 binary back into a Blob of the same bytes', async () => {
        const [md, png] = fromEditableFiles([
            { path: 'SKILL.md', executable: false, text: 'x', base64: null, bytes: 1 },
            { path: 'logo.png', executable: false, text: null, base64: '//4A', bytes: 3 },
        ])
        expect(md).toEqual({ path: 'SKILL.md', executable: false, text: 'x', blob: null })
        expect(new Uint8Array(await (png.blob as Blob).arrayBuffer())).toEqual(new Uint8Array([0xff, 0xfe, 0x00]))
    })

    it('reads a folder upload as text where it decodes, as a Blob where it does not', () => {
        const [text, binary] = fromFolderFiles([
            { path: 'run.sh', bytes: new TextEncoder().encode('#!/bin/sh\n'), executable: true },
            { path: 'logo.png', bytes: new Uint8Array([0xff, 0xfe]), executable: false },
        ])
        expect(text).toEqual({ path: 'run.sh', executable: true, text: '#!/bin/sh\n', blob: null })
        expect(binary.text).toBeNull()
        expect(binary.blob).toBeInstanceOf(Blob)
    })

    it('starts a blank skill with a SKILL.md only', () => {
        expect(blankSkill().map(file => file.path)).toEqual(['SKILL.md'])
    })
})
