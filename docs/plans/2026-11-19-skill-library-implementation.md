# Skill Library Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A workspace skill library in the store: admins publish whole skill folders, coworkers link to them and receive every new revision, and a builder hires a coworker from a role and a pick of library skills.

**Architecture:** `library_skills` rows hold what the store shows; each revision's folder is a `.tar.gz` in the private `skill-archives` bucket. `agent_library_skills` links a coworker to a skill and records the revision that landed on its engine. A new engine route, `PUT /agents/:id/skills/lib-<uuid>/archive`, swaps the whole folder in one rename; the UI pushes to it after a save, on "Sync now", when a link is added, and every 15 minutes from a Trigger.dev task. `lib-<uuid>` folders are read-only on the engine.

**Tech Stack:** Next.js 16 (App Router, server actions, `after()`), Supabase (Postgres + RLS + Storage), Hono (engine), `tar` 7, `fflate`, Vitest, Tailwind v4, `@rerun/ui/primitives`, Trigger.dev v3.

**Design doc:** `docs/plans/2026-11-19-skill-library-design.md`. Read it first: it records what was rejected and why. Mockup: `docs/plans/2026-11-19-skill-library-mockup.html`.

---

## Before you start

Read these, in this order. They are the patterns you copy; do not invent new ones.

| File | Why |
|---|---|
| `CLAUDE.md` (repo root) | Supabase rules are strict: reads through typed helpers, writes carry their payload generic. Responsive from the first version. Verify in the app before calling anything done. |
| `apps/engine/src/agents/import.ts:59-120` | The safe `tar.extract` filter: never throw from the filter, record a refusal and re-raise after |
| `apps/engine/src/skills/loader.ts:105-140` | `writeSkillFolder`: staging under `<agentDir>/.skill-staging/`, then the target is removed and the staged folder renamed in. The new route moves the old folder aside instead, so a failed rename can put it back. |
| `apps/engine/src/http/routes/skills.import.test.ts` | Engine route test shape (temp data dir, `createServer().request`) |
| `apps/ui/app/api/_services/client.service.ts:134-370` | The sync pattern: never throw, collect warnings, capability gate once per connection |
| `apps/ui/app/api/_services/preset.service.ts:120-560` | Capture, from-scratch presets, `applyAuthoredExtras`, `spawnFromSource`, `hireFromPreset`, `hireTeam` |
| `apps/ui/test/supabase-fake.ts` | The fake Supabase client the service tests use |
| `apps/ui/trigger/purge-web-search-cache.ts` and its test | A scheduled task and how it is tested |
| `supabase/migrations/20261112150000_space_knowledge.sql` | Migration house style: RLS, revoke, grant |

**Local stack:** `pnpm db:start`, then `pnpm dev:ui:full` (UI on 3050, engine on 3000). Never against production.

**Commands you will use repeatedly:**

```bash
pnpm --filter @rerun/contracts build             # after any change in packages/contracts
pnpm --filter rerun-engine test <path>           # one engine vitest file
pnpm --filter rerun-engine ts-check
pnpm --filter rerun test <path>                  # one apps/ui vitest file
pnpm --filter rerun ts-check
pnpm exec supabase migration up --local          # apply a new migration without wiping data
pnpm db:types                                    # regenerate packages/db/src/database.types.ts
```

`packages/contracts` is consumed from `dist/`: rebuild it before the engine or the UI can see a change there.

## File map

**Created**

| File | Responsibility |
|---|---|
| `packages/contracts/src/skill-archive.ts` | Path, type and size rules for a skill archive entry; a tally for totals. Pure, no dependencies. |
| `apps/engine/src/skills/skill-archive-rules.test.ts` | Its tests (contracts has no test runner) |
| `apps/engine/src/skills/archive-put.ts` | Extract a library skill archive into staging, validate, normalize modes, swap in |
| `apps/engine/src/http/routes/skills.archive-put.test.ts` | Route tests |
| `apps/engine/src/http/routes/skills.library-readonly.test.ts` | HTTP read-only tests for `lib-*` |
| `supabase/migrations/<ts>_skill_library.sql` | Tables, index, RLS, grants, preset column |
| `apps/ui/lib/skills/archive.ts` | `packSkill`, `readSkillArchive` (with `stripTopFolder`), `zipToSkillFiles`, `validateSkillFiles` |
| `apps/ui/lib/skills/archive.test.ts` | Its tests |
| `apps/ui/app/api/_services/library-skill.service.ts` | Reads, publishing a revision, links, unlink, delete |
| `apps/ui/app/api/_services/library-skill-sync.service.ts` | Pushing and removing on engines |
| `apps/ui/app/api/_services/library-skill.service.test.ts` | Publish and link tests |
| `apps/ui/app/api/_services/library-skill-sync.service.test.ts` | Sync tests |
| `apps/ui/app/api/_actions/library-skill.actions.ts` | Server actions |
| `apps/ui/trigger/library-skill-sync.ts` (+ test) | The 15-minute catch-up |
| `apps/ui/components/presets/library/*` | Store section, detail, source, editor, add dialog, delete dialog, builder |

**Modified**

| File | Change |
|---|---|
| `packages/contracts/src/skill.ts` | `isLibrarySkillSlug`, `librarySkillSlug`, `librarySkillReadOnlyError` |
| `packages/contracts/src/health.ts` | `ENGINE_CAPABILITY_SKILL_ARCHIVE_PUT` |
| `packages/contracts/src/index.ts` | export `skill-archive` |
| `apps/engine/src/http/routes/skills.ts` | PUT route; refuse `lib-*` on PATCH, import-with-slug, file writes |
| `apps/engine/src/http/routes/health.ts` (+ test) | advertise the capability |
| `apps/engine/src/tools/builtin/skills.ts` (+ test) | `readOnlyReason` covers `lib-*` |
| `apps/engine/src/skills/apply-proposal.ts` (+ test) | same |
| `apps/engine/src/agents/rename-references.ts` (+ `http/routes/agents.rename.test.ts`) | an agent rename skips `lib-*` folders |
| `apps/ui/lib/engine/client.ts` | `putSkillArchive`, `supportsSkillArchivePut` |
| `apps/ui/lib/storage/private.ts` | `upsert` option on `uploadPrivateFile` |
| `apps/ui/lib/skills/folder-import.ts` (+ test) | keep non-text files as blobs |
| `apps/ui/app/api/_services/preset.service.ts` | `library_skill_ids` everywhere, capture strips `lib-*`, hires link |
| `apps/ui/app/api/_services/agent.service.ts` / `_actions/agent.actions.ts` | duplicate copies links; skills listing marks library rows |
| `apps/ui/components/presets/PresetStoreList.tsx` | Skills section, "Build from scratch" card |
| `apps/ui/components/agent/skills/AgentPanelSkills.tsx` | Company rows, Unlink, orphan Remove |

---

## Chunk 1: Contracts and engine

### Task 1: Archive rules and library slugs in contracts

**Files:**
- Create: `packages/contracts/src/skill-archive.ts`
- Create: `apps/engine/src/skills/skill-archive-rules.test.ts`
- Modify: `packages/contracts/src/skill.ts`, `packages/contracts/src/health.ts`, `packages/contracts/src/index.ts`

`packages/contracts` has no test runner, and its `tsconfig.json` compiles everything under `src/` into `dist/`: a test file there would break the build and ship. The rules are tested from the engine, which runs vitest and imports the built package.

- [ ] **Step 1: Write the failing tests**

```ts
// apps/engine/src/skills/skill-archive-rules.test.ts
import { describe, expect, it } from 'vitest'
import { createSkillArchiveTally, isLibrarySkillSlug, librarySkillSlug, MAX_SKILL_FILE_BYTES, MAX_SKILL_FOLDER_BYTES, MAX_SKILL_REFERENCE_FILES, skillArchiveEntryError } from '@rerun/contracts'

const file = (path: string, size = 10) => ({ path, type: 'File', size })

describe('skillArchiveEntryError', () => {
    it('accepts plain files and directories at any depth', () => {
        expect(skillArchiveEntryError(file('SKILL.md'))).toBeNull()
        expect(skillArchiveEntryError(file('scripts/pull.py'))).toBeNull()
        expect(skillArchiveEntryError({ path: 'scripts/', type: 'Directory', size: 0 })).toBeNull()
    })

    it.each(['/etc/passwd', '../x', 'a/../../x', 'a\\b', 'a//b'])('refuses the path %s', path => {
        expect(skillArchiveEntryError(file(path))).toMatch(/path/i)
    })

    it.each(['SymbolicLink', 'Link', 'CharacterDevice', 'BlockDevice', 'FIFO'])('refuses a %s entry', type => {
        expect(skillArchiveEntryError({ path: 'x', type, size: 0 })).toMatch(/only files and folders/i)
    })

    it('refuses a file over the per-file limit', () => {
        expect(skillArchiveEntryError(file('big.bin', MAX_SKILL_FILE_BYTES + 1))).toMatch(/too large/i)
    })
})

describe('createSkillArchiveTally', () => {
    it('passes a folder with SKILL.md at its root', () => {
        const tally = createSkillArchiveTally()
        expect(tally.add(file('SKILL.md'))).toBeNull()
        expect(tally.add(file('scripts/a.sh'))).toBeNull()
        expect(tally.finish()).toBeNull()
    })

    it('needs SKILL.md at the root, not deeper', () => {
        const tally = createSkillArchiveTally()
        tally.add(file('skill/SKILL.md'))
        expect(tally.finish()).toMatch(/SKILL\.md/)
    })

    it('refuses the same path twice', () => {
        const tally = createSkillArchiveTally()
        tally.add(file('SKILL.md'))
        expect(tally.add(file('./SKILL.md'))).toMatch(/twice/i)
    })

    it('refuses too many files', () => {
        const tally = createSkillArchiveTally()
        let error: string | null = null
        for (let index = 0; index <= MAX_SKILL_REFERENCE_FILES + 1 && !error; index += 1) error = tally.add(file(`f${index}.md`))
        expect(error).toMatch(/files/i)
    })

    it('refuses a folder over the total limit, counted as entries arrive', () => {
        const tally = createSkillArchiveTally()
        const chunk = MAX_SKILL_FILE_BYTES
        let error: string | null = null
        for (let index = 0; index * chunk <= MAX_SKILL_FOLDER_BYTES && !error; index += 1) error = tally.add(file(`part${index}.bin`, chunk))
        expect(error).toMatch(/MB/)
    })
})

describe('isLibrarySkillSlug', () => {
    it('matches only lib-<uuid>', () => {
        const slug = librarySkillSlug('0b9c3c4e-7f2a-4e51-9a57-6c1d2f0e8a11')
        expect(slug).toBe('lib-0b9c3c4e-7f2a-4e51-9a57-6c1d2f0e8a11')
        expect(isLibrarySkillSlug(slug)).toBe(true)
        expect(isLibrarySkillSlug('lib-checks')).toBe(false)
        expect(isLibrarySkillSlug('weekly-status')).toBe(false)
    })
})
```

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm --filter rerun-engine test src/skills/skill-archive-rules.test.ts`
Expected: FAIL: `createSkillArchiveTally`, `skillArchiveEntryError` and the slug helpers are not exported by `@rerun/contracts` yet.

- [ ] **Step 3: Add the library slug helpers to `skill.ts`**

Append to `packages/contracts/src/skill.ts`:

```ts
const LIBRARY_SKILL_SLUG = /^lib-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

// A company library skill lands on each linked coworker under its library id, so a rename never
// moves the folder. The match is exact: an agent's own skill named "Lib checks" is `lib-checks`
// and stays the agent's.
export function librarySkillSlug(skillId: string): string {
    return `lib-${skillId}`
}

export function isLibrarySkillSlug(slug: string): boolean {
    return LIBRARY_SKILL_SLUG.test(slug)
}

// The library pushes over these folders on every revision, so an edit made on the coworker would
// be lost silently while the library still reads it as synced.
export function librarySkillReadOnlyError(slug: string): string {
    return `Skill "${slug}" belongs to your company's skill library and is read-only here. Edit it in the library, or copy it into a skill of your own.`
}
```

- [ ] **Step 4: Write `skill-archive.ts`**

```ts
// packages/contracts/src/skill-archive.ts
import { MAX_SKILL_FILE_BYTES, MAX_SKILL_FOLDER_BYTES, MAX_SKILL_REFERENCE_FILES } from './skill.js'

// One entry as a tar reader reports it. `type` is node-tar's entry type ('File', 'Directory',
// 'SymbolicLink', ...); the UI reader maps a zip entry onto the same names.
export type SkillArchiveEntry = { path: string; type: string; size: number }

export const SKILL_ARCHIVE_ROOT_FILE = 'SKILL.md'

export function normalizeSkillArchivePath(path: string): string {
    return path.replace(/^\.\//, '').replace(/\/+$/, '')
}

function pathError(raw: string): string | null {
    if (raw.startsWith('/')) return `"${raw}" is an absolute path`
    if (raw.includes('\\')) return `"${raw}" has a backslash in its path`
    const path = normalizeSkillArchivePath(raw)
    const segments = path.split('/')
    if (segments.some(segment => segment === '' || segment === '..')) return `"${raw}" is not a path inside the skill`
    return null
}

// The engine runs this on every entry before extracting it, and the UI before storing a revision:
// the engine never trusts that the UI already did.
export function skillArchiveEntryError(entry: SkillArchiveEntry): string | null {
    if (normalizeSkillArchivePath(entry.path) === '') return null
    const badPath = pathError(entry.path)
    if (badPath) return badPath
    if (entry.type !== 'File' && entry.type !== 'Directory') return `"${entry.path}": a skill holds only files and folders`
    if (entry.type === 'File' && entry.size > MAX_SKILL_FILE_BYTES) return `"${entry.path}" is too large (max ${MAX_SKILL_FILE_BYTES / 1024 / 1024} MB per file)`
    return null
}

export type SkillArchiveTally = {
    // The first error wins and every later call returns it again, so a caller inside a filter that
    // must not throw can keep calling and check once at the end.
    add(entry: SkillArchiveEntry): string | null
    finish(): string | null
}

export function createSkillArchiveTally(): SkillArchiveTally {
    const paths = new Set<string>()
    let bytes = 0
    let error: string | null = null

    return {
        add(entry) {
            if (error) return error
            error = skillArchiveEntryError(entry)
            if (error || entry.type !== 'File') return error
            const path = normalizeSkillArchivePath(entry.path)
            if (paths.has(path)) return (error = `"${path}" appears twice in the archive`)
            paths.add(path)
            if (paths.size > MAX_SKILL_REFERENCE_FILES + 1) return (error = `A skill holds at most ${MAX_SKILL_REFERENCE_FILES} files besides SKILL.md`)
            bytes += entry.size
            if (bytes > MAX_SKILL_FOLDER_BYTES) return (error = `The skill is larger than ${MAX_SKILL_FOLDER_BYTES / 1024 / 1024} MB`)
            return null
        },
        finish() {
            if (error) return error
            if (!paths.has(SKILL_ARCHIVE_ROOT_FILE)) return 'The archive needs a SKILL.md at its root'
            return null
        },
    }
}
```

- [ ] **Step 5: Add the capability and the export**

In `packages/contracts/src/health.ts`, after `ENGINE_CAPABILITY_SKILL_IMPORT_CREATE`:

```ts
// `PUT /agents/:id/skills/lib-<uuid>/archive` swaps a whole company library skill folder in from a
// `.tar.gz`. An older engine cannot receive library skills at all.
export const ENGINE_CAPABILITY_SKILL_ARCHIVE_PUT = 'skills.archive-put'
```

In `packages/contracts/src/index.ts`, after `export * from './skill.js'`:

```ts
export * from './skill-archive.js'
```

- [ ] **Step 6: Build, then run the tests**

The engine reads `@rerun/contracts` from `dist/`, so the build comes first.

Run: `pnpm --filter @rerun/contracts build && pnpm --filter rerun-engine test src/skills/skill-archive-rules.test.ts`
Expected: build exits 0, all tests PASS.

- [ ] **Step 7: Commit**

```bash
git add packages/contracts/src apps/engine/src/skills/skill-archive-rules.test.ts
git commit -m "feat(contracts): skill archive rules and library skill slugs"
```

### Task 2: The engine writes a library skill folder from an archive

**Files:**
- Create: `apps/engine/src/skills/archive-put.ts`
- Create: `apps/engine/src/http/routes/skills.archive-put.test.ts`
- Modify: `apps/engine/src/http/routes/skills.ts`, `apps/engine/src/http/routes/health.ts`, `apps/engine/src/http/routes/health.test.ts`

- [ ] **Step 1: Write the failing route tests**

```ts
// apps/engine/src/http/routes/skills.archive-put.test.ts
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

process.env.RERUN_DATA_DIR = mkdtempSync(resolve(tmpdir(), 'rerun-skills-archive-put-'))
process.env.RERUN_API_KEY = ''

const { afterEach, beforeAll, describe, expect, it } = await import('vitest')
const { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, utimes, writeFile } = await import('node:fs/promises')
const { create, extract } = await import('tar')
const { createServer } = await import('../server.js')
const { agentConfigSchema } = await import('../../agents/types.js')
const { writeAgentConfig } = await import('../../agents/config-write.js')
const { agentDir, skillDir, skillsDir } = await import('../../config/paths.js')
const { MAX_SKILL_FILE_BYTES, librarySkillSlug } = await import('@rerun/contracts')

const id = 'archiveput'
const app = createServer()
const SLUG = librarySkillSlug('0b9c3c4e-7f2a-4e51-9a57-6c1d2f0e8a11')
const SKILL_MD = '---\nname: Weekly status\ndescription: The house format\n---\n\nRun scripts/pull.sh.\n'

async function folder(files: Record<string, string | Buffer>, executable: string[] = []): Promise<string> {
    const dir = await mkdtemp(resolve(tmpdir(), 'skill-src-'))
    for (const [path, content] of Object.entries(files)) {
        await mkdir(resolve(dir, path, '..'), { recursive: true })
        await writeFile(resolve(dir, path), content)
    }
    for (const path of executable) await chmod(resolve(dir, path), 0o755)
    return dir
}

async function packRoot(dir: string): Promise<Buffer> {
    const entries = await readdir(dir)
    const chunks: Buffer[] = []
    for await (const chunk of create({ gzip: true, cwd: dir, portable: true }, entries) as unknown as AsyncIterable<Buffer>) chunks.push(chunk)
    return Buffer.concat(chunks)
}

function put(slug: string, body: Buffer) {
    return app.request(`/agents/${id}/skills/${slug}/archive`, { method: 'PUT', headers: { 'content-type': 'application/gzip' }, body })
}

async function listedSlugs(): Promise<string[]> {
    const res = await app.request(`/agents/${id}/skills`)
    return ((await res.json()) as { skills: { slug: string }[] }).skills.map(skill => skill.slug)
}

beforeAll(async () => {
    await mkdir(agentDir(id), { recursive: true })
    await writeAgentConfig(id, agentConfigSchema.parse({ name: 'archive put' }))
})

afterEach(async () => {
    await rm(skillsDir(id), { recursive: true, force: true })
    await rm(resolve(agentDir(id), '.skill-staging'), { recursive: true, force: true })
})

describe('PUT /agents/:id/skills/:slug/archive', () => {
    it('creates the folder with its files, binaries and executable bit', async () => {
        const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff])
        const src = await folder({ 'SKILL.md': SKILL_MD, 'scripts/pull.sh': '#!/bin/sh\necho hi\n', 'assets/logo.png': png }, ['scripts/pull.sh'])
        const res = await put(SLUG, await packRoot(src))
        expect(res.status).toBe(201)
        expect(await listedSlugs()).toEqual([SLUG])
        expect((await stat(resolve(skillDir(id, SLUG), 'scripts/pull.sh'))).mode & 0o111).not.toBe(0)
        expect(await readFile(resolve(skillDir(id, SLUG), 'assets/logo.png'))).toEqual(png)
    })

    it('replaces the whole folder on the next revision, dropping files the new one lacks', async () => {
        await put(SLUG, await packRoot(await folder({ 'SKILL.md': SKILL_MD, 'old.md': 'gone soon' })))
        const res = await put(SLUG, await packRoot(await folder({ 'SKILL.md': SKILL_MD.replace('pull.sh', 'pull2.sh') })))
        expect(res.status).toBe(200)
        expect(await readdir(skillDir(id, SLUG))).toEqual(['SKILL.md'])
    })

    it('leaves runnable files at 755 and the rest at 644, whatever the archive said', async () => {
        const src = await folder({ 'SKILL.md': SKILL_MD, 'run.sh': '#!/bin/sh\n', 'open.md': 'x' })
        await chmod(resolve(src, 'run.sh'), 0o777)
        await chmod(resolve(src, 'open.md'), 0o666)
        await put(SLUG, await packRoot(src))
        expect((await stat(resolve(skillDir(id, SLUG), 'run.sh'))).mode & 0o7777).toBe(0o755)
        expect((await stat(resolve(skillDir(id, SLUG), 'open.md'))).mode & 0o7777).toBe(0o644)
    })

    it('round-trips what GET /archive exports, bytes and executable bit, once its top folder is stripped', async () => {
        const created = await app.request(`/agents/${id}/skills/import`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: SKILL_MD, files: [{ path: 'notes.md', content: 'n' }, { path: 'run.sh', content: '#!/bin/sh\n' }] }) })
        const ownSlug = ((await created.json()) as { slug: string }).slug
        await chmod(resolve(skillDir(id, ownSlug), 'run.sh'), 0o755)
        const exported = Buffer.from(await (await app.request(`/agents/${id}/skills/${ownSlug}/archive`)).arrayBuffer())
        const unpacked = await mkdtemp(resolve(tmpdir(), 'skill-export-'))
        await writeFile(resolve(unpacked, 'x.tar.gz'), exported)
        await extract({ file: resolve(unpacked, 'x.tar.gz'), cwd: unpacked })
        const res = await put(SLUG, await packRoot(resolve(unpacked, ownSlug)))
        expect(res.status).toBe(201)
        expect((await readdir(skillDir(id, SLUG))).sort()).toEqual(['SKILL.md', 'notes.md', 'run.sh'])
        expect(await readFile(resolve(skillDir(id, SLUG), 'notes.md'), 'utf8')).toBe('n')
        expect((await stat(resolve(skillDir(id, SLUG), 'run.sh'))).mode & 0o111).not.toBe(0)
    })

    it('answers 400, not 500, to a body that is not a gzip archive', async () => {
        const res = await put(SLUG, Buffer.from('not an archive'))
        expect(res.status).toBe(400)
        expect(await listedSlugs()).toEqual([])
    })

    it('refuses a slug that is not a library skill', async () => {
        const res = await put('weekly-status', await packRoot(await folder({ 'SKILL.md': SKILL_MD })))
        expect(res.status).toBe(400)
        expect(await listedSlugs()).toEqual([])
    })

    it.each([
        ['no SKILL.md at the root', async () => folder({ 'inner/SKILL.md': SKILL_MD })],
        ['a symlink', async () => {
            const dir = await folder({ 'SKILL.md': SKILL_MD })
            await symlink('/etc/passwd', resolve(dir, 'passwd'))
            return dir
        }],
        ['a file over the per-file limit', async () => folder({ 'SKILL.md': SKILL_MD, 'big.bin': Buffer.alloc(MAX_SKILL_FILE_BYTES + 1) })],
        // parseSkillMarkdown reads frontmatter leniently (`name: [` parses), but it refuses a SKILL.md
        // without a name.
        ['a SKILL.md without a name', async () => folder({ 'SKILL.md': '---\ndescription: d\n---\nbody' })],
    ])('refuses %s and leaves the previous folder untouched', async (_label, make) => {
        await put(SLUG, await packRoot(await folder({ 'SKILL.md': SKILL_MD, 'keep.md': 'kept' })))
        const res = await put(SLUG, await packRoot(await make()))
        expect(res.status).toBe(400)
        expect((await readdir(skillDir(id, SLUG))).sort()).toEqual(['SKILL.md', 'keep.md'])
        expect(await listedSlugs()).toEqual([SLUG])
    })

    it('leaves nothing in skills/ or in staging after a refused upload', async () => {
        await put(SLUG, await packRoot(await folder({ 'inner/SKILL.md': SKILL_MD })))
        expect(await listedSlugs()).toEqual([])
        const staging = await readdir(resolve(agentDir(id), '.skill-staging')).catch(() => [])
        expect(staging).toEqual([])
    })

    it('cleans upload leftovers older than 10 minutes and nothing else', async () => {
        const staging = resolve(agentDir(id), '.skill-staging')
        await mkdir(resolve(staging, 'put-old'), { recursive: true })
        await mkdir(resolve(staging, 'put-new'), { recursive: true })
        await mkdir(resolve(staging, 'other-writer'), { recursive: true })
        const longAgo = new Date(Date.now() - 11 * 60 * 1000)
        await utimes(resolve(staging, 'put-old'), longAgo, longAgo)

        await put(SLUG, await packRoot(await folder({ 'SKILL.md': SKILL_MD })))

        expect((await readdir(staging)).sort()).toEqual(['other-writer', 'put-new'])
    })
})
```

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm --filter rerun-engine test src/http/routes/skills.archive-put.test.ts`
Expected: FAIL, the PUT route answers 404.

