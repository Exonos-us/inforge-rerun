# Connect a Skill Library from GitHub — Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A workspace admin connects a GitHub repository in the Rerun library format through one of the workspace's GitHub connections; its skills appear in the store, follow the branch every 15 minutes or on demand, and reach the coworkers that use them.

**Architecture:** Everything runs on the UI server and in Trigger tasks, never on the engine: the GitHub token of a `github` global app connection is read server-side (`ensureGlobalOauthAccess`, or the `GITHUB_PAT` secret), the branch's tarball is read by a new repo reader that keeps only `rerun-library.yaml` and `skills/*/`, a pure planner diffs the folders against the library's skills by content hash, and the existing `publishLibrarySkillRevision` + `syncLibrarySkill` publish and push. A `skill_libraries` row holds the connection, a claim lock and the last good commit; `skill_library_syncs` keeps the history and the stage the connect dialog polls.

**Tech Stack:** Next.js 16 (server actions, `after()`), Supabase (Postgres + RLS), Trigger.dev v4 SDK (`schedules.task`, `task`), `tar` 7, Vitest, Tailwind v4, `@rerun/ui/primitives`.

**Design doc:** `docs/plans/2026-11-21-library-connect-design.md`. Read it first. Builds on the skill library: `docs/plans/2026-11-19-skill-library-design.md`.

---

## Before you start

Read these, in this order. They are the patterns you copy.

| File | Why |
|---|---|
| `CLAUDE.md` (repo root) | Supabase reads through typed helpers, writes carry their payload generic. Responsive from the first version. Verify in the app. Commit messages in English. |
| `apps/ui/lib/skills/archive.ts` | `readSkillArchive`: the safe `tar.extract` filter (never throw from it, record the refusal, re-raise after), the mode normalization, `walk` |
| `packages/contracts/src/skill-archive.ts` | `createSkillArchiveTally`, `skillArchiveEntryError`: the per-skill limits you apply per folder |
| `apps/ui/app/api/_services/library-skill.service.ts:96-170` | `publishLibrarySkillRevision`, `NAME_TAKEN`, the `currentRevision` lock |
| `apps/ui/app/api/_services/library-skill-sync.service.ts` | `syncLibrarySkill(skillId, { force? })`: pushes one skill to its linked engines, never throws |
| `apps/ui/app/api/_services/project-knowledge.service.ts:58-75` | Reading a global OAuth connection's token server-side, marking it `needs_reconnect` |
| `apps/ui/app/api/_services/global-apps.service.ts:164-170, 242-260, 304-350, 384-388, 489-510` | `requireConnection`, `GlobalOauthBundle`, `ensureGlobalOauthAccess`, `markGlobalNeedsReconnect`, `deleteGlobalConnection` |
| `apps/ui/app/api/_actions/library-skill.actions.ts` | Action shape: `requireAdminContext`, zod params, `ActionResult`, `after()` |
| `apps/ui/cloud-oss/tasks.ts` | `triggerTask`, `RUNNERS`, `SCHEDULES` for self-hosted installs |
| `apps/ui/trigger/library-skill-sync.ts` and its test | A scheduled task and its test |
| `apps/ui/test/supabase-fake.ts`, `apps/ui/app/api/_services/library-skill.service.test.ts` | The fake Supabase client and how service tests use it |
| `apps/ui/components/presets/CoworkerPresetsDialog.tsx`, `PresetStoreList.tsx`, `library/LibrarySkillsSection.tsx`, `library/LibrarySkillDetailPage.tsx`, `library/AddLibrarySkillDialog.tsx` | The store dialog's pages, the Skills section, the dialog house style |
| Skills: `create-dialog`, `confirm-destructive-actions`, `shared-badge`, `loading-skeletons`, `split-components`, `form-field-labels`, `verify-in-app` | UI rules this work must follow |

**Local stack:** `pnpm db:start`, then `pnpm dev:ui:full` (UI on 3050, engine on 3000). Never production.

**Commands:**

```bash
pnpm --filter rerun test <path>                  # one apps/ui vitest file
pnpm --filter rerun ts-check
pnpm exec supabase migration up --local          # apply the new migration without wiping data
pnpm db:types                                    # regenerate database types
```

## File map

**Created**

| File | Responsibility |
|---|---|
| `supabase/migrations/<ts>_skill_library_sources.sql` | `skill_libraries`, `skill_library_syncs`, source columns on `library_skills`, RLS, grants |
| `apps/ui/lib/skill-libraries/errors.ts` | `LibraryError` and its codes |
| `apps/ui/lib/skill-libraries/format.ts` | Parse `rerun-library.yaml`, skill folder names, content hash. Pure. |
| `apps/ui/lib/skill-libraries/repo-archive.ts` | Read a GitHub tarball into skill folders with per-folder limits |
| `apps/ui/lib/skill-libraries/plan.ts` | Pure diff of a snapshot against the library's skills |
| `apps/ui/lib/skill-libraries/github.ts` | Minimal GitHub REST client and its error mapping |
| `apps/ui/app/api/_services/github-library-access.ts` | Token from a workspace `github` connection, marking it on 401 |
| `apps/ui/app/api/_services/skill-library.service.ts` | List, inspect, preview, connect, detail, auto-sync toggle, disconnect |
| `apps/ui/app/api/_services/skill-library-sync.service.ts` | Claim, run, schedule pass |
| `apps/ui/app/api/_actions/skill-library.actions.ts` | Server actions for the screens |
| `apps/ui/trigger/skill-library-sync.ts` | On-demand task and the 15-minute schedule |
| `apps/ui/components/presets/libraries/*` | Libraries section, connect dialog and its steps, library page, disconnect dialog, source banner |
| `docs/library-format.md` | What this version of Rerun reads in a library |
| Tests next to each file (`*.test.ts`) | |

**Modified**

| File | Change |
|---|---|
| `apps/ui/lib/skills/archive.ts` | Export `walk` as `readFolderFiles` |
| `apps/ui/app/api/_services/library-skill.service.ts` | `userId` nullable, an error `code` on failures, optional `source` on publish, `sourceLibraryId` on the view |
| `apps/ui/app/api/_actions/library-skill.actions.ts` | Refuse editing or deleting a library-sourced skill; detail returns its source |
| `apps/ui/app/api/_services/global-apps.service.ts` | `deleteGlobalConnection` marks libraries using the connection |
| `apps/ui/cloud-oss/tasks.ts` | `RUNNERS['skill-library-sync']`; both 15-minute schedules in `SCHEDULES` |
| `apps/ui/components/presets/CoworkerPresetsDialog.tsx`, `PresetStoreList.tsx`, `library/LibrarySkillsSection.tsx`, `library/LibrarySkillDetailPage.tsx` | New pages, sections, banner |

---

## Chunk 1: Data and pure pieces

### Task 0: Settle the OAuth risk (manual, by the requester)

The design's one open risk: the OAuth `github` connection's token is issued for the GitHub MCP resource. Its metadata lists `repo` and `read:org`, and GitHub OAuth App tokens are not bound to an audience, so REST should accept it; nobody has run it yet. The local stack cannot (no GitHub OAuth app configured), so this is done on a Rerun Cloud environment by someone with access:

- [ ] **Step 1:** In a Cloud workspace, connect GitHub through sign-in (Global apps › GitHub). With the service role, read that connection's `oauth.accessToken` and `oauth.scope` (never paste the token anywhere shared).
- [ ] **Step 2:** `curl -sH "Authorization: Bearer $TOKEN" "https://api.github.com/user/repos?per_page=5&affiliation=organization_member"` lists private organisation repositories, and `curl -sIL -H "Authorization: Bearer $TOKEN" https://api.github.com/repos/<org>/<private-repo>/tarball/HEAD` ends in `200`.
- [ ] **Step 3:** Record the result in the design doc's "Risk to settle first". If either fails, `listGithubAccounts` (Task 7) filters to `kind: 'key'` and the Account step says "Connect GitHub with a token to read libraries"; everything else is unchanged.

Chunks 1 and 2 do not depend on the answer; Task 12's account list does.


### Task 1: The migration

**Files:**
- Create: `supabase/migrations/<timestamp>_skill_library_sources.sql` (timestamp after `20261119194834`; use `date -u +%Y%m%d%H%M%S`)

- [ ] **Step 1: Write the migration**

```sql
-- A skill library connected from GitHub: a repository in the Rerun library format whose skills
-- the store follows. The token never lands here: the row names the workspace's GitHub connection.

create table public.skill_libraries (
    id uuid primary key default gen_random_uuid(),
    workspace_id bigint not null references public.workspaces(id) on delete cascade,
    -- Removing the account keeps the library, in error, until an admin disconnects it.
    connection_id uuid references public.global_app_connections(id) on delete set null,
    repo_owner text not null,
    repo_name text not null,
    branch text not null,
    -- From rerun-library.yaml at the last good sync.
    name text not null,
    description text not null default '',
    auto_sync boolean not null default true,
    synced_sha text,
    synced_at timestamptz,
    -- 'ok' | 'error'. "Syncing" is never stored: it is a claim younger than the stale threshold.
    status text not null default 'ok',
    -- { code, message } of the last failure, null when ok.
    status_detail jsonb,
    syncing_since timestamptz,
    -- The id of the skill_library_syncs row holding the claim.
    syncing_run_id uuid,
    -- Set by connect: the commit the admin reviewed and their Replace choices ({ source_path: skill_id }).
    pending_sha text,
    pending_adoptions jsonb,
    -- Folders the admin chose to skip at connect (their name was taken): never published, not a problem.
    skipped_paths jsonb not null default '[]'::jsonb,
    created_by uuid references public.users(id) on delete set null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint skill_libraries_status_check check (status in ('ok', 'error'))
);

create unique index skill_libraries_workspace_repo_idx on public.skill_libraries (workspace_id, lower(repo_owner), lower(repo_name));
create index skill_libraries_connection_idx on public.skill_libraries (connection_id);

create table public.skill_library_syncs (
    id uuid primary key,
    library_id uuid not null references public.skill_libraries(id) on delete cascade,
    trigger text not null,
    -- 'queued' | 'fetching' | 'reading' | 'publishing' | 'updating' | 'done'
    stage text not null default 'queued',
    sha text,
    commit_message text,
    -- null while running; 'published' | 'unchanged' | 'partial' | 'failed'
    outcome text,
    -- { added: [name], updated: [name], detached: [name], skipped: [{ path, reason }] }
    summary jsonb,
    error jsonb,
    started_at timestamptz not null default now(),
    finished_at timestamptz,
    constraint skill_library_syncs_trigger_check check (trigger in ('connect', 'schedule', 'manual'))
);

create index skill_library_syncs_library_idx on public.skill_library_syncs (library_id, started_at desc);

alter table public.library_skills
    add column source_library_id uuid references public.skill_libraries(id) on delete set null,
    add column source_path text,
    add column source_sha text,
    add column source_hash text;

create unique index library_skills_source_idx on public.library_skills (source_library_id, source_path) where source_library_id is not null;

alter table public.skill_libraries enable row level security;
alter table public.skill_library_syncs enable row level security;

revoke all on table public.skill_libraries from anon, authenticated;
revoke all on table public.skill_library_syncs from anon, authenticated;
grant select on table public.skill_libraries to authenticated;
grant select on table public.skill_library_syncs to authenticated;
grant all on table public.skill_libraries to service_role;
grant all on table public.skill_library_syncs to service_role;

create policy "skill_libraries_select_workspace_members"
    on public.skill_libraries
    for select
    to authenticated
    using (workspace_id in (select workspace_members.workspace_id from public.workspace_members where workspace_members.user_id = (select auth.uid())));

create policy "skill_library_syncs_select_workspace_members"
    on public.skill_library_syncs
    for select
    to authenticated
    using (library_id in (select skill_libraries.id from public.skill_libraries where skill_libraries.workspace_id in (select workspace_members.workspace_id from public.workspace_members where workspace_members.user_id = (select auth.uid()))));
```

Check `supabase/migrations/20261112150000_space_knowledge.sql` and `20261119194834_skill_library.sql` for house style and adjust if they differ (e.g. `on delete set null` on `created_by`).

- [ ] **Step 2: Apply and regenerate types**

Run: `pnpm exec supabase migration up --local && pnpm db:types`
Expected: the migration applies; `skill_libraries`, `skill_library_syncs` and the four `source_*` columns appear in the generated types.

- [ ] **Step 3: Check RLS by hand**

Run (local DB container `supabase_db_rerun`):

```bash
docker exec supabase_db_rerun psql -U postgres -c "select relname, relrowsecurity from pg_class where relname in ('skill_libraries','skill_library_syncs')"
```

Expected: both `t`.

- [ ] **Step 4: Typecheck and commit**

Run: `pnpm --filter rerun ts-check` (expected: no new errors).

```bash
git add supabase/migrations packages/db/src/database.types.ts apps/ui/app/api/database.types.ts
git commit -m "feat(db): skill libraries connected from GitHub"
```

(`git status` shows which generated types file changed; add whichever did.)

---

### Task 2: Errors and the library format

**Files:**
- Create: `apps/ui/lib/skill-libraries/errors.ts`
- Create: `apps/ui/lib/skill-libraries/format.ts`
- Test: `apps/ui/lib/skill-libraries/format.test.ts`

- [ ] **Step 1: Write `errors.ts`** (no test of its own: it is a type and a class)

```ts
export type LibraryErrorCode =
    | 'unauthorized'
    | 'no_access'
    | 'not_found'
    | 'rate_limited'
    | 'too_large'
    | 'unavailable'
    | 'connection_removed'
    | 'needs_reconnect'
    | 'unsupported_account'
    | 'branch_missing'
    | 'invalid_library'

export class LibraryError extends Error {
    constructor(
        readonly code: LibraryErrorCode,
        message: string,
    ) {
        super(message)
        this.name = 'LibraryError'
    }
}

export function libraryErrorOf(err: unknown): LibraryError {
    if (err instanceof LibraryError) return err
    return new LibraryError('unavailable', err instanceof Error ? err.message : 'The library could not be synced')
}
```

