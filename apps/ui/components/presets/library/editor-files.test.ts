import { describe, expect, it } from 'vitest'

import { addEmptyEditorFile, blankSkill, checkedPath, editorFileBytes, fromEditableFiles, fromFolderFiles, mergeEditorFiles, renameEditorFile, sortedEditorFiles, toSaveForm, withFrontmatter, withSkillMeta, type EditorFile } from './editor-files'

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

    it('sends text as a Blob so its newlines reach the server as LF, byte for byte', async () => {
        const form = toSaveForm({ skillId: null, currentRevision: 0, tags: [], files })
        const script = form.get('file:1:body')
        expect(script).toBeInstanceOf(Blob)
        const text = new TextDecoder().decode(await (script as Blob).arrayBuffer())
        expect(text).toBe('#!/bin/sh\n')
        expect(text).not.toContain('\r')
        const skill = new TextDecoder().decode(await (form.get('file:0:body') as Blob).arrayBuffer())
        expect(skill).toBe(files[0].text)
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

describe('withSkillMeta', () => {
    it('keeps every other frontmatter key and the body byte for byte', () => {
        const text = '---\nname: old\nlicense: MIT\nallowed-tools: Bash, Read\nmetadata:\n  version: 2\n---\n\n  indented body\n\n\n'
        expect(withSkillMeta(text, { name: 'New  name', description: 'Use it' })).toBe('---\nname: "New name"\ndescription: "Use it"\nlicense: MIT\nallowed-tools: Bash, Read\nmetadata:\n  version: 2\n---\n\n  indented body\n\n\n')
    })

    it('replaces a block-scalar description with all its indented lines', () => {
        const text = '---\nname: a\ndescription: >\n  first line\n  second line\n\nversion: 1\n---\nbody'
        expect(withSkillMeta(text, { name: 'a', description: 'Short' })).toBe('---\nname: "a"\ndescription: "Short"\n\nversion: 1\n---\nbody')
    })

    it('touches only the key given', () => {
        const text = '---\nname: a\ndescription: |\n  line one\n  line two\n---\nbody'
        expect(withSkillMeta(text, { name: 'b' })).toBe('---\nname: "b"\ndescription: |\n  line one\n  line two\n---\nbody')
    })

    it('adds a frontmatter to a SKILL.md that has none, keeping the text as body', () => {
        expect(withSkillMeta('# Title\n', { name: 'n', description: 'd' })).toBe('---\nname: "n"\ndescription: "d"\n---\n\n# Title\n')
    })
})

describe('checkedPath', () => {
    it('refuses dot segments', () => {
        expect(() => checkedPath('scripts/./run.sh')).toThrow()
        expect(checkedPath('./run.sh')).toBe('run.sh')
    })
})

describe('renameEditorFile', () => {
    it('refuses a name that differs from an existing one only by case, SKILL.md included', () => {
        expect(() => renameEditorFile(files, 'run.sh', 'skill.md')).toThrow(/SKILL\.md/)
        expect(() => renameEditorFile(files, 'run.sh', 'LOGO.png')).toThrow(/logo\.png/)
        expect(renameEditorFile(files, 'run.sh', 'Run.sh')[1].path).toBe('Run.sh')
    })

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
        expect(() => addEmptyEditorFile(files, 'Skill.MD')).toThrow(/SKILL\.md/)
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