- [ ] **Step 3: Write `archive-put.ts`**

```ts
// apps/engine/src/skills/archive-put.ts
import { existsSync } from 'node:fs'
import { chmod, lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { extract } from 'tar'
import { createSkillArchiveTally, normalizeSkillArchivePath } from '@rerun/contracts'
import { agentDir, skillDir } from '../config/paths.js'
import { newId } from '../lib/ids.js'
import { parseSkillMarkdown, readSkill, type Skill } from './loader.js'

export class SkillArchiveError extends Error {}

const STALE_STAGING_MS = 10 * 60 * 1000

function stagingRoot(agentId: string): string {
    return resolve(agentDir(agentId), '.skill-staging')
}

// Leftovers of an upload the process died in. Only `put-*` entries old enough that no upload in
// flight can own them: writeSkillFolder stages beside us under other names.
async function removeStaleUploads(agentId: string): Promise<void> {
    const root = stagingRoot(agentId)
    const entries = await readdir(root).catch(() => [])
    for (const name of entries) {
        if (!name.startsWith('put-')) continue
        const info = await lstat(resolve(root, name)).catch(() => null)
        if (info && Date.now() - info.mtimeMs > STALE_STAGING_MS) await rm(resolve(root, name), { recursive: true, force: true })
    }
}

// A skill's script must keep running, nothing else of the archive's modes survives: no setuid,
// no setgid, no sticky bit, no group or world write.
async function normalizeModes(dir: string): Promise<void> {
    for (const name of await readdir(dir)) {
        const path = resolve(dir, name)
        const info = await lstat(path)
        if (info.isDirectory()) {
            await chmod(path, 0o755)
            await normalizeModes(path)
        } else {
            await chmod(path, info.mode & 0o111 ? 0o755 : 0o644)
        }
    }
}

async function extractValidated(tarball: string, target: string): Promise<void> {
    const tally = createSkillArchiveTally()
    let refusal: string | null = null
    // node-tar calls the filter synchronously from its header parser: a throw here escapes extract()
    // and takes the process down. The refusal is recorded and raised once extract has returned.
    try {
        await extract({
            file: tarball,
            cwd: target,
            // An engine may run as root, where node-tar would otherwise keep the archive's owner.
            preserveOwner: false,
            filter: (path, entry) => {
                if (refusal) return false
                const type = 'type' in entry ? entry.type : 'File'
                const error = tally.add({ path, type, size: entry.size })
                if (error) {
                    refusal = error
                    return false
                }
                return normalizeSkillArchivePath(path) !== ''
            },
        })
    } catch (err) {
        // A body that is not a gzip tar at all: the caller's mistake, never the engine's.
        throw new SkillArchiveError(`Not a readable skill archive: ${err instanceof Error ? err.message : String(err)}`)
    }
    const error = refusal ?? tally.finish()
    if (error) throw new SkillArchiveError(error)
}

export async function putSkillFolderFromArchive(agentId: string, slug: string, tarball: Buffer): Promise<Skill> {
    await removeStaleUploads(agentId)
    const root = stagingRoot(agentId)
    const token = `put-${newId()}`
    const tarFile = resolve(root, `${token}.tar.gz`)
    const unpacked = resolve(root, token)
    const previous = resolve(root, `${token}-old`)
    const target = skillDir(agentId, slug)

    try {
        await mkdir(unpacked, { recursive: true })
        await writeFile(tarFile, tarball)
        await extractValidated(tarFile, unpacked)
        try {
            parseSkillMarkdown(await readFile(resolve(unpacked, 'SKILL.md'), 'utf8'))
        } catch (err) {
            throw new SkillArchiveError(err instanceof Error ? err.message : 'Invalid SKILL.md')
        }
        await normalizeModes(unpacked)

        await mkdir(resolve(target, '..'), { recursive: true })
        if (existsSync(target)) await rename(target, previous)
        try {
            await rename(unpacked, target)
        } catch (err) {
            if (existsSync(previous)) await rename(previous, target)
            throw err
        }
        return await readSkill(agentId, slug)
    } finally {
        await rm(tarFile, { force: true })
        await rm(unpacked, { recursive: true, force: true })
        await rm(previous, { recursive: true, force: true })
    }
}
```

- [ ] **Step 4: Add the route**

In `apps/engine/src/http/routes/skills.ts`, add `isLibrarySkillSlug` to the existing `@rerun/contracts` import, import the new module, and add the route before `skillRoutes.patch`:

```ts
import { putSkillFolderFromArchive, SkillArchiveError } from '../../skills/archive-put.js'

skillRoutes.put('/:slug/archive', async c => {
    const agentId = requireAgent(c)
    const slug = c.req.param('slug')
    if (!isLibrarySkillSlug(slug)) return c.json({ error: 'Only a company library skill is written from an archive' }, 400)

    const declared = Number(c.req.header('content-length') ?? 0)
    if (declared > MAX_SKILL_FOLDER_BYTES) return c.json({ error: 'Skill archive is too large (max 50 MB)' }, 413)
    const body = Buffer.from(await c.req.arrayBuffer())
    if (body.byteLength > MAX_SKILL_FOLDER_BYTES) return c.json({ error: 'Skill archive is too large (max 50 MB)' }, 413)

    const existed = skillExists(agentId, slug)
    try {
        const skill = await putSkillFolderFromArchive(agentId, slug, body)
        return c.json(skill, existed ? 200 : 201)
    } catch (err) {
        if (err instanceof SkillArchiveError) return c.json({ error: err.message }, 400)
        throw err
    }
})
```

- [ ] **Step 5: Run the route tests**

Run: `pnpm --filter rerun-engine test src/http/routes/skills.archive-put.test.ts`
Expected: PASS.

- [ ] **Step 6: Advertise the capability**

In `apps/engine/src/http/routes/health.ts`, import `ENGINE_CAPABILITY_SKILL_ARCHIVE_PUT` and add it to the capabilities list next to `ENGINE_CAPABILITY_SKILL_IMPORT_CREATE`. In `health.test.ts`, add it to the destructured import and add:

```ts
        expect(body.capabilities).toContain(ENGINE_CAPABILITY_SKILL_ARCHIVE_PUT)
```

Run: `pnpm --filter rerun-engine test src/http/routes/health.test.ts`
Expected: PASS.

- [ ] **Step 7: Typecheck and commit**

```bash
pnpm --filter rerun-engine ts-check
git add apps/engine/src/skills/archive-put.ts apps/engine/src/http/routes
git commit -m "feat(engine): write a company library skill folder from an archive"
```

### Task 3: `lib-*` skills are read-only on the engine

**Files:**
- Modify: `apps/engine/src/tools/builtin/skills.ts:25-28`, `apps/engine/src/tools/builtin/skills.test.ts`
- Modify: `apps/engine/src/skills/apply-proposal.ts:78-84`, `apps/engine/src/skills/apply-proposal.test.ts`
- Modify: `apps/engine/src/http/routes/skills.ts` (PATCH, import, files router)
- Modify: `apps/engine/src/agents/rename-references.ts`, `apps/engine/src/http/routes/agents.rename.test.ts`
- Create: `apps/engine/src/http/routes/skills.library-readonly.test.ts`

- [ ] **Step 1: Write the failing HTTP tests**

```ts
// apps/engine/src/http/routes/skills.library-readonly.test.ts
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

process.env.RERUN_DATA_DIR = mkdtempSync(resolve(tmpdir(), 'rerun-skills-lib-ro-'))
process.env.RERUN_API_KEY = ''

const { beforeEach, describe, expect, it } = await import('vitest')
const { mkdir, readFile, rm, writeFile } = await import('node:fs/promises')
const { createServer } = await import('../server.js')
const { agentConfigSchema } = await import('../../agents/types.js')
const { writeAgentConfig } = await import('../../agents/config-write.js')
const { agentDir, skillDir, skillsDir } = await import('../../config/paths.js')
const { librarySkillSlug } = await import('@rerun/contracts')

const id = 'libro'
const app = createServer()
const SLUG = librarySkillSlug('0b9c3c4e-7f2a-4e51-9a57-6c1d2f0e8a11')
const SKILL_MD = '---\nname: Weekly status\ndescription: d\n---\n\nbody\n'
const json = (body: unknown) => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

beforeEach(async () => {
    await mkdir(agentDir(id), { recursive: true })
    await writeAgentConfig(id, agentConfigSchema.parse({ name: 'lib ro' }))
    await rm(skillsDir(id), { recursive: true, force: true })
    await mkdir(skillDir(id, SLUG), { recursive: true })
    await writeFile(resolve(skillDir(id, SLUG), 'SKILL.md'), SKILL_MD)
    await writeFile(resolve(skillDir(id, SLUG), 'notes.md'), 'n')
})

describe('a library skill on the engine', () => {
    it('cannot be patched', async () => {
        const res = await app.request(`/agents/${id}/skills/${SLUG}`, { method: 'PATCH', ...json({ body: 'changed' }) })
        expect(res.status).toBe(403)
        expect(await readFile(resolve(skillDir(id, SLUG), 'SKILL.md'), 'utf8')).toBe(SKILL_MD)
    })

    it('cannot be overwritten through import', async () => {
        const res = await app.request(`/agents/${id}/skills/import`, { method: 'POST', ...json({ content: SKILL_MD, slug: SLUG, overwrite: true }) })
        expect(res.status).toBe(403)
    })

    it('refuses file writes but serves file reads', async () => {
        const read = await app.request(`/agents/${id}/skills/${SLUG}/files/read?path=notes.md`)
        expect(read.status).toBe(200)
        const write = await app.request(`/agents/${id}/skills/${SLUG}/files?path=notes.md`, { method: 'DELETE' })
        expect(write.status).toBe(403)
    })

    it('can still be deleted, which is how the library unlinks it', async () => {
        const res = await app.request(`/agents/${id}/skills/${SLUG}`, { method: 'DELETE' })
        expect(res.status).toBe(204)
    })
})
```

A file is read at `GET .../files/read?path=` (`files.ts:78`); `GET .../files?path=` lists a folder and fails on a file.

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm --filter rerun-engine test src/http/routes/skills.library-readonly.test.ts`
Expected: FAIL on the 403 assertions.

- [ ] **Step 3: Guard the HTTP routes**

In `apps/engine/src/http/routes/skills.ts`, add `librarySkillReadOnlyError` to the `@rerun/contracts` import (`isLibrarySkillSlug` is already there from Task 2), then:

In the `createSkillFilesRouter` middleware, before `await next()`:

```ts
        const slug = c.req.param('slug')
        if (slug && isLibrarySkillSlug(slug) && c.req.method !== 'GET' && c.req.method !== 'HEAD') return c.json({ error: librarySkillReadOnlyError(slug) }, 403)
```

In `POST /import`, right after the input is parsed:

```ts
    if (input.slug && isLibrarySkillSlug(input.slug)) return c.json({ error: librarySkillReadOnlyError(input.slug) }, 403)
```

In `PATCH /:slug`, right after `const slug = ...`:

```ts
    if (isLibrarySkillSlug(slug)) return c.json({ error: librarySkillReadOnlyError(slug) }, 403)