- [ ] **Step 2: Write the failing tests**

```ts
import { describe, expect, it } from 'vitest'
import { isSkillFolderName, parseLibraryManifest, skillContentHash } from './format'

const encode = (text: string) => new TextEncoder().encode(text)

describe('parseLibraryManifest', () => {
    it('reads format, name and description and ignores nested keys', () => {
        const result = parseLibraryManifest('format: 1\nname: Acme\ndescription: "Skills # for Acme"\nmaintainers:\n  - role: Architect\n')
        expect(result).toEqual({ ok: true, manifest: { format: 1, name: 'Acme', description: 'Skills # for Acme' } })
    })

    it('strips a trailing comment from an unquoted value', () => {
        const result = parseLibraryManifest('format: 1   # required\nname: Acme # shown in the store\n')
        expect(result).toMatchObject({ ok: true, manifest: { name: 'Acme' } })
    })

    it('treats a block scalar description as empty rather than ">"', () => {
        const result = parseLibraryManifest('format: 1\nname: Acme\ndescription: >\n  long text\n')
        expect(result).toMatchObject({ ok: true, manifest: { description: '' } })
    })

    it('says the file is missing', () => {
        expect(parseLibraryManifest(null)).toMatchObject({ ok: false, problem: 'missing' })
    })

    it('refuses a format it does not know', () => {
        expect(parseLibraryManifest('format: 2\nname: Acme\n')).toMatchObject({ ok: false, problem: 'unknown_format' })
    })

    it('needs a format and a name', () => {
        expect(parseLibraryManifest('name: Acme\n')).toMatchObject({ ok: false, problem: 'unreadable' })
        expect(parseLibraryManifest('format: 1\n')).toMatchObject({ ok: false, problem: 'unreadable' })
    })
})

describe('isSkillFolderName', () => {
    it('accepts lowercase words joined by hyphens', () => {
        expect(isSkillFolderName('weekly-status')).toBe(true)
        expect(isSkillFolderName('a1')).toBe(true)
    })

    it('refuses anything else', () => {
        for (const name of ['Weekly', 'weekly_status', '-x', 'x-', 'a--b', '', '.hidden']) expect(isSkillFolderName(name)).toBe(false)
    })
})

describe('skillContentHash', () => {
    const a = { path: 'SKILL.md', bytes: encode('one'), executable: false }
    const b = { path: 'scripts/run.sh', bytes: encode('two'), executable: true }

    it('does not depend on file order', () => {
        expect(skillContentHash([a, b])).toBe(skillContentHash([b, a]))
    })

    it('changes with content, path or the executable bit', () => {
        const base = skillContentHash([a, b])
        expect(skillContentHash([a, { ...b, bytes: encode('three') }])).not.toBe(base)
        expect(skillContentHash([a, { ...b, path: 'scripts/go.sh' }])).not.toBe(base)
        expect(skillContentHash([a, { ...b, executable: false }])).not.toBe(base)
    })
})
```

- [ ] **Step 3: Run to see them fail**

Run: `pnpm --filter rerun test lib/skill-libraries/format.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 4: Implement `format.ts`**

```ts
import { createHash } from 'node:crypto'
import type { SkillFile } from '@/lib/skills/archive'

export const LIBRARY_MANIFEST_FILE = 'rerun-library.yaml'
export const LIBRARY_FORMAT_VERSION = 1
export const MAX_LIBRARY_MANIFEST_BYTES = 64 * 1024

const SKILL_FOLDER_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export type LibraryManifest = { format: number; name: string; description: string }
export type LibraryManifestResult = { ok: true; manifest: LibraryManifest } | { ok: false; problem: 'missing' | 'unreadable' | 'unknown_format'; detail: string }

// Only top-level scalars are read: the format has nested keys (maintainers) this version ignores,
// and a full YAML parser is not worth a dependency for three fields.
function scalar(raw: string): string {
    const value = raw.trim()
    const quote = value[0]
    if (quote === '"' || quote === "'") {
        const end = value.indexOf(quote, 1)
        return end > 0 ? value.slice(1, end) : value.slice(1)
    }
    const bare = value.replace(/\s+#.*$/, '').trim()
    return bare === '>' || bare === '|' || bare.startsWith('>-') || bare.startsWith('|-') ? '' : bare
}

export function parseLibraryManifest(text: string | null): LibraryManifestResult {
    if (text === null) return { ok: false, problem: 'missing', detail: `No ${LIBRARY_MANIFEST_FILE} at the root of the repository` }
    const fields = new Map<string, string>()
    for (const line of text.split(/\r?\n/)) {
        const match = /^([A-Za-z][\w-]*):(.*)$/.exec(line)
        if (match) fields.set(match[1], scalar(match[2]))
    }
    const rawFormat = fields.get('format')
    const format = Number(rawFormat)
    if (!rawFormat || !Number.isInteger(format)) return { ok: false, problem: 'unreadable', detail: `${LIBRARY_MANIFEST_FILE} needs "format: ${LIBRARY_FORMAT_VERSION}"` }
    if (format !== LIBRARY_FORMAT_VERSION) return { ok: false, problem: 'unknown_format', detail: `This library uses format ${format}; this Rerun reads format ${LIBRARY_FORMAT_VERSION}` }
    const name = fields.get('name') ?? ''
    if (!name) return { ok: false, problem: 'unreadable', detail: `${LIBRARY_MANIFEST_FILE} needs a name` }
    return { ok: true, manifest: { format, name: name.slice(0, 100), description: (fields.get('description') ?? '').slice(0, 500) } }
}

export function isSkillFolderName(name: string): boolean {
    return SKILL_FOLDER_NAME.test(name)
}

const sha256 = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex')

// Same files, same hash, whatever order the tarball listed them in: a sync republishes a skill
// only when this changes.
export function skillContentHash(files: SkillFile[]): string {
    const lines = files
        .map(file => `${file.path}\0${file.executable ? 1 : 0}\0${sha256(file.bytes)}`)
        .sort()
        .join('\n')
    return sha256(lines)
}
```

- [ ] **Step 5: Run the tests**

Run: `pnpm --filter rerun test lib/skill-libraries/format.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/ui/lib/skill-libraries
git commit -m "feat(skills): read the Rerun library manifest and hash skill folders"
```

---

### Task 3: Reading a repository tarball

**Files:**
- Modify: `apps/ui/lib/skills/archive.ts` (export `walk` as `readFolderFiles`)
- Create: `apps/ui/lib/skill-libraries/repo-archive.ts`
- Test: `apps/ui/lib/skill-libraries/repo-archive.test.ts`

- [ ] **Step 1: Export the folder walker**

In `archive.ts`, rename `async function walk(` to `export async function readFolderFiles(` and update its two call sites (`walk(path, root)` inside it, `walk(out)` in `readSkillArchive`). No behaviour change.

Run: `pnpm --filter rerun test lib/skills/archive.test.ts` — expected PASS.

- [ ] **Step 2: Write the failing tests**

The fixtures are real tarballs built with `tar.create` from a temp folder laid out like GitHub's (`acme-lib-abc123/` at the top).

```ts
import { mkdir, mkdtemp, rm, symlink, writeFile, chmod } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { create } from 'tar'
import { afterEach, describe, expect, it } from 'vitest'
import { readLibraryTarball } from './repo-archive'

const SKILL_MD = '---\nname: "Weekly status"\ndescription: "x"\n---\n\nbody\n'
const dirs: string[] = []

async function tarball(files: Record<string, string>, extra?: (root: string) => Promise<void>): Promise<Uint8Array> {
    const dir = await mkdtemp(join(tmpdir(), 'repo-fixture-'))
    dirs.push(dir)
    const top = 'acme-lib-abc123'
    for (const [path, content] of Object.entries(files)) {
        const target = join(dir, top, path)
        await mkdir(dirname(target), { recursive: true })
        await writeFile(target, content)
        if (path.endsWith('.sh')) await chmod(target, 0o755)
    }
    await extra?.(join(dir, top))
    const chunks: Buffer[] = []
    for await (const chunk of create({ gzip: true, cwd: dir, portable: true }, [top]) as unknown as AsyncIterable<Buffer>) chunks.push(chunk)
    return new Uint8Array(Buffer.concat(chunks))
}

afterEach(async () => {
    await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

describe('readLibraryTarball', () => {
    it('keeps the manifest and each skill folder, with paths relative to the folder', async () => {
        const snapshot = await readLibraryTarball(
            await tarball({
                'rerun-library.yaml': 'format: 1\nname: Acme\n',
                'skills/weekly-status/SKILL.md': SKILL_MD,
                'skills/weekly-status/scripts/run.sh': '#!/bin/sh\necho hi\n',
                'README.md': 'ignored',
                'tests/weekly-status/ask.sh': 'ignored',
            }),
        )
        expect(snapshot.manifestText).toBe('format: 1\nname: Acme\n')
        expect(snapshot.problems).toEqual([])
        expect(snapshot.skills).toHaveLength(1)
        const [skill] = snapshot.skills
        expect(skill.path).toBe('skills/weekly-status')
        expect(skill.files.map(file => [file.path, file.executable])).toEqual([
            ['SKILL.md', false],
            ['scripts/run.sh', true],
        ])
    })

    it('counts coworkers and teams without reading them', async () => {
        const snapshot = await readLibraryTarball(
            await tarball({
                'rerun-library.yaml': 'format: 1\nname: Acme\n',
                'coworkers/delivery-pm/coworker.yaml': 'name: x',
                'coworkers/delivery-pm/SOUL.md': 'x',
                'coworkers/analyst/coworker.yaml': 'name: y',
                'teams/delivery/team.yaml': 'name: z',
            }),
        )
        expect(snapshot).toMatchObject({ coworkers: 2, teams: 1, skills: [] })
    })

    it('marks only the folder holding a link as invalid, and ignores links elsewhere', async () => {
        const snapshot = await readLibraryTarball(
            await tarball(
                {
                    'rerun-library.yaml': 'format: 1\nname: Acme\n',
                    'skills/good/SKILL.md': SKILL_MD,
                    'skills/bad/SKILL.md': SKILL_MD,
                },
                async root => {
                    await symlink('../good/SKILL.md', join(root, 'skills/bad/link.md'))
                    await mkdir(join(root, 'docs'))
                    await symlink('../README.md', join(root, 'docs/readme-link'))
                },
            ),
        )
        expect(snapshot.skills.map(skill => skill.path)).toEqual(['skills/good'])
        expect(snapshot.problems).toEqual([{ path: 'skills/bad', reason: expect.stringContaining('only files and folders') }])
    })

    it('reports a folder without SKILL.md and a folder with a bad name', async () => {
        const snapshot = await readLibraryTarball(
            await tarball({
                'rerun-library.yaml': 'format: 1\nname: Acme\n',
                'skills/no-skill-md/notes.md': 'x',
                'skills/Bad_Name/SKILL.md': SKILL_MD,
            }),
        )
        expect(snapshot.skills).toEqual([])
        expect(snapshot.problems).toEqual(
            expect.arrayContaining([
                { path: 'skills/no-skill-md', reason: 'No SKILL.md in this folder' },
                { path: 'skills/Bad_Name', reason: expect.stringContaining('lowercase') },
            ]),
        )
    })

    it('ignores a file directly under skills/', async () => {
        const snapshot = await readLibraryTarball(await tarball({ 'rerun-library.yaml': 'format: 1\nname: Acme\n', 'skills/README.md': 'notes', 'skills/a/SKILL.md': SKILL_MD }))
        expect(snapshot.problems).toEqual([])
        expect(snapshot.skills.map(skill => skill.path)).toEqual(['skills/a'])
    })

    it('throws a library error for an archive it cannot read', async () => {
        await expect(readLibraryTarball(new TextEncoder().encode('not a tarball'))).rejects.toMatchObject({ code: 'invalid_library' })
    })

    it('returns a null manifest when the file is missing', async () => {
        const snapshot = await readLibraryTarball(await tarball({ 'skills/a/SKILL.md': SKILL_MD }))
        expect(snapshot.manifestText).toBeNull()
    })
})
```

- [ ] **Step 3: Run to see them fail**

Run: `pnpm --filter rerun test lib/skill-libraries/repo-archive.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 4: Implement `repo-archive.ts`**

```ts
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { extract } from 'tar'
import { createSkillArchiveTally, SKILL_ARCHIVE_ROOT_FILE, type SkillArchiveTally } from '@rerun/contracts'
import { readFolderFiles, type SkillFile } from '@/lib/skills/archive'
import { LibraryError } from './errors'
import { isSkillFolderName, LIBRARY_MANIFEST_FILE, MAX_LIBRARY_MANIFEST_BYTES } from './format'

export const MAX_LIBRARY_KEPT_BYTES = 200 * 1024 * 1024
export const MAX_LIBRARY_SKILLS = 100

export type RepoSkillFolder = { path: string; files: SkillFile[] }
export type RepoSkillProblem = { path: string; reason: string }
export type RepoLibrarySnapshot = { manifestText: string | null; skills: RepoSkillFolder[]; problems: RepoSkillProblem[]; coworkers: number; teams: number }

type FolderState = { tally: SkillArchiveTally; error: string | null }

// The slash is required: a file directly under skills/ (a README) is not a skill folder.
const SKILL_ENTRY = /^skills\/([^/]+)\/(.*)$/
const PRESET_ENTRY = /^(coworkers|teams)\/([^/]+)\//

// A GitHub tarball holds the whole repository under one top folder. Only rerun-library.yaml and
// skills/*/ are kept; everything else (tests, docs, GitHub's pax_global_header) is dropped before
// any rule applies, so a link in docs/ never rejects the library. Each skill folder gets its own
// tally, the limits one uploaded skill has; a folder that breaks them is reported, not fatal.
export async function readLibraryTarball(tarball: Uint8Array): Promise<RepoLibrarySnapshot> {
    const dir = await mkdtemp(join(tmpdir(), 'rerun-library-'))
    try {
        const file = join(dir, 'repo.tar.gz')
        const out = join(dir, 'out')
        await mkdir(out)
        await writeFile(file, tarball)

        const folders = new Map<string, FolderState>()
        const coworkers = new Set<string>()
        const teams = new Set<string>()
        let kept = 0
        let refusal: string | null = null
        let manifestTooLarge = false

        await extract({
            file,
            cwd: out,
            strip: 1,
            // tar 7 hands the filter the original path; it strips only when writing.
            preserveOwner: false,
            // Never throw from here: node-tar calls the filter from its header parser.
            filter: (path, entry) => {
                if (refusal) return false
                const stripped = path.split('/').slice(1).join('/')
                const type = 'type' in entry ? entry.type : 'File'

                const preset = PRESET_ENTRY.exec(stripped)
                if (preset) {
                    ;(preset[1] === 'coworkers' ? coworkers : teams).add(preset[2])
                    return false
                }
                if (stripped === LIBRARY_MANIFEST_FILE) {
                    if (type !== 'File' || entry.size > MAX_LIBRARY_MANIFEST_BYTES) {
                        manifestTooLarge = true
                        return false
                    }
                    return true
                }
                const skill = SKILL_ENTRY.exec(stripped)
                if (!skill) return false
                const [, folder, rest = ''] = skill
                let state = folders.get(folder)
                if (!state) {
                    if (folders.size >= MAX_LIBRARY_SKILLS) {
                        refusal = `The library holds more than ${MAX_LIBRARY_SKILLS} skills`
                        return false
                    }
                    state = { tally: createSkillArchiveTally(), error: isSkillFolderName(folder) ? null : 'Folder names use lowercase letters, digits and hyphens' }
                    folders.set(folder, state)
                }
                if (state.error) return false
                const error = state.tally.add({ path: rest, type, size: entry.size })
                if (error) {
                    state.error = error
                    return false
                }
                if (type === 'File') {
                    kept += entry.size
                    if (kept > MAX_LIBRARY_KEPT_BYTES) {
                        refusal = `The library's skills are larger than ${MAX_LIBRARY_KEPT_BYTES / 1024 / 1024} MB`
                        return false
                    }
                }
                if ('type' in entry) entry.mode = type === 'Directory' || ((entry.mode ?? 0) & 0o111) ? 0o755 : 0o644
                return rest !== ''
            },
        }).catch(err => {
            throw new LibraryError('invalid_library', `The repository archive could not be read: ${err instanceof Error ? err.message : 'unknown error'}`)
        })
        if (refusal) throw new LibraryError(refusal.includes('MB') ? 'too_large' : 'invalid_library', refusal)

        const skills: RepoSkillFolder[] = []
        const problems: RepoSkillProblem[] = []
        for (const [folder, state] of [...folders].sort(([a], [b]) => (a < b ? -1 : 1))) {
            const path = `skills/${folder}`
            if (state.error) {
                problems.push({ path, reason: state.error })
                continue
            }
            const files = (await readFolderFiles(join(out, 'skills', folder)).catch(() => [])).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
            // Checked before the tally's own finish(), whose message speaks of an archive root.
            if (!files.some(entry => entry.path === SKILL_ARCHIVE_ROOT_FILE)) {
                problems.push({ path, reason: 'No SKILL.md in this folder' })
                continue
            }
            const error = state.tally.finish()
            if (error) {
                problems.push({ path, reason: error })
                continue
            }
            skills.push({ path, files })
        }

        const manifestText = manifestTooLarge ? '' : await readFile(join(out, LIBRARY_MANIFEST_FILE), 'utf8').catch(() => null)
        return { manifestText, skills, problems, coworkers: coworkers.size, teams: teams.size }
    } finally {
        await rm(dir, { recursive: true, force: true })
    }
}
```

Notes for the implementer:
- `readFolderFiles` of a folder that never got a file (only a directory entry) throws `ENOENT`; the `.catch(() => [])` turns that into "No SKILL.md".
- A too-large manifest returns `''`, which `parseLibraryManifest` reports as unreadable.
- If the test for the link inside `skills/bad` shows the link entry has `type: 'SymbolicLink'`, the tally's message is `"…": a skill holds only files and folders`; the test matches on `only files and folders`.

- [ ] **Step 5: Run the tests**

Run: `pnpm --filter rerun test lib/skill-libraries/repo-archive.test.ts lib/skills/archive.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/ui/lib/skills/archive.ts apps/ui/lib/skill-libraries
git commit -m "feat(skills): read a library repository tarball folder by folder"
```

---

### Task 4: The sync planner

**Files:**
- Create: `apps/ui/lib/skill-libraries/plan.ts`
- Test: `apps/ui/lib/skill-libraries/plan.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, expect, it } from 'vitest'
import { planLibrarySync, type ExistingLibrarySkill } from './plan'
import type { RepoLibrarySnapshot } from './repo-archive'

