# Skill library: company skills every coworker can share

Design, 2026-11-19. Branch base `dev`. Mockup: `2026-11-19-skill-library-mockup.html`.

## The problem

The store already sells coworkers (`coworker_presets`) and teams of them (team presets). A skill is
not a store item: it only exists copied inside a preset (`coworker_presets.skills`), a client
(`clients.skills`) or one agent's folder. A company that wants every delivery coworker to write the
weekly status the same way has to paste the same skill into each preset, and an improvement to it
reaches none of the coworkers already hired.

Building a coworker from scratch (the board's "New coworker", or a from-scratch preset) starts with
no skills at all: there is no shelf of company skills to pick from.

## Shape

A **library skill** is a workspace-wide skill folder (`SKILL.md` plus scripts, references,
templates, binaries) that admins publish in the store. Coworkers **link** to it: an edit reaches
every linked coworker. A **builder** hires a coworker from a name, a role, a personality and a pick
of library skills. Presets can link library skills too, so a store coworker carries them by
reference.

The feature is open source: no `ee` directory, nothing behind `@rerun/cloud/*`.

| Decision | Rejected alternative |
|---|---|
| Linked: an edit syncs to every coworker using the skill | Copied at add time, which lets copies drift; linked-but-forkable, which is v2 at best |
| Only workspace admins publish, edit and delete | Any member, where one bad edit reaches every coworker using the skill |
| Library in Supabase + Storage, pushed to engines | A shared folder in the engine data-dir (one engine only, needs a data-dir migration); fetching at read time (every run depends on Supabase) |
| A skill is a whole folder, stored as a `.tar.gz` per revision | Text-only `{ name, description, body, files[] }` jsonb like `clients.skills`: loses binaries and the executable bit |
| Builder: name, role, personality, pick skills, connectors, Box | A blank coworker that gets skills afterwards |

## Data model

Migration `supabase/migrations/<ts>_skill_library.sql`.

```sql
create table public.library_skills (
    id uuid primary key default gen_random_uuid(),
    workspace_id bigint not null references public.workspaces(id) on delete cascade,
    -- name and description are copied from SKILL.md's frontmatter, which stays the source of truth.
    name text not null,
    description text not null default '',
    -- SKILL.md's body, so the detail page renders it without opening the archive.
    body text not null default '',
    -- Store-only metadata, never written into SKILL.md.
    tags jsonb not null default '[]'::jsonb,
    -- [{ path, bytes, executable }] of the current revision, for the store and the detail page.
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
create unique index library_skills_workspace_name_idx
    on public.library_skills (workspace_id, lower(name)) where deleting_at is null;

create table public.agent_library_skills (
    agent_id uuid not null references public.agents(id) on delete cascade,
    skill_id uuid not null references public.library_skills(id) on delete cascade,
    -- The revision that actually landed on the agent's engine. 0 = linked, not landed yet.
    synced_revision integer not null default 0,
    -- Unlinked while the engine was unreachable: the folder still has to be removed from it.
    removing boolean not null default false,
    -- 'offline' | 'engine-too-old' | the engine's rejection message. Null once a push lands.
    last_error text,
    added_at timestamptz not null default now(),
    primary key (agent_id, skill_id)
);

alter table public.coworker_presets add column library_skill_ids jsonb not null default '[]'::jsonb;
```

`library_skills` rather than `skills`: a bare `skills` table would read as the engine's skills.
`library_skill_ids` stays jsonb like the preset's other lists, written whole by one screen; a hire
skips ids that no longer resolve or are `deleting_at`.

- **RLS.** `library_skills`: select for members of its workspace (the `workspace_members`
  subquery `workspace_apps` uses). `agent_library_skills`: select where
  `agent_id in (select public.visible_agent_ids())`, so "Used by" respects a member's Box scope
  (`20261105130000_space_access.sql`). No insert/update/delete policies: every write goes through a
  server action on the service-role client. The migration grants the service role on both tables
  explicitly, as earlier migrations do.
- **Who writes.** Publishing, editing, deleting a library skill, and "Sync now": `requireAdminContext`
  (`apps/ui/app/api/_auth/ownership.ts`). Linking or unlinking a skill on one coworker:
  `assertAgentAccess(agentId, 'manage')` (`apps/ui/app/api/_auth/access.ts`).
- **Storage.** A private bucket `skill-archives`. Objects at
  `<workspace_id>/<skill_id>/r<revision>-<uuid>.tar.gz`, uploaded with `upsert: false`: two saves
  racing on one revision never write the same object. Old revisions are kept until the skill is
  deleted; pruning them is out of scope.
- **"N to sync"** for a skill = rows with `removing = false and synced_revision < revision`.
- Reads go through the typed helpers; every insert/update/upsert carries its
  `Database['public']['Tables'][...]` payload type; types regenerated with `pnpm db:types`.

## The archive

One canonical layout everywhere: **entries at the archive root** (`SKILL.md`, `scripts/x.py`, ...),
never under a top-level folder. The existing `GET /agents/:id/skills/:slug/archive` packs
`<slug>/...`; the UI strips that single prefix when it publishes from a coworker, and the engine
tests do the same in their round trip.

Path and size rules live in one dependency-free module,
`packages/contracts/src/skill-archive.ts` (contracts already depends on zod only; this adds pure
functions, no dependency), used by both the engine and the UI:

- `skillArchiveEntryError({ path, type, size })` rejects absolute paths, `..` segments, backslashes,
  empty segments, symlinks, hard links, device files and FIFOs, and a file over
  `MAX_SKILL_FILE_BYTES`.
- `skillArchiveTotalsError({ files, bytes, paths })` rejects more than `MAX_SKILL_REFERENCE_FILES`
  files, more than `MAX_SKILL_FOLDER_BYTES`, a path seen twice, and a missing root `SKILL.md`.
- Modes: keep `+x` on files and directories, drop owner, group, setuid, setgid and sticky bits.
- Counting happens while entries stream, so an oversized or gzip-bomb archive stops early.

`apps/ui` gains the `tar` package (the one the engine already uses) for packing and reading, and
`fflate` for unpacking an uploaded `.zip`. `apps/ui/lib/skills/archive.ts` wraps both: `packSkill`,
`readSkillArchive` (→ manifest, `SKILL.md` frontmatter and body) and `zipToSkillArchive`.

## On the engine

A library skill lives at `skills/lib-<skillId>/` on each linked agent. The id is in the slug, so a
rename never moves the folder. `isLibrarySkillSlug(slug)` in `packages/contracts/src/skill.ts`
matches `^lib-<uuid>$` exactly, so a skill an agent writes named "Lib checks" (`lib-checks`) stays
an ordinary skill.

### New route: put a skill folder

`PUT /agents/:id/skills/:slug/archive`, body `application/gzip`, the twin of the existing GET.

1. Refuse any slug that is not `isLibrarySkillSlug`: this route cannot overwrite an agent's own
   skills.
2. Extract into `<agentDir>/.skill-staging/<id>/`, the staging area `writeSkillFolder` already uses,
   outside `skills/`, applying the contracts rules entry by entry.
3. Parse `SKILL.md` with `parseSkillMarkdown`; invalid frontmatter is a 400.
4. Move the current `skills/<slug>/` (if any) to `.skill-staging/<id>-old`, rename the staged
   folder into `skills/<slug>/`, delete the old one. Nothing is ever left inside `skills/` except the
   finished folder, so the loader (`listSkillSlugs`) never lists a half-written skill. A crash
   between the two renames leaves the skill missing while its row still reads as synced: the
   scheduled sync does not see it, "Sync now" (`force`) puts it back, as for a restored data-dir.
   `.skill-staging` leftovers are removed by the next upload.

Advertised as a new capability `skills.archive-put` in `packages/contracts/src/health.ts`, next to
`skills.import-create`. The UI asks once per engine connection (`engineCapabilities`), with a
`supportsSkillArchivePut(conn)` helper in `apps/ui/lib/engine/client.ts`.

This adds a route and writes inside the existing `skills/` layout: no data-dir migration step.

### `lib-*` skills are read-only on the engine

Otherwise the next sync silently overwrites an agent's or a person's edit while the row reads as
synced.

- **Agent tools**: `readOnlyReason` in `apps/engine/src/tools/builtin/skills.ts` also answers for
  `isLibrarySkillSlug`, with a `librarySkillReadOnlyError(slug)` next to
  `connectorSkillReadOnlyError`: "belongs to your company's skill library; edit it there, or copy it
  into a skill of your own". That one function already guards `skill_create`, `skill_import`,
  `skill_update`, `skill_edit`, `skill_write_file`, `skill_delete_file` and `skill_delete`.
  `apps/engine/src/skills/apply-proposal.ts` gets the same check.
- **HTTP**: `PATCH /skills/:slug`, `POST /skills/import` with a `lib-*` slug, and writes or deletes
  through the skill files router refuse it. Reads stay open. `DELETE /skills/:slug` stays open: it is
  how the UI unlinks.

### The coworker's own skills panel

A `lib-*` skill shows with a "Company" badge and the library skill's name, read-only. Its menu has
"Open in library" and "Unlink" (which calls the unlink action, never the raw engine delete). The
panel learns a library skill's name from `agent_library_skills` joined to `library_skills`, not from
the slug.

A `lib-*` folder with no row (an orphan, left by a path this design missed or a deleted skill) shows
as "Company skill, no longer linked" with its frontmatter name and a single "Remove", which calls
`DELETE /skills/:slug` through a manage-checked action.

## The write path (UI)

Service `apps/ui/app/api/_services/library-skill.service.ts`, actions in
`apps/ui/app/api/_actions/library-skill.actions.ts`. Every function takes `SupabaseClient<Database>`.

### Publishing a revision

`saveLibrarySkill(ctx, { skillId?, archive, tags, currentRevision })`, admins only. `currentRevision`
is the revision the editor opened, sent by the browser, never re-read on the server.

1. `readSkillArchive(archive)`: validate with the contracts rules, build the manifest, read the
   frontmatter and body. A failure returns the message the editor shows; nothing was written.
2. Upload `r<n+1>-<uuid>.tar.gz` with `upsert: false`.
3. Update the row
   `.update<LibrarySkillUpdate>({ revision: n + 1, manifest, name, description, body, tags, archive_path, archive_bytes, updated_at })
   .eq('id', skillId).eq('revision', currentRevision).select('id')`. Zero rows returned means another
   admin saved first: delete the object uploaded in step 2 (unique to this attempt) and return
   "Someone saved revision N meanwhile. Reload to see it." A new skill is an insert at revision 1. On
   the insert or the update (a rename in the frontmatter), a unique-name conflict deletes the object
   and returns "A skill with this name already exists."
4. `syncLibrarySkill(skillId)` in `after()` from `next/server`, as `expert-profile.actions.ts`
   already does: the response does not wait for every engine, and the work is not cut off when it
   is sent.

If step 2 fails nothing changed. If step 3 throws, the uploaded object is deleted best-effort.

### Where an archive comes from

- **From a coworker**: the agent's engine `GET .../skills/:slug/archive`, prefix stripped, then step
  1. Skills installed by an app (connector footprint) and `lib-*` skills are not offered.
- **Upload**: a folder through `apps/ui/lib/skills/folder-import.ts` (its picker and limits),
  extended to keep non-text files as `Blob`s instead of dropping them; or a `.zip`, unpacked with
  `zipToSkillArchive` on the server.
- **Write it here**: the editor starts from a `SKILL.md` with frontmatter.
- **Editor saves**: the browser sends the whole file set as `FormData` (text files as strings,
  binaries as `Blob`s, plus each file's executable flag) to the server action; the server packs it
  with `packSkill`. The 50 MB cap fits under the configured `serverActions.bodySizeLimit` (64 MB).

### Reading a skill back

- **Detail page**: everything from the row (`body`, `manifest`, `tags`) plus `agent_library_skills`
  for "Used by". No archive read.
- **Editor** (admins): `openLibrarySkillForEdit(skillId)` reads the current archive on the server
  and returns text files inline and, for each binary, a signed URL valid for 5 minutes. A binary the
  admin does not touch is sent back on save as-is (the browser fetched it to keep it in the set).

### Syncing to coworkers

`syncLibrarySkill(skillId, { force })` and `syncAgentLibrarySkills(agentId)`. Like
`applyClientExtras`, they never throw and record a result per row:

| Row state | Action | On success | On failure |
|---|---|---|---|
| `removing` | `DELETE /skills/lib-<id>` (404 counts as done) | delete the row | keep, `last_error` |
| behind (`synced_revision < revision`), or `force` | `PUT .../archive` | `synced_revision = revision`, `last_error = null` | keep revision, `last_error` |

- Engine unreachable: `last_error = 'offline'`.
- Engine without `skills.archive-put`: `last_error = 'engine-too-old'`, skipped, one warning per
  engine rather than per skill.
- Upload rejected: `last_error` carries the engine's message.

`force` re-pushes rows that read as synced. "Sync now" uses it, which is also the repair after an
engine data-dir was restored from an older archive.

**Two syncs on one row.** The `after()` sync, the scheduled task and "Sync now" can overlap. Pushes
are idempotent (same archive, same slug), so two pushes are harmless. The one bad interleaving is a
push landing after an unlink removed the row. So after every successful `PUT`, the sync re-reads the
row: if it is gone or `removing`, it deletes the folder it just wrote (and the row, if `removing`).
`synced_revision` is written with `.eq('removing', false)`, so a push never marks a row that is
being removed as synced.

**When it runs**

- After a save (in `after()`), on "Sync now", and when a link is added (builder, preset hire, "Add
  to a coworker").
- On a schedule: a Trigger.dev task `apps/ui/trigger/library-skill-sync.ts`, every 15 minutes,
  picks rows that are behind or `removing`, and finishes deletes. This is how an offline engine
  catches up: nothing in the app fires when an engine comes back.

### Unlinking and deleting

- **Unlink one coworker** (from its skills panel, or a "Used by" row for admins):
  `DELETE /skills/lib-<id>` on its engine, then delete the row. If the engine is unreachable the
  row becomes `removing = true` and the next sync finishes it.
- **Delete a skill** (admin, confirmed with the count of coworkers using it, per
  `confirm-destructive-actions`): set `deleting_at`, mark every link `removing`, run the sync. When
  a sync leaves the skill with no rows, it deletes the `library_skills` row and its archives. A skill
  being deleted is hidden from the store and the pickers, and cannot be linked.
- Removal is always row by row; an empty or unreadable list is never read as "remove everything".

### Hiring, and copies of a coworker

- **Captures strip library folders.** `presetExcludedPaths` (used by `saveAgentAsPreset` through
  `captureAgentArchive`) excludes `skills/lib-*`. `saveAgentAsPreset` turns the agent's
  `agent_library_skills` rows into the preset's `library_skill_ids`. Any other archive taken of an
  agent (templates, exports) excludes `skills/lib-*` the same way, so a copy never carries a frozen,
  unlinked library folder. The preset's displayed summary (`projectAgent`) no longer counts the
  stripped `lib-*` skills and lists the linked ones from `library_skill_ids` instead.
- **Duplicating a coworker** (`duplicateAgentAction` → `engineDuplicateAgent`) copies the folder on
  the engine, `lib-*` folders included, without an archive. After it, the action copies the source
  agent's `agent_library_skills` rows (not `removing`) to the new agent with `synced_revision = 0`,
  so the next sync re-pushes the current revision onto the copied folders.
- **Every hire from a preset** links its `library_skill_ids` and syncs them. This sits in the step
  shared by single hire and `hireTeam` (after `spawnFromSource`), so team hires get it for free.
- **Presets**: `createCoworkerPresetFromScratch`, `updateCoworkerPreset` and
  `duplicateCoworkerPreset` carry `library_skill_ids`. The preset editor gains a library-skill
  picker.
- **Builder**: built on the from-scratch preset path instead of a new hire path. The builder creates
  a preset with `createCoworkerPresetFromScratch` (`name`, `role`, `description`, `soul` from the
  personality, `tags`), sets its `library_skill_ids` and connectors, and hires it into the chosen
  Box. With "Also save to the store" off, that preset is deleted once the hire ends, whether it
  succeeded or failed; a failed hire returns the builder's inputs so nothing typed is lost.
- **Add to a coworker**: any member with `manage` on that coworker; the confirmation lists the
  skill's executable files.

## UI

Screens and states are in the mockup, each at 375px, 768px and desktop, and checked on a ~700px tall
viewport: the editor's tree and pane and the builder's pinned footer scroll inside the panel, with
the header and footer always reachable.

- **Store** (`PresetStoreList.tsx`): a Skills section after Coworkers, filtered by the same search
  and area chips; a "Build from scratch" card heads Coworkers. Admins see "New skill" and the
  workspace-wide "N coworkers to sync".
- **Skill detail** (`LibrarySkillDetailPage.tsx`): Instructions, Files (manifest with size and a
  "runs" mark), Used by (synced, on rN, sync failed, engine too old; admins can unlink a row). A
  callout names every executable file. Admins: Edit, Delete, Sync now. Members: "Add to a
  coworker…".
- **Add to a coworker** (dialog): a searchable list of coworkers the member can manage, already
  linked ones disabled, then a confirmation naming the scripts that will run.
- **Delete** (confirmation): "Remove from N coworkers and delete" with the list of coworkers.
- **New skill** (`LibrarySkillSourcePage.tsx`): from a coworker, upload, write it here.
- **Editor** (`LibrarySkillEditorPage.tsx`): Details tab (name and "when to use it" → frontmatter;
  tags → the row) and Files tab (tree beside an editor; add, upload, rename, remove, mark runnable).
  Binary files are not opened in the editor. Footer: size used of 50 MB and how many coworkers the
  save updates.
- **Builder** (`BuildCoworkerPage.tsx`): four stacked steps, Hire pinned in the footer.
- **Coworker skills panel**: `lib-*` rows with a "Company" badge, "Open in library" and "Unlink".

New components go under `apps/ui/components/presets/` beside the existing store pages.

## Security

Library scripts run on every linked coworker through its shell tool. That is the point, and why:

- only admins publish, edit and delete;
- the detail page and the "Add to a coworker" confirmation list every executable file;
- the engine validates every archive itself and never trusts the UI's validation;
- the archive route only writes `lib-<uuid>` slugs, and those slugs are read-only to the agent.

## Tests

- **Contracts** `skill-archive.test.ts`: every rejection rule, including backslashes, duplicate
  paths, links, setuid stripping; `isLibrarySkillSlug` accepts `lib-<uuid>` and refuses `lib-checks`.
- **Engine** `skills.archive-put.test.ts`, alongside `skills.import.test.ts`: GET → strip prefix →
  PUT keeps bytes and the executable bit; each rejected archive leaves the previous folder
  untouched; a non-library slug is refused; nothing appears in `skill_list` mid-upload or after a
  failed one; `.skill-staging` leftovers are cleaned. `health.test.ts` lists `skills.archive-put`.
  The skill tools, `apply-proposal`, `PATCH`, `POST /import` and the files router refuse a `lib-*`
  slug; `DELETE` and reads are allowed.
- **UI services**, alongside `client-sync.service.test.ts`: a stale `currentRevision` is refused and
  only its own object is deleted; two racing saves never touch each other's object; sync pushes only
  rows behind, or all with `force`; an old engine is skipped with one warning; an offline engine
  keeps its revision; `removing` rows are deleted on the next sync; a delete finishes when the last
  row goes; preset hire, team hire and the builder create links; `saveAgentAsPreset` excludes
  `skills/lib-*` and records `library_skill_ids`; duplicating a coworker copies its links at
  revision 0; a push that lands after an unlink deletes the folder again; a push never marks a
  `removing` row synced; the builder deletes its temporary preset on success and failure. The
  scheduled task picks the right rows.
- **Archive helpers** `apps/ui/lib/skills/archive.test.ts`: pack/read round trip, zip conversion,
  prefix stripping.
- **Migration**: a member reads `library_skills` and cannot write; a member of another workspace
  reads nothing; a member scoped to assigned Boxes sees "Used by" rows only for agents they can see;
  a second skill with the same name is refused.
- **In the app** (`verify-in-app`, local stack): publish a skill with a script from a coworker, edit
  it, watch "to sync" reach 0, build a coworker from scratch with it, ask that coworker to use the
  skill and see the script run, unlink it from the coworker's panel. Captures of every screen at
  every width in both themes, plus the ~700px tall check.

## Explicitly not in v1

- Rolling back to an earlier revision from the UI (archives are kept, so it can come later).
- A coworker overriding or forking a library skill.
- Sharing library skills across workspaces or through the template marketplace (`ee`).
- Converting existing `clients.skills` and `coworker_presets.skills` into library skills. Both keep
  working as they are.
- Pruning old revision archives.
- Detecting an engine restored from an older data-dir on its own; "Sync now" repairs it.