```

`DELETE /:slug` is left as it is.

- [ ] **Step 4: Run the HTTP tests**

Run: `pnpm --filter rerun-engine test src/http/routes/skills.library-readonly.test.ts`
Expected: PASS.

- [ ] **Step 5: Write the failing tool test**

Append to `apps/engine/src/tools/builtin/skills.test.ts` (it already builds `tools` for agent `testagent` and has `run`):

```ts
describe('a library skill', () => {
    const LIB = 'lib-0b9c3c4e-7f2a-4e51-9a57-6c1d2f0e8a11'

    beforeAll(async () => {
        await mkdir(skillDir(id, LIB), { recursive: true })
        await writeFile(resolve(skillDir(id, LIB), 'SKILL.md'), '---\nname: Weekly status\ndescription: d\n---\n\nbody\n', 'utf8')
    })

    it.each([
        ['skill_update', { slug: LIB, body: 'x' }],
        ['skill_delete', { slug: LIB }],
        ['skill_write_file', { slug: LIB, path: 'x.md', content: 'x' }],
        ['skill_delete_file', { slug: LIB, path: 'x.md' }],
        ['skill_edit', { slug: LIB, oldString: 'body', newString: 'x' }],
    ])('%s refuses it', async (tool, args) => {
        expect(await run(tool, args)).toMatch(/company's skill library/)
    })

    it('skill_read still reads it', async () => {
        expect(await run('skill_read', { slug: LIB })).toContain('body')
    })
})
```

The argument names above are the tools' own (`skills.ts`); if one was renamed since, use the current name.

- [ ] **Step 6: Extend `readOnlyReason`**

```ts
    async function readOnlyReason(slug: string): Promise<string | null> {
        if (isLibrarySkillSlug(slug)) return librarySkillReadOnlyError(slug)
        const service = (await connectorSkillOwners(id)).get(slug)
        return service ? connectorSkillReadOnlyError(slug, service) : null
    }
```

Import both helpers from `@rerun/contracts`. Every write tool already calls `readOnlyReason`, so `skill_create` and `skill_import` refuse a name that slugifies to a library slug as well.

- [ ] **Step 7: Guard the proposal path**

`applySkillProposal` never throws: it catches and moves the proposal to `failed` with its `error`. In `apps/engine/src/skills/apply-proposal.ts`, add `isLibrarySkillSlug` and `librarySkillReadOnlyError` to its `@rerun/contracts` import, then right after `const { name, description, body, slug } = await draft(...)` and before the connector check (about line 82):

```ts
        if (isLibrarySkillSlug(slug)) throw new Error(librarySkillReadOnlyError(slug))
```

Add the test to `apply-proposal.test.ts`, beside "fails when the target skill was deleted between proposal and click" and in the same `describe`:

```ts
    it('fails on a company library skill and leaves it untouched', async () => {
        const LIB = 'lib-0b9c3c4e-7f2a-4e51-9a57-6c1d2f0e8a11'
        await writeSkillFolder(id, { slug: LIB, name: 'Weekly status', description: 'd', body: 'original', files: [] })
        const before = await readFile(resolve(skillDir(id, LIB), 'SKILL.md'), 'utf8')
        const row = await accepted({ mode: 'edit', slug: LIB, title: 'Weekly status' })

        await applySkillProposal(agent, row)

        const after = await getSkillProposal(id, row.id)
        expect(after?.status).toBe('failed')
        expect(after?.error).toContain("company's skill library")
        expect(await readFile(resolve(skillDir(id, LIB), 'SKILL.md'), 'utf8')).toBe(before)
    })
```

Import `writeSkillFolder` from `./loader.js` and `skillDir` from `../config/paths.js` at the top of the test file if they are not imported yet, in the same `await import(...)` style the file uses.

- [ ] **Step 8: Renaming an agent leaves library skills alone**

`apps/engine/src/agents/rename-references.ts` rewrites the old name in every `skills/*/SKILL.md` (line ~56). On a `lib-*` folder that edit would be overwritten by the next sync while the row reads as synced. Filter them out where the skill files are listed:

```ts
    return entries.filter(e => e.isDirectory() && !isLibrarySkillSlug(e.name)).map(e => resolve(skillsDir(id), e.name, 'SKILL.md'))
```

Add `import { isLibrarySkillSlug } from '@rerun/contracts'` at the top of `rename-references.ts` (it has no contracts import yet).

The rename's skill case is tested through the route, in `apps/engine/src/http/routes/agents.rename.test.ts` (the "moves every @mention..." test writes `skills/triage/SKILL.md` and expects `@ranger`). Add a test beside it:

```ts
    it('leaves a company library skill as the library wrote it', async () => {
        const scout = await createAgent('scout2', 'Scout')
        const lead = await createAgent('lead2', 'Lead')
        const LIB = 'lib-0b9c3c4e-7f2a-4e51-9a57-6c1d2f0e8a11'
        await mkdir(resolve(skillsDir(lead), LIB), { recursive: true })
        await writeFile(resolve(skillsDir(lead), LIB, 'SKILL.md'), 'Hand the research to @Scout.\n', 'utf8')

        const res = await send('PATCH', `/agents/${scout}`, { name: 'ranger2', displayName: 'Ranger' })
        expect(res.status).toBe(200)
        expect(await readFile(resolve(skillsDir(lead), LIB, 'SKILL.md'), 'utf8')).toBe('Hand the research to @Scout.\n')
    })
```

Use that file's `createAgent` signature and handles as they are (read its top); pick handles no other test in the file uses.

- [ ] **Step 9: Run all four test files and commit**

```bash
pnpm --filter rerun-engine test src/tools/builtin/skills.test.ts src/skills/apply-proposal.test.ts src/http/routes/skills.library-readonly.test.ts src/http/routes/agents.rename.test.ts
pnpm --filter rerun-engine ts-check
git add apps/engine/src
git commit -m "feat(engine): company library skills are read-only on the coworker"
```

Expected: all PASS, typecheck clean.

---

## Chunk 2: Database and UI building blocks

### Task 4: The migration

**Files:**
- Create: `supabase/migrations/<timestamp>_skill_library.sql` (generate with `pnpm db:new skill_library`)
- Modify: `packages/db/src/database.types.ts` (regenerated, never hand-edited)

The `skill-archives` bucket is not created here: `uploadPrivateFile` creates a private bucket on first upload, as it does for `agent-archives`.

- [ ] **Step 1: Create the file**

```bash
pnpm db:new skill_library
```

- [ ] **Step 2: Write the migration**

```sql
-- The company skill library: skill folders admins publish once and every linked coworker receives,
-- revision after revision. A row holds what the store shows; the folder itself is a .tar.gz per
-- revision in the private skill-archives bucket. agent_library_skills links a coworker to a skill
-- and records the revision that actually landed on its engine.

create table public.library_skills (
    id uuid primary key default gen_random_uuid(),
    workspace_id bigint not null references public.workspaces(id) on delete cascade,
    -- Copied from SKILL.md's frontmatter, which stays the source of truth.
    name text not null,
    description text not null default '',
    -- SKILL.md's body, so the detail page renders without opening the archive.
    body text not null default '',
    -- Store-only metadata, never written into SKILL.md.
    tags jsonb not null default '[]'::jsonb,
    -- [{ path, bytes, executable }] of the current revision.
    manifest jsonb not null default '[]'::jsonb,
    -- Object path inside the private skill-archives bucket, not a URL.
    archive_path text not null,
    archive_bytes bigint not null default 0,
    revision integer not null default 1,
    -- Set when a delete is asked while engines still carry the skill; the row goes once they don't.
    deleting_at timestamptz,
    created_by uuid references public.users(id) on delete set null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

-- Two skills with one name would both land on a coworker and show twice in its `/` menu.
create unique index library_skills_workspace_name_idx on public.library_skills (workspace_id, lower(name)) where deleting_at is null;
create index library_skills_workspace_idx on public.library_skills (workspace_id);

create table public.agent_library_skills (
    agent_id uuid not null references public.agents(id) on delete cascade,
    skill_id uuid not null references public.library_skills(id) on delete cascade,
    -- The revision that landed on the agent's engine. 0 = linked, not landed yet.
    synced_revision integer not null default 0,
    -- Unlinked while the engine was unreachable: the folder still has to be removed from it.
    removing boolean not null default false,
    -- 'offline' | 'engine-too-old' | the engine's rejection message. Null once a push lands.
    last_error text,
    added_at timestamptz not null default now(),
    primary key (agent_id, skill_id)
);

create index agent_library_skills_skill_idx on public.agent_library_skills (skill_id);

-- A store coworker refers to library skills by id; a hire links them. jsonb like the preset's other
-- lists, written whole by one screen; a hire skips ids that no longer resolve.
alter table public.coworker_presets add column library_skill_ids jsonb not null default '[]'::jsonb;

alter table public.library_skills enable row level security;
alter table public.agent_library_skills enable row level security;

revoke all on table public.library_skills from anon, authenticated;
revoke all on table public.agent_library_skills from anon, authenticated;
grant select on table public.library_skills to authenticated;
grant select on table public.agent_library_skills to authenticated;
grant all on table public.library_skills to service_role;
grant all on table public.agent_library_skills to service_role;

create policy "library_skills_select_workspace_members"
    on public.library_skills
    for select
    to authenticated
    using (workspace_id in (select workspace_members.workspace_id from public.workspace_members where workspace_members.user_id = auth.uid()));

-- "Used by" follows the member's Box scope: a link is visible only on an agent they can see.
create policy "agent_library_skills_select_visible_agents"
    on public.agent_library_skills
    for select
    to authenticated
    using (agent_id in (select public.visible_agent_ids()));
```

No insert, update or delete policies: every write goes through a server action on the service-role client.

- [ ] **Step 3: Apply it and regenerate the types**

```bash
pnpm exec supabase migration up --local
pnpm db:types
git diff --stat packages/db/src/database.types.ts
```

Expected: the migration applies; the types diff adds `library_skills`, `agent_library_skills` and `coworker_presets.library_skill_ids`. `apps/ui/app/api/database.types.ts` re-exports from `@rerun/db`; confirm with `head -5 apps/ui/app/api/database.types.ts`, and regenerate it too if it is a copy rather than a re-export.

- [ ] **Step 4: Check the policies by hand**

This needs at least one workspace in the local database (sign up once in the local app if there is none). If `psql` is not installed, run the same SQL through `docker exec -i supabase_db_rerun psql -U postgres` (the container is named after `project_id = "rerun"` in `supabase/config.toml`).

```bash
DB=postgresql://postgres:postgres@127.0.0.1:54422/postgres
psql $DB -c "\d+ public.agent_library_skills" | grep -i policy -A3
psql $DB -c "insert into public.library_skills (workspace_id, name, archive_path) select id, 'Dup', 'x' from public.workspaces order by id limit 1"
psql $DB -c "insert into public.library_skills (workspace_id, name, archive_path) select id, 'dup', 'y' from public.workspaces order by id limit 1"
psql $DB -c "delete from public.library_skills where lower(name) = 'dup'"
```

Expected: both policies listed; the first insert reports `INSERT 0 1`; the second fails on `library_skills_workspace_name_idx` (same name, different case); the delete removes the one row.

The RLS behaviour for members (read yes, write no, Box scope on links) is verified through the app in Task 20, with a member account and a Box-scoped member, because this repo has no SQL test harness.

- [ ] **Step 5: Commit**

```bash
pnpm --filter rerun ts-check
git add supabase/migrations packages/db/src/database.types.ts apps/ui/app/api/database.types.ts
git commit -m "feat(db): company skill library tables"
```

### Task 5: Reading and packing skill archives in the UI

**Files:**
- Modify: `apps/ui/package.json` (add `tar` and `fflate`)
- Modify: `apps/ui/lib/presets/skill-markdown.ts` (add `skillMarkdownBody`)
- Create: `apps/ui/lib/skills/archive.ts`
- Create: `apps/ui/lib/skills/archive.test.ts`

Everything here runs on the server: it touches the filesystem. It does not import `server-only`, though: the Trigger.dev sync task (Task 9) reaches this file through the services, and the real `server-only` package throws outside Next's `react-server` build. No service a Trigger task imports uses it today.

- [ ] **Step 1: Add the dependencies**

```bash
pnpm --filter rerun add tar@^7.5.22 fflate@^0.8.2
```

Expected: both appear under `dependencies` in `apps/ui/package.json`. `tar` is the version the engine uses.

- [ ] **Step 2: Write the failing tests**


```ts
// apps/ui/lib/skills/archive.test.ts
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { create } from 'tar'
import { describe, expect, it } from 'vitest'
import { zipSync, strToU8 } from 'fflate'

import { packSkill, readSkillArchive, zipToSkillFiles, type SkillFile } from './archive'

const SKILL_MD = '---\nname: "Weekly status"\ndescription: "The house format"\n---\n\nRun scripts/pull.sh.\n'
const text = (path: string, content: string, executable = false): SkillFile => ({ path, bytes: new TextEncoder().encode(content), executable })

// packSkill validates what it packs, so an archive packSkill would refuse is built raw, the way the
// engine's GET /archive builds one.
async function rawArchive(files: Record<string, string>): Promise<Uint8Array> {
    const dir = await mkdtemp(join(tmpdir(), 'raw-skill-'))
    try {
        for (const [path, content] of Object.entries(files)) {
            await mkdir(dirname(join(dir, path)), { recursive: true })
            await writeFile(join(dir, path), content)
        }
        const chunks: Buffer[] = []
        for await (const chunk of create({ gzip: true, cwd: dir, portable: true }, await readdir(dir)) as unknown as AsyncIterable<Buffer>) chunks.push(chunk)
        return new Uint8Array(Buffer.concat(chunks))
    } finally {
        await rm(dir, { recursive: true, force: true })
    }
}

describe('packSkill and readSkillArchive', () => {
    it('round-trips files, binaries and the executable flag', async () => {
        const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff])
        const archive = await packSkill([text('SKILL.md', SKILL_MD), text('scripts/pull.sh', '#!/bin/sh\n', true), { path: 'assets/logo.png', bytes: png, executable: false }])
        const read = await readSkillArchive(archive)

        expect(read.name).toBe('Weekly status')
        expect(read.description).toBe('The house format')
        expect(read.body).toBe('Run scripts/pull.sh.')
        // Sorted by code unit: upper case first, so SKILL.md leads.
        expect(read.manifest).toEqual([
            { path: 'SKILL.md', bytes: SKILL_MD.length, executable: false },
            { path: 'assets/logo.png', bytes: 6, executable: false },
            { path: 'scripts/pull.sh', bytes: 10, executable: true },
        ])
        expect(read.files.find(file => file.path === 'assets/logo.png')?.bytes).toEqual(png)
    })

    it('strips one top folder when asked, which is how an engine export comes in', async () => {
        const nested = await rawArchive({ 'weekly-status/SKILL.md': SKILL_MD, 'weekly-status/notes.md': 'n' })
        const read = await readSkillArchive(nested, { stripTopFolder: true })
        expect(read.manifest.map(entry => entry.path)).toEqual(['SKILL.md', 'notes.md'])
    })

    it('refuses an archive without SKILL.md at its root', async () => {
        const archive = await rawArchive({ 'notes.md': 'n' })
        await expect(readSkillArchive(archive)).rejects.toThrow(/SKILL\.md/)
    })

    it('refuses to pack a folder without SKILL.md at its root', async () => {
        await expect(packSkill([text('notes.md', 'n')])).rejects.toThrow(/SKILL\.md/)
    })

    it('refuses a path that leaves the skill', async () => {
        await expect(packSkill([text('SKILL.md', SKILL_MD), text('../escape.md', 'x')])).rejects.toThrow(/not a path inside the skill/)
    })
})

describe('zipToSkillFiles', () => {
    it('reads a zip whose skill sits in one top folder, and marks shebang files runnable', () => {
        const zip = zipSync({ 'weekly/SKILL.md': strToU8(SKILL_MD), 'weekly/run.sh': strToU8('#!/bin/sh\n'), 'weekly/notes.md': strToU8('n') })
        const files = zipToSkillFiles(zip)
        expect(files.map(file => [file.path, file.executable]).sort()).toEqual([
            ['SKILL.md', false],
            ['notes.md', false],
            ['run.sh', true],
        ])
    })

    it('reads a zip with SKILL.md at its root as it is', () => {
        const zip = zipSync({ 'SKILL.md': strToU8(SKILL_MD) })
        expect(zipToSkillFiles(zip).map(file => file.path)).toEqual(['SKILL.md'])
    })
})
```

- [ ] **Step 3: Run them to see them fail**

Run: `pnpm --filter rerun test lib/skills/archive.test.ts`
Expected: FAIL, `Cannot find module './archive'`.

- [ ] **Step 4: Add `skillMarkdownBody`**

Append to `apps/ui/lib/presets/skill-markdown.ts`:

```ts
export function skillMarkdownBody(content: string): string {
    return content.replace(/^---\s*\n[\s\S]*?\n---\s*\n?/, '').trim()
}
```

- [ ] **Step 5: Write `archive.ts`**

```ts
// apps/ui/lib/skills/archive.ts
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { create, extract } from 'tar'
import { unzipSync } from 'fflate'
import { createSkillArchiveTally, normalizeSkillArchivePath, SKILL_ARCHIVE_ROOT_FILE } from '@rerun/contracts'
import { parseSkillMeta, skillMarkdownBody } from '@/lib/presets/skill-markdown'

import { looksExecutable } from '@/lib/skills/folder-import'

// Uint8Array<ArrayBuffer>, not the default ArrayBufferLike: that is what fetch accepts as a body.
export type SkillFile = { path: string; bytes: Uint8Array<ArrayBuffer>; executable: boolean }
export type SkillManifestEntry = { path: string; bytes: number; executable: boolean }
export type ReadSkillArchive = { files: SkillFile[]; manifest: SkillManifestEntry[]; name: string; description: string; body: string }

// The same rules the engine applies on its side; checked here first so the editor can say what is
// wrong before anything is stored.
export function validateSkillFiles(files: SkillFile[]): void {
    const tally = createSkillArchiveTally()
    for (const file of files) {
        const error = tally.add({ path: file.path, type: 'File', size: file.bytes.byteLength })
        if (error) throw new Error(error)
    }
    const error = tally.finish()
    if (error) throw new Error(error)
}

async function withTempDir<T>(work: (dir: string) => Promise<T>): Promise<T> {
    const dir = await mkdtemp(join(tmpdir(), 'rerun-skill-'))
    try {
        return await work(dir)
    } finally {
        await rm(dir, { recursive: true, force: true })
    }
}

// The canonical layout: entries at the archive root, never under a top folder.
export async function packSkill(files: SkillFile[]): Promise<Uint8Array<ArrayBuffer>> {
    validateSkillFiles(files)
    return withTempDir(async dir => {
        for (const file of files) {
            const target = resolve(dir, file.path)
            await mkdir(dirname(target), { recursive: true })
            await writeFile(target, file.bytes)
            await chmod(target, file.executable ? 0o755 : 0o644)
        }
        const roots = [...new Set(files.map(file => normalizeSkillArchivePath(file.path).split('/')[0]))].sort()
        const chunks: Buffer[] = []
        for await (const chunk of create({ gzip: true, cwd: dir, portable: true }, roots) as unknown as AsyncIterable<Buffer>) chunks.push(chunk)
        return new Uint8Array(Buffer.concat(chunks))
    })
}

async function walk(dir: string, root = dir): Promise<SkillFile[]> {
    const files: SkillFile[] = []
    for (const name of await readdir(dir)) {
        const path = resolve(dir, name)
        const info = await lstat(path)
        if (info.isDirectory()) files.push(...(await walk(path, root)))
        else if (info.isFile()) files.push({ path: relative(root, path).split('\\').join('/'), bytes: new Uint8Array(await readFile(path)), executable: (info.mode & 0o111) !== 0 })
    }
    return files
}

export async function readSkillArchive(archive: Uint8Array, options: { stripTopFolder?: boolean } = {}): Promise<ReadSkillArchive> {
    return withTempDir(async dir => {
        const tarball = join(dir, 'in.tar.gz')
        const out = join(dir, 'out')
        await mkdir(out)
        await writeFile(tarball, archive)

        const tally = createSkillArchiveTally()
        let refusal: string | null = null
        await extract({
            file: tarball,
            cwd: out,
            strip: options.stripTopFolder ? 1 : 0,
            // Never throw from here: node-tar calls the filter from its header parser.
            filter: (path, entry) => {
                if (refusal) return false
                const stripped = options.stripTopFolder ? path.split('/').slice(1).join('/') : path
                if (!stripped) return true
                const error = tally.add({ path: stripped, type: 'type' in entry ? entry.type : 'File', size: entry.size })
                if (error) refusal = error
                return !error
            },
        })
        const error = refusal ?? tally.finish()
        if (error) throw new Error(error)

        // By code unit, not localeCompare: SKILL.md leads the manifest, the way a listing shows it.
        const files = (await walk(out)).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
        const skillMd = new TextDecoder().decode(files.find(file => file.path === SKILL_ARCHIVE_ROOT_FILE)?.bytes)
        const meta = parseSkillMeta(skillMd, '')
        if (!meta.name.trim()) throw new Error('SKILL.md needs a name in its frontmatter')
        return {
            files,
            manifest: files.map(file => ({ path: file.path, bytes: file.bytes.byteLength, executable: file.executable })),
            name: meta.name.trim(),
            description: meta.description,
            body: skillMarkdownBody(skillMd),
        }
    })
}

// A zip from someone's laptop usually wraps the skill in one folder named after it.
export function zipToSkillFiles(zip: Uint8Array): SkillFile[] {
    const entries = Object.entries(unzipSync(zip)).filter(([path]) => !path.endsWith('/') && !path.split('/').some(part => part === '__MACOSX' || part === '.DS_Store'))
    const tops = new Set(entries.map(([path]) => path.split('/')[0]))
    const single = tops.size === 1 ? [...tops][0] : null
    const strip = single && entries.some(([path]) => path === `${single}/${SKILL_ARCHIVE_ROOT_FILE}`) ? `${single}/` : ''
    return entries.map(([path, bytes]) => ({ path: path.slice(strip.length), bytes: new Uint8Array(bytes), executable: looksExecutable(bytes) }))
}
```

- [ ] **Step 6: Run the tests**

Run: `pnpm --filter rerun test lib/skills/archive.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
pnpm --filter rerun ts-check
git add apps/ui/package.json pnpm-lock.yaml apps/ui/lib/skills/archive.ts apps/ui/lib/skills/archive.test.ts apps/ui/lib/presets/skill-markdown.ts
git commit -m "feat(skills): pack and read skill archives in the UI"
```

### Task 6: Engine client, storage and folder upload pieces

**Files:**
- Modify: `apps/ui/lib/engine/client.ts`
- Modify: `apps/ui/lib/storage/private.ts`
- Modify: `apps/ui/lib/skills/folder-import.ts`, `apps/ui/lib/skills/folder-import.test.ts`

- [ ] **Step 1: Add the engine calls**

In `apps/ui/lib/engine/client.ts`, add `ENGINE_CAPABILITY_SKILL_ARCHIVE_PUT` to the contracts import, then next to `supportsSkillImportCreate`:

```ts
export async function supportsSkillArchivePut(conn: EngineConnection): Promise<boolean> {
    return (await engineCapabilities(conn)).has(ENGINE_CAPABILITY_SKILL_ARCHIVE_PUT)
}
```

And next to `fetchSkillArchive`:

```ts
// Swaps the whole library skill folder on the engine in one rename. A rejected archive leaves the
// previous folder exactly as it was, so a failed push never leaves half a skill.
export async function putSkillArchive(conn: EngineConnection, agentId: string, slug: string, archive: Uint8Array<ArrayBuffer>): Promise<void> {
    const res = await fetchEngine(`${conn.baseUrl}/agents/${encodeURIComponent(agentId)}/skills/${encodeURIComponent(slug)}/archive`, {
        method: 'PUT',
        headers: { ...buildHeaders(conn), 'Content-Type': 'application/gzip' },
        body: new Blob([archive]),
        // fetchEngine sets no timeout of its own; a 50 MB push gets the archive budget.
        signal: AbortSignal.timeout(ARCHIVE_TIMEOUT_MS),
    })
    if (!res.ok) throw new EngineRequestError(parseEngineError(await res.text()) ?? `Failed to push skill ${slug}: ${res.status}`, res.status)
}
```

`buildHeaders` sets `Content-Type: application/json`; the spread order above overrides it, which is intended. `ARCHIVE_TIMEOUT_MS` (5 minutes, `client.ts:150`) and `EngineRequestError` (`client.ts:160`) already exist in this file.

- [ ] **Step 2: Let a private upload refuse to overwrite**

In `apps/ui/lib/storage/private.ts`, change `uploadPrivateFile`:

```ts
export async function uploadPrivateFile(supabase: SupabaseClient<Database>, bucket: string, path: string, body: Blob | ArrayBuffer | Uint8Array, contentType: string, options: { upsert?: boolean } = {}): Promise<string> {
    await supabase.storage.createBucket(bucket, { public: false }).catch(() => {})

    const { error } = await supabase.storage.from(bucket).upload(path, body, { contentType, upsert: options.upsert ?? true })
    if (error) throw new Error(error.message)

    return path
}
```

Existing callers keep `upsert: true` by default.

- [ ] **Step 3: Write the failing folder test**

Add `readSkillFolderFiles` to the test file's import from `./folder-import`, then append, using the file's own `fakeFile(path, content)` helper:

```ts
describe('readSkillFolderFiles', () => {
    it('keeps every file of the folder, binaries included, relative to the skill root', async () => {
        const files = [
            fakeFile('weekly/SKILL.md', '---\nname: Weekly\n---\nbody'),
            fakeFile('weekly/run.sh', '#!/bin/sh\n'),
            new File([new Uint8Array([0x89, 0x50])], 'logo.png'),
        ]
        Object.defineProperty(files[2], 'webkitRelativePath', { value: 'weekly/assets/logo.png' })
        const read = await readSkillFolderFiles(files)
        expect(read.map(file => [file.path, file.executable]).sort()).toEqual([
            ['SKILL.md', false],
            ['assets/logo.png', false],
            ['run.sh', true],
        ])
    })
})
```

- [ ] **Step 4: Run it to see it fail**

Run: `pnpm --filter rerun test lib/skills/folder-import.test.ts`
Expected: FAIL, `readSkillFolderFiles` is not a function (vitest reads the missing export as undefined).

- [ ] **Step 5: Add `readSkillFolderFiles` and `looksExecutable`**

The existing `readSkillFolders` keeps its text-only behaviour: other callers (presets, clients) store skills as text. First extract the first three lines of `readSkillFolders` (the `Array.from(fileList).map(...).filter(...)` that builds `entries`) into a function and call it from `readSkillFolders`:

```ts
function toEntries(fileList: FileList | File[]): Entry[] {
    return Array.from(fileList)
        .map(file => ({ file, path: file.webkitRelativePath || file.name }))
        .filter(entry => entry.path && !entry.path.split('/').some(part => IGNORED_NAMES.has(part)))
}
```

Then add the sibling the library upload uses, and the shebang rule `archive.ts` imports:

```ts
// A browser cannot read a file's mode, so a file starting with a shebang is taken as runnable. The
// editor lets an admin change it either way.
export function looksExecutable(bytes: Uint8Array): boolean {
    return bytes[0] === 0x23 && bytes[1] === 0x21
}

export type SkillFolderFile = { path: string; bytes: Uint8Array<ArrayBuffer>; executable: boolean }

// The library stores a skill as a whole folder, binaries included. One skill per upload: the first
// SKILL.md root found, as the picker offers one folder at a time.
export async function readSkillFolderFiles(fileList: FileList | File[]): Promise<SkillFolderFile[]> {
    const entries = toEntries(fileList)
    const [root] = skillRoots(entries)
    if (root === undefined) throw new Error('No SKILL.md found in this folder')
    const prefix = root ? `${root}/` : ''
    return Promise.all(
        entries
            .filter(entry => entry.path.startsWith(prefix))
            .map(async entry => {
                const bytes = new Uint8Array(await entry.file.arrayBuffer())
                return { path: entry.path.slice(prefix.length), bytes, executable: looksExecutable(bytes) }
            })
    )
}
```

`readSkillFolderFiles` is what the Upload source of the library editor calls (Task 15).

- [ ] **Step 6: Run the tests and commit**

```bash
pnpm --filter rerun test lib/skills/folder-import.test.ts
pnpm --filter rerun ts-check
git add apps/ui/lib/engine/client.ts apps/ui/lib/storage/private.ts apps/ui/lib/skills/folder-import.ts apps/ui/lib/skills/folder-import.test.ts
git commit -m "feat(skills): push a skill archive to an engine, keep binaries from a folder upload"
```

Expected: PASS, typecheck clean.


---

## Chunk 3: Services

No new file in this chunk (nor `lib/skills/archive.ts`) imports `server-only` directly. The Trigger.dev task of Task 9 loads the sync service, the library service and the archive helpers, and the real `server-only` package throws outside Next's `react-server` build; Vitest aliases it to a stub, so tests would not show a mistake here. The sync service does reach `server-only` indirectly, through `space.service` → `workspace-engine.service` → `@rerun/cloud/engines` (`cloud-oss/engines.ts` in the open-source build), which is the same path the running `sync-agent-activation` task already takes: this task adds no import that existing tasks do not already load.

The library service takes the caller's `SupabaseClient<Database>`; `ctx.supabase` from `requireWorkspaceContext()` is the service-role client. The sync entry points build their own service-role client, because the Trigger task calls them with no request context.

### Task 7: Reading the library and publishing a revision

**Files:**
- Modify: `apps/ui/lib/storage/private.ts` (`listPrivateFilesDeep`)
- Modify: `apps/ui/lib/skills/archive.ts` (`EditableSkillFile`, `toEditableFiles`)
- Create: `apps/ui/app/api/_services/library-skill.service.ts`
- Create: `apps/ui/app/api/_services/library-skill.service.test.ts`

- [ ] **Step 1: Two small helpers first**

Append to `apps/ui/lib/storage/private.ts`:

```ts
// Storage lists one level at a time and shows a sub-folder as an entry with a null id: this walks
// down so a prefix can be emptied for real.
export async function listPrivateFilesDeep(supabase: SupabaseClient<Database>, bucket: string, prefix: string): Promise<string[]> {
    const { data, error } = await supabase.storage.from(bucket).list(prefix, { limit: 1000 })
    if (error) throw new Error(error.message)
    const paths: string[] = []
    for (const entry of data ?? []) {
        const path = `${prefix}/${entry.name}`
        if (entry.id === null) paths.push(...(await listPrivateFilesDeep(supabase, bucket, path)))
        else paths.push(path)
    }
    return paths
}
```

Append to `apps/ui/lib/skills/archive.ts`. The editor, a coworker's skill and an uploaded `.zip` all reach the browser in this one shape; a binary travels as base64 so nothing is written to storage on a read:

```ts
export type EditableSkillFile = { path: string; executable: boolean; text: string | null; base64: string | null; bytes: number }

const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true })

export function toEditableFiles(files: SkillFile[]): EditableSkillFile[] {
    return files.map(file => {
        let text: string | null = null
        try {
            text = STRICT_UTF8.decode(file.bytes)
        } catch {}
        return { path: file.path, executable: file.executable, text, base64: text === null ? Buffer.from(file.bytes).toString('base64') : null, bytes: file.bytes.byteLength }
    })
}
```

Add to `apps/ui/lib/skills/archive.test.ts`:

```ts
describe('toEditableFiles', () => {
    it('keeps text as text and carries a binary as base64', () => {
        const [md, png] = toEditableFiles([text('SKILL.md', SKILL_MD), { path: 'logo.png', bytes: new Uint8Array([0xff, 0xfe, 0x00]), executable: false }])
        expect(md).toEqual({ path: 'SKILL.md', executable: false, text: SKILL_MD, base64: null, bytes: SKILL_MD.length })
        expect(png).toEqual({ path: 'logo.png', executable: false, text: null, base64: '//4A', bytes: 3 })
    })
})
```

Run: `pnpm --filter rerun test lib/skills/archive.test.ts` → PASS (add `toEditableFiles` to the test's import first).

- [ ] **Step 2: Write the failing service tests**

```ts
// apps/ui/app/api/_services/library-skill.service.test.ts
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeSupabase, type FakeSupabase } from '@/test/supabase-fake'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/app/api/database.types'

const storage = vi.hoisted(() => ({
    uploadPrivateFile: vi.fn(async (_supabase: unknown, _bucket: string, path: string, _body: unknown, _type: string, _options?: { upsert?: boolean }) => path),
    removePrivateFiles: vi.fn(async (_supabase: unknown, _bucket: string, _paths: string[]) => {}),
}))
vi.mock('@/lib/storage/private', () => ({ uploadPrivateFile: storage.uploadPrivateFile, removePrivateFiles: storage.removePrivateFiles, downloadPrivateFile: vi.fn() }))

import { publishLibrarySkillRevision } from './library-skill.service'

const encode = (value: string) => new TextEncoder().encode(value)
const SKILL_MD = '---\nname: "Weekly status"\ndescription: "The house format"\n---\n\nbody\n'
const files = [{ path: 'SKILL.md', bytes: encode(SKILL_MD), executable: false }]
const asClient = (db: FakeSupabase) => db.client as unknown as SupabaseClient<Database>
const hasWrite = (calls: readonly { method: string }[], method: string) => calls.some(call => call.method === method)

describe('publishLibrarySkillRevision', () => {
    beforeEach(() => vi.clearAllMocks())

    it('creates a skill at revision 1 with its manifest and body, without overwriting any object', async () => {
        const db = fakeSupabase((table, calls) => (table === 'library_skills' && hasWrite(calls, 'insert') ? { data: { id: 'new-id' } } : undefined))
        const result = await publishLibrarySkillRevision(asClient(db), { workspaceId: 7, userId: 'u1', skillId: null, currentRevision: 0, files, tags: ['Ops'] })

        expect(result).toEqual({ ok: true, skillId: 'new-id', revision: 1 })
        const [insert] = db.writes('library_skills')
        expect(insert.payload).toMatchObject({ workspace_id: 7, name: 'Weekly status', description: 'The house format', body: 'body', revision: 1, tags: ['Ops'] })
        expect(storage.uploadPrivateFile.mock.calls[0][5]).toEqual({ upsert: false })
    })

    it('refuses a stale revision and deletes only its own upload', async () => {
        const db = fakeSupabase((table, calls) => (table === 'library_skills' && hasWrite(calls, 'update') ? { data: [] } : undefined))
        const result = await publishLibrarySkillRevision(asClient(db), { workspaceId: 7, userId: 'u1', skillId: 'skill-1', currentRevision: 4, files, tags: [] })

        expect(result).toEqual({ ok: false, error: 'Someone saved this skill meanwhile. Reload to see their version.' })
        const uploaded = storage.uploadPrivateFile.mock.calls[0][2]
        expect(uploaded).toMatch(/^7\/skill-1\/r5-[0-9a-f-]{36}\.tar\.gz$/)
        expect(storage.removePrivateFiles).toHaveBeenCalledWith(expect.anything(), 'skill-archives', [uploaded])
    })

    it('updates only where the revision is still the one the editor opened', async () => {
        const db = fakeSupabase((table, calls) => (table === 'library_skills' && hasWrite(calls, 'update') ? { data: [{ id: 'skill-1' }] } : undefined))
        await publishLibrarySkillRevision(asClient(db), { workspaceId: 7, userId: 'u1', skillId: 'skill-1', currentRevision: 4, files, tags: [] })

        const [update] = db.writes('library_skills')
        expect(update.payload).toMatchObject({ revision: 5 })
        expect(update.filters).toEqual(expect.arrayContaining([expect.objectContaining({ method: 'eq', args: ['revision', 4] })]))
    })

    it('turns the unique-name index into a sentence and cleans its upload', async () => {
        const db = fakeSupabase(table => (table === 'library_skills' ? { error: { message: 'duplicate key value violates unique constraint "library_skills_workspace_name_idx"' } } : undefined))
        const result = await publishLibrarySkillRevision(asClient(db), { workspaceId: 7, userId: 'u1', skillId: null, currentRevision: 0, files, tags: [] })

        expect(result).toEqual({ ok: false, error: 'A skill with this name already exists.' })
        expect(storage.removePrivateFiles).toHaveBeenCalled()
    })

    it('refuses an invalid folder before uploading anything', async () => {
        const db = fakeSupabase()
        const result = await publishLibrarySkillRevision(asClient(db), { workspaceId: 7, userId: 'u1', skillId: null, currentRevision: 0, files: [{ path: 'notes.md', bytes: encode('n'), executable: false }], tags: [] })

        expect(result.ok).toBe(false)
        expect(storage.uploadPrivateFile).not.toHaveBeenCalled()
    })
})
```

`db.writes(table)` returns `{ method, payload, filters }` per write chain (`apps/ui/test/supabase-fake.ts`); `filters` holds the builder calls after the write method, each `{ table, method, args }`.

- [ ] **Step 3: Run them to see them fail**

Run: `pnpm --filter rerun test app/api/_services/library-skill.service.test.ts`
Expected: FAIL, `Cannot find module './library-skill.service'`.

- [ ] **Step 4: Write the service**

```ts
// apps/ui/app/api/_services/library-skill.service.ts
import { z } from 'zod'
import type { Database } from '@/app/api/database.types'
import type { SupabaseClient } from '@supabase/supabase-js'
import { librarySkillSlug } from '@rerun/contracts'
import { randomUuid } from '@/lib/random-uuid'
import { packSkill, readSkillArchive, toEditableFiles, type EditableSkillFile, type SkillFile, type SkillManifestEntry } from '@/lib/skills/archive'
import { downloadPrivateFile, removePrivateFiles, uploadPrivateFile } from '@/lib/storage/private'
import { selectMany, selectMaybeSingle } from '@/supabase/supabase-helpers'

// The company skill library: folders admins publish once and every linked coworker receives. The
// row is what the store shows; the folder is a .tar.gz per revision in a private bucket.

export const LIBRARY_SKILL_BUCKET = 'skill-archives'

type LibrarySkillInsert = Database['public']['Tables']['library_skills']['Insert']
type LibrarySkillUpdate = Database['public']['Tables']['library_skills']['Update']
type AgentLibrarySkillInsert = Database['public']['Tables']['agent_library_skills']['Insert']
type AgentLibrarySkillUpdate = Database['public']['Tables']['agent_library_skills']['Update']

const LIBRARY_SKILL_COLUMNS = ['id', 'name', 'description', 'body', 'tags', 'manifest', 'revision', 'archive_bytes', 'updated_at'] as const
type LibrarySkillRow = Pick<Database['public']['Tables']['library_skills']['Row'], (typeof LIBRARY_SKILL_COLUMNS)[number]>

const manifestFromRow = z.array(z.object({ path: z.string(), bytes: z.number(), executable: z.boolean() })).catch([])
const tagsFromRow = z.array(z.string()).catch([])

export type LibrarySkillView = {
    id: string
    name: string
    description: string
    body: string
    tags: string[]
    manifest: SkillManifestEntry[]
    revision: number
    archiveBytes: number
    updatedAt: string
}

function librarySkillView(row: LibrarySkillRow): LibrarySkillView {
    return {
        id: row.id,
        name: row.name,
        description: row.description,
        body: row.body,
        tags: tagsFromRow.parse(row.tags),
        manifest: manifestFromRow.parse(row.manifest),
        revision: row.revision,
        archiveBytes: row.archive_bytes,
        updatedAt: row.updated_at,
    }
}

export async function listLibrarySkills(supabase: SupabaseClient<Database>, workspaceId: number): Promise<LibrarySkillView[]> {
    const { data } = await selectMany(supabase, 'library_skills', LIBRARY_SKILL_COLUMNS, { workspace_id: workspaceId, deleting_at: { isNull: true } }, { column: 'name', ascending: true })
    return (data ?? []).map(librarySkillView)
}

export async function getLibrarySkill(supabase: SupabaseClient<Database>, workspaceId: number, skillId: string): Promise<LibrarySkillView | null> {
    const { data } = await selectMaybeSingle(supabase, 'library_skills', LIBRARY_SKILL_COLUMNS, { id: skillId, workspace_id: workspaceId, deleting_at: { isNull: true } })
    return data ? librarySkillView(data) : null
}

export type LinkState = 'synced' | 'behind' | 'offline' | 'engine-too-old' | 'failed' | 'removing'

export type LibrarySkillLinkView = { skillId: string; agentId: string; agentName: string; spaceId: string; syncedRevision: number; state: LinkState; error: string | null }

export function linkState(link: { synced_revision: number; removing: boolean; last_error: string | null }, revision: number): LinkState {
    if (link.removing) return 'removing'
    if (link.last_error === 'offline') return 'offline'
    if (link.last_error === 'engine-too-old') return 'engine-too-old'
    if (link.last_error) return 'failed'
    return link.synced_revision >= revision ? 'synced' : 'behind'
}

// Pass the member's own client (`createClient` from `@/supabase/server`), not the service role: RLS
// (visible_agent_ids) keeps the links to the coworkers that member can see, and every count the
// store shows is computed from these same rows, so "N to sync" never counts a coworker they can't see.
export async function listLibrarySkillLinks(memberClient: SupabaseClient<Database>, skills: { id: string; revision: number }[]): Promise<LibrarySkillLinkView[]> {
    if (skills.length === 0) return []
    const revisionOf = new Map(skills.map(skill => [skill.id, skill.revision]))
    const { data: links } = await selectMany(memberClient, 'agent_library_skills', ['skill_id', 'agent_id', 'synced_revision', 'removing', 'last_error'] as const, { skill_id: skills.map(skill => skill.id) })
    if (!links?.length) return []
    const { data: agents } = await selectMany(memberClient, 'agents', ['id', 'name', 'space_id'] as const, { id: [...new Set(links.map(link => link.agent_id))] })
    const byId = new Map((agents ?? []).map(agent => [agent.id, agent]))
    return links.flatMap(link => {
        const agent = byId.get(link.agent_id)
        if (!agent) return []
        return [{ skillId: link.skill_id, agentId: agent.id, agentName: agent.name, spaceId: agent.space_id, syncedRevision: link.synced_revision, state: linkState(link, revisionOf.get(link.skill_id) ?? 0), error: link.last_error }]
    })
}

export type PublishResult = { ok: true; skillId: string; revision: number } | { ok: false; error: string }

const STALE_REVISION = 'Someone saved this skill meanwhile. Reload to see their version.'
const NAME_TAKEN = 'A skill with this name already exists.'

function nameTaken(message: string | undefined): boolean {
    return Boolean(message?.includes('library_skills_workspace_name_idx'))
}

// `currentRevision` is the revision the editor opened, sent by the browser: re-reading it here
// would let a second admin's save silently replace the first one's.
export async function publishLibrarySkillRevision(
    supabase: SupabaseClient<Database>,
    params: { workspaceId: number; userId: string; skillId: string | null; currentRevision: number; files: SkillFile[]; tags: string[] }
): Promise<PublishResult> {
    let archive: Uint8Array<ArrayBuffer>
    let read: Awaited<ReturnType<typeof readSkillArchive>>
    try {
        archive = await packSkill(params.files)
        read = await readSkillArchive(archive)
    } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'This skill folder is not valid' }
    }

    const skillId = params.skillId ?? randomUuid()
    const revision = params.skillId ? params.currentRevision + 1 : 1
    // Unique per attempt: two saves racing on one revision never write, or delete, each other's object.
    const path = `${params.workspaceId}/${skillId}/r${revision}-${randomUuid()}.tar.gz`
    await uploadPrivateFile(supabase, LIBRARY_SKILL_BUCKET, path, archive, 'application/gzip', { upsert: false })
    const discardUpload = () => removePrivateFiles(supabase, LIBRARY_SKILL_BUCKET, [path]).catch(() => {})

    const fields: LibrarySkillUpdate = {
        name: read.name,
        description: read.description,
        body: read.body,
        tags: params.tags,
        manifest: read.manifest,
        archive_path: path,
        archive_bytes: archive.byteLength,
        revision,
        updated_at: new Date().toISOString(),
    }

    if (!params.skillId) {
        const { data, error } = await supabase
            .from('library_skills')
            .insert<LibrarySkillInsert>({ id: skillId, workspace_id: params.workspaceId, created_by: params.userId, name: read.name, archive_path: path, ...fields })
            .select('id')
            .single<{ id: string }>()
        if (error || !data) {
            await discardUpload()
            return { ok: false, error: nameTaken(error?.message) ? NAME_TAKEN : (error?.message ?? 'Could not publish the skill') }
        }
        return { ok: true, skillId: data.id, revision }
    }

    const { data, error } = await supabase
        .from('library_skills')
        .update<LibrarySkillUpdate>(fields)
        .eq('id', params.skillId)
        .eq('workspace_id', params.workspaceId)
        .eq('revision', params.currentRevision)
        .is('deleting_at', null)
        .select('id')
    if (error) {
        await discardUpload()
        return { ok: false, error: nameTaken(error.message) ? NAME_TAKEN : error.message }
    }
    if (!data?.length) {
        await discardUpload()
        return { ok: false, error: STALE_REVISION }
    }
    return { ok: true, skillId: params.skillId, revision }
}

// What the editor opens: the files of the current revision, read on the server from the private
// bucket and handed over whole (binaries as base64), so a read never writes to storage.
export async function openLibrarySkillFiles(supabase: SupabaseClient<Database>, workspaceId: number, skillId: string): Promise<{ revision: number; tags: string[]; files: EditableSkillFile[] } | null> {
    const { data: row } = await selectMaybeSingle(supabase, 'library_skills', ['archive_path', 'revision', 'tags'] as const, { id: skillId, workspace_id: workspaceId, deleting_at: { isNull: true } })
    if (!row) return null
    const read = await readSkillArchive(await downloadLibrarySkillArchive(supabase, row.archive_path))
    return { revision: row.revision, tags: tagsFromRow.parse(row.tags), files: toEditableFiles(read.files) }
}

export async function downloadLibrarySkillArchive(supabase: SupabaseClient<Database>, archivePath: string): Promise<Uint8Array<ArrayBuffer>> {
    return new Uint8Array(await (await downloadPrivateFile(supabase, LIBRARY_SKILL_BUCKET, archivePath)).arrayBuffer())
}

// Linking never pushes by itself: the caller runs the sync, so the same code path lands every skill.
// A link being removed is revived instead of duplicated.
export async function linkLibrarySkills(supabase: SupabaseClient<Database>, links: { agentId: string; skillId: string }[]): Promise<void> {
    if (links.length === 0) return
    const { error } = await supabase
        .from('agent_library_skills')
        .upsert<AgentLibrarySkillInsert>(links.map(link => ({ agent_id: link.agentId, skill_id: link.skillId, removing: false })), { onConflict: 'agent_id,skill_id' })
    if (error) throw new Error(error.message)
}

// The engine copies the agent folder, library folders included, without going through an archive.
// The copy gets the source's links at revision 0, so the next sync re-pushes the current revision
// over the folders that came across.
export async function copyLibraryLinks(supabase: SupabaseClient<Database>, fromAgentId: string, toAgentId: string): Promise<void> {
    const { data } = await selectMany(supabase, 'agent_library_skills', ['skill_id'] as const, { agent_id: fromAgentId, removing: false })
    if (!data?.length) return
    const { error } = await supabase
        .from('agent_library_skills')
        .upsert<AgentLibrarySkillInsert>(data.map(row => ({ agent_id: toAgentId, skill_id: row.skill_id, synced_revision: 0, removing: false })), { onConflict: 'agent_id,skill_id' })
    if (error) throw new Error(error.message)
}

// Marked, not deleted: the folder still has to leave the engine, which the sync does row by row.
export async function markLibrarySkillUnlinked(supabase: SupabaseClient<Database>, agentId: string, skillId: string): Promise<void> {
    const { error } = await supabase.from('agent_library_skills').update<AgentLibrarySkillUpdate>({ removing: true }).eq('agent_id', agentId).eq('skill_id', skillId)
    if (error) throw new Error(error.message)
}

export async function markLibrarySkillDeleting(supabase: SupabaseClient<Database>, workspaceId: number, skillId: string): Promise<void> {
    const { error } = await supabase.from('library_skills').update<LibrarySkillUpdate>({ deleting_at: new Date().toISOString() }).eq('id', skillId).eq('workspace_id', workspaceId)
    if (error) throw new Error(error.message)
    const { error: linkError } = await supabase.from('agent_library_skills').update<AgentLibrarySkillUpdate>({ removing: true }).eq('skill_id', skillId)
    if (linkError) throw new Error(linkError.message)
}

// Only live skills of the caller's workspace: an id from a preset can point at a deleted skill or,
// through a hand-edited row, at another workspace's.
export async function liveLibrarySkillIds(supabase: SupabaseClient<Database>, workspaceId: number, ids: string[]): Promise<string[]> {
    if (ids.length === 0) return []
    const { data } = await selectMany(supabase, 'library_skills', ['id'] as const, { id: ids, workspace_id: workspaceId, deleting_at: { isNull: true } })
    return (data ?? []).map(row => row.id)
}

export async function libraryLinksOfAgent(supabase: SupabaseClient<Database>, agentId: string): Promise<{ skillId: string; slug: string }[]> {
    const { data } = await selectMany(supabase, 'agent_library_skills', ['skill_id'] as const, { agent_id: agentId, removing: false })
    return (data ?? []).map(row => ({ skillId: row.skill_id, slug: librarySkillSlug(row.skill_id) }))
}

export async function libraryNamesOf(supabase: SupabaseClient<Database>, workspaceId: number, skillIds: string[]): Promise<Map<string, string>> {
    if (skillIds.length === 0) return new Map()
    const { data } = await selectMany(supabase, 'library_skills', ['id', 'name'] as const, { id: skillIds, workspace_id: workspaceId })
    return new Map((data ?? []).map(row => [row.id, row.name]))
}

```


Typed-helper facts this relies on (checked in `packages/db/src/helpers.ts`): an array value is `IN`, `{ isNull: true }` and `{ lt: n }` are supported, `{}` is an accepted filter, and `selectMany`'s arguments are `(client, table, columns, filters, orderBy?, limit?, offset?)`.

- [ ] **Step 5: Run the tests**

Run: `pnpm --filter rerun test app/api/_services/library-skill.service.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
pnpm --filter rerun ts-check
git add apps/ui/lib/storage/private.ts apps/ui/lib/skills/archive.ts apps/ui/lib/skills/archive.test.ts apps/ui/app/api/_services/library-skill.service.ts apps/ui/app/api/_services/library-skill.service.test.ts
git commit -m "feat(skill-library): read the library, publish a revision, link and unlink"
```

### Task 8: Syncing library skills to engines

**Files:**
- Create: `apps/ui/app/api/_services/library-skill-sync.service.ts`
- Create: `apps/ui/app/api/_services/library-skill-sync.service.test.ts`

One function handles one link row; three entry points pick the rows: one skill, one agent, everything pending (the scheduled task). They never throw: a coworker whose engine is down keeps what it has and stays behind.

- [ ] **Step 1: Write the failing tests**

```ts
// apps/ui/app/api/_services/library-skill-sync.service.test.ts
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeSupabase, type FakeSupabase } from '@/test/supabase-fake'

const mocks = vi.hoisted(() => {
    class EngineRequestError extends Error {
        constructor(message: string, readonly status: number) {
            super(message)
        }
    }
    return {
        EngineRequestError,
        putSkillArchive: vi.fn(async () => {}),
        deleteSkill: vi.fn(async () => {}),
        supportsSkillArchivePut: vi.fn(async () => true),
        getSpaceConnection: vi.fn(async () => ({ baseUrl: 'https://engine.test', apiKey: 'k' })),
        downloadLibrarySkillArchive: vi.fn(async () => new Uint8Array([1])),
        listPrivateFilesDeep: vi.fn(async () => ['7/s/r5-x.tar.gz']),
        removePrivateFiles: vi.fn(async () => {}),
        createServiceRoleClient: vi.fn(),
    }
})
vi.mock('@/lib/engine/client', () => ({ EngineRequestError: mocks.EngineRequestError, putSkillArchive: mocks.putSkillArchive, deleteSkill: mocks.deleteSkill, supportsSkillArchivePut: mocks.supportsSkillArchivePut }))
vi.mock('@/app/api/_services/space.service', () => ({ getSpaceConnection: mocks.getSpaceConnection }))
vi.mock('@/lib/storage/private', () => ({ listPrivateFilesDeep: mocks.listPrivateFilesDeep, removePrivateFiles: mocks.removePrivateFiles }))
vi.mock('@/supabase/serviceRole', () => ({ createServiceRoleClient: mocks.createServiceRoleClient }))
vi.mock('./library-skill.service', () => ({ LIBRARY_SKILL_BUCKET: 'skill-archives', downloadLibrarySkillArchive: mocks.downloadLibrarySkillArchive }))

import { syncLibrarySkill } from './library-skill-sync.service'

const SKILL = { id: '0b9c3c4e-7f2a-4e51-9a57-6c1d2f0e8a11', workspace_id: 7, name: 'Weekly status', revision: 5, archive_path: 'p', deleting_at: null as string | null }
const SLUG = `lib-${SKILL.id}`

type Link = { agent_id: string; skill_id: string; synced_revision: number; removing: boolean; last_error: string | null }

const WRITES = new Set(['insert', 'update', 'upsert', 'delete'])

// The fake resolves a chain by its table and its calls: a `maybeSingle` on agent_library_skills is
// the re-read after a push, a list read is everything else.
function setup(links: Link[], options: { reread?: (agentId: string) => Link | null; skill?: typeof SKILL; remaining?: Link[] } = {}) {
    const db: FakeSupabase = fakeSupabase((table, calls) => {
        if (calls.some(call => WRITES.has(call.method))) return { data: [], error: null }
        if (table === 'library_skills') return { data: options.skill ?? SKILL }
        if (table === 'agents') return { data: links.map(link => ({ id: link.agent_id, name: link.agent_id.toUpperCase(), space_id: 's1', engine_agent_id: `engine-${link.agent_id}` })) }
        if (table === 'agent_library_skills') {
            if (calls.some(call => call.method === 'maybeSingle')) {
                const agentId = calls.find(call => call.method === 'eq' && call.args[0] === 'agent_id')?.args[1] as string
                return { data: options.reread ? options.reread(agentId) : (links.find(link => link.agent_id === agentId) ?? null) }
            }
            return { data: options.remaining ?? links }
        }
        return undefined
    })
    mocks.createServiceRoleClient.mockReturnValue(db.client)
    return db
}

const link = (agentId: string, overrides: Partial<Link> = {}): Link => ({ agent_id: agentId, skill_id: SKILL.id, synced_revision: 4, removing: false, last_error: null, ...overrides })
const linkWrites = (db: FakeSupabase) => db.writes('agent_library_skills')

describe('syncLibrarySkill', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.supportsSkillArchivePut.mockResolvedValue(true)
    })

    it('pushes only the coworkers behind the revision and records what landed', async () => {
        const db = setup([link('a'), link('b', { synced_revision: 5 })])
        const result = await syncLibrarySkill(SKILL.id)

        expect(mocks.putSkillArchive).toHaveBeenCalledTimes(1)
        expect(mocks.putSkillArchive).toHaveBeenCalledWith(expect.anything(), 'engine-a', SLUG, expect.any(Uint8Array))
        expect(result).toMatchObject({ synced: 1, pending: 0 })
        const marked = linkWrites(db).find(write => write.method === 'update')
        expect(marked?.payload).toEqual({ synced_revision: 5, last_error: null })
        expect(marked?.filters).toEqual(expect.arrayContaining([expect.objectContaining({ args: ['removing', false] })]))
    })

    it('re-pushes every coworker with force', async () => {
        setup([link('a', { synced_revision: 5 }), link('b', { synced_revision: 5 })])
        await syncLibrarySkill(SKILL.id, { force: true })
        expect(mocks.putSkillArchive).toHaveBeenCalledTimes(2)
    })

    it('skips an engine too old to take an archive, with one warning for it', async () => {
        mocks.supportsSkillArchivePut.mockResolvedValue(false)
        const db = setup([link('a'), link('b')])
        const result = await syncLibrarySkill(SKILL.id)

        expect(mocks.putSkillArchive).not.toHaveBeenCalled()
        expect(result.warnings).toHaveLength(1)
        expect(linkWrites(db).map(write => write.payload)).toEqual([{ last_error: 'engine-too-old' }, { last_error: 'engine-too-old' }])
    })

    it('keeps an offline coworker behind', async () => {
        mocks.getSpaceConnection.mockRejectedValueOnce(new Error('down'))
        const db = setup([link('a')])
        const result = await syncLibrarySkill(SKILL.id)

        expect(result).toMatchObject({ synced: 0, pending: 1 })
        expect(linkWrites(db).map(write => write.payload)).toEqual([{ last_error: 'offline' }])
    })

    it('removes a link being removed from the engine, then deletes the row', async () => {
        const db = setup([link('a', { removing: true })])
        await syncLibrarySkill(SKILL.id)

        expect(mocks.deleteSkill).toHaveBeenCalledWith(expect.anything(), 'engine-a', SLUG)
        expect(linkWrites(db).some(write => write.method === 'delete')).toBe(true)
    })

    it('counts a folder the engine answers 404 for as removed', async () => {
        mocks.deleteSkill.mockRejectedValueOnce(new mocks.EngineRequestError('gone', 404))
        const db = setup([link('a', { removing: true })])
        await syncLibrarySkill(SKILL.id)
        expect(linkWrites(db).some(write => write.method === 'delete')).toBe(true)
    })

    it('keeps the row when the engine fails the removal for another reason', async () => {
        mocks.deleteSkill.mockRejectedValueOnce(new mocks.EngineRequestError('failed: 500 /agents/x/skills/lib-404', 500))
        const db = setup([link('a', { removing: true })])
        await syncLibrarySkill(SKILL.id)
        expect(linkWrites(db).some(write => write.method === 'delete')).toBe(false)
    })

    it('takes the folder back off when the link was removed while the push was in flight', async () => {
        setup([link('a')], { reread: () => null })
        await syncLibrarySkill(SKILL.id)

        expect(mocks.putSkillArchive).toHaveBeenCalled()
        expect(mocks.deleteSkill).toHaveBeenCalledWith(expect.anything(), 'engine-a', SLUG)
    })

    it('finishes deleting a skill once its last link is gone, every stored object included', async () => {
        const db = setup([], { skill: { ...SKILL, deleting_at: '2026-11-19T10:00:00Z' } })
        await syncLibrarySkill(SKILL.id)

        expect(mocks.listPrivateFilesDeep).toHaveBeenCalledWith(expect.anything(), 'skill-archives', `7/${SKILL.id}`)
        expect(mocks.removePrivateFiles).toHaveBeenCalledWith(expect.anything(), 'skill-archives', ['7/s/r5-x.tar.gz'])
        expect(db.writes('library_skills').some(write => write.method === 'delete')).toBe(true)
    })
})
```

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm --filter rerun test app/api/_services/library-skill-sync.service.test.ts`
Expected: FAIL, `Cannot find module './library-skill-sync.service'`.

- [ ] **Step 3: Write the sync service**

```ts
// apps/ui/app/api/_services/library-skill-sync.service.ts
import type { Database } from '@/app/api/database.types'
import type { SupabaseClient } from '@supabase/supabase-js'
import { librarySkillSlug } from '@rerun/contracts'
import { getSpaceConnection } from '@/app/api/_services/space.service'
import { deleteSkill, EngineRequestError, putSkillArchive, supportsSkillArchivePut } from '@/lib/engine/client'
import type { EngineConnection } from '@/lib/engine/types'
import { listPrivateFilesDeep, removePrivateFiles } from '@/lib/storage/private'
import { createServiceRoleClient } from '@/supabase/serviceRole'
import { selectMany, selectMaybeSingle } from '@/supabase/supabase-helpers'
import { downloadLibrarySkillArchive, LIBRARY_SKILL_BUCKET } from './library-skill.service'

type LinkUpdate = Database['public']['Tables']['agent_library_skills']['Update']

const LINK_COLUMNS = ['agent_id', 'skill_id', 'synced_revision', 'removing', 'last_error'] as const
const SKILL_COLUMNS = ['id', 'workspace_id', 'name', 'revision', 'archive_path', 'deleting_at'] as const
const AGENT_COLUMNS = ['id', 'name', 'space_id', 'engine_agent_id'] as const

type Link = { agent_id: string; skill_id: string; synced_revision: number; removing: boolean; last_error: string | null }
type Skill = { id: string; workspace_id: number; name: string; revision: number; archive_path: string; deleting_at: string | null }
type Agent = { id: string; name: string; space_id: string; engine_agent_id: string | null }

export type LibrarySyncResult = { synced: number; removed: number; pending: number; warnings: string[] }

// Shared by every row of one sync run: one connection and one capability answer per Box, one
// download per archive.
type Run = {
    supabase: SupabaseClient<Database>
    force: boolean
    connections: Map<string, Promise<EngineConnection | null>>
    gates: Map<string, Promise<boolean>>
    archives: Map<string, Promise<Uint8Array<ArrayBuffer>>>
    warnedEngines: Set<string>
    result: LibrarySyncResult
}

function newRun(supabase: SupabaseClient<Database>, force: boolean): Run {
    return { supabase, force, connections: new Map(), gates: new Map(), archives: new Map(), warnedEngines: new Set(), result: { synced: 0, removed: 0, pending: 0, warnings: [] } }
}

function once<T>(cache: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> {
    let hit = cache.get(key)
    if (!hit) {
        hit = load()
        cache.set(key, hit)
    }
    return hit
}

async function setLinkError(run: Run, link: Link, lastError: string): Promise<void> {
    await run.supabase.from('agent_library_skills').update<LinkUpdate>({ last_error: lastError }).eq('agent_id', link.agent_id).eq('skill_id', link.skill_id)
}

async function deleteLink(run: Run, link: Link): Promise<void> {
    await run.supabase.from('agent_library_skills').delete().eq('agent_id', link.agent_id).eq('skill_id', link.skill_id)
}

// Only the engine's own 404 means "already gone": the message carries the request path, whose
// uuids can contain "404" by chance.
async function removeFolder(conn: EngineConnection, engineAgentId: string, slug: string): Promise<void> {
    await deleteSkill(conn, engineAgentId, slug).catch(err => {
        if (!(err instanceof EngineRequestError && err.status === 404)) throw err
    })
}

async function processLink(run: Run, link: Link, skill: Skill, agent: Agent | undefined): Promise<void> {
    const slug = librarySkillSlug(skill.id)
    if (!agent?.engine_agent_id) {
        // On no machine: nothing can land, nothing has to leave.
        if (link.removing || !agent) {
            await deleteLink(run, link)
            run.result.removed += 1
        } else run.result.pending += 1
        return
    }
    const engineAgentId = agent.engine_agent_id

    const conn = await once(run.connections, agent.space_id, () => getSpaceConnection(agent.space_id).catch(() => null))
    if (!conn) {
        await setLinkError(run, link, 'offline')
        run.result.pending += 1
        return
    }

    if (link.removing) {
        try {
            await removeFolder(conn, engineAgentId, slug)
            await deleteLink(run, link)
            run.result.removed += 1
        } catch (err) {
            await setLinkError(run, link, err instanceof Error ? err.message : 'Could not remove the skill')
            run.result.pending += 1
        }
        return
    }

    if (!run.force && link.synced_revision >= skill.revision) return

    if (!(await once(run.gates, conn.baseUrl, () => supportsSkillArchivePut(conn).catch(() => false)))) {
        await setLinkError(run, link, 'engine-too-old')
        run.result.pending += 1
        if (!run.warnedEngines.has(conn.baseUrl)) {
            run.warnedEngines.add(conn.baseUrl)
            run.result.warnings.push('Some coworkers did not get company skills: their machine needs an update first.')
        }
        return
    }

    try {
        const archive = await once(run.archives, skill.archive_path, () => downloadLibrarySkillArchive(run.supabase, skill.archive_path))
        await putSkillArchive(conn, engineAgentId, slug, archive)
    } catch (err) {
        await setLinkError(run, link, err instanceof Error ? err.message : 'Could not push the skill')
        run.result.pending += 1
        run.result.warnings.push(`"${agent.name}" did not get "${skill.name}".`)
        return
    }

    // An unlink can land while the push is in flight: the folder just written must go again, or it
    // stays on the coworker with no row to ever remove it.
    const { data: current } = await selectMaybeSingle(run.supabase, 'agent_library_skills', LINK_COLUMNS, { agent_id: link.agent_id, skill_id: link.skill_id })
    if (!current || current.removing) {
        await removeFolder(conn, engineAgentId, slug).catch(() => {})
        if (current) await deleteLink(run, link)
        run.result.removed += 1
        return
    }

    // `.lt` keeps an older run, landing after a newer one, from writing an older revision back; the
    // engine then briefly holds the older folder, and the row stays behind until the next sync fixes it.
    await run.supabase
        .from('agent_library_skills')
        .update<LinkUpdate>({ synced_revision: skill.revision, last_error: null })
        .eq('agent_id', link.agent_id)
        .eq('skill_id', link.skill_id)
        .eq('removing', false)
        .lt('synced_revision', skill.revision)
    run.result.synced += 1
}

async function agentsById(supabase: SupabaseClient<Database>, ids: string[]): Promise<Map<string, Agent>> {
    if (ids.length === 0) return new Map()
    const { data } = await selectMany(supabase, 'agents', AGENT_COLUMNS, { id: ids })
    return new Map((data ?? []).map(agent => [agent.id, agent]))
}

// The row and every stored object go once no coworker carries the skill any more.
async function finishDeleteIfDone(supabase: SupabaseClient<Database>, skill: Skill): Promise<void> {
    if (!skill.deleting_at) return
    const { data: left } = await selectMany(supabase, 'agent_library_skills', ['agent_id'] as const, { skill_id: skill.id })
    if (left?.length) return
    const objects = await listPrivateFilesDeep(supabase, LIBRARY_SKILL_BUCKET, `${skill.workspace_id}/${skill.id}`).catch(() => [])
    await removePrivateFiles(supabase, LIBRARY_SKILL_BUCKET, objects).catch(() => {})
    await supabase.from('library_skills').delete().eq('id', skill.id)
}

async function syncLinks(run: Run, links: Link[], skills: Map<string, Skill>): Promise<void> {
    const agents = await agentsById(run.supabase, [...new Set(links.map(link => link.agent_id))])
    for (const link of links) {
        const skill = skills.get(link.skill_id)
        if (!skill) continue
        try {
            await processLink(run, link, skill, agents.get(link.agent_id))
        } catch {
            run.result.pending += 1
        }
    }
}

export async function syncLibrarySkill(skillId: string, options: { force?: boolean } = {}): Promise<LibrarySyncResult> {
    const supabase = createServiceRoleClient()
    const run = newRun(supabase, options.force ?? false)
    const { data: skill } = await selectMaybeSingle(supabase, 'library_skills', SKILL_COLUMNS, { id: skillId })
    if (!skill) return run.result
    const { data: links } = await selectMany(supabase, 'agent_library_skills', LINK_COLUMNS, { skill_id: skillId })
    await syncLinks(run, links ?? [], new Map([[skill.id, skill]]))
    await finishDeleteIfDone(supabase, skill)
    return run.result
}

export async function syncAgentLibrarySkills(agentId: string, options: { force?: boolean } = {}): Promise<LibrarySyncResult> {
    const supabase = createServiceRoleClient()
    const run = newRun(supabase, options.force ?? false)
    const { data: links } = await selectMany(supabase, 'agent_library_skills', LINK_COLUMNS, { agent_id: agentId })
    if (!links?.length) return run.result
    const { data: skills } = await selectMany(supabase, 'library_skills', SKILL_COLUMNS, { id: links.map(link => link.skill_id) })
    const byId = new Map((skills ?? []).map(skill => [skill.id, skill]))
    await syncLinks(run, links, byId)
    for (const skill of byId.values()) await finishDeleteIfDone(supabase, skill)
    return run.result
}

// The scheduled catch-up: nothing in the app fires when an engine comes back online.
export async function syncPendingLibrarySkills(): Promise<{ skills: number } & LibrarySyncResult> {
    const supabase = createServiceRoleClient()
    const { data: skills } = await selectMany(supabase, 'library_skills', ['id', 'revision', 'deleting_at'] as const, {})
    const total: LibrarySyncResult = { synced: 0, removed: 0, pending: 0, warnings: [] }
    let touched = 0
    for (const skill of skills ?? []) {
        const { data: behind } = await selectMany(supabase, 'agent_library_skills', ['agent_id'] as const, { skill_id: skill.id, removing: false, synced_revision: { lt: skill.revision } }, undefined, 1)
        const { data: removing } = await selectMany(supabase, 'agent_library_skills', ['agent_id'] as const, { skill_id: skill.id, removing: true }, undefined, 1)
        if (!behind?.length && !removing?.length && !skill.deleting_at) continue
        touched += 1
        const result = await syncLibrarySkill(skill.id)
        total.synced += result.synced
        total.removed += result.removed
        total.pending += result.pending
        total.warnings.push(...result.warnings)
    }
    return { skills: touched, ...total }
}
```

- [ ] **Step 4: Run the tests**

Run: `pnpm --filter rerun test app/api/_services/library-skill-sync.service.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
pnpm --filter rerun ts-check
git add apps/ui/app/api/_services/library-skill-sync.service.ts apps/ui/app/api/_services/library-skill-sync.service.test.ts
git commit -m "feat(skill-library): push library skills to engines, remove unlinked ones"
```

### Task 9: The 15-minute catch-up

**Files:**
- Create: `apps/ui/trigger/library-skill-sync.ts`
- Create: `apps/ui/trigger/library-skill-sync.test.ts`

The repo is on `@trigger.dev/sdk` 4.x and imports it through its `/v3` entry point, like every task in `apps/ui/trigger/`.

- [ ] **Step 1: Write the failing test**

```ts
// apps/ui/trigger/library-skill-sync.test.ts
import { describe, expect, it, vi } from 'vitest'

vi.mock('@trigger.dev/sdk/v3', async () => (await import('@/test/trigger-sdk')).triggerSdkMock())
const { syncPendingLibrarySkills } = vi.hoisted(() => ({ syncPendingLibrarySkills: vi.fn(async () => ({ skills: 2, synced: 3, removed: 1, pending: 0, warnings: ['w'] })) }))
vi.mock('@/app/api/_services/library-skill-sync.service', () => ({ syncPendingLibrarySkills }))

import { runLibrarySkillSync } from './library-skill-sync'

describe('runLibrarySkillSync', () => {
    it('reports what the catch-up did', async () => {
        await expect(runLibrarySkillSync()).resolves.toEqual({ skills: 2, synced: 3, removed: 1, pending: 0 })
    })
})
```

- [ ] **Step 2: Run it to see it fail**

Run: `pnpm --filter rerun test trigger/library-skill-sync.test.ts`
Expected: FAIL, `Cannot find module './library-skill-sync'`.

- [ ] **Step 3: Write the task**

```ts
// apps/ui/trigger/library-skill-sync.ts
import { logger, queue, schedules } from '@trigger.dev/sdk/v3'
import { syncPendingLibrarySkills } from '@/app/api/_services/library-skill-sync.service'

const librarySkillSyncQueue = queue({ name: 'library-skill-sync', concurrencyLimit: 1 })

// Nothing in the app fires when an engine comes back online, so this is how an offline coworker
// catches up, how an unlink finishes on an engine that was down, and how a delete completes.
export async function runLibrarySkillSync(): Promise<{ skills: number; synced: number; removed: number; pending: number }> {
    const { warnings, ...counts } = await syncPendingLibrarySkills()
    logger.log('library skills synced', { ...counts, warnings: warnings.length })
    return counts
}

export const librarySkillSyncEvery15Minutes = schedules.task({
    id: 'library-skill-sync',
    cron: { pattern: '*/15 * * * *', timezone: 'Europe/Paris' },
    queue: librarySkillSyncQueue,
    maxDuration: 600,
    // The next run is the retry.
    retry: { maxAttempts: 1 },
    run: async () => runLibrarySkillSync(),
})
```

`apps/ui/trigger.config.ts` already scans `./trigger`; nothing to register.

- [ ] **Step 4: Run it and commit**

```bash
pnpm --filter rerun test trigger/library-skill-sync.test.ts
git add apps/ui/trigger/library-skill-sync.ts apps/ui/trigger/library-skill-sync.test.ts
git commit -m "feat(skill-library): catch offline coworkers up every 15 minutes"
```

Expected: PASS.

### Task 10: Presets, hires and copies carry library links

**Files:**
- Modify: `apps/ui/lib/presets/types.ts`
- Modify: `apps/ui/app/api/_services/preset.service.ts`
- Modify: `apps/ui/app/api/_actions/agent.actions.ts` (duplicate)
- Create: `apps/ui/app/api/_services/preset.library.test.ts`

- [ ] **Step 1: Write the failing tests**

This file stands on its own (it does not reuse `preset.hire.test.ts`, whose hand-written client has no `upsert`): `fakeSupabase` serves every read and records every write, and the services around the hire are mocked.

```ts
// apps/ui/app/api/_services/preset.library.test.ts
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeSupabase, type FakeSupabase } from '@/test/supabase-fake'