const file = (text: string) => ({ path: 'SKILL.md', bytes: new TextEncoder().encode(text), executable: false })
const snapshot = (skills: Record<string, string>, problems: { path: string; reason: string }[] = []): RepoLibrarySnapshot => ({
    manifestText: 'format: 1\nname: Acme\n',
    skills: Object.entries(skills).map(([path, text]) => ({ path, files: [file(text)] })),
    problems,
    coworkers: 0,
    teams: 0,
})
const hashes = { same: '' }

describe('planLibrarySync', () => {
    it('creates a folder it has never seen', () => {
        const plan = planLibrarySync({ snapshot: snapshot({ 'skills/a': 'one' }), existing: [], adoptions: {}, skippedPaths: [] })
        expect(plan).toEqual([{ kind: 'create', path: 'skills/a', files: expect.any(Array), hash: expect.any(String) }])
    })

    it('adopts the skill the admin chose to replace', () => {
        const plan = planLibrarySync({ snapshot: snapshot({ 'skills/a': 'one' }), existing: [], adoptions: { 'skills/a': 'skill-9' }, skippedPaths: [] })
        expect(plan).toEqual([{ kind: 'adopt', path: 'skills/a', skillId: 'skill-9', files: expect.any(Array), hash: expect.any(String) }])
    })

    it('updates a changed skill with its revision and tags, and only touches an unchanged one', () => {
        const first = planLibrarySync({ snapshot: snapshot({ 'skills/a': 'one' }), existing: [], adoptions: {}, skippedPaths: [] })[0]
        hashes.same = first.kind === 'create' ? first.hash : ''
        const existing: ExistingLibrarySkill[] = [
            { id: 's-a', name: 'A', sourcePath: 'skills/a', sourceHash: hashes.same, revision: 3, tags: ['ops'] },
            { id: 's-b', name: 'B', sourcePath: 'skills/b', sourceHash: 'old', revision: 1, tags: [] },
        ]
        const plan = planLibrarySync({ snapshot: snapshot({ 'skills/a': 'one', 'skills/b': 'two' }), existing, adoptions: {}, skippedPaths: [] })
        expect(plan).toEqual([
            { kind: 'touch', path: 'skills/a', skillId: 's-a', hash: hashes.same },
            { kind: 'update', path: 'skills/b', skillId: 's-b', currentRevision: 1, tags: [], files: expect.any(Array), hash: expect.any(String) },
        ])
    })

    it('detaches a skill whose folder left the repository', () => {
        const existing: ExistingLibrarySkill[] = [{ id: 's-gone', name: 'Gone', sourcePath: 'skills/gone', sourceHash: 'h', revision: 2, tags: [] }]
        expect(planLibrarySync({ snapshot: snapshot({}), existing, adoptions: {}, skippedPaths: [] })).toEqual([{ kind: 'detach', path: 'skills/gone', skillId: 's-gone' }])
    })

    it('moves a skill whose folder was renamed, keeping its id', () => {
        const md = '---\nname: "Weekly"\ndescription: "x"\n---\n\nbody\n'
        const existing: ExistingLibrarySkill[] = [{ id: 's-w', name: 'Weekly', sourcePath: 'skills/old-name', sourceHash: 'h', revision: 4, tags: ['ops'] }]
        const plan = planLibrarySync({ snapshot: snapshot({ 'skills/new-name': md }), existing, adoptions: {}, skippedPaths: [] })
        expect(plan).toEqual([{ kind: 'update', path: 'skills/new-name', skillId: 's-w', currentRevision: 4, tags: ['ops'], files: expect.any(Array), hash: expect.any(String) }])
    })

    it('puts detaches before creates', () => {
        const existing: ExistingLibrarySkill[] = [{ id: 's-x', name: 'X', sourcePath: 'skills/x', sourceHash: 'h', revision: 1, tags: [] }]
        const plan = planLibrarySync({ snapshot: snapshot({ 'skills/y': 'other' }), existing, adoptions: {}, skippedPaths: [] })
        expect(plan.map(step => step.kind)).toEqual(['detach', 'create'])
    })

    it('leaves out the folders the admin skipped at connect', () => {
        expect(planLibrarySync({ snapshot: snapshot({ 'skills/a': 'one' }), existing: [], adoptions: {}, skippedPaths: ['skills/a'] })).toEqual([])
    })

    it('keeps a skill whose folder is invalid, and reports why', () => {
        const existing: ExistingLibrarySkill[] = [{ id: 's-bad', name: 'Bad', sourcePath: 'skills/bad', sourceHash: 'h', revision: 2, tags: [] }]
        const plan = planLibrarySync({ snapshot: snapshot({}, [{ path: 'skills/bad', reason: 'too large' }]), existing, adoptions: {}, skippedPaths: [] })
        expect(plan).toEqual([{ kind: 'skip', path: 'skills/bad', reason: 'too large' }])
    })
})
```

- [ ] **Step 2: Run to see them fail**

Run: `pnpm --filter rerun test lib/skill-libraries/plan.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `plan.ts`**

```ts
import { parseSkillMeta } from '@/lib/presets/skill-markdown'
import type { SkillFile } from '@/lib/skills/archive'
import { skillContentHash } from './format'
import type { RepoLibrarySnapshot } from './repo-archive'

export type ExistingLibrarySkill = { id: string; name: string; sourcePath: string; sourceHash: string | null; revision: number; tags: string[] }

export type LibrarySyncStep =
    | { kind: 'create'; path: string; files: SkillFile[]; hash: string }
    | { kind: 'adopt'; path: string; skillId: string; files: SkillFile[]; hash: string }
    | { kind: 'update'; path: string; skillId: string; currentRevision: number; tags: string[]; files: SkillFile[]; hash: string }
    | { kind: 'touch'; path: string; skillId: string; hash: string }
    | { kind: 'detach'; path: string; skillId: string }
    | { kind: 'skip'; path: string; reason: string }

function skillNameOf(files: SkillFile[]): string {
    const skillMd = files.find(file => file.path === 'SKILL.md')
    return skillMd ? parseSkillMeta(new TextDecoder().decode(skillMd.bytes), '').name.trim().toLowerCase() : ''
}

// What one sync does, decided without I/O. A skill is never deleted by a sync: a folder that left
// the repository detaches its skill, which stays in the store as an ordinary one. A folder renamed
// in the repository (same SKILL.md name, new path) moves its skill instead of detaching it, so its
// coworker links stay. Detaches come first: they free the names the creates after them may need.
export function planLibrarySync(input: { snapshot: RepoLibrarySnapshot; existing: ExistingLibrarySkill[]; adoptions: Record<string, string>; skippedPaths: string[] }): LibrarySyncStep[] {
    const skipped = new Set(input.skippedPaths)
    const folders = input.snapshot.skills.filter(folder => !skipped.has(folder.path))
    const byPath = new Map(input.existing.map(skill => [skill.sourcePath, skill]))
    const present = new Set(input.snapshot.skills.map(folder => folder.path))
    const problemPaths = new Set(input.snapshot.problems.map(problem => problem.path))
    const leaving = input.existing.filter(skill => !present.has(skill.sourcePath) && !problemPaths.has(skill.sourcePath))
    const leavingByName = new Map(leaving.map(skill => [skill.name.toLowerCase(), skill]))
    const moved = new Set<string>()

    const steps: LibrarySyncStep[] = []
    const publishing: LibrarySyncStep[] = []
    for (const folder of folders) {
        const hash = skillContentHash(folder.files)
        const existing = byPath.get(folder.path)
        const renamedFrom = existing ? undefined : leavingByName.get(skillNameOf(folder.files))
        if (existing) {
            publishing.push(existing.sourceHash === hash ? { kind: 'touch', path: folder.path, skillId: existing.id, hash } : { kind: 'update', path: folder.path, skillId: existing.id, currentRevision: existing.revision, tags: existing.tags, files: folder.files, hash })
        } else if (renamedFrom) {
            moved.add(renamedFrom.id)
            publishing.push({ kind: 'update', path: folder.path, skillId: renamedFrom.id, currentRevision: renamedFrom.revision, tags: renamedFrom.tags, files: folder.files, hash })
        } else if (input.adoptions[folder.path]) {
            publishing.push({ kind: 'adopt', path: folder.path, skillId: input.adoptions[folder.path], files: folder.files, hash })
        } else {
            publishing.push({ kind: 'create', path: folder.path, files: folder.files, hash })
        }
    }

    for (const skill of leaving) if (!moved.has(skill.id)) steps.push({ kind: 'detach', path: skill.sourcePath, skillId: skill.id })
    steps.push(...publishing)
    for (const problem of input.snapshot.problems) steps.push({ kind: 'skip', path: problem.path, reason: problem.reason })
    return steps
}
```