const SKILL_A = '0b9c3c4e-7f2a-4e51-9a57-6c1d2f0e8a11'
const SKILL_GONE = '5d0f1b2a-3c4d-4e5f-8a9b-0c1d2e3f4a5b'
const LIB_SLUG = `lib-${SKILL_A}`

const mocks = vi.hoisted(() => ({
    createServiceRoleClient: vi.fn(),
    createAgent: vi.fn(async (params: { name: string }) => ({ id: `agent-${params.name}`, name: params.name, engine_agent_id: `engine-${params.name}`, disabled_at: null })),
    deriveUniqueHandles: vi.fn(async (_s: unknown, _w: number, names: string[]) => names.map(name => name.toLowerCase())),
    findFreeCellsInSpace: vi.fn(async (_s: unknown, _id: string, count: number) => Array.from({ length: count }, (_, index) => ({ col: index, row: 0 }))),
    createBoxesBatch: vi.fn(async () => [{ ok: true, spaceId: 'box-1' }]),
    syncAgentLibrarySkills: vi.fn(async () => ({ synced: 1, removed: 0, pending: 0, warnings: [] as string[] })),
}))
vi.mock('@/supabase/serviceRole', () => ({ createServiceRoleClient: mocks.createServiceRoleClient }))
vi.mock('@/app/api/_services/agent.service', () => ({ createAgent: mocks.createAgent, deriveUniqueHandles: mocks.deriveUniqueHandles, findFreeCellsInSpace: mocks.findFreeCellsInSpace, importAgent: vi.fn() }))
vi.mock('@/app/api/_services/box.service', () => ({ createBoxesBatch: mocks.createBoxesBatch }))
vi.mock('@/app/api/_services/chat.service', () => ({ resolveAgentTarget: vi.fn() }))
vi.mock('@/app/api/_services/client.service', () => ({ applyClientExtras: vi.fn(), getClient: vi.fn(async () => null) }))
vi.mock('@/app/api/_services/space.service', () => ({ getSpaceConnection: vi.fn() }))
vi.mock('@/app/api/_services/slack.service', () => ({ bindCoworker: vi.fn(), connectionForWorkspace: vi.fn(async () => null), invitePrivateChannelCreator: vi.fn(), slackChannels: vi.fn() }))
vi.mock('./library-skill-sync.service', () => ({ syncAgentLibrarySkills: mocks.syncAgentLibrarySkills }))

import { hireFromPreset, hireTeam, presetExcludedPaths } from './preset.service'

const presetRow = { id: 'p1', archive_path: null, soul: 'You plan.', description: '', skills: [], routines: [], knowledge: [], connector_slugs: [], hires: 0, library_skill_ids: [SKILL_A, SKILL_GONE] }
const actor = { kind: 'user', userId: 'u1', workspaceId: 7 } as never
let db: FakeSupabase

beforeEach(() => {
    vi.clearAllMocks()
    db = fakeSupabase((table, calls) => {
        if (calls.some(call => ['insert', 'update', 'upsert', 'delete'].includes(call.method))) return { data: null, error: null }
        if (table === 'coworker_presets') return { data: [presetRow] }
        if (table === 'library_skills') return { data: [{ id: SKILL_A }] }
        if (table === 'spaces') return { data: null }
        return { data: [] }
    })
    mocks.createServiceRoleClient.mockReturnValue(db.client)
})

describe('library skills on a preset', () => {
    it('a single hire links the live library skills and syncs them', async () => {
        await hireFromPreset({ workspaceId: 7, actor, spaceId: 's1', roster: { presetId: 'p1', name: 'PM', icon: null }, answers: [] })

        const [upsert] = db.writes('agent_library_skills')
        expect(upsert.payload).toEqual([{ agent_id: 'agent-PM', skill_id: SKILL_A, removing: false }])
        expect(mocks.syncAgentLibrarySkills).toHaveBeenCalledWith('agent-PM')
    })

    it('a team hire links them for every member', async () => {
        await hireTeam({ workspaceId: 7, userId: 'u1', userEmail: null, actor, spaceName: 'Acme', roster: [{ presetId: 'p1', name: 'PM', icon: null }, { presetId: 'p1', name: 'PM2', icon: null }], channel: null, answers: [], clientId: null })
        expect(db.writes('agent_library_skills')).toHaveLength(2)
    })

    it('a sync warning reaches the hire outcome without failing it', async () => {
        mocks.syncAgentLibrarySkills.mockResolvedValueOnce({ synced: 0, removed: 0, pending: 1, warnings: ['"PM" did not get "Weekly status".'] })
        const outcome = await hireFromPreset({ workspaceId: 7, actor, spaceId: 's1', roster: { presetId: 'p1', name: 'PM', icon: null }, answers: [] })
        expect(outcome.warnings).toContain('"PM" did not get "Weekly status".')
    })
})