- [ ] **Step 4: Run the tests**

Run: `pnpm --filter rerun test lib/skill-libraries/plan.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/ui/lib/skill-libraries
git commit -m "feat(skills): plan a library sync from a repository snapshot"
```

---

### Task 5: The GitHub client

**Files:**
- Create: `apps/ui/lib/skill-libraries/github.ts`
- Test: `apps/ui/lib/skill-libraries/github.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, expect, it, vi } from 'vitest'
import { githubLibraryClient } from './github'
import { LibraryError } from './errors'

function respond(status: number, body: unknown, headers: Record<string, string> = {}) {
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers })
}

describe('githubLibraryClient', () => {
    it('sends the token and reads the login', async () => {
        const fetchImpl = vi.fn(async () => respond(200, { login: 'octo' }))
        await expect(githubLibraryClient('tok', fetchImpl).getLogin()).resolves.toBe('octo')
        const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
        expect(url).toBe('https://api.github.com/user')
        expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok')
    })

    it('lists repositories across pages until a short page', async () => {
        const page = (count: number, offset: number) => Array.from({ length: count }, (_, index) => ({ name: `r${offset + index}`, owner: { login: 'acme' }, private: true, default_branch: 'main', pushed_at: null }))
        const fetchImpl = vi.fn().mockResolvedValueOnce(respond(200, page(100, 0))).mockResolvedValueOnce(respond(200, page(3, 100)))
        const repos = await githubLibraryClient('tok', fetchImpl).listRepositories()
        expect(repos).toHaveLength(103)
        expect(repos[0]).toEqual({ owner: 'acme', name: 'r0', private: true, defaultBranch: 'main', pushedAt: null })
    })

    it('reads a repository and its default branch', async () => {
        const client = githubLibraryClient('tok', vi.fn(async () => respond(200, { name: 'lib', owner: { login: 'acme' }, private: true, default_branch: 'trunk', pushed_at: null })))
        await expect(client.getRepository('acme', 'lib')).resolves.toMatchObject({ defaultBranch: 'trunk' })
    })

    it('returns null for a missing file and its text otherwise', async () => {
        const client = githubLibraryClient('tok', vi.fn().mockResolvedValueOnce(respond(404, {})).mockResolvedValueOnce(respond(200, 'format: 1\n')))
        await expect(client.readFile('acme', 'lib', 'rerun-library.yaml', 'main')).resolves.toBeNull()
        await expect(client.readFile('acme', 'lib', 'rerun-library.yaml', 'main')).resolves.toBe('format: 1\n')
    })

    it('resolves a branch to its commit sha and first message line', async () => {
        const client = githubLibraryClient('tok', vi.fn(async () => respond(200, { sha: 'abc', commit: { message: 'fix: one\n\nmore' } })))
        await expect(client.resolveCommit('acme', 'lib', 'feature/x')).resolves.toEqual({ sha: 'abc', message: 'fix: one' })
    })

    it.each([
        [401, {}, 'unauthorized'],
        [403, { 'x-ratelimit-remaining': '0' }, 'rate_limited'],
        [429, { 'retry-after': '30' }, 'rate_limited'],
        [403, {}, 'no_access'],
        [404, {}, 'not_found'],
        [502, {}, 'unavailable'],
    ])('maps %s %o to %s', async (status, headers, code) => {
        const client = githubLibraryClient('tok', vi.fn(async () => respond(status, {}, headers)))
        await expect(client.getLogin()).rejects.toMatchObject({ code })
    })

    it('refuses a tarball over the size cap', async () => {
        const big = new Uint8Array(10)
        const client = githubLibraryClient('tok', vi.fn(async () => new Response(big, { status: 200 })), { maxTarballBytes: 5 })
        await expect(client.downloadTarball('acme', 'lib', 'abc')).rejects.toBeInstanceOf(LibraryError)
    })
})
```

- [ ] **Step 2: Run to see them fail**

Run: `pnpm --filter rerun test lib/skill-libraries/github.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `github.ts`**

```ts
import { LibraryError } from './errors'
import { MAX_LIBRARY_MANIFEST_BYTES } from './format'

export type GithubRepository = { owner: string; name: string; private: boolean; defaultBranch: string; pushedAt: string | null }
export type GithubCommit = { sha: string; message: string }

const API = 'https://api.github.com'
const MAX_REPOSITORY_PAGES = 3
export const MAX_LIBRARY_TARBALL_BYTES = 100 * 1024 * 1024

const segment = (value: string) => encodeURIComponent(value)
const refPath = (ref: string) => ref.split('/').map(encodeURIComponent).join('/')

export function githubErrorOf(response: Pick<Response, 'status' | 'headers'>): LibraryError {
    const { status, headers } = response
    if (status === 401) return new LibraryError('unauthorized', 'GitHub refused the account. Reconnect it.')
    if ((status === 403 || status === 429) && (headers.get('x-ratelimit-remaining') === '0' || headers.has('retry-after'))) return new LibraryError('rate_limited', 'GitHub asked to slow down. The next sync retries.')
    if (status === 403) return new LibraryError('no_access', 'This account cannot read the repository.')
    if (status === 404) return new LibraryError('not_found', 'Not found, or this account cannot see it.')
    return new LibraryError('unavailable', `GitHub answered ${status}.`)
}

async function readCapped(response: Response, max: number): Promise<Uint8Array> {
    const declared = Number(response.headers.get('content-length') ?? 0)
    if (declared > max) throw new LibraryError('too_large', 'The repository is too large to read as a library.')
    const reader = response.body?.getReader()
    if (!reader) return new Uint8Array()
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > max) {
            await reader.cancel().catch(() => {})
            throw new LibraryError('too_large', 'The repository is too large to read as a library.')
        }
        chunks.push(value)
    }
    const out = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
        out.set(chunk, offset)
        offset += chunk.byteLength
    }
    return out
}

export function githubLibraryClient(token: string, fetchImpl: typeof fetch = fetch, options: { maxTarballBytes?: number } = {}) {
    async function call(path: string, accept = 'application/vnd.github+json'): Promise<Response> {
        let response: Response
        try {
            response = await fetchImpl(`${API}${path}`, {
                headers: { authorization: `Bearer ${token}`, accept, 'x-github-api-version': '2022-11-28', 'user-agent': 'rerun-skill-library' },
                redirect: 'follow',
            })
        } catch {
            throw new LibraryError('unavailable', 'GitHub could not be reached.')
        }
        if (!response.ok) throw githubErrorOf(response)
        return response
    }

    return {
        async getLogin(): Promise<string> {
            const body = (await (await call('/user')).json()) as { login?: string }
            return body.login ?? ''
        },

        async listRepositories(): Promise<GithubRepository[]> {
            const repos: GithubRepository[] = []
            for (let page = 1; page <= MAX_REPOSITORY_PAGES; page += 1) {
                const rows = (await (await call(`/user/repos?per_page=100&page=${page}&sort=pushed&affiliation=owner,collaborator,organization_member`)).json()) as {
                    name: string
                    owner: { login: string }
                    private: boolean
                    default_branch: string
                    pushed_at: string | null
                }[]
                repos.push(...rows.map(row => ({ owner: row.owner.login, name: row.name, private: row.private, defaultBranch: row.default_branch, pushedAt: row.pushed_at })))
                if (rows.length < 100) break
            }
            return repos
        },

        async getRepository(owner: string, repo: string): Promise<GithubRepository> {
            const row = (await (await call(`/repos/${segment(owner)}/${segment(repo)}`)).json()) as { name: string; owner: { login: string }; private: boolean; default_branch: string; pushed_at: string | null }
            return { owner: row.owner.login, name: row.name, private: row.private, defaultBranch: row.default_branch, pushedAt: row.pushed_at }
        },

        async listBranches(owner: string, repo: string): Promise<string[]> {
            const rows = (await (await call(`/repos/${segment(owner)}/${segment(repo)}/branches?per_page=100`)).json()) as { name: string }[]
            return rows.map(row => row.name)
        },

        async readFile(owner: string, repo: string, path: string, ref: string): Promise<string | null> {
            try {
                const response = await call(`/repos/${segment(owner)}/${segment(repo)}/contents/${refPath(path)}?ref=${encodeURIComponent(ref)}`, 'application/vnd.github.raw')
                return new TextDecoder().decode(await readCapped(response, MAX_LIBRARY_MANIFEST_BYTES))
            } catch (err) {
                if (err instanceof LibraryError && err.code === 'not_found') return null
                throw err
            }
        },

        async resolveCommit(owner: string, repo: string, ref: string): Promise<GithubCommit> {
            const body = (await (await call(`/repos/${segment(owner)}/${segment(repo)}/commits/${refPath(ref)}`)).json()) as { sha: string; commit: { message: string } }
            return { sha: body.sha, message: body.commit.message.split('\n')[0].slice(0, 200) }
        },

        async downloadTarball(owner: string, repo: string, sha: string): Promise<Uint8Array> {
            return readCapped(await call(`/repos/${segment(owner)}/${segment(repo)}/tarball/${segment(sha)}`), options.maxTarballBytes ?? MAX_LIBRARY_TARBALL_BYTES)
        },
    }
}