describe('presetExcludedPaths', () => {
    it('leaves library skill folders out of a capture, and only those', () => {
        const plan = { files: [{ path: `skills/${LIB_SLUG}/SKILL.md` }, { path: `skills/${LIB_SLUG}/run.sh` }, { path: 'skills/lib-checks/SKILL.md' }, { path: 'SOUL.md' }] } as never
        const excluded = presetExcludedPaths(plan)
        expect(excluded).toEqual(expect.arrayContaining([`skills/${LIB_SLUG}/SKILL.md`, `skills/${LIB_SLUG}/run.sh`]))
        expect(excluded).not.toContain('skills/lib-checks/SKILL.md')
        expect(excluded).not.toContain('SOUL.md')
    })
})
```

`defaultExcludedPaths(plan)` (from `@rerun/contracts`) reads fields of the plan; if it needs more than `files`, add them to the fake plan with empty values (read its signature in `packages/contracts/src/agent-archive.ts`). If the hire reaches a mocked function this file does not stub, vitest names it in the error: add it to the matching `vi.mock`.

The `library_skill_ids` that `saveAgentAsPreset` writes is checked in the app (Task 18: a coworker carrying a company skill is saved to the store and the store coworker lists that skill), because `saveAgentAsPreset` needs a live engine capture.

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm --filter rerun test app/api/_services/preset.library.test.ts`
Expected: FAIL: no `agent_library_skills` write, and `presetExcludedPaths` is not exported.

- [ ] **Step 3: The preset carries `library_skill_ids`**

In `apps/ui/lib/presets/types.ts`, next to `connectorSlugsFromRow`. One malformed id must not drop the others:

```ts
export const librarySkillIdsFromRow = z
    .array(z.unknown())
    .catch([])
    .transform(ids => ids.filter((id): id is string => z.string().uuid().safeParse(id).success))
```

In `preset.service.ts`:
- add `'library_skill_ids'` to `PRESET_COLUMNS`, to the `duplicateCoworkerPreset` selection, to its insert (`library_skill_ids: source.library_skill_ids`), to `ArchiveSource` and to the `presetArchives` selection;
- add `librarySkillIds: string[]` to `CoworkerPresetView` and `librarySkillIds: librarySkillIdsFromRow.parse(row.library_skill_ids)` to `presetView`;
- add `librarySkillIds?: string[]` to `PresetPatch` and `...(patch.librarySkillIds !== undefined ? { library_skill_ids: patch.librarySkillIds } : {})` to `updateCoworkerPreset`;
- give `createCoworkerPresetFromScratch` optional `icon`, `connectorSlugs` and `librarySkillIds` params, written as `icon: params.icon ?? ':robot_face:'`, `connector_slugs: params.connectorSlugs ?? []`, `library_skill_ids: params.librarySkillIds ?? []`.

- [ ] **Step 4: Link them on every hire**

Add to `preset.service.ts`:

```ts
// A preset refers to library skills by id; the hire links the ones still alive in this workspace
// and lands them through the same sync every other link goes through. Never throws: the hire is the
// deliverable, a skill that did not land is a warning and the 15-minute sync's next job.
async function linkPresetLibrarySkills(supabase: SupabaseClient<Database>, workspaceId: number, source: ArchiveSource, agent: { id: string; name: string }, warnings: string[]): Promise<void> {
    const wanted = librarySkillIdsFromRow.parse(source.library_skill_ids)
    if (wanted.length === 0) return
    try {
        const live = await liveLibrarySkillIds(supabase, workspaceId, wanted)
        await linkLibrarySkills(supabase, live.map(skillId => ({ agentId: agent.id, skillId })))
        const result = await syncAgentLibrarySkills(agent.id)
        warnings.push(...result.warnings)
    } catch {
        warnings.push(`"${agent.name}" did not get its company skills yet: they arrive with the next sync.`)
    }
}
```

Call it right after `applyAuthoredExtras(...)` in `hireFromPreset` and in the `hireTeam` loop:

```ts
    await linkPresetLibrarySkills(supabase, params.workspaceId, source, agent, warnings)
```

Import `liveLibrarySkillIds`, `linkLibrarySkills` and `libraryLinksOfAgent` from `./library-skill.service`, `syncAgentLibrarySkills` from `./library-skill-sync.service`, `librarySkillIdsFromRow` from `@/lib/presets/types`, and `isLibrarySkillSlug` from `@rerun/contracts`.

- [ ] **Step 5: A capture leaves library folders out and records the links**

Export `presetExcludedPaths` and add the library folders to what it excludes:

```ts
export function presetExcludedPaths(plan: Awaited<ReturnType<typeof planAgentArchive>>): string[] {
    const artifacts = plan.files.filter(file => file.path.startsWith('workspace/') && !file.path.startsWith('workspace/.rerun/')).map(file => file.path)
    // A library skill is linked, not carried: the hire links it again from library_skill_ids.
    const library = plan.files.filter(file => file.path.startsWith('skills/') && isLibrarySkillSlug(file.path.split('/')[1] ?? '')).map(file => file.path)
    return [...new Set([...defaultExcludedPaths(plan), ...artifacts, ...library])]
}
```

In `saveAgentAsPreset`, hide library skills from the projection and record the links:

```ts
    const supabase = createServiceRoleClient()
    const libraryLinks = await libraryLinksOfAgent(supabase, params.agentId)
    const hidden = new Set([...connectorSkills, ...plan.skills.filter(skill => isLibrarySkillSlug(skill.slug)).map(skill => skill.slug)])
    const projected = projectAgent(plan, 'preset', hidden)
```

(move the existing `const supabase = createServiceRoleClient()` up rather than declaring it twice) and add `library_skill_ids: libraryLinks.map(link => link.skillId)` to its insert.

- [ ] **Step 6: Duplicating a coworker copies its links**

In `apps/ui/app/api/_actions/agent.actions.ts`, `duplicateAgentAction`, after `duplicateAgent(...)` returns and before the `return`:

```ts
        await copyLibraryLinks(createServiceRoleClient(), agentId, agent.id).catch(() => {})
        after(() => syncAgentLibrarySkills(agent.id).then(() => undefined, () => undefined))
```

Import `after` from `next/server` (as `apps/ui/app/api/_actions/expert-profile.actions.ts` does), `copyLibraryLinks` from `@/app/api/_services/library-skill.service`, `syncAgentLibrarySkills` from `@/app/api/_services/library-skill-sync.service`, and `createServiceRoleClient` from `@/supabase/serviceRole` if the file does not import it yet.

- [ ] **Step 7: Run every preset test and commit**

```bash
pnpm --filter rerun test app/api/_services/preset
pnpm --filter rerun ts-check
git add apps/ui/lib/presets/types.ts apps/ui/app/api/_services/preset.service.ts apps/ui/app/api/_services/preset.library.test.ts apps/ui/app/api/_actions/agent.actions.ts
git commit -m "feat(skill-library): presets, hires and copies carry library links"
```

Expected: the new tests PASS and the existing `preset.*.test.ts` files still PASS.

### Task 11: Server actions

**Files:**
- Create: `apps/ui/app/api/_actions/library-skill.actions.ts`
- Create: `apps/ui/app/api/_actions/library-skill.actions.test.ts`
- Modify: `apps/ui/app/api/_actions/agent.actions.ts` (the skills listing)
- Modify: `apps/ui/lib/engine/types.ts` (`EngineSkillWithSource`)

Every action returns `ActionResult` from `./space.actions` and never throws to the client, as `client.actions.ts` does. Facts this relies on, checked in the code: `createClient` from `@/supabase/server` is the member's own client; `getAgentChatTarget(agentId, access = 'use')` lives in `@/app/api/_services/chat.service` and returns `{ conn, engineAgentId, contentLocked }`; `assertSpaceAccess` returns `{ actor, access }`; `requireWorkspaceContext()` returns `{ userId, workspace, role, supabase, ... }` with `supabase` the service role.

- [ ] **Step 1: Write the failing builder test**

```ts
// apps/ui/app/api/_actions/library-skill.actions.test.ts
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
    requireWorkspaceContext: vi.fn(async () => ({ userId: 'u1', workspace: { id: 7 }, role: 'builder', supabase: {} })),
    assertSpaceAccess: vi.fn(async () => ({ actor: { kind: 'user' }, access: 'manage' })),
    createCoworkerPresetFromScratch: vi.fn(async () => ({ id: 'tmp-preset' })),
    deleteCoworkerPreset: vi.fn(async () => {}),
    hireFromPreset: vi.fn(async () => ({ spaceId: 's1', agents: [{ id: 'a1', name: 'PM' }], channelId: null, failed: [], warnings: [] })),
    liveLibrarySkillIds: vi.fn(async (_s: unknown, _w: number, ids: string[]) => ids),
}))
vi.mock('next/server', () => ({ after: vi.fn() }))
vi.mock('@/app/api/_auth/ownership', () => ({ requireWorkspaceContext: mocks.requireWorkspaceContext, requireAdminContext: vi.fn() }))
vi.mock('@/app/api/_auth/access', () => ({ assertSpaceAccess: mocks.assertSpaceAccess, assertAgentAccess: vi.fn() }))
vi.mock('@/app/api/_services/preset.service', () => ({ createCoworkerPresetFromScratch: mocks.createCoworkerPresetFromScratch, deleteCoworkerPreset: mocks.deleteCoworkerPreset, hireFromPreset: mocks.hireFromPreset }))
vi.mock('@/app/api/_services/library-skill.service', () => ({ liveLibrarySkillIds: mocks.liveLibrarySkillIds }))
vi.mock('@/app/api/_services/library-skill-sync.service', () => ({}))
vi.mock('@/app/api/_services/chat.service', () => ({ getAgentChatTarget: vi.fn() }))
vi.mock('@/supabase/server', () => ({ createClient: vi.fn() }))
vi.mock('@/supabase/serviceRole', () => ({ createServiceRoleClient: vi.fn() }))

const { buildCoworkerAction } = await import('./library-skill.actions')

const params = { name: 'PM', role: 'Project manager', personality: 'Calm.', skillIds: ['s-a'], connectorSlugs: ['jira'], spaceId: 's1', saveToStore: false }

describe('buildCoworkerAction', () => {
    beforeEach(() => vi.clearAllMocks())

    it('hires from a temporary preset carrying the picked skills, then deletes it', async () => {
        const result = await buildCoworkerAction(params)
        expect(result.ok).toBe(true)
        expect(mocks.createCoworkerPresetFromScratch).toHaveBeenCalledWith(expect.objectContaining({ soul: 'Calm.', librarySkillIds: ['s-a'], connectorSlugs: ['jira'] }))
        expect(mocks.deleteCoworkerPreset).toHaveBeenCalledWith(7, 'tmp-preset')
    })

    it('keeps the preset when asked to save it to the store', async () => {
        await buildCoworkerAction({ ...params, saveToStore: true })
        expect(mocks.deleteCoworkerPreset).not.toHaveBeenCalled()
    })

    it('deletes the temporary preset when the hire fails, and says why', async () => {
        mocks.hireFromPreset.mockRejectedValueOnce(new Error('No free slot'))
        const result = await buildCoworkerAction(params)
        expect(result).toEqual({ ok: false, error: 'No free slot' })
        expect(mocks.deleteCoworkerPreset).toHaveBeenCalledWith(7, 'tmp-preset')
    })
})
```

Run: `pnpm --filter rerun test app/api/_actions/library-skill.actions.test.ts` → FAIL (module not found).

- [ ] **Step 2: Write the actions**