export type GithubLibraryClient = ReturnType<typeof githubLibraryClient>
```

- [ ] **Step 4: Run the tests**

Run: `pnpm --filter rerun test lib/skill-libraries/github.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/ui/lib/skill-libraries
git commit -m "feat(skills): a GitHub client for reading skill libraries"
```

---

## Chunk 2: Services

### Task 6: Publishing carries a source; library skills are read-only

**Files:**
- Modify: `apps/ui/app/api/_services/library-skill.service.ts`
- Modify: `apps/ui/app/api/_actions/library-skill.actions.ts`
- Test: `apps/ui/app/api/_services/library-skill.service.test.ts`, `apps/ui/app/api/_actions/library-skill.actions.test.ts`

- [ ] **Step 1: Write the failing service tests** (append to `library-skill.service.test.ts`)

```ts
describe('publishLibrarySkillRevision from a library', () => {
    beforeEach(() => vi.clearAllMocks())

    it('writes the source columns with the revision', async () => {
        const db = fakeSupabase((table, calls) => (table === 'library_skills' && hasWrite(calls, 'insert') ? { data: { id: 'new-id' } } : undefined))
        await publishLibrarySkillRevision(asClient(db), { workspaceId: 7, userId: null, skillId: null, currentRevision: 0, files, tags: [], source: { libraryId: 'lib-1', path: 'skills/weekly', sha: 'abc', hash: 'h1' } })
        expect(db.writes('library_skills')[0].payload).toMatchObject({ created_by: null, source_library_id: 'lib-1', source_path: 'skills/weekly', source_sha: 'abc', source_hash: 'h1' })
    })

    it('says a name clash with a code', async () => {
        const db = fakeSupabase(table => (table === 'library_skills' ? { data: null, error: NAME_INDEX_VIOLATION } : undefined))
        const result = await publishLibrarySkillRevision(asClient(db), { workspaceId: 7, userId: 'u1', skillId: null, currentRevision: 0, files, tags: [] })
        expect(result).toMatchObject({ ok: false, code: 'name_taken' })
    })
})
```

Check how the existing NAME_INDEX_VIOLATION test feeds the error and copy its resolver shape if it differs.

- [ ] **Step 2: Run to see them fail**

Run: `pnpm --filter rerun test app/api/_services/library-skill.service.test.ts`
Expected: FAIL (type error on `userId: null` / `source`, missing `code`).

Existing assertions that use `toEqual({ ok: false, error: … })` on a `PublishResult` (e.g. the stale-revision test near line 41) break once `code` exists: change them to include the code (`code: 'stale'`, …) rather than loosening them to `toMatchObject`. `grep -n "ok: false" apps/ui/app/api/_services/library-skill.service.test.ts apps/ui/app/api/_actions/*.test.ts` finds them.

- [ ] **Step 3: Change the service**

In `library-skill.service.ts`:

1. `PublishResult` becomes:

```ts
export type PublishFailureCode = 'name_taken' | 'stale' | 'deleting' | 'invalid' | 'failed'
export type PublishResult = { ok: true; skillId: string; revision: number } | { ok: false; error: string; code: PublishFailureCode }
export type LibrarySkillSource = { libraryId: string; path: string; sha: string; hash: string }
```

2. `publishLibrarySkillRevision` params: `userId: string | null` and `source?: LibrarySkillSource`. Every `return { ok: false, error }` gets its code: invalid folder → `'invalid'`; `nameTaken(error)` → `'name_taken'`; other DB error → `'failed'`; stale save → `'stale'` or `'deleting'` (make `staleSaveError` return `{ error, code }`).

3. When `params.source` is set, add to `fields`:

```ts
...(params.source ? { source_library_id: params.source.libraryId, source_path: params.source.path, source_sha: params.source.sha, source_hash: params.source.hash } : {}),
```

4. `LIBRARY_SKILL_COLUMNS` gains `'source_library_id'`; `LibrarySkillView` gains `sourceLibraryId: string | null` set from the row.

5. Add two small writes used by the sync:

```ts
export async function touchLibrarySkillSource(supabase: SupabaseClient<Database>, skillId: string, sha: string): Promise<void> {
    await supabase.from('library_skills').update<LibrarySkillUpdate>({ source_sha: sha }).eq('id', skillId)
}

export async function detachLibrarySkills(supabase: SupabaseClient<Database>, skillIds: string[]): Promise<void> {
    if (skillIds.length === 0) return
    await supabase.from('library_skills').update<LibrarySkillUpdate>({ source_library_id: null, source_path: null, source_sha: null, source_hash: null }).in('id', skillIds)
}
```

- [ ] **Step 4: Write the failing action tests** (append to `library-skill.actions.test.ts`, following how that file mocks `requireAdminContext` and the service)

Two cases: `saveLibrarySkillAction` with a `skillId` whose row has `source_library_id` returns `{ ok: false, error: 'This skill comes from a library. Edit it in GitHub.' }` and publishes nothing; `deleteLibrarySkillAction` on such a skill returns the same error and marks nothing deleting.

- [ ] **Step 5: Guard the actions**

In `library-skill.actions.ts` add:

```ts
const FROM_LIBRARY = 'This skill comes from a library. Edit it in GitHub.'
```

In `saveLibrarySkillAction`, after parsing fields and when `fields.data.skillId` is set: read the skill with `getLibrarySkill(ctx.supabase, ctx.workspace.id, skillId)`; if it is null return `SKILL_GONE`; if `skill.sourceLibraryId` return `FROM_LIBRARY`. In `deleteLibrarySkillAction` read the skill once (it already does) and return `FROM_LIBRARY` when `sourceLibraryId` is set. `saveLibrarySkillAction` passes `userId: ctx.userId` as before.

- [ ] **Step 6: Run the tests and typecheck**

Run: `pnpm --filter rerun test app/api/_services/library-skill.service.test.ts app/api/_actions/library-skill.actions.test.ts && pnpm --filter rerun ts-check`
Expected: PASS, no type errors (fix callers that read `result.error` only; they keep working).

- [ ] **Step 7: Commit**

```bash
git add apps/ui/app/api
git commit -m "feat(skills): publish a library skill with its source and keep it read-only"
```

---

### Task 7: Reaching GitHub through a workspace connection

**Files:**
- Create: `apps/ui/app/api/_services/github-library-access.ts`
- Test: `apps/ui/app/api/_services/github-library-access.test.ts`

- [ ] **Step 1: Write the failing tests**

Mock `@/supabase/serviceRole` (return a `fakeSupabase` client), and `@/app/api/_services/global-apps.service` (`ensureGlobalOauthAccess`, `markGlobalNeedsReconnect`). Cases:

1. An OAuth `github` connection returns a client using `bundle.accessToken`; the row was read with filters `{ id, workspace_id, service_slug: 'github' }` (assert on the recorded `eq` calls).
2. A key connection uses `secrets.GITHUB_PAT`.
3. No row → `LibraryError` `connection_removed`.
4. `status: 'needs_reconnect'` → `needs_reconnect`, without calling `ensureGlobalOauthAccess`.
5. `ensureGlobalOauthAccess` throws → `markGlobalNeedsReconnect(id)` called, `needs_reconnect` thrown.
6. A composio connection → `unsupported_account`.
7. `withGithub(workspaceId, connectionId, work)`: when `work` throws `LibraryError('unauthorized')`, `markGlobalNeedsReconnect` is called and the error is rethrown.
8. `listGithubAccounts(workspaceId)` returns `oauth` and `key` connections that are not `connecting`, as `{ id, label, status }`, ordered by `created_at`.

- [ ] **Step 2: Run to see them fail**

Run: `pnpm --filter rerun test app/api/_services/github-library-access.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement**

```ts
import { ensureGlobalOauthAccess, markGlobalNeedsReconnect } from '@/app/api/_services/global-apps.service'
import { LibraryError } from '@/lib/skill-libraries/errors'
import { githubLibraryClient, type GithubLibraryClient } from '@/lib/skill-libraries/github'
import { createServiceRoleClient } from '@/supabase/serviceRole'
import { selectMany, selectMaybeSingle } from '@/supabase/supabase-helpers'

// A library reads GitHub with the token of one of the workspace's `github` connections. The token
// is read here, on the server, and never leaves it: not to the browser, not to an engine.

export const GITHUB_SLUG = 'github'

export type GithubAccount = { id: string; label: string; status: 'connected' | 'needs_reconnect' }

export async function listGithubAccounts(workspaceId: number): Promise<GithubAccount[]> {
    const { data } = await selectMany(createServiceRoleClient(), 'global_app_connections', ['id', 'label', 'status', 'kind'] as const, { workspace_id: workspaceId, service_slug: GITHUB_SLUG, kind: ['oauth', 'key'] }, { column: 'created_at' })
    return (data ?? []).filter(row => row.status !== 'connecting').map(row => ({ id: row.id, label: row.label, status: row.status === 'needs_reconnect' ? 'needs_reconnect' : 'connected' }))
}

async function githubToken(workspaceId: number, connectionId: string): Promise<string> {
    const { data: row } = await selectMaybeSingle(createServiceRoleClient(), 'global_app_connections', ['id', 'kind', 'status', 'secrets', 'oauth'] as const, { id: connectionId, workspace_id: workspaceId, service_slug: GITHUB_SLUG })
    if (!row) throw new LibraryError('connection_removed', 'The GitHub account this library used was removed.')
    if (row.status === 'needs_reconnect') throw new LibraryError('needs_reconnect', 'The GitHub account needs to be reconnected.')
    if (row.kind === 'key') {
        const token = (row.secrets as Record<string, unknown> | null)?.GITHUB_PAT
        if (typeof token === 'string' && token) return token
        throw new LibraryError('unsupported_account', 'This GitHub account has no token.')
    }
    if (row.kind === 'oauth') {
        try {
            return (await ensureGlobalOauthAccess({ id: row.id, oauth: row.oauth })).accessToken
        } catch {
            await markGlobalNeedsReconnect(row.id)
            throw new LibraryError('needs_reconnect', 'The GitHub account needs to be reconnected.')
        }
    }
    throw new LibraryError('unsupported_account', 'This kind of GitHub account cannot read libraries.')
}

export async function withGithub<T>(workspaceId: number, connectionId: string, work: (github: GithubLibraryClient) => Promise<T>): Promise<T> {
    const github = githubLibraryClient(await githubToken(workspaceId, connectionId))
    try {
        return await work(github)
    } catch (err) {
        if (err instanceof LibraryError && err.code === 'unauthorized') await markGlobalNeedsReconnect(connectionId)
        throw err
    }
}
```

Check that the `Filters` type accepts an array for `kind` (array = IN, per `CLAUDE.md`) and the order argument shape against `packages/db/src/helpers.ts:202`.

- [ ] **Step 4: Run the tests**

Run: `pnpm --filter rerun test app/api/_services/github-library-access.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/ui/app/api/_services/github-library-access.ts apps/ui/app/api/_services/github-library-access.test.ts
git commit -m "feat(skills): reach GitHub through a workspace GitHub connection"
```

---

### Task 8: The sync service

**Files:**
- Create: `apps/ui/app/api/_services/skill-library-sync.service.ts`
- Test: `apps/ui/app/api/_services/skill-library-sync.service.test.ts`

- [ ] **Step 1: Write the failing tests**

Mock: `@rerun/cloud/tasks` (`triggerTask`), `@/supabase/serviceRole` (a `fakeSupabase` whose resolver serves the library row, existing skills, the adoption target), `./github-library-access` (`withGithub` calls `work` with a fake client: `resolveCommit`, `downloadTarball`), `@/lib/skill-libraries/repo-archive` (`readLibraryTarball` returns a snapshot), `./library-skill.service` (`publishLibrarySkillRevision`, `touchLibrarySkillSource`, `detachLibrarySkills`), `./library-skill-sync.service` (`syncLibrarySkill`). Cases:

1. **claim:** `claimLibrarySync('lib-1', 'manual')` issues an `update` on `skill_libraries` with an `or` filter naming `syncing_since.is.null`, and when the update returns a row it inserts a `skill_library_syncs` row with the same id and `trigger: 'manual'`; returns `{ claimed: true, syncId }`.
2. **claim held:** the update returns `[]` → no insert; returns `{ claimed: false, syncId: <the row's syncing_run_id> }`.
3. **run, new skill:** snapshot with one folder, no existing skills → `publishLibrarySkillRevision` called with `skillId: null`, `userId` = library `created_by`, `source: { libraryId, path, sha, hash }`; `syncLibrarySkill` called with the new id; sync row closed with `outcome: 'published'` and `summary.added = ['Weekly status']` (`added` and `updated` hold SKILL.md names, `detached` and `skipped` hold paths); library updated with `status: 'ok'`, `synced_sha`, `pending_sha: null`, `pending_adoptions: null`.
4. **run, name taken:** publish returns `{ ok: false, code: 'name_taken' }` → outcome `partial`, summary skipped `[{ path, reason: 'name_taken' }]`, library still `ok`.
5. **run, unchanged schedule:** trigger `schedule` and `resolveCommit` returns `synced_sha` → no download, outcome `unchanged`.
6. **run, pinned sha gone:** `pending_sha` set and `resolveCommit(pending_sha)` throws `not_found` → falls back to the branch.
7. **run, branch gone:** `resolveCommit(branch)` throws `not_found` → library `status: 'error'`, `status_detail.code: 'branch_missing'`, outcome `failed`, skills untouched.
8. **run, bad manifest:** snapshot `manifestText: null` → `invalid_library`.
9. **run, rate limited:** `resolveCommit` throws `rate_limited` → outcome `failed`, library status **not** changed to error.
10. **release:** the final `update` clearing `syncing_since` filters on `syncing_run_id = syncId`.
11. **adopt:** `pending_adoptions: { 'skills/a': 'skill-9' }`, the adoption target exists with `source_library_id` null → publish with `skillId: 'skill-9'`, its `currentRevision` and `tags`.
12. **schedule pass:** `syncDueLibraries()` claims each library with `auto_sync` and a `connection_id` and calls `triggerTask('skill-library-sync', { libraryId, syncId }, { idempotencyKey: syncId })` for each claimed one; a held claim triggers nothing; a library without connection is not claimed.
13. **stale takeover:** when the claim succeeds over a previous `syncing_run_id`, that sync row is updated to `outcome: 'failed'` only where `outcome` is null.
14. **effectiveSyncOutcome:** a row without outcome older than 15 minutes reads `failed` / abandoned; a younger one reads null.
15. **unreadable archive:** `readLibraryTarball` rejects with `LibraryError('invalid_library')` → library `status: 'error'` (not transient).

- [ ] **Step 2: Run to see them fail**

Run: `pnpm --filter rerun test app/api/_services/skill-library-sync.service.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement**

```ts
import type { Database } from '@/app/api/database.types'
import { withGithub } from '@/app/api/_services/github-library-access'
import { detachLibrarySkills, publishLibrarySkillRevision, touchLibrarySkillSource } from '@/app/api/_services/library-skill.service'
import { syncLibrarySkill } from '@/app/api/_services/library-skill-sync.service'
import { LibraryError, libraryErrorOf } from '@/lib/skill-libraries/errors'
import { parseLibraryManifest } from '@/lib/skill-libraries/format'
import { planLibrarySync } from '@/lib/skill-libraries/plan'
import { readLibraryTarball } from '@/lib/skill-libraries/repo-archive'
import { parseSkillMeta } from '@/lib/presets/skill-markdown'
import { randomUuid } from '@/lib/random-uuid'
import { triggerTask } from '@rerun/cloud/tasks'
import { createServiceRoleClient } from '@/supabase/serviceRole'
import { selectMany, selectMaybeSingle } from '@/supabase/supabase-helpers'

type LibraryUpdate = Database['public']['Tables']['skill_libraries']['Update']
type SyncInsert = Database['public']['Tables']['skill_library_syncs']['Insert']
type SyncUpdate = Database['public']['Tables']['skill_library_syncs']['Update']

export type SyncTrigger = 'connect' | 'schedule' | 'manual'
export type SyncStage = 'queued' | 'fetching' | 'reading' | 'publishing' | 'updating' | 'done'
export type SyncOutcome = 'published' | 'unchanged' | 'partial' | 'failed'
export type SyncSummary = { added: string[]; updated: string[]; detached: string[]; skipped: { path: string; reason: string }[] }

// Longer than the Trigger task's 10-minute maximum: a claim this old belongs to a run that died.
export const CLAIM_STALE_MS = 15 * 60_000
const HISTORY_KEPT = 50

// Errors that say nothing about the library: the next scheduled run simply tries again. Only the
// GitHub client and libraryErrorOf produce 'unavailable', for network failures and 5xx answers;
// repo-archive throws its own codes, so a broken library is never retried silently.
const TRANSIENT = new Set(['rate_limited', 'unavailable'])

const LIBRARY_COLUMNS = ['id', 'workspace_id', 'connection_id', 'repo_owner', 'repo_name', 'branch', 'synced_sha', 'pending_sha', 'pending_adoptions', 'skipped_paths', 'created_by'] as const

export function isClaimFresh(syncingSince: string | null, now = Date.now()): boolean {
    return !!syncingSince && now - new Date(syncingSince).getTime() < CLAIM_STALE_MS
}

export async function claimLibrarySync(libraryId: string, trigger: SyncTrigger): Promise<{ claimed: boolean; syncId: string | null }> {
    const supabase = createServiceRoleClient()
    const syncId = randomUuid()
    const now = new Date()
    const staleBefore = new Date(now.getTime() - CLAIM_STALE_MS).toISOString()
    const { data: before } = await selectMaybeSingle(supabase, 'skill_libraries', ['syncing_run_id'] as const, { id: libraryId })
    const { data } = await supabase
        .from('skill_libraries')
        .update<LibraryUpdate>({ syncing_since: now.toISOString(), syncing_run_id: syncId })
        .eq('id', libraryId)
        .or(`syncing_since.is.null,syncing_since.lt.${staleBefore}`)
        .select('id')
    if (!data?.length) {
        const { data: row } = await selectMaybeSingle(supabase, 'skill_libraries', ['syncing_run_id'] as const, { id: libraryId })
        return { claimed: false, syncId: row?.syncing_run_id ?? null }
    }
    // Taking over a stale claim: the run that held it died without closing its row.
    if (before?.syncing_run_id) await closeAbandonedSync(before.syncing_run_id)
    await supabase.from('skill_library_syncs').insert<SyncInsert>({ id: syncId, library_id: libraryId, trigger, stage: 'queued' })
    return { claimed: true, syncId }
}

const ABANDONED = { code: 'unavailable', message: 'The sync stopped before it finished. The next one tries again.' }

export async function closeAbandonedSync(syncId: string): Promise<void> {
    await createServiceRoleClient().from('skill_library_syncs').update<SyncUpdate>({ stage: 'done', outcome: 'failed', error: ABANDONED, finished_at: new Date().toISOString() }).eq('id', syncId).is('outcome', null)
}

// A row nobody will ever close (its run died) reads as failed once its claim would be stale, so a
// screen polling it always stops.
export function effectiveSyncOutcome(row: { outcome: string | null; started_at: string }, now = Date.now()): { outcome: string | null; abandoned: boolean } {
    if (row.outcome) return { outcome: row.outcome, abandoned: false }
    return now - new Date(row.started_at).getTime() > CLAIM_STALE_MS ? { outcome: 'failed', abandoned: true } : { outcome: null, abandoned: false }
}

function skillNameOf(files: { path: string; bytes: Uint8Array }[], fallback: string): string {
    const skillMd = files.find(file => file.path === 'SKILL.md')
    return skillMd ? parseSkillMeta(new TextDecoder().decode(skillMd.bytes), fallback).name.trim() || fallback : fallback
}

export async function runLibrarySync(libraryId: string, syncId: string): Promise<SyncOutcome> {
    const supabase = createServiceRoleClient()
    const setStage = (stage: SyncStage) => supabase.from('skill_library_syncs').update<SyncUpdate>({ stage }).eq('id', syncId)
    const { data: sync } = await selectMaybeSingle(supabase, 'skill_library_syncs', ['trigger'] as const, { id: syncId })
    const { data: library } = await selectMaybeSingle(supabase, 'skill_libraries', LIBRARY_COLUMNS, { id: libraryId })
    if (!library || !sync) return 'failed'

    const summary: SyncSummary = { added: [], updated: [], detached: [], skipped: [] }
    let outcome: SyncOutcome = 'failed'
    let commit: { sha: string; message: string } | null = null
    let failure: LibraryError | null = null

    try {
        if (!library.connection_id) throw new LibraryError('connection_removed', 'The GitHub account this library used was removed.')
        const connectionId = library.connection_id
        const { owner, repo } = { owner: library.repo_owner, repo: library.repo_name }
        await setStage('fetching')

        const snapshot = await withGithub(library.workspace_id, connectionId, async github => {
            if (library.pending_sha) {
                commit = await github.resolveCommit(owner, repo, library.pending_sha).catch(err => {
                    if (err instanceof LibraryError && err.code === 'not_found') return null
                    throw err
                })
            }
            commit ??= await github.resolveCommit(owner, repo, library.branch).catch(err => {
                if (err instanceof LibraryError && err.code === 'not_found') throw new LibraryError('branch_missing', `The branch "${library.branch}" is gone.`)
                throw err
            })
            if (sync.trigger === 'schedule' && commit.sha === library.synced_sha) return null
            await setStage('reading')
            return readLibraryTarball(await github.downloadTarball(owner, repo, commit.sha))
        })
        const resolved = commit as { sha: string; message: string } | null
        if (!resolved) throw new Error('unreachable: no commit')

        if (!snapshot) {
            outcome = 'unchanged'
        } else {
            const manifest = parseLibraryManifest(snapshot.manifestText)
            if (!manifest.ok) throw new LibraryError('invalid_library', manifest.detail)

            const { data: existingRows } = await selectMany(supabase, 'library_skills', ['id', 'name', 'source_path', 'source_hash', 'revision', 'tags'] as const, { source_library_id: libraryId, deleting_at: { isNull: true } })
            const existing = (existingRows ?? []).map(row => ({ id: row.id, name: row.name, sourcePath: row.source_path ?? '', sourceHash: row.source_hash, revision: row.revision, tags: Array.isArray(row.tags) ? (row.tags as string[]) : [] }))
            const adoptions = (library.pending_adoptions ?? {}) as Record<string, string>
            const skippedPaths = Array.isArray(library.skipped_paths) ? (library.skipped_paths as string[]) : []
            const steps = planLibrarySync({ snapshot, existing, adoptions, skippedPaths })

            await setStage('publishing')
            const changed: string[] = []
            const toDetach: string[] = []
            for (const step of steps) {
                const source = 'hash' in step ? { libraryId, path: step.path, sha: resolved.sha, hash: step.hash } : null
                if (step.kind === 'skip') summary.skipped.push({ path: step.path, reason: step.reason })
                else if (step.kind === 'touch') await touchLibrarySkillSource(supabase, step.skillId, resolved.sha)
                else if (step.kind === 'detach') {
                    // At once, not batched at the end: the planner put detaches first so the names
                    // they free are free when the creates after them publish.
                    await detachLibrarySkills(supabase, [step.skillId])
                    toDetach.push(step.skillId)
                    summary.detached.push(step.path)
                } else {
                    let skillId: string | null = null
                    let currentRevision = 0
                    let tags: string[] = []
                    if (step.kind === 'update') ({ skillId, currentRevision, tags } = step)
                    if (step.kind === 'adopt') {
                        const { data: target } = await selectMaybeSingle(supabase, 'library_skills', ['id', 'revision', 'tags'] as const, { id: step.skillId, workspace_id: library.workspace_id, source_library_id: { isNull: true }, deleting_at: { isNull: true } })
                        if (target) {
                            skillId = target.id
                            currentRevision = target.revision
                            tags = Array.isArray(target.tags) ? (target.tags as string[]) : []
                        }
                    }
                    const result = await publishLibrarySkillRevision(supabase, { workspaceId: library.workspace_id, userId: library.created_by, skillId, currentRevision, files: step.files, tags, source: source! })
                    if (!result.ok) {
                        summary.skipped.push({ path: step.path, reason: result.code === 'name_taken' ? 'name_taken' : result.error })
                        continue
                    }
                    changed.push(result.skillId)
                    ;(skillId ? summary.updated : summary.added).push(skillNameOf(step.files, step.path))
                }
            }
            await setStage('updating')
            for (const skillId of changed) await syncLibrarySkill(skillId).catch(() => undefined)

            await supabase
                .from('skill_libraries')
                .update<LibraryUpdate>({ name: manifest.manifest.name, description: manifest.manifest.description })
                .eq('id', libraryId)
            outcome = summary.skipped.length > 0 ? 'partial' : changed.length > 0 || toDetach.length > 0 ? 'published' : 'unchanged'
        }

        await supabase
            .from('skill_libraries')
            .update<LibraryUpdate>({ synced_sha: resolved.sha, synced_at: new Date().toISOString(), status: 'ok', status_detail: null, pending_sha: null, pending_adoptions: null, updated_at: new Date().toISOString() })
            .eq('id', libraryId)
    } catch (err) {
        failure = libraryErrorOf(err)
        outcome = 'failed'
        if (!TRANSIENT.has(failure.code)) {
            await supabase
                .from('skill_libraries')
                .update<LibraryUpdate>({ status: 'error', status_detail: { code: failure.code, message: failure.message }, updated_at: new Date().toISOString() })
                .eq('id', libraryId)
        }
    } finally {
        const finished = commit as { sha: string; message: string } | null
        await supabase
            .from('skill_library_syncs')
            .update<SyncUpdate>({ stage: 'done', outcome, sha: finished?.sha ?? null, commit_message: finished?.message ?? null, summary, error: failure ? { code: failure.code, message: failure.message } : null, finished_at: new Date().toISOString() })
            .eq('id', syncId)
        await supabase.from('skill_libraries').update<LibraryUpdate>({ syncing_since: null, syncing_run_id: null }).eq('id', libraryId).eq('syncing_run_id', syncId)
        await pruneHistory(libraryId)
    }
    return outcome
}

async function pruneHistory(libraryId: string): Promise<void> {
    const supabase = createServiceRoleClient()
    const { data } = await selectMany(supabase, 'skill_library_syncs', ['id'] as const, { library_id: libraryId }, { column: 'started_at', ascending: false }, 100, HISTORY_KEPT)
    const old = (data ?? []).map(row => row.id)
    if (old.length > 0) await supabase.from('skill_library_syncs').delete().in('id', old)
}

export async function startLibrarySync(libraryId: string, trigger: SyncTrigger): Promise<{ syncId: string | null; started: boolean }> {
    const claim = await claimLibrarySync(libraryId, trigger)
    if (!claim.claimed || !claim.syncId) return { syncId: claim.syncId, started: false }
    await triggerTask('skill-library-sync', { libraryId, syncId: claim.syncId }, { idempotencyKey: claim.syncId })
    return { syncId: claim.syncId, started: true }
}

// One task per library: a slow repository never eats the time of every other workspace's.
export async function syncDueLibraries(): Promise<{ libraries: number; started: number }> {
    const supabase = createServiceRoleClient()
    const { data } = await selectMany(supabase, 'skill_libraries', ['id', 'connection_id'] as const, { auto_sync: true })
    let started = 0
    for (const library of data ?? []) {
        if (!library.connection_id) continue
        if ((await startLibrarySync(library.id, 'schedule')).started) started += 1
    }
    return { libraries: data?.length ?? 0, started }
}
```

Implementer notes:
- The `source!` assertion is safe: every publishing step carries a `hash`. If the linter refuses non-null assertions, build `source` inside the publishing branch instead.
- `commit` is assigned inside a closure, so TypeScript narrows it to `never` after the callback; the `as` casts after `withGithub` are there for that. If you find a cleaner shape (return `{ commit, snapshot }` from the callback), prefer it.
- Check `selectMany`'s `limit`/`offset` arguments (`packages/db/src/helpers.ts:202`) for the prune.
- The `.or()` string uses an ISO timestamp; PostgREST accepts it unquoted. If the local test against the real DB (Task 13) shows otherwise, quote it: `syncing_since.lt."${staleBefore}"`.

- [ ] **Step 4: Run the tests**

Run: `pnpm --filter rerun test app/api/_services/skill-library-sync.service.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/ui/app/api/_services/skill-library-sync.service.ts apps/ui/app/api/_services/skill-library-sync.service.test.ts
git commit -m "feat(skills): sync a connected library into the store"
```

---

### Task 9: Tasks, schedules, and a removed connection

**Files:**
- Create: `apps/ui/trigger/skill-library-sync.ts`
- Test: `apps/ui/trigger/skill-library-sync.test.ts`
- Modify: `apps/ui/cloud-oss/tasks.ts`
- Modify: `apps/ui/app/api/_services/global-apps.service.ts:489-510`
- Test: the `global-apps.service` test file if one exists (`ls apps/ui/app/api/_services | grep global-apps`); otherwise add the case to a new `global-apps.delete.test.ts`

- [ ] **Step 1: Write the failing task test** (copy the shape of `trigger/library-skill-sync.test.ts`)

`runSkillLibrarySyncTask({ libraryId, syncId })` calls `runLibrarySync(libraryId, syncId)`; `runSkillLibrarySchedule()` calls `syncDueLibraries()` (which only starts one task per library) and returns its counts.

- [ ] **Step 2: Implement the task file**

```ts
import { logger, queue, schedules, task } from '@trigger.dev/sdk/v3'
import { runLibrarySync, syncDueLibraries } from '@/app/api/_services/skill-library-sync.service'

const skillLibrarySyncQueue = queue({ name: 'skill-library-sync', concurrencyLimit: 2 })

export async function runSkillLibrarySyncTask(payload: { libraryId: string; syncId: string }): Promise<{ outcome: string }> {
    const outcome = await runLibrarySync(payload.libraryId, payload.syncId)
    logger.log('skill library synced', { libraryId: payload.libraryId, outcome })
    return { outcome }
}

export async function runSkillLibrarySchedule(): Promise<{ libraries: number; started: number }> {
    const counts = await syncDueLibraries()
    logger.log('skill libraries checked', counts)
    return counts
}

// Started by connect and "Sync now", which already hold the claim and the sync row.
export const skillLibrarySync = task({
    id: 'skill-library-sync',
    queue: skillLibrarySyncQueue,
    maxDuration: 600,
    retry: { maxAttempts: 1 },
    run: runSkillLibrarySyncTask,
})

export const skillLibrarySyncEvery15Minutes = schedules.task({
    id: 'skill-library-sync-schedule',
    cron: { pattern: '*/15 * * * *', timezone: 'Europe/Paris' },
    queue: skillLibrarySyncQueue,
    maxDuration: 600,
    retry: { maxAttempts: 1 },
    run: async () => runSkillLibrarySchedule(),
})
```

Check the `@trigger.dev/sdk/v3` import path and `task`/`queue` exports against the other files in `apps/ui/trigger/` (the SDK is 4.x; follow whatever they import).

- [ ] **Step 3: Self-hosted runners and schedules**

In `apps/ui/cloud-oss/tasks.ts`:

```ts
    'skill-library-sync': async () => (await import('@/trigger/skill-library-sync')).runSkillLibrarySyncTask,
```

in `RUNNERS`, and in `SCHEDULES`:

```ts
    { pattern: '*/15 * * * *', run: async () => (await import('@/trigger/library-skill-sync')).runLibrarySkillSync() },
    { pattern: '7-59/15 * * * *', run: async () => (await import('@/trigger/skill-library-sync')).runSkillLibrarySchedule() },
```

The library schedule runs 7 minutes after the skill catch-up so their engine pushes do not pile up.

Self-hosted `triggerTask` has no queue, so the schedule pass would start every library's download in the web process at once. Give the self-hosted runner a per-task concurrency cap that mirrors the Trigger queue (`concurrencyLimit: 2`):

```ts
// Mirrors the Trigger.dev queues of the tasks that need one: here they would all run in this process.
const CONCURRENCY: Record<string, number> = { 'skill-library-sync': 2 }
const active = new Map<string, number>()
const waiting = new Map<string, (() => void)[]>()

async function acquire(id: string): Promise<() => void> {
    const limit = CONCURRENCY[id]
    if (!limit) return () => {}
    while ((active.get(id) ?? 0) >= limit) await new Promise<void>(resolve => waiting.set(id, [...(waiting.get(id) ?? []), resolve]))
    active.set(id, (active.get(id) ?? 0) + 1)
    return () => {
        active.set(id, (active.get(id) ?? 1) - 1)
        const [next, ...rest] = waiting.get(id) ?? []
        waiting.set(id, rest)
        next?.()
    }
}
```

and in `start()`: `const output = loader().then(async run => { const release = await acquire(id); try { return await run(payload as never) } finally { release() } })`. Test it if `cloud-oss` has tests; otherwise add `cloud-oss/tasks.test.ts` with a case starting three `skill-library-sync` runs and checking at most two run at once. If `cloud-oss` has a test (`ls apps/ui/cloud-oss`), add the new id to it.

- [ ] **Step 4: A removed connection puts its libraries in error**

Test first: deleting a connection issues an update on `skill_libraries` with `status: 'error'`, `status_detail.code: 'connection_removed'`, filtered on `connection_id` and `workspace_id`, before the delete of `global_app_connections`.

Then in `deleteGlobalConnection`, just before the `global_app_connections` delete:

```ts
    await supabase
        .from('skill_libraries')
        .update<Database['public']['Tables']['skill_libraries']['Update']>({ status: 'error', status_detail: { code: 'connection_removed', message: 'The GitHub account this library used was removed.' }, updated_at: new Date().toISOString() })
        .eq('connection_id', row.id)
        .eq('workspace_id', params.workspaceId)