```ts
// apps/ui/app/api/_actions/library-skill.actions.ts
'use server'

import { after } from 'next/server'
import { z } from 'zod'
import { isLibrarySkillSlug } from '@rerun/contracts'
import { assertAgentAccess, assertSpaceAccess } from '@/app/api/_auth/access'
import { requireAdminContext, requireWorkspaceContext } from '@/app/api/_auth/ownership'
import { getAgentChatTarget } from '@/app/api/_services/chat.service'
import { createCoworkerPresetFromScratch, deleteCoworkerPreset, hireFromPreset, type HireOutcome } from '@/app/api/_services/preset.service'
import {
    getLibrarySkill,
    libraryLinksOfAgent,
    linkLibrarySkills,
    listLibrarySkillLinks,
    listLibrarySkills,
    liveLibrarySkillIds,
    markLibrarySkillDeleting,
    markLibrarySkillUnlinked,
    openLibrarySkillFiles,
    publishLibrarySkillRevision,
    type LibrarySkillLinkView,
    type LibrarySkillView,
} from '@/app/api/_services/library-skill.service'
import { syncAgentLibrarySkills, syncLibrarySkill, type LibrarySyncResult } from '@/app/api/_services/library-skill-sync.service'
import { deleteSkill, fetchSkillArchive } from '@/lib/engine/client'
import { connectorSkillSlugs, readRegistry } from '@/lib/services/registry'
import { readSkillArchive, toEditableFiles, zipToSkillFiles, type EditableSkillFile, type SkillFile } from '@/lib/skills/archive'
import { createClient } from '@/supabase/server'
import { createServiceRoleClient } from '@/supabase/serviceRole'

import type { ActionResult } from './space.actions'

const ADMINS_ONLY = 'Only workspace admins can publish, edit or delete company skills.'

function message(err: unknown, fallback: string): string {
    return err instanceof Error ? err.message : fallback
}

export type LibrarySkillListEntry = LibrarySkillView & { usedBy: number; pending: number }

// One read of every link, on the member's own client: usedBy and pending are counted from the same
// rows, so neither counts a coworker the member cannot see.
export async function listLibrarySkillsAction(): Promise<ActionResult<{ skills: LibrarySkillListEntry[]; isAdmin: boolean }>> {
    try {
        const ctx = await requireWorkspaceContext()
        const skills = await listLibrarySkills(ctx.supabase, ctx.workspace.id)
        const links = await listLibrarySkillLinks(await createClient(), skills)
        const entries = skills.map(skill => {
            const own = links.filter(link => link.skillId === skill.id && link.state !== 'removing')
            // Everything not yet on the engine: behind, offline, failed, or on an engine too old. The
            // UI says "N to sync" and the detail page says why for each one.
            return { ...skill, usedBy: own.length, pending: own.filter(link => link.state !== 'synced').length }
        })
        return { ok: true, skills: entries, isAdmin: ctx.role === 'admin' }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not read the skill library') }
    }
}

export async function getLibrarySkillAction(params: { skillId: string }): Promise<ActionResult<{ skill: LibrarySkillView; links: LibrarySkillLinkView[]; isAdmin: boolean }>> {
    try {
        const ctx = await requireWorkspaceContext()
        const skill = await getLibrarySkill(ctx.supabase, ctx.workspace.id, params.skillId)
        if (!skill) return { ok: false, error: 'That skill is gone.' }
        const links = await listLibrarySkillLinks(await createClient(), [skill])
        return { ok: true, skill, links, isAdmin: ctx.role === 'admin' }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not read the skill') }
    }
}

const saveFieldsSchema = z.object({ skillId: z.string().uuid().nullable(), currentRevision: z.coerce.number().int().min(0), tags: z.array(z.string().trim().min(1)).max(20) })

// The browser sends the whole file set: text as strings, binaries as Blobs, each with its
// executable flag, under `file:<index>:path`, `file:<index>:exec`, `file:<index>:body`.
async function filesFromForm(form: FormData): Promise<SkillFile[]> {
    const files: SkillFile[] = []
    for (let index = 0; form.has(`file:${index}:path`); index += 1) {
        const body = form.get(`file:${index}:body`)
        const bytes = typeof body === 'string' ? new TextEncoder().encode(body) : new Uint8Array(await (body as Blob).arrayBuffer())
        files.push({ path: String(form.get(`file:${index}:path`)), bytes, executable: form.get(`file:${index}:exec`) === '1' })
    }
    return files
}

export async function saveLibrarySkillAction(form: FormData): Promise<ActionResult<{ skillId: string; revision: number }>> {
    try {
        const ctx = await requireAdminContext(ADMINS_ONLY)
        const fields = saveFieldsSchema.safeParse({ skillId: (form.get('skillId') as string | null) || null, currentRevision: form.get('currentRevision') ?? 0, tags: JSON.parse(String(form.get('tags') ?? '[]')) })
        if (!fields.success) return { ok: false, error: 'The skill could not be read from the form. Reload and try again.' }
        const result = await publishLibrarySkillRevision(ctx.supabase, { workspaceId: ctx.workspace.id, userId: ctx.userId, ...fields.data, files: await filesFromForm(form) })
        if (!result.ok) return result
        // The response does not wait for every engine; after() keeps the push from being cut off.
        after(() => syncLibrarySkill(result.skillId).then(() => undefined, () => undefined))
        return { ok: true, skillId: result.skillId, revision: result.revision }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not publish the skill') }
    }
}

// An uploaded .zip becomes the file set the editor holds, for the admin to review before saving.
export async function readZipSkillAction(form: FormData): Promise<ActionResult<{ files: EditableSkillFile[] }>> {
    try {
        await requireAdminContext(ADMINS_ONLY)
        const zip = form.get('zip')
        if (!(zip instanceof Blob)) return { ok: false, error: 'Choose a .zip file.' }
        return { ok: true, files: toEditableFiles(zipToSkillFiles(new Uint8Array(await zip.arrayBuffer()))) }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not read the .zip') }
    }
}

// A coworker's own skill, promoted into the library. A sealed (purchased) coworker's skills, an
// app's skills and library skills are never offered: the UI hides them and this refuses them.
export async function readCoworkerSkillAction(params: { agentId: string; slug: string }): Promise<ActionResult<{ files: EditableSkillFile[] }>> {
    try {
        await requireAdminContext(ADMINS_ONLY)
        await assertAgentAccess(params.agentId, 'manage')
        const { conn, engineAgentId, contentLocked } = await getAgentChatTarget(params.agentId, 'manage')
        if (contentLocked) return { ok: false, error: "This coworker's skills are sealed: they cannot be copied into the library." }
        if (isLibrarySkillSlug(params.slug)) return { ok: false, error: 'This is already a company skill.' }
        if (connectorSkillSlugs(await readRegistry(conn, engineAgentId)).has(params.slug)) return { ok: false, error: 'This skill belongs to an app and cannot be published.' }
        const read = await readSkillArchive(new Uint8Array(await fetchSkillArchive(conn, engineAgentId, params.slug)), { stripTopFolder: true })
        return { ok: true, files: toEditableFiles(read.files) }
    } catch (err) {
        return { ok: false, error: message(err, "Could not read that coworker's skill") }
    }
}

export async function openLibrarySkillForEditAction(params: { skillId: string }): Promise<ActionResult<{ revision: number; tags: string[]; files: EditableSkillFile[]; linkedCoworkers: number }>> {
    try {
        const ctx = await requireAdminContext(ADMINS_ONLY)
        const opened = await openLibrarySkillFiles(ctx.supabase, ctx.workspace.id, params.skillId)
        if (!opened) return { ok: false, error: 'That skill is gone.' }
        const links = await listLibrarySkillLinks(ctx.supabase, [{ id: params.skillId, revision: opened.revision }])
        return { ok: true, ...opened, linkedCoworkers: links.filter(link => link.state !== 'removing').length }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not open the skill') }
    }
}

export async function syncLibrarySkillNowAction(params: { skillId: string }): Promise<ActionResult<{ sync: LibrarySyncResult }>> {
    try {
        const ctx = await requireAdminContext(ADMINS_ONLY)
        if (!(await getLibrarySkill(ctx.supabase, ctx.workspace.id, params.skillId))) return { ok: false, error: 'That skill is gone.' }
        return { ok: true, sync: await syncLibrarySkill(params.skillId, { force: true }) }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not sync the skill') }
    }
}

export async function deleteLibrarySkillAction(params: { skillId: string }): Promise<ActionResult<{ sync: LibrarySyncResult }>> {
    try {
        const ctx = await requireAdminContext(ADMINS_ONLY)
        if (!(await getLibrarySkill(ctx.supabase, ctx.workspace.id, params.skillId))) return { ok: false, error: 'That skill is gone.' }
        await markLibrarySkillDeleting(ctx.supabase, ctx.workspace.id, params.skillId)
        return { ok: true, sync: await syncLibrarySkill(params.skillId) }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not delete the skill') }
    }
}

export async function addLibrarySkillToCoworkersAction(params: { skillId: string; agentIds: string[] }): Promise<ActionResult<{ warnings: string[] }>> {
    try {
        const ctx = await requireWorkspaceContext()
        const [skillId] = await liveLibrarySkillIds(ctx.supabase, ctx.workspace.id, [params.skillId])
        if (!skillId) return { ok: false, error: 'That skill is gone.' }
        for (const agentId of params.agentIds) await assertAgentAccess(agentId, 'manage')
        await linkLibrarySkills(ctx.supabase, params.agentIds.map(agentId => ({ agentId, skillId })))
        const warnings: string[] = []
        for (const agentId of params.agentIds) warnings.push(...(await syncAgentLibrarySkills(agentId)).warnings)
        return { ok: true, warnings }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not add the skill') }
    }
}

export async function unlinkLibrarySkillAction(params: { agentId: string; skillId: string }): Promise<ActionResult> {
    try {
        const ctx = await requireWorkspaceContext()
        await assertAgentAccess(params.agentId, 'manage')
        await markLibrarySkillUnlinked(ctx.supabase, params.agentId, params.skillId)
        await syncAgentLibrarySkills(params.agentId)
        return { ok: true }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not unlink the skill') }
    }
}

// A library folder with no link row, left by a path this design missed or a deleted skill.
export async function removeOrphanLibrarySkillAction(params: { agentId: string; slug: string }): Promise<ActionResult> {
    try {
        if (!isLibrarySkillSlug(params.slug)) return { ok: false, error: 'Only a company skill folder can be removed here.' }
        const { conn, engineAgentId } = await getAgentChatTarget(params.agentId, 'manage')
        // A folder whose link is live is not an orphan: removing it would leave a row reading synced.
        const linked = await libraryLinksOfAgent(createServiceRoleClient(), params.agentId)
        if (linked.some(link => link.slug === params.slug)) return { ok: false, error: 'This company skill is linked: unlink it instead.' }
        await deleteSkill(conn, engineAgentId, params.slug)
        return { ok: true }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not remove the skill') }
    }
}

// The builder: a from-scratch preset carrying the picked library skills, hired at once. With
// saveToStore off the preset is deleted afterwards, whether the hire succeeded or failed.
export async function buildCoworkerAction(params: { name: string; role: string; personality: string; skillIds: string[]; connectorSlugs: string[]; spaceId: string; saveToStore: boolean }): Promise<ActionResult<{ outcome: HireOutcome }>> {
    let presetId: string | null = null
    let workspaceId: number | null = null
    try {
        const ctx = await requireWorkspaceContext()
        workspaceId = ctx.workspace.id
        const { actor } = await assertSpaceAccess(params.spaceId, 'manage')
        if (!params.name.trim()) return { ok: false, error: 'The coworker needs a name.' }
        const preset = await createCoworkerPresetFromScratch({
            workspaceId: ctx.workspace.id,
            name: params.name.trim(),
            role: params.role.trim(),
            description: '',
            soul: params.personality.trim(),
            tags: [],
            connectorSlugs: params.connectorSlugs,
            librarySkillIds: await liveLibrarySkillIds(ctx.supabase, ctx.workspace.id, params.skillIds),
            createdBy: ctx.userId,
        })
        presetId = preset.id
        const outcome = await hireFromPreset({ workspaceId: ctx.workspace.id, actor, spaceId: params.spaceId, roster: { presetId: preset.id, name: params.name.trim(), icon: null }, answers: [] })
        return { ok: true, outcome }
    } catch (err) {
        return { ok: false, error: message(err, 'Could not hire the coworker') }
    } finally {
        if (presetId && workspaceId !== null && !params.saveToStore) await deleteCoworkerPreset(workspaceId, presetId).catch(() => {})
    }
}
```

`connectorSkillSlugs` and `readRegistry` are what `agent.actions.ts` already imports for the skills listing; import them from the same module.

- [ ] **Step 3: Run the builder test**

Run: `pnpm --filter rerun test app/api/_actions/library-skill.actions.test.ts`
Expected: PASS.

- [ ] **Step 4: The coworker's skills listing knows which are library skills**

In `apps/ui/lib/engine/types.ts`:

```ts
export type EngineSkillWithSource = EngineSkill & { fromConnector: boolean; library: { skillId: string; name: string; linked: boolean } | null }
```

In the skills listing of `apps/ui/app/api/_actions/agent.actions.ts` (around line 402), after `skills` and `registry` are read:

```ts
        const supabase = createServiceRoleClient()
        const libraryIds = skills.filter(skill => isLibrarySkillSlug(skill.slug)).map(skill => skill.slug.slice('lib-'.length))
        const linked = new Set((await libraryLinksOfAgent(supabase, agentId)).map(link => link.skillId))
        const names = await libraryNamesOf(supabase, await requireWorkspaceId(), libraryIds)
        return skills.map(s => {
            const skillId = isLibrarySkillSlug(s.slug) ? s.slug.slice('lib-'.length) : null
            return { ...sealSkill(s, contentLocked), fromConnector: fromConnector.has(s.slug), library: skillId ? { skillId, name: names.get(skillId) ?? s.name, linked: linked.has(skillId) } : null }
        })
```

Import `libraryLinksOfAgent` and `libraryNamesOf` from `@/app/api/_services/library-skill.service`, `isLibrarySkillSlug` from `@rerun/contracts`, and `createServiceRoleClient` from `@/supabase/serviceRole` (Task 10 may already have added it). `requireWorkspaceId` is already imported in `agent.actions.ts`, and the listing has already checked that the agent belongs to the caller's workspace. `linked: false` is an orphan, which the panel offers to remove.

Every other consumer of `EngineSkillWithSource` must still compile: `pnpm --filter rerun ts-check` lists them; give each `library: null` where it builds one.

- [ ] **Step 5: Typecheck, stage, grep the diff, commit**

```bash
pnpm --filter rerun ts-check
git add apps/ui/app/api/_actions/library-skill.actions.ts apps/ui/app/api/_actions/library-skill.actions.test.ts apps/ui/app/api/_actions/agent.actions.ts apps/ui/lib/engine/types.ts
git diff --cached -U0 | grep -n "\.from('" || true
git commit -m "feat(skill-library): server actions for the store, the editor, links and the builder"
```

Expected: typecheck clean; every `.from('` in the staged diff is a write carrying its `Database[...]` generic or a `storage.from`; no raw read.

---

## Chunk 4: Screens and verification

Every screen is in the mockup (`docs/plans/2026-11-19-skill-library-mockup.html`, sections 1–7) at desktop and 375px. Build each one responsive from the start, as CLAUDE.md requires: one column of cards on a phone, footers that wrap, scrolling inside the panel with header and footer reachable on a 700px-tall window, nothing hover-only.

Before writing any component, read `apps/ui/components/presets/PresetStoreList.tsx`, `PresetDetailPage.tsx` and `CoworkerPresetsDialog.tsx`, and load the repo skills `create-dialog`, `confirm-destructive-actions`, `loading-skeletons`, `form-field-labels`, `menu-item-icons` and `split-components` with the Skill tool. Use `@rerun/ui/primitives` and the components the store already uses; no new design primitives.

New components go in `apps/ui/components/presets/library/`, one screen per file; a file past ~250 lines gets split. Each task adds its own `Page` kind and switch branch to `CoworkerPresetsDialog.tsx`, so every task typechecks on its own. A button whose page lands in a later task stays hidden until then: Task 12 renders the "New skill" and "Build from scratch" cards only when their callback is passed, and the dialog passes `onNewSkill` from Task 14 and `onBuildCoworker` from Task 16; Task 13's Edit button appears with Task 14.

Areas: `PRESET_AREAS` in `apps/ui/lib/presets/areas.ts` is `Engineering, Design, Marketing, Sales, Ops, Finance, Legal, Support`. The mockup's "Delivery" is an example tag, not an area: no area is added.

### Task 12: Skills in the store list

**Files:**
- Create: `apps/ui/components/presets/store-parts.tsx` (moved out of `PresetStoreList.tsx`)
- Create: `apps/ui/components/presets/library/library-skill-filter.ts` (+ `.test.ts`)
- Create: `apps/ui/components/presets/library/LibrarySkillsSection.tsx`
- Modify: `apps/ui/components/presets/PresetStoreList.tsx`
- Modify: `apps/ui/components/presets/CoworkerPresetsDialog.tsx`

- [ ] **Step 1: Move the shared card pieces out**

`PresetStoreList.tsx` is already 322 lines and its `SectionTitle`, `AreaChip`, `TagRow` and card shell are private. Move `SectionTitle`, `AreaChip` and `TagRow` as they are into `store-parts.tsx` and export them, plus a `StoreCard` that is the shared shell of `CoworkerCard` and `TeamCard`:

```tsx
// apps/ui/components/presets/store-parts.tsx (excerpt: StoreCard)
export function StoreCard({ onOpen, dashed, highlighted, className, children }: { onOpen: () => void; dashed?: boolean; highlighted?: boolean; className?: string; children: React.ReactNode }) {
    return (
        <div
            role="button"
            tabIndex={0}
            className={cn('flex min-w-0 cursor-pointer flex-col gap-2 rounded-lg border p-3 transition-colors hover:border-foreground/25', dashed ? 'border-dashed bg-transparent' : 'bg-card', highlighted && 'border-primary/50', className)}
            onClick={onOpen}
            onKeyDown={event => event.key === 'Enter' && onOpen()}
        >
            {children}
        </div>
    )
}
```

`store-parts.tsx` imports `cn` from `@/lib/utils`. `CoworkerCard` uses `StoreCard` in place of its own `div`; `TeamCard` uses it with `className="bg-gradient-to-b from-muted/40 to-card"`. `PresetStoreList.tsx` imports the moved pieces. Run `pnpm --filter rerun ts-check`: the store looks exactly as before (checked in Task 18).

- [ ] **Step 2: Write the failing filter test**

```ts
// apps/ui/components/presets/library/library-skill-filter.test.ts
import { describe, expect, it } from 'vitest'
import { matchesLibrarySkill } from './library-skill-filter'

const skill = { name: 'Weekly status', description: 'The house format for client status', tags: ['Ops', 'client'] }

describe('matchesLibrarySkill', () => {
    it('matches on name, description and tags, case-insensitively', () => {
        expect(matchesLibrarySkill(skill, 'weekly', null)).toBe(true)
        expect(matchesLibrarySkill(skill, 'house format', null)).toBe(true)
        expect(matchesLibrarySkill(skill, 'CLIENT', null)).toBe(true)
        expect(matchesLibrarySkill(skill, 'invoice', null)).toBe(false)
    })

    it('filters by area through the tags, like presets', () => {
        expect(matchesLibrarySkill(skill, '', 'Ops')).toBe(true)
        expect(matchesLibrarySkill(skill, '', 'Engineering')).toBe(false)
    })
})
```

Run: `pnpm --filter rerun test components/presets/library/library-skill-filter.test.ts` → FAIL (module not found).

- [ ] **Step 3: Write the filter**

```ts
// apps/ui/components/presets/library/library-skill-filter.ts
import { hasArea, type PresetArea } from '@/lib/presets/areas'

export function matchesLibrarySkill(skill: { name: string; description: string; tags: string[] }, needle: string, area: PresetArea | null): boolean {
    if (area && !hasArea(skill.tags, area)) return false
    if (!needle) return true
    return [skill.name, skill.description, ...skill.tags].join(' ').toLowerCase().includes(needle.toLowerCase())
}
```

Run it again → PASS.

- [ ] **Step 4: The Skills section**

`LibrarySkillsSection.tsx` takes `{ skills: LibrarySkillListEntry[]; isAdmin: boolean; needle: string; area: PresetArea | null; onOpen(skillId); onNew() }` and renders, under `SectionTitle label="Skills"`:
- for admins, a dashed "New skill" `StoreCard` first ("Admins only. Every coworker that links it gets your edits."), and the sum of `pending` as a warning badge "N coworkers to sync" in the title row when above 0;
- one `StoreCard` per skill matching `matchesLibrarySkill`: icon, name (truncated), two-line description, `TagRow`, and a meta line "Used by N" (or "Not used yet") with an "N to sync" warning badge for admins when `pending > 0`.

The grid classes are the ones `PresetStoreList` uses for coworkers (`sm:grid-cols-2 lg:grid-cols-3` or whatever it has), so a phone gets one column.

- [ ] **Step 5: Fit it into the list, empty states included**

In `PresetStoreList.tsx`:
- new props `library: { skills: LibrarySkillListEntry[]; isAdmin: boolean } | null`, `onOpenSkill`, `onNewSkill`, `onBuildCoworker`;
- `StoreKind` becomes `'all' | 'teams' | 'coworkers' | 'skills'`, with a "Skills" toggle beside the others; Skills renders for `all` and `skills`;
- the early "empty store" pitch (today `store.presets.length === 0 && store.teams.length === 0`) only shows when there are also no library skills, and gains a "Build from scratch" button (and "New skill" for admins) so the feature is reachable on a brand-new workspace;
- the Coworkers section renders for `all` and `coworkers` even with no matching preset, because its first card is a dashed, highlighted "Build from scratch" `StoreCard` ("Name a role, pick company skills, hire."), which a search never hides;
- "Nothing matches" shows only when teams, presets and skills all have no match;
- the search placeholder becomes "Search teams, coworkers, skills…".

- [ ] **Step 6: Load the library in the dialog**

In `CoworkerPresetsDialog.tsx`, `load` also calls `listLibrarySkillsAction()` and keeps the result in a `library` state; a failure shows a toast and leaves the section out, never blocking the store. Pass `library` and the three callbacks to `PresetStoreList`. Add the page kind `{ kind: 'skill'; skillId: string }` to `Page` and `pageKey`; until Task 13 lands its page, render `null` for it.

- [ ] **Step 7: Test, typecheck, commit**

```bash
pnpm --filter rerun test components/presets/library
pnpm --filter rerun ts-check
git add apps/ui/components/presets
git commit -m "feat(skill-library): a Skills section in the coworker store"
```

### Task 13: Skill detail

**Files:**
- Create: `apps/ui/components/presets/library/LibrarySkillDetailPage.tsx`
- Create: `apps/ui/components/presets/library/LibrarySkillUsedBy.tsx`
- Modify: `apps/ui/components/presets/CoworkerPresetsDialog.tsx`

Mockup section 2.

- [ ] **Step 1: The page**

Loads `getLibrarySkillAction({ skillId })` on mount, with a skeleton while loading. Header: back, icon, name, "Revision N" and its tags; admins get Edit when an `onEdit` prop is passed (the dialog passes it from Task 14) and Delete (Task 15).

A warning callout above the tabs when the manifest has executable files: "Runs N scripts on every coworker that uses it", listing their paths. Always visible, at every width.