```

- [ ] **Step 5: Run the tests and typecheck**

Run: `pnpm --filter rerun test trigger/skill-library-sync.test.ts app/api/_services && pnpm --filter rerun ts-check`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/ui/trigger apps/ui/cloud-oss/tasks.ts apps/ui/app/api/_services/global-apps.service.ts apps/ui/app/api/_services/*global-apps*.test.ts
git commit -m "feat(skills): run library syncs on a schedule and on demand, self-hosted included"
```

---

### Task 10: The library service and actions

**Files:**
- Create: `apps/ui/app/api/_services/skill-library.service.ts`
- Test: `apps/ui/app/api/_services/skill-library.service.test.ts`
- Create: `apps/ui/app/api/_actions/skill-library.actions.ts`
- Test: `apps/ui/app/api/_actions/skill-library.actions.test.ts`
- Modify: `apps/ui/app/api/_actions/library-skill.actions.ts` (`getLibrarySkillAction` returns the source)

- [ ] **Step 1: Types the screens use** (top of the service)

```ts
export type LibraryStatusView = { state: 'syncing' | 'ok' | 'error'; code: string | null; message: string | null }

export type SkillLibraryCard = {
    id: string
    name: string
    description: string
    repo: string // "owner/name"
    branch: string
    syncedSha: string | null
    syncedAt: string | null
    skillCount: number
    status: LibraryStatusView
}

export type LibraryPreviewSkill = { path: string; name: string; description: string; clash: { skillId: string; name: string } | null; problem: string | null }

export type LibraryPreview = {
    sha: string
    message: string
    name: string
    description: string
    skills: LibraryPreviewSkill[]
    coworkers: number
    teams: number
}

export type LibraryRepoCheck = { branches: string[]; branch: string; library: { name: string } | null; problem: string | null }

export type LibrarySyncView = { id: string; trigger: string; stage: string; outcome: string | null; sha: string | null; message: string | null; summary: SyncSummary | null; error: { code: string; message: string } | null; startedAt: string; finishedAt: string | null }

export type SkillLibraryDetail = SkillLibraryCard & {
    connection: { id: string; label: string } | null
    autoSync: boolean
    skills: { id: string; name: string; path: string; usedBy: number }[]
    history: LibrarySyncView[]
}
```

- [ ] **Step 2: Write the failing service tests**

Mock `./github-library-access` (`withGithub`, `listGithubAccounts`), `./skill-library-sync.service` (`startLibrarySync`; keep the real `isClaimFresh` and `effectiveSyncOutcome` via `vi.importActual`), `@/lib/skill-libraries/repo-archive`, `./library-skill.service` (`markLibrarySkillDeleting`), `./library-skill-sync.service`. Cases:

1. `inspectRepository` returns `library: { name }` for a valid manifest, `problem` for a missing file and for `format: 2`, and uses the repo's default branch when none is given.
2. `previewLibrary` marks a skill whose `SKILL.md` name matches (case-insensitively, in memory) a store skill with no `source_library_id` as `clash`, and a skill matching another library's skill as `problem: 'A skill with this name comes from another library'`.
3. `connectLibrary` refuses an adoption whose skill is not in the workspace or already from a library; inserts the library with `pending_sha`, `pending_adoptions`, `skipped_paths`, `created_by`; calls `startLibrarySync(libraryId, 'connect')`; returns both ids. A unique-violation on the repo index returns "This repository is already connected."
4. `syncLibraryNow` returns the running sync's id when the claim is held (`startLibrarySync` reports `started: false`).
7. `getLibrarySync` returns `outcome: 'failed'` with the abandoned error for a row with no outcome older than 15 minutes (`effectiveSyncOutcome`).
5. `disconnectLibrary(…, 'keep')` detaches the skills and deletes the library; `'remove'` marks each skill deleting, schedules `syncLibrarySkill` for each (via the injected `after`-style callback or directly), then deletes the library.
6. Every function loads the library by `{ id, workspace_id }` and returns "That library is gone." when it is not found.

- [ ] **Step 3: Implement the service**

Functions (each takes `workspaceId` first; reads through typed helpers; writes with payload generics):

- `listSkillLibraries(supabase, workspaceId): Promise<SkillLibraryCard[]>` — libraries plus a count of `library_skills` per `source_library_id`; `status` from `toStatus(row)`:

```ts
function toStatus(row: { status: string; status_detail: unknown; syncing_since: string | null }): LibraryStatusView {
    if (isClaimFresh(row.syncing_since)) return { state: 'syncing', code: null, message: null }
    const detail = (row.status_detail ?? null) as { code?: string; message?: string } | null
    return row.status === 'error' ? { state: 'error', code: detail?.code ?? null, message: detail?.message ?? null } : { state: 'ok', code: null, message: null }
}
```

- `listRepositories(workspaceId, connectionId)` → `withGithub(…, async github => ({ login: await github.getLogin(), repositories: await github.listRepositories() }))`.
- `inspectRepository(workspaceId, connectionId, owner, repo, branch?)` → `getRepository` for the default branch, `listBranches`, the chosen branch (given or default), `readFile('rerun-library.yaml')`, `parseLibraryManifest`.
- `previewLibrary(workspaceId, connectionId, owner, repo, branch)` → `resolveCommit`, `downloadTarball`, `readLibraryTarball`, manifest check (throws `invalid_library`), then per folder: name/description from `SKILL.md` (`parseSkillMeta`), clash against `listLibrarySkills` rows read with `source_library_id` too (add a small select here rather than widening `listLibrarySkills`). Problems from the snapshot become skills with `problem` set.
- `connectLibrary(workspaceId, userId, input)` where `input = { connectionId, owner, repo, branch, sha, adoptions: Record<string, string>, skippedPaths: string[], autoSync: boolean }`: validates the connection by `withGithub(workspaceId, connectionId, github => github.resolveCommit(owner, repo, sha))` (proves access and the SHA), validates adoptions (each id in this workspace, `source_library_id` null, not deleting), inserts with `name` from a fresh `readFile('rerun-library.yaml', sha)` + `parseLibraryManifest`, `skipped_paths`, then `startLibrarySync(libraryId, 'connect')`, returns `{ libraryId, syncId }`.
- `getLibraryDetail(supabase, workspaceId, libraryId)` → card fields, connection label (service-role select of `global_app_connections` `['id','label']` by `{ id, workspace_id }`), skills (`library_skills` by `source_library_id`, plus `usedBy` from `agent_library_skills` counts through the member client like `listLibrarySkillsAction` does — accept a `memberClient` parameter), history (latest 50 syncs).
- `getLibrarySync(supabase, workspaceId, syncId)` → the row joined to its library's workspace check (select the sync, then the library by `{ id: sync.library_id, workspace_id }`); its outcome goes through `effectiveSyncOutcome`, so an abandoned run reads `failed`.
- `syncLibraryNow(workspaceId, libraryId)` → `startLibrarySync(libraryId, 'manual')`; returns `{ syncId }`.
- `setLibraryAutoSync(workspaceId, libraryId, autoSync)`.
- `disconnectLibrary(workspaceId, libraryId, skills: 'keep' | 'remove')` → returns the ids of skills to push (for `remove`), so the action can `after(() => …syncLibrarySkill)`.

Tasks are started only through `startLibrarySync` (Task 8), which uses `triggerTask` from `@rerun/cloud/tasks`.

- [ ] **Step 4: Run the service tests**

Run: `pnpm --filter rerun test app/api/_services/skill-library.service.test.ts`
Expected: PASS.

- [ ] **Step 5: Actions**

`skill-library.actions.ts` (`'use server'`), each wrapped like `library-skill.actions.ts` (zod params, `try/catch` → `{ ok: false, error }`, `LibraryError` messages passed through):

| Action | Guard | Calls |
|---|---|---|
| `listSkillLibrariesAction()` | `requireWorkspaceContext` | `listSkillLibraries` → `{ libraries, isAdmin }` |
| `listGithubAccountsAction()` | admin | `listGithubAccounts` |
| `listGithubRepositoriesAction({ connectionId })` | admin | `listRepositories` |
| `inspectGithubRepositoryAction({ connectionId, owner, repo, branch? })` | admin | `inspectRepository` |
| `previewSkillLibraryAction({ connectionId, owner, repo, branch })` | admin | `previewLibrary` |
| `connectSkillLibraryAction({ connectionId, owner, repo, branch, sha, adoptions, skippedPaths, autoSync })` | admin | `connectLibrary` |
| `getSkillLibraryAction({ libraryId })` | member | `getLibraryDetail` → `{ library, isAdmin }` |
| `getLibrarySyncAction({ syncId })` | member | `getLibrarySync` |
| `syncSkillLibraryNowAction({ libraryId })` | admin | `syncLibraryNow` |
| `setLibraryAutoSyncAction({ libraryId, autoSync })` | admin | `setLibraryAutoSync` |
| `disconnectSkillLibraryAction({ libraryId, skills })` | admin | `disconnectLibrary`, then `after(() => Promise.all(ids.map(id => syncLibrarySkill(id).catch(() => undefined))))` |

Zod: ids are `z.string().uuid()`; `owner` and `repo` match `/^[A-Za-z0-9_.-]{1,100}$/`; `branch` `z.string().min(1).max(255)`; `sha` `/^[0-9a-f]{40}$/`; `adoptions` `z.record(z.string().regex(/^skills\/[a-z0-9-]+$/), z.string().uuid())`; `skippedPaths` `z.array(z.string().regex(/^skills\/[a-z0-9-]+$/)).max(100)`; `skills` `z.enum(['keep','remove'])`.

Admin message: `'Only workspace admins can connect or change skill libraries.'`

- [ ] **Step 6: The skill detail knows its source**

In `getLibrarySkillAction`, when `skill.sourceLibraryId` is set, read the library (`['id','name','repo_owner','repo_name']` by `{ id, workspace_id }`) and the skill's `source_path`, `source_sha`, and return:

```ts
source: { libraryId: string; libraryName: string; repo: string; path: string; sha: string | null; url: string } | null
```

with `url = https://github.com/${owner}/${repo}/tree/${sha ?? branch}/${path}`.

- [ ] **Step 7: Action tests**

At least: a member gets "Only workspace admins…" from `connectSkillLibraryAction`; bad params return the bad-input message without calling the service; `disconnectSkillLibraryAction` schedules a push per removed skill. Mock the service module.

Run: `pnpm --filter rerun test app/api/_actions/skill-library.actions.test.ts app/api/_actions/library-skill.actions.test.ts && pnpm --filter rerun ts-check`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add apps/ui/app/api
git commit -m "feat(skills): connect, inspect, sync and disconnect skill libraries"
```

---

## Chunk 3: Screens and verification

Every screen here follows `create-dialog`, `confirm-destructive-actions`, `shared-badge`, `loading-skeletons`, `form-field-labels`, `split-components`, and is checked at 375, 768 and desktop widths before it is called done. Keep each component file under ~250 lines. The mockup (`library-connect.html`, shared in the conversation, not in this repo) is the visual reference; this plan and the design doc win where they differ.

### Task 11: Libraries in the store

**Files:**
- Create: `apps/ui/components/presets/libraries/LibrariesSection.tsx` (section + `LibraryCard`)
- Create: `apps/ui/components/presets/libraries/LibraryStatusBadge.tsx`
- Modify: `apps/ui/components/presets/PresetStoreList.tsx`, `library/LibrarySkillsSection.tsx`, `CoworkerPresetsDialog.tsx`

- [ ] **Step 1: Load libraries with the store**

In `CoworkerPresetsDialog.tsx`'s `load`, call `listSkillLibrariesAction()` alongside `listLibrarySkillsAction()`; `StoreLibrary` becomes `{ skills, isAdmin, libraries: SkillLibraryCard[] }`. Add page kinds `{ kind: 'library'; libraryId: string }` and a `connectOpen` boolean state for the dialog; give `library` a key in the page-key function.

- [ ] **Step 2: `LibraryStatusBadge`**

`state: 'syncing'` → Badge tone neutral with a spinning `RefreshCwIcon` and "Syncing…"; `'ok'` → tone green "In sync"; `'error'` → tone red "Can't sync". Use the shared `Badge` (`shared-badge` skill).

- [ ] **Step 3: `LibrariesSection`**

Shown above Skills when `libraries.length > 0`. Title "Libraries" with count. Grid `sm:grid-cols-2 lg:grid-cols-3` like `LibrarySkillsSection`. Each `LibraryCard` (a `StoreCard`): GitHub icon tile, name, `repo` in mono (truncate), description (`line-clamp-2`), a meta row that wraps: status badge, `branch · syncedSha.slice(0,7)`, "N skills", "Synced <relative time>". Admins get a trailing `StoreActionCard` "Connect a library" / "A GitHub repository in the Rerun library format." When polling: if any card is `syncing`, re-run `load` every 5 seconds until none is.

- [ ] **Step 4: Skills section**

`LibrarySkillsSection` gets `onConnect?: () => void` and `libraryNames: Map<string, string>`. Admins see a second action card after "New skill": "Connect a library" / "Bring skills from a GitHub repository and keep them in sync." only when there are no libraries yet (afterwards it lives in the Libraries section). A skill card whose `sourceLibraryId` is in `libraryNames` shows a `Badge` with a GitHub icon and the library's name next to "Used by".

- [ ] **Step 5: Typecheck and look**

Run: `pnpm --filter rerun ts-check`. Open the store in the running app (no library yet): the new card shows for an admin, not for a member.

- [ ] **Step 6: Commit**

```bash
git add apps/ui/components/presets
git commit -m "feat(store): a Libraries section and the connect entry point"
```

---

### Task 12: The connect dialog

**Files:**
- Create: `apps/ui/components/presets/libraries/ConnectLibraryDialog.tsx` (state machine, footer)
- Create: `apps/ui/components/presets/libraries/ConnectAccountStep.tsx`
- Create: `apps/ui/components/presets/libraries/ConnectRepositoryStep.tsx`
- Create: `apps/ui/components/presets/libraries/ConnectReviewStep.tsx`
- Create: `apps/ui/components/presets/libraries/LibrarySyncProgress.tsx` (+ `useLibrarySync(syncId)` hook in the same folder)
- Create: `apps/ui/components/presets/libraries/library-messages.ts` (error code → sentence and action)

- [ ] **Step 1: Messages**

`libraryErrorMessage(code: string | null, fallback: string)` and `libraryErrorAction(code)` → `'reconnect' | 'disconnect' | null`:

| Code | Sentence | Action |
|---|---|---|
| `needs_reconnect`, `unauthorized` | The GitHub account needs to be reconnected. | reconnect |
| `connection_removed` | The GitHub account this library used was removed. Disconnect it, then connect it again with another account. | disconnect |
| `no_access`, `not_found` | This account can no longer read the repository. | reconnect |
| `branch_missing` | The branch is gone from the repository. | disconnect |
| `invalid_library` | (the stored message: it names the file and the problem) | — |
| `too_large` | The repository is too large to read as a library. | — |
| `unsupported_account` | This GitHub account cannot read libraries. Connect one with GitHub sign-in or a token. | — |
| `rate_limited`, `unavailable` | GitHub could not be reached. The next sync tries again. | — |

"Reconnect" calls `useWorkspaceSettingsStore.getState().openWorkspacePanel('global_apps')`, which replaces the store panel; that is expected.

- [ ] **Step 2: The dialog shell**

`PanelDialogContent` (it holds lists), title "Connect a library", description "Skills from a GitHub repository, kept in sync with it." A stepper line under the header (`1. Account › 2. Repository › 3. Review`, current one bold). State: `step`, `connectionId`, `repo` (`{ owner, name }`), `branch`, `check` (`LibraryRepoCheck`), `preview`, `choices: Record<path, 'replace' | 'skip'>`, `autoSync` (true), `syncId`. Footer buttons: Cancel / Back, Continue / Connect library; they wrap (`flex-wrap`) and stretch on phones. Closing with a running sync is allowed and keeps it running (toast "Connecting continues in the background").

- [ ] **Step 3: Account step**

On open, `listGithubAccountsAction()`; skeleton rows while loading. Radio list of accounts (label; a `needs_reconnect` one shows a red Badge "Reconnect" and is not selectable). A dashed row "Connect another GitHub account / Opens Global apps. Reopen the store and Connect a library once it is connected." that calls `openWorkspacePanel('global_apps')` (the settings store shows one panel at a time, so this closes the store; reopening it remounts the dialog and reloads the accounts). With no account at all, only that row and a sentence. Continue enabled with a selection.

- [ ] **Step 4: Repository step**

On enter, `listGithubRepositoriesAction({ connectionId })`: header line "Signed in as @login". Owner chips (distinct owners, the first selected), a search `Input` filtering by name, a scrolling list (private lock icon, name, "updated <relative>"). Selecting a repo calls `inspectGithubRepositoryAction`; the row shows a spinner, then a green Badge "Rerun library · <name>" or the problem in muted red text. A branch `Select` (`Field` label "Branch", default from the check) re-inspects on change. Hint when an owner has no repositories: "No repositories here. If this is an organisation, it may need to approve Rerun on GitHub." Continue only when `check.library` is set.

- [ ] **Step 5: Review step**

On enter, `previewSkillLibraryAction`. Skeleton while loading (it downloads the repository; say "Reading the repository…"). Header: name, `owner/repo · branch · sha.slice(0,7)`. Skills list: each row name, `path · N files`; a clash shows an orange Badge "Already in the store" and, under it, two radio options "Replace it with the library version / Coworkers keep it. From now on it updates from GitHub." (default) and "Skip it / Leave the store skill as it is."; a `problem` shows it in muted red and the skill is not brought in. "Coworkers N · Teams N — come in a later version" line when either is non-zero. A `Switch` row "Keep in sync / Checks GitHub every 15 minutes. You can also sync by hand." Connect library → `connectSkillLibraryAction` with `adoptions` from `choices` set to `replace` and `skippedPaths` from those set to `skip` (the library remembers them, so later syncs neither retry them nor end `partial` because of them). On success switch to the progress view.

- [ ] **Step 6: Progress**

`useLibrarySync(syncId)` polls `getLibrarySyncAction` every 2 seconds until `outcome` is set (the server reports an abandoned run as `failed`, so polling always ends). `LibrarySyncProgress` lists the stages (fetching, reading, publishing, updating) with a check, a spinner on the current one, then the outcome: "Connected. N skills added." / partial: the skipped paths with reasons (`name_taken` → "A skill with this name is already in the store") / failed: `libraryErrorMessage`. Footer: Close (and "Open library" once done, which sets the page to `{ kind: 'library', libraryId }`). On close, `load()` the store.

- [ ] **Step 7: Typecheck, look at it, commit**

Run: `pnpm --filter rerun ts-check`. Walk the dialog in the app at 375 / 768 / desktop (bottom sheet on the phone, lists scroll inside).

```bash
git add apps/ui/components/presets/libraries
git commit -m "feat(store): connect a skill library from GitHub"
```

---

### Task 13: The library page, the source banner, disconnect

**Files:**
- Create: `apps/ui/components/presets/libraries/LibraryDetailPage.tsx`
- Create: `apps/ui/components/presets/libraries/LibrarySyncHistory.tsx`
- Create: `apps/ui/components/presets/libraries/DisconnectLibraryDialog.tsx`
- Create: `apps/ui/components/presets/library/LibrarySourceBanner.tsx`
- Modify: `apps/ui/components/presets/library/LibrarySkillDetailPage.tsx`, `CoworkerPresetsDialog.tsx`

- [ ] **Step 1: Library page**

`getSkillLibraryAction({ libraryId })`, skeleton modeled on the layout while loading. Back link "Store". Header: name, description, admin buttons "Sync now" (calls `syncSkillLibraryNowAction`, then polls that sync with `useLibrarySync` and reloads when done; disabled while `status.state === 'syncing'`). An error banner when `status.state === 'error'`: message and action from `library-messages.ts`, keeping "Skills stay as they were at <sha>." Definition list (stacks under 560px): Repository (link to GitHub), Branch, GitHub account (label, or "Removed"), Keep in sync (`Switch`, admins only, `setLibraryAutoSyncAction`), Status (badge + "at <sha>, <relative>"). "Skills" list: name (opens the skill page), path, "Used by N". `LibrarySyncHistory`: rows of short sha, commit message, outcome Badge, summary sentence ("1 added · 2 updated", "Nothing changed", skipped count), relative time; failed rows show the error message. Admin footer: a text button "Disconnect library" in red.

- [ ] **Step 2: Disconnect dialog**

Per `confirm-destructive-actions`: title "Disconnect the <name> library?", description "N skills come from this library, and M coworkers use them." Radio: "Keep its skills in the store / They stop updating from GitHub and can be edited here again." (default) and "Remove its skills / Coworkers using them lose them." (only when N > 0). Destructive button "Disconnect". On success: toast, back to the store list, `load()`.

- [ ] **Step 3: Source banner on a skill**

`LibrarySourceBanner({ source })`: an info `Alert`: "From the <libraryName> library. Edit it in GitHub; it updates here on the next sync." with `repo › path · sha` in mono (wraps), buttons "Open in GitHub" (external link, `source.url`) and "Library" (opens the library page). In `LibrarySkillDetailPage`, when the action returns `source`: render the banner above the tabs, and replace Edit/Delete with a disabled outline "Edit" button and the muted note "Edit in GitHub". Add to a coworker keeps working.

- [ ] **Step 4: Wire the pages**

`CoworkerPresetsDialog`: `{ kind: 'library' }` renders `LibraryDetailPage` with `onBack={toList}`, `onOpenSkill`, `reload={load}`; the banner's "Library" button sets that page.

- [ ] **Step 5: Typecheck and commit**

Run: `pnpm --filter rerun ts-check && pnpm --filter rerun test components/presets`

```bash
git add apps/ui/components/presets
git commit -m "feat(store): a library page, a source banner on its skills, and disconnect"
```

---

### Task 14: The format document

**Files:**
- Create: `docs/library-format.md`

- [ ] **Step 1: Write it**

Short, generic (no client or company names; the repository is public): what a library is, `rerun-library.yaml` (`format: 1`, `name`, `description`), `skills/<folder>/` with `SKILL.md` frontmatter (`name`, `description`), folder-name rule, per-skill limits (200 files, 10 MB per file, 50 MB per skill, files and folders only, executable bit kept), what is ignored by this version (`coworkers/`, `teams/`, anything else), how to connect one (store → Connect a library; a GitHub sign-in connection or a fine-grained token with Contents: read), that library skills are edited on GitHub, and what happens when a folder is removed (the skill stays as an ordinary skill).

- [ ] **Step 2: Commit**

```bash
git add docs/library-format.md
git commit -m "docs(skills): the Rerun library format version 1"
```

---

### Task 15: Verify in the running app

Follow the `verify-in-app` skill. Local stack only. `pnpm verify:ui` refuses in this checkout without the local env profile marker (see the project memory note): ask before changing `.env`, or use the patched-script approach recorded there.

- [ ] **Step 1: A GitHub connection locally**

`RERUN_GITHUB_MCP_CLIENT_ID` is not set locally, so use an API-key `github` connection: the requester creates a fine-grained token with **Contents: read** on a library repository and pastes it themselves in Settings › Global apps › GitHub (never in chat). Label it, e.g. `company`.

- [ ] **Step 2: Walk the flow and capture each state** at 375, 768 and desktop, light and dark:

1. Store as admin: "Connect a library" card. As a member: no card.
2. Account step lists the connection; Repository step lists repositories, the library repository shows its badge, a non-library repository shows why.
3. Review shows the skills; if a hand-uploaded skill of the same name exists, the clash and both choices.
4. Connect: progress to the end; the store shows the Libraries section and the badge on the skill.
5. Skill page: banner, disabled Edit, "Open in GitHub" opens the folder at the commit.
6. Add the skill to a coworker; check the coworker received it (engine skill list).
7. Push a commit to the library repository changing `SKILL.md`; "Sync now"; history shows the commit; the coworker gets the new revision.
8. Revoke the token (or change it to one without access): "Sync now" shows the error banner with its action; the skill stays at the last version.
9. Disconnect, keep: the skill becomes editable. Connect again, then disconnect, remove: the dialog names the coworker; the skill leaves the coworker.

- [ ] **Step 3: Check the database by hand**

```bash
docker exec supabase_db_rerun psql -U postgres -c "select name, status, synced_sha, syncing_since from skill_libraries"
docker exec supabase_db_rerun psql -U postgres -c "select trigger, stage, outcome, sha from skill_library_syncs order by started_at desc limit 5"
```

Expected: no claim left behind (`syncing_since` null), outcomes match what the screens said.

- [ ] **Step 4: Full test run and typecheck**

Run: `pnpm --filter rerun test && pnpm --filter rerun ts-check`
Expected: all green.

- [ ] **Step 5: Grep the diff for Supabase rules**

```bash
git diff dev...HEAD -- apps/ui | grep -n "\.from('" 
```

Every hit is a write carrying its payload generic, or a storage call. No raw read.

- [ ] **Step 6: Report**

The final message shows the captures, what was clicked, errors seen, and states plainly what could not be tested (the OAuth sign-in path, since the local stack has no GitHub OAuth app; it needs checking on a Rerun Cloud environment with an organisation that has approved the app).

## Definition of done

- Every task's tests pass; `pnpm --filter rerun test` and `ts-check` are green.
- The flow in Task 15 was walked in the running app at three widths and both themes, with captures.
- No Supabase read outside the typed helpers; every write carries its payload type.
- Nothing about this feature needs the engine changed; no data-dir migration.
- Not pushed: pushing and the pull request wait for the requester.