Three tabs:
- **Instructions**: `skill.body` rendered with `Markdown` from `@rerun/ui/markdown` and the `COMPACT_PROSE` classes, as `apps/ui/components/templates/TemplateDetailAbout.tsx` does.
- **Files**: the manifest as rows: icon by kind, path, size, and a "runs" badge on executable files.
- **Used by** (`LibrarySkillUsedBy.tsx`): one row per link with a state badge: `Synced rN`, `On rN` (behind), `Offline`, `Engine too old`, `Sync failed` (the `error` in the row's meta), `Removing`. Admins get an Unlink item in each row's menu (`unlinkLibrarySkillAction`, then reload) and a "Sync now" button (`syncLibrarySkillNowAction`), whose `sync.warnings` show in a toast.

Footer, for everyone (the mockup's "any member" includes admins): "Add to a coworker…" (Task 15).

- [ ] **Step 2: Route it**

Render `LibrarySkillDetailPage` for `page.kind === 'skill'` in `CoworkerPresetsDialog.tsx`, with `onBack={toList}` and `reload={load}`.

- [ ] **Step 3: Typecheck and commit**

```bash
pnpm --filter rerun ts-check
git add apps/ui/components/presets/library apps/ui/components/presets/CoworkerPresetsDialog.tsx
git commit -m "feat(skill-library): the skill detail page"
```

### Task 14: New skill and the folder editor

**Files:**
- Create: `apps/ui/components/presets/library/editor-files.ts` (+ `.test.ts`)
- Create: `apps/ui/components/presets/library/LibrarySkillSourcePage.tsx`
- Create: `apps/ui/components/presets/library/LibrarySkillEditorPage.tsx`
- Create: `apps/ui/components/presets/library/LibrarySkillDetailsTab.tsx`
- Create: `apps/ui/components/presets/library/SkillFileTree.tsx`
- Create: `apps/ui/components/presets/library/LibrarySkillEditorFooter.tsx`
- Create: `apps/ui/hooks/useManageableCoworkers.ts`
- Modify: `apps/ui/components/presets/CoworkerPresetsDialog.tsx` (routes, `onNewSkill`, the detail's `onEdit`)
- Modify: `apps/ui/components/presets/library/LibrarySkillDetailPage.tsx` (nothing, if `onEdit` was a prop from Task 13; check)

Mockup sections 3 and 3b.

- [ ] **Step 1: Write the failing tests for the editor's file set**

The editor holds the folder as `EditorFile[]`. Files arrive in three shapes (a folder upload's `SkillFolderFile`, a server action's `EditableSkillFile` with binaries in base64, or a blank skill) and leave as the `FormData` `saveLibrarySkillAction` reads. All of it is pure and tested:

```ts
// apps/ui/components/presets/library/editor-files.test.ts
import { describe, expect, it } from 'vitest'
import { blankSkill, fromEditableFiles, fromFolderFiles, renameEditorFile, toSaveForm, withFrontmatter, type EditorFile } from './editor-files'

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
```

Run: `pnpm --filter rerun test components/presets/library/editor-files.test.ts` → FAIL (module not found). `apps/ui/vitest.config.ts` runs in Node, where `Blob`, `FormData`, `atob` and `TextDecoder` exist.

- [ ] **Step 2: Write `editor-files.ts`**

```ts
// apps/ui/components/presets/library/editor-files.ts
import { skillArchiveEntryError } from '@rerun/contracts'
import type { EditableSkillFile } from '@/lib/skills/archive'
import type { SkillFolderFile } from '@/lib/skills/folder-import'
import { skillMarkdownBody } from '@/lib/presets/skill-markdown'

// A text file is edited as a string; anything else is carried as the Blob it arrived as.
export type EditorFile = { path: string; executable: boolean; text: string | null; blob: Blob | null }

const quote = (value: string) => JSON.stringify(value.replace(/\s+/g, ' ').trim())

export function blankSkill(): EditorFile[] {
    return [{ path: 'SKILL.md', executable: false, text: `---\nname: ${quote('')}\ndescription: ${quote('')}\n---\n\n`, blob: null }]
}

function base64ToBlob(base64: string): Blob {
    const binary = atob(base64)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
    return new Blob([bytes])
}

export function fromEditableFiles(files: EditableSkillFile[]): EditorFile[] {
    return files.map(file => ({ path: file.path, executable: file.executable, text: file.text, blob: file.base64 === null ? null : base64ToBlob(file.base64) }))
}

const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true })

export function fromFolderFiles(files: SkillFolderFile[]): EditorFile[] {
    return files.map(file => {
        try {
            return { path: file.path, executable: file.executable, text: STRICT_UTF8.decode(file.bytes), blob: null }
        } catch {
            return { path: file.path, executable: file.executable, text: null, blob: new Blob([file.bytes]) }
        }
    })
}

export function toSaveForm(params: { skillId: string | null; currentRevision: number; tags: string[]; files: EditorFile[] }): FormData {
    const form = new FormData()
    if (params.skillId) form.set('skillId', params.skillId)
    form.set('currentRevision', String(params.currentRevision))
    form.set('tags', JSON.stringify(params.tags))
    params.files.forEach((file, index) => {
        form.set(`file:${index}:path`, file.path)
        form.set(`file:${index}:exec`, file.executable ? '1' : '0')
        form.set(`file:${index}:body`, file.text ?? (file.blob as Blob))
    })
    return form
}

// JSON scalars, the encoding authoredSkillMarkdown writes and parseSkillMeta reads back exactly.
export function withFrontmatter(files: EditorFile[], meta: { name: string; description: string }): EditorFile[] {
    return files.map(file => (file.path === 'SKILL.md' ? { ...file, text: `---\nname: ${quote(meta.name)}\ndescription: ${quote(meta.description)}\n---\n\n${skillMarkdownBody(file.text ?? '')}\n` } : file))
}

export function renameEditorFile(files: EditorFile[], from: string, to: string): EditorFile[] {
    if (from === to) return files
    if (from === 'SKILL.md') throw new Error('SKILL.md keeps its name: it is what makes the folder a skill.')
    const error = skillArchiveEntryError({ path: to, type: 'File', size: 0 })
    if (error) throw new Error(error)
    if (files.some(file => file.path === to)) throw new Error(`${to} already exists`)
    return files.map(file => (file.path === from ? { ...file, path: to } : file))
}
```

`EditableSkillFile` is a type-only import from `lib/skills/archive.ts`, so the server-side code of that file never reaches the browser bundle.

Run the tests → PASS.

- [ ] **Step 3: Coworkers a member can manage**

```ts
// apps/ui/hooks/useManageableCoworkers.ts
import { useMemo } from 'react'
import { useBoardStore } from '@/stores/board.store'
import { useManageableSpaceIds } from '@/hooks/useBoxAccess'

// The coworkers the current member may change: the board's agents standing in a Box they manage.
export function useManageableCoworkers() {
    const agents = useBoardStore(s => s.agents)
    const manageable = useManageableSpaceIds()
    return useMemo(() => agents.filter(agent => manageable.has(agent.spaceId)), [agents, manageable])
}
```

`IsoAgent.spaceId` is the agent's Box (`apps/ui/lib/board/types.ts`).

- [ ] **Step 4: The editor page and its route**

Add to `Page`: `{ kind: 'skill-editor'; skillId: string | null; seed: EditorFile[] | null }`. A new skill arrives with `skillId: null` and its `seed`; an edit arrives with its `skillId` and no seed.

`LibrarySkillEditorPage.tsx` holds the state (`files`, `tags`, `revision`, `linkedCoworkers`, the selected path, an error) and composes three pieces:
- On mount for an edit, `openLibrarySkillForEditAction({ skillId })` → `fromEditableFiles(files)`, `revision`, `tags`, `linkedCoworkers`. For a new skill: `seed`, revision 0, no tags, 0 coworkers.
- **Details** tab (`LibrarySkillDetailsTab.tsx`): Name and "When to use it", written into `SKILL.md` through `withFrontmatter` (labels per `form-field-labels`); Tags, a chip input kept apart (they go to the row, never into `SKILL.md`).
- **Files** tab: `SkillFileTree.tsx` beside an editor pane, stacked on a phone (tree above). Selecting a text file opens it in a monospace textarea; a binary shows its size and a Replace button (file input → new `Blob`). Per file: a Runnable toggle, Rename (through `renameEditorFile`; its error shows under the field), Remove (not offered on `SKILL.md`). "+ File" adds an empty text file at a name the admin types; "Upload" adds files from disk through `fromFolderFiles(await readSkillFolderFiles(input.files))` for a folder or as single `Blob`s for loose files.
- **Footer** (`LibrarySkillEditorFooter.tsx`): "Saving revision N+1 updates M coworkers · K scripts · X of 50 MB", Cancel, Save. On a phone the note takes its own line (`basis-full`) and the buttons share the row below. Save calls `saveLibrarySkillAction(toSaveForm({ skillId, currentRevision: revision, tags, files }))`; an error (stale revision, name taken, invalid folder) shows above the footer and keeps every edit; success goes to `{ kind: 'skill', skillId }` and reloads the list.

- [ ] **Step 5: The source page and its route**

Add `{ kind: 'skill-new' }` to `Page` and pass `onNewSkill` to `PresetStoreList`, which makes the store's "New skill" card appear and open it. Pass `onEdit={() => setPage({ kind: 'skill-editor', skillId, seed: null })}` to `LibrarySkillDetailPage`.

`LibrarySkillSourcePage.tsx` (admins), three cards stacked on a phone, each ending on `{ kind: 'skill-editor', skillId: null, seed }`:
- **From a coworker**: a select of `useManageableCoworkers()`, then that coworker's skills from the existing skills listing action, leaving out `fromConnector` and `library` ones (and showing "Sealed" with no action when the listing says the coworker is content-locked). Picking one calls `readCoworkerSkillAction` → `seed = fromEditableFiles(files)`.
- **Upload**: a folder input (`webkitdirectory`) → `seed = fromFolderFiles(await readSkillFolderFiles(input.files))`; or a `.zip` sent as `FormData` to `readZipSkillAction` → `fromEditableFiles`.
- **Write it here**: `seed = blankSkill()`.

- [ ] **Step 6: Test, typecheck, commit**

```bash
pnpm --filter rerun test components/presets/library
pnpm --filter rerun ts-check
git add apps/ui/components/presets/library apps/ui/components/presets/CoworkerPresetsDialog.tsx apps/ui/hooks/useManageableCoworkers.ts
git commit -m "feat(skill-library): publish a skill from a coworker, an upload or the editor"
```

### Task 15: Add to a coworker, and delete

**Files:**
- Create: `apps/ui/components/presets/library/AddLibrarySkillDialog.tsx`
- Create: `apps/ui/components/presets/library/DeleteLibrarySkillDialog.tsx`
- Modify: `apps/ui/components/presets/library/LibrarySkillDetailPage.tsx`

Mockup sections 5 and 6. Follow `create-dialog` for both and `confirm-destructive-actions` for the delete.

- [ ] **Step 1: Add to a coworker**

Opened from the detail page's footer. A searchable list of `useManageableCoworkers()` with checkboxes; coworkers with a link that is not `removing` are disabled with "Already has it"; one being unlinked can be picked again, which revives its link. Under the list, when the skill has executable files, the callout naming them and the coworkers picked. Confirm ("Add to N coworkers") calls `addLibrarySkillToCoworkersAction({ skillId, agentIds })`, toasts its warnings, closes and reloads the detail. On a phone the list scrolls inside the dialog and the footer stays visible.

- [ ] **Step 2: Delete**

Opened from the detail page's Delete. Title "Delete “<name>”?", the count of coworkers it is removed from and the first five (offline ones marked "removed once its machine is back online"), "and N more" past five. The destructive button reads "Remove from N and delete", or "Delete" when N is 0. It calls `deleteLibrarySkillAction`, then goes back to the list and reloads.

- [ ] **Step 3: Typecheck and commit**

```bash
pnpm --filter rerun ts-check
git add apps/ui/components/presets/library
git commit -m "feat(skill-library): add a skill to coworkers, delete a skill in use"
```

### Task 16: Build a coworker from scratch

**Files:**
- Create: `apps/ui/components/presets/ConnectorPicker.tsx` (extracted)
- Create: `apps/ui/components/presets/BoxSelect.tsx` (extracted)
- Create: `apps/ui/components/presets/library/BuildCoworkerPage.tsx`
- Modify: `apps/ui/components/presets/PresetDetailPage.tsx`, `apps/ui/components/presets/PresetHireDialog.tsx`, `apps/ui/components/presets/CoworkerPresetsDialog.tsx`

Mockup section 4.

- [ ] **Step 1: Extract the two pickers**

- `ConnectorPicker({ value: string[]; onChange(slugs: string[]) })`: the picking UI of `AppsSection` in `PresetDetailPage.tsx` (line ~632), made controlled. `AppsSection` keeps loading and saving (`updatePresetAction`) and renders `<ConnectorPicker value={preset.connectorSlugs} onChange={save} />`.
- `BoxSelect({ value: string; onChange(spaceId: string); id?: string })`: the `Select` of `PresetHireDialog.tsx` (lines ~67–80) with the Boxes it lists. `PresetHireDialog` renders `<BoxSelect id="hire-space" value={spaceId} onChange={setSpaceId} />`.

Run `pnpm --filter rerun ts-check`; both screens behave as before (checked in Task 18).

- [ ] **Step 2: The page and its route**

Add `{ kind: 'build' }` to `Page` and pass `onBuildCoworker` to `PresetStoreList`, which makes the "Build from scratch" card appear and open it. `BuildCoworkerPage.tsx`, four stacked steps in one scrolling body, Hire pinned in the footer:
1. **Who it is**: Name and Role (two columns, one on a phone), Personality (becomes the soul).
2. **Company skills**: a search box and area chips (`matchesLibrarySkill`) over the dialog's `library.skills`, a checklist with full-width rows, picked ones marked "linked", the count in the step title.
3. **Connectors**: `ConnectorPicker`.
4. **Where it works**: `BoxSelect`, and a switch "Also save to the store".

Footer: "N linked skills · M connectors", Cancel, "Hire <name>". It calls `buildCoworkerAction`; on success it toasts the outcome's warnings, refreshes the board the way `PresetHireDialog` does after a hire (`useBoardStore.getState().hydrate(workspace.id)`), and closes the store; on failure it keeps every input and shows the error above the footer.

- [ ] **Step 3: Typecheck and commit**

```bash
pnpm --filter rerun ts-check
git add apps/ui/components/presets
git commit -m "feat(skill-library): build a coworker from company skills"
```

### Task 17: Library skills on a coworker and on a store coworker

**Files:**
- Modify: `apps/ui/stores/workspace-settings.store.ts`
- Modify: `apps/ui/components/presets/CoworkerPresetsDialog.tsx`
- Modify: `apps/ui/components/agent/skills/AgentPanelSkills.tsx`
- Modify: `apps/ui/components/agent/skills/SkillEditor.tsx`
- Create: `apps/ui/components/presets/library/PresetLibrarySkillsPicker.tsx`
- Modify: `apps/ui/components/presets/PresetDetailPage.tsx`, `apps/ui/components/presets/PresetStoreList.tsx`

- [ ] **Step 1: Open a library skill from anywhere**

In `workspace-settings.store.ts`, add `librarySkillId?: string` to `PanelFocus` and an action beside `openStartProject`:

```ts
    openLibrarySkill: (skillId: string) => set({ panel: 'coworker_presets', focus: { librarySkillId: skillId } }),
```

In `CoworkerPresetsDialog.tsx`'s open effect, land on `{ kind: 'skill', skillId: focus.librarySkillId }` when it is set, before the `start_project` check, and change the clearing line from `if (focus?.page) clearFocus()` to `if (focus) clearFocus()`: a library-skill focus must not reopen the same skill on every later visit to the store.

- [ ] **Step 2: The coworker's skills panel**

Mockup section 7. With `skill.library` (Task 11):
- a linked library skill shows a "Company" badge, "Read-only" in its meta, and a menu (icons per `menu-item-icons`) with "Open in library" (`openLibrarySkill(skill.library.skillId)`) and "Unlink" (`unlinkLibrarySkillAction`, then reload);
- an orphan (`linked: false`) shows "Company skill, no longer linked" and one "Remove" (`removeOrphanLibrarySkillAction`);
- both drill-ins set `readOnly` from `skill.fromConnector || skill.library !== null`: the focus drill-in in `load` (line ~63) and the row's `onClick` (line ~200).

`SkillEditor.tsx` says "This skill is provided by an app and is managed automatically." when read-only (line ~144). Give it a `readOnly?: { kind: 'app' } | { kind: 'library'; skillId: string }` reason prop (alongside the existing boolean, or replacing it where `AgentPanelSkills` is the only caller) and, for `library`, "This is a company skill. Edit it in the skill library; every coworker using it gets the change." with an "Open in library" button. The button calls `openLibrarySkill(skillId)`. `AgentPanelSkills` passes `{ kind: 'library', skillId: skill.library.skillId }` when `skill.library` is set, `{ kind: 'app' }` for a connector skill.

- [ ] **Step 3: Company skills on a store coworker**

`PresetLibrarySkillsPicker.tsx` (`PresetDetailPage.tsx` is already 786 lines): `{ preset, library, reload }`, a checklist of `library.skills` writing `librarySkillIds` through `updatePresetAction`, and the read-only list of the linked ones by name. `PresetDetailPage` receives the dialog's `library` as a new prop and renders the picker beside the authored skills. In `PresetStoreList.tsx`, `CoworkerCard`'s "N skills" counts `preset.summary.skills.length + preset.librarySkillIds.length`.

- [ ] **Step 4: Typecheck and commit**

```bash
pnpm --filter rerun ts-check
git add apps/ui/stores/workspace-settings.store.ts apps/ui/components/presets apps/ui/components/agent/skills
git commit -m "feat(skill-library): company skills on a coworker's panel and on a store coworker"
```

### Task 18: Verify in the running app

Local stack only, never production. CLAUDE.md asks for the `verify-in-app` skill; it is not in `.claude/skills/` in this checkout, so this task carries its steps.

- [ ] **Step 1: Run every test and the typechecks**

```bash
pnpm --filter @rerun/contracts build
pnpm --filter rerun-engine test
pnpm --filter rerun test
pnpm typecheck
```

Expected: everything PASSES. A failure here is fixed before going further.

- [ ] **Step 2: Put the UI on the local profile**

`pnpm verify:ui` refuses to run unless `apps/ui/.env` starts its profile block with `# >>> rerun env profile: local` and `NEXT_PUBLIC_SUPABASE_URL` equals the running stack's API URL. With the private `cloud/` folder present, `pnpm cloud env:local` writes both. Without it, check `pnpm exec supabase status` for `API_URL`, set `NEXT_PUBLIC_SUPABASE_URL` to exactly that value, and add the header line above the env block by hand. Then:

```bash
pnpm exec supabase migration up --local
```

- [ ] **Step 3: Write the scenario**

`.context/verify/skill-library.mjs` (`.context/` is git-ignored). Its default export receives `{ page, step, base, admin, workspaceId }` (`scripts/verify-ui.mjs`). It first seeds what the walk needs with `admin`: a Box in `workspaceId` if there is none. Then it walks, `await step('<name>')` at each point:
1. open the store: the Skills section and the Build card;
2. New skill → Write it here; name it; "+ File" `scripts/hello.sh` with `#!/bin/sh\necho library-ok`, Runnable on; Save: the detail page, then its Files tab;
3. Edit: change the description; Save: the footer's "updates N coworkers" before saving, the detail after;
4. Build from scratch: name, pick the skill, pick the Box, Hire;
5. the new coworker's skills panel: the Company row; drill in: the read-only message;
6. the store, the skill's Used by: "Synced r2";
7. Unlink from the coworker's panel;
8. Delete the skill: the confirmation, then the list.

After step 8, `await page.setViewportSize({ width: 1440, height: 700 })`, open New skill → Write it here and Build from scratch again, and capture both: the footers must be on screen.

- [ ] **Step 4: Run it at every width and theme, and look at every capture**

A scenario runs at one viewport (the last of `--widths`) and one theme (the first of `--themes`), so run it once per combination:

```bash
S=.context/verify/skill-library.mjs
for combo in "375 light" "375 dark" "768 light" "768 dark" "1440 light"; do
  set -- $combo
  pnpm verify:ui --engine --scenario $S --widths $1 --themes $2
done
pnpm verify:ui --engine --keep --scenario $S --widths 1440 --themes dark
curl -s localhost:3051/health | grep -o skills.archive-put
```

The `--engine` engine is this branch's, on `CONDUCTOR_PORT + 1` (3051 by default), with its data in `.context/verify/engine-data`. Each run stops it at the end, except the last one (`--keep`), which leaves it running for Step 5; a run started while something already listens on 3051 stops with "Port 3051 is already taken", so only the last run keeps it. The `curl` after it must print the capability. The scenario must tolerate a second pass over an account that already has data (the account outlives each run): name the skill and the coworker with a run suffix, e.g. `Date.now()`.

Each run writes `.context/verify/<timestamp>/` with `scenario.NN.<step>.png` and `report.json`. Open every PNG and read every report's console errors and failed requests. Against the mockup: nothing overflows, one column of cards on a phone, the editor's tree above its pane on a phone, footers wrap, the scripts callout visible, the store looks as before Task 12 apart from the new pieces.

- [ ] **Step 5: Check what the scenario cannot**

In the browser, signed in as the verify account (`verify-<workspace>@rerun.local`, through the app's magic link page as the script does; the mail lands in Mailpit at `http://127.0.0.1:54424`), on the `--keep` engine:
- ask the built coworker to use the skill: `hello.sh` runs and answers `library-ok`;
- stop the verify engine (the PID listening on 3051), edit the skill, see "Offline" in Used by; start it again with the same `pnpm verify:ui --engine --keep /`, press "Sync now", see "Synced". The 15-minute schedule itself is covered by Task 9's unit test and is not exercised locally, because no local `trigger.dev dev` runs; say so in the report unless you start one;
- save a coworker that carries a company skill as a store coworker: the store coworker lists the skill under Company skills, and its archive has no `lib-*` folder;
- a member: invite a second address from the workspace's members settings. Without `cloud/`, no invite email is sent: the dialog shows the invite link (`inviteUrl`), copy it. Open it in a private window and sign in; that sign-in's magic link does land in Mailpit. As a member: no New skill card, no Edit or Delete, "Add to a coworker" works on a coworker they manage;
- a Box-scoped member: invite a second member the same way with the dialog's option to limit them to chosen Boxes (it sets `box_scope = 'assigned'`), then give them one Box with the stack's SQL if the dialog did not: `insert into public.space_members (space_id, user_id, access) values ('<box id>', '<their user id>', 'use')` on `postgresql://postgres:postgres@127.0.0.1:54422/postgres`. In Used by, they see only the coworkers of that Box, and the "to sync" count only counts those.

- [ ] **Step 6: Fix, re-run, report**

Fix what the captures and checks show, then run Step 4 again. The final message shows the captures, what was clicked, the console errors and failed requests found, and says plainly what could not be tested.

## Definition of done

- Every task's tests pass; `pnpm --filter rerun-engine test`, `pnpm --filter rerun test` and `pnpm typecheck` are clean.
- `git diff dev -- apps/ui | grep "\.from('"` shows no raw read; every insert/update/upsert carries its `Database[...]` payload generic.
- No data-dir migration step was needed (the engine only adds a route and writes inside `skills/`), and none was added.
- The five screens (store list, skill detail, new skill, editor, builder), the add and delete dialogs and the coworker panel were seen working in the running app at 375, 768 and 1440 widths, both themes, and on a 700px-tall window.
- A library skill with a script was published, linked through the builder, run by the coworker, edited and synced, unlinked and deleted, on the local stack.
- Nothing lives under `ee/` or `@rerun/cloud/*`: a checkout without `cloud/` builds and runs it.
