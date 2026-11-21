# Connect a skill library from GitHub — design

Date: 2026-11-21. Builds on the skill library (`2026-11-19-skill-library-design.md`). Mockup: a clickable walk-through was reviewed with the requester; this document is the source of truth where they differ.

## Goal

A workspace admin connects a GitHub repository laid out in the **Rerun library format** (below) to the workspace. Its skills appear in the store, stay in sync with the repository's branch, and reach the coworkers that use them, without anyone uploading folders by hand.

**In scope (first version):** GitHub, through the workspace's existing GitHub connections; skills only; read-only (Rerun never writes to the repository); sync every 15 minutes and on demand.

**Out of scope:** importing coworkers and teams from a library (listed in the review, not imported); other git hosts; SSH; a Rerun GitHub App and push webhooks; editing a library skill in Rerun.

## The library format (version 1)

A repository is a library when its root holds `rerun-library.yaml`:

```yaml
format: 1            # required; a reader refuses a version it does not know
name: Acme           # required; shown in the store
description: …       # optional
```

- `skills/<folder>/SKILL.md` is one skill. The folder name is the skill's id within the library: lowercase letters, digits and hyphens. Everything in the folder is published with it (references, scripts, assets), under the existing limits (50 MB per skill, executable bit kept, LF text).
- `coworkers/`, `teams/`, `tests/`, `docs/` and any other path are ignored by this version. Unknown keys in `rerun-library.yaml` are ignored.
- The full format, including coworkers and teams for later versions, is documented with the first real library; Rerun ships a short `docs/library-format.md` describing what this version reads.

## Experience

1. **GitHub accounts.** The workspace already holds GitHub connections (Settings › Apps, catalog slug `github`, `multiInstance`), each with a free-text label. Several can coexist: a company account, a personal one. Nothing new here.
2. **Store.** Admins see a **Connect a library** card in the Skills section, next to **New skill**.
3. **Connect dialog, step Account.** Lists the workspace's `github` connections with status `connected`, by label. **Connect another GitHub account** opens Global apps, where the account is connected (this closes the store); the new account is listed when the admin reopens the store and the dialog. With no connection, the step is only that button.
4. **Step Repository.** Its header names the GitHub login behind the connection (read from `/user`). Repositories the account can see, grouped by owner, with search, most recently updated first. Picking one checks for `rerun-library.yaml` on its default branch and shows the library name, or why it is not a library (missing file, unknown format version, no access). A branch picker defaults to the default branch. **Continue** is enabled only for a valid library.
5. **Step Review.** Rerun downloads the branch at its current commit (the **preview SHA**) and shows the library name, repository, branch and commit, then the skills it will bring in, by the name in each `SKILL.md`. A skill whose name is already taken by a store skill that is not from a library shows **Already in the store** with two choices: **Replace it with the library version** (default: the existing skill keeps its coworker links and from now on follows the repository) or **Skip it**. Coworkers and teams found in the library are counted with "come in a later version". **Keep in sync** (on by default). **Connect library**.
6. **Connecting.** The connect action returns the first sync's id; the dialog polls that sync row every 2 seconds and shows its stage (fetching, reading, publishing N skills, updating coworkers), then its outcome. Closing it does not stop the sync; the library card shows **Syncing…**.
7. **Store, connected.** A **Libraries** section at the top of the store lists each library (name, repository, branch and short commit, status, skill count, last sync) and a **Connect a library** card. Skills from a library carry a badge with the library's name.
8. **A library skill's page.** A banner: "From the <name> library. Edit it in GitHub; it updates here on the next sync", with **Open in GitHub** (the folder at the synced commit) and **Sync now**. **Edit** and **Delete** are disabled with "Edit in GitHub". Details show the synced commit. Adding it to a coworker works as for any skill.
9. **The library's page.** Repository, branch, GitHub account, keep-in-sync toggle, status, its skills with their sync state and users, and the sync history (commit, message, outcome, what changed, when). **Sync now** and **Disconnect library**.
10. **A change merged on GitHub** reaches the store on the next sync and shows in the library's sync history.
11. **A failed sync** keeps every skill at its last good version and puts a banner on the library page and an error status on its card. Each cause has its own message and action: the account needs reconnecting (**Reconnect** opens the connection), the connection was removed (**Disconnect**, then connect again with another account), the account lost access to the repository, the branch is gone, the library is invalid (names the file and the problem). Pointing a library at another account or branch is disconnect (keeping the skills) then connect again: Replace adopts the kept skills. A single bad skill folder does not block the others: it is reported in the sync's outcome and keeps its previous version.
12. **Disconnect** asks what happens to the library's skills: **Keep them in the store** (default; they become ordinary skills admins can edit) or **Remove them** (coworkers using them lose them; the dialog names how many). Destructive, so it goes through a confirmation dialog.

Responsive: the dialog becomes a bottom sheet on phones, lists keep their scroll inside the dialog, card grids collapse to one column, every row wraps.

## Architecture

The token for a GitHub OAuth connection lives on `global_app_connections.oauth` and is read only by the UI server with the service role (`ensureGlobalOauthAccess`). `project-knowledge.service.ts` already calls a provider directly with such a token and marks the connection `needs_reconnect` on rejection; the library sync follows that pattern. All GitHub calls run on the UI server or in a Trigger task. The engine is not involved until the existing skill sync pushes published skills to coworkers.

### Units

- **`lib/skill-libraries/format.ts`** — pure. Parses `rerun-library.yaml`, validates folder names, and groups files into per-skill `SkillFile[]` (reusing `isIgnoredSkillPath`), applying the per-skill limits of `packages/contracts/src/skill.ts` to each folder on its own (files, bytes per file, bytes per skill).
- **`lib/skill-libraries/repo-archive.ts`** — reads a GitHub tarball. `readSkillArchive` cannot: it applies one skill's limits to the whole archive. This reader strips GitHub's top folder, keeps only `rerun-library.yaml` and `skills/*/`, drops every other entry (GitHub's `pax_global_header`, links or odd paths in `docs/` and the like) before checking anything, marks only the folder invalid when a link or an absolute or `..` path sits inside one skill folder, and caps the kept total at 200 MB uncompressed and the entry count, then hands the files to `format.ts`. Computes a skill's **content hash** (sorted path, executable bit and SHA-256 of each file). No I/O.
- **`app/api/_services/github-library-client.ts`** — a small GitHub REST client built from a `github` connection: resolves the token (OAuth bundle through `ensureGlobalOauthAccess`, or the `GITHUB_PAT` secret for an API-key connection), and offers `listRepositories`, `listBranches`, `readFile(path, ref)`, `resolveCommit(branch)` (SHA and message) `getLogin()`, and `downloadTarball(sha)` (bounded size, into `repo-archive.ts`). It maps GitHub's answers to typed errors: `unauthorized` on 401 (marks the connection `needs_reconnect`), `rate_limited` on 403 or 429 with `x-ratelimit-remaining: 0` or `retry-after`, `no_access` on any other 403, `not_found` on 404. It is built only from a connection loaded by `{ id, workspace_id }` with `service_slug = 'github'`, so a library can never use another workspace's account.
- **`app/api/_services/skill-library.service.ts`** — connect, preview, the `auto_sync` toggle, disconnect, list; admin checks; reads through the typed helpers.
- **`app/api/_services/skill-library-sync.service.ts`** — `syncSkillLibrary(libraryId, trigger)`, the only place that turns a commit into published skills (algorithm below).
- **`trigger/skill-library-sync.ts`** — a scheduled task every 15 minutes over libraries with `auto_sync`, and an on-demand task for connect and **Sync now**, started through `triggerTask` from `@rerun/cloud/tasks`. Its self-hosted twin (`apps/ui/cloud-oss/tasks.ts`) gets the runner in `RUNNERS` and the schedule in `SCHEDULES`. The existing `library-skill-sync` schedule is missing from `SCHEDULES` today, so self-hosted installs never catch up offline engines; this work adds it.
- **UI** — `ConnectLibraryDialog` (three steps, `PanelDialogContent`), `LibrariesSection` and `LibraryCard` in the store, `LibraryDetailPage`, `DisconnectLibraryDialog`, and the source banner plus disabled actions on `LibrarySkillDetailPage`.

### Data

New migration.

`skill_libraries`
- `id`, `workspace_id`, `connection_id` (→ `global_app_connections`, on delete set null), `repo_owner`, `repo_name`, `branch`
- `name`, `description` (from `rerun-library.yaml` at the last good sync)
- `auto_sync` (default true)
- `synced_sha`, `synced_at`
- `status` (`ok`, `error`), `status_detail` (typed error code and message)
- `syncing_since`, `syncing_run_id` (the claim; `syncing_run_id` is the id of the sync row holding it; the UI shows **Syncing…** while a claim is younger than 15 minutes, longer than the task's 10-minute maximum, so a crashed run never leaves a library syncing)
- `pending_sha`, `pending_adoptions` (set by connect: the preview SHA and the admin's Replace choices as `{ source_path: skill_id }`; the first sync uses them, and the first sync whose outcome is not `failed` clears them, so a retry still honours them; a 404 on `pending_sha` clears them too and falls back to the branch head)
- `created_by`, `created_at`, `updated_at`
- Unique on `(workspace_id, lower(repo_owner), lower(repo_name))`.

`skill_library_syncs` (history; keep the last 50 per library)
- `id`, `library_id`, `trigger` (`connect`, `schedule`, `manual`), `sha`, `commit_message`, `started_at`, `finished_at`
- `outcome` (`published`, `unchanged`, `partial`, `failed`), `summary` (added, updated, detached, skipped with reasons), `error`, `stage` (shown by the connecting dialog)

`library_skills`, new nullable columns
- `source_library_id` (→ `skill_libraries`, on delete set null), `source_path` (`skills/<folder>`), `source_sha`, `source_hash`
- Unique on `(source_library_id, source_path)` where `source_library_id` is not null.

History rows past the 50 newest per library are deleted when a sync finishes.

RLS: workspace members read `skill_libraries` and `skill_library_syncs` (no secret in either); writes go through server actions with the admin check, as for library skills. Every write states its payload type.

### Sync algorithm

1. **Claim** the library in one conditional update: set `syncing_since` and `syncing_run_id` if the claim is empty or older than 15 minutes. If another run holds it, return that run's sync id (connect and **Sync now** then follow it). Insert a sync row.
2. **Resolve** the commit: `pending_sha` when set, otherwise the branch head. If it equals `synced_sha` and the trigger is `schedule`, finish as `unchanged` (one cheap request per library per run).
3. **Download** the tarball at that SHA, strip GitHub's top folder, read `rerun-library.yaml` (refuse an unknown `format`), group the skill folders.
4. **Diff** against the library's skills (`source_library_id`), by `source_path`:
   - **New folder with a Replace choice in `pending_adoptions`:** adopt that skill (still in this workspace and not from another library): set its source columns and publish the library's files as its next revision, so its coworker links stay.
   - **New folder otherwise:** publish a new skill (`publishLibrarySkillRevision` with `skillId: null`).
   - **Name clashes** are read from `publishLibrarySkillRevision`'s `NAME_TAKEN` result, never from a query beforehand. That covers a hand-made skill, a skill from another library, two folders of one library with the same name, and a library skill renamed to a taken name. The folder is skipped with reason `name_taken` and any previous version stays.
   - **Existing, `source_hash` differs:** publish the next revision with `currentRevision` as the lock, keeping the skill's `tags`.
   - Publishing on behalf of a run uses the library's `created_by` as the publisher.
   - **Existing, same hash:** only move `source_sha`.
   - **Folder gone from the repository:** detach the skill (clear its source columns); it stays in the store as an ordinary skill. Never delete.
   - **Invalid folder** (bad SKILL.md, over the limits): keep its previous version, record the reason.
5. **Push** each changed skill to its coworkers with `syncLibrarySkill`; the existing 15-minute catch-up covers offline engines.
6. **Finish:** update `synced_sha`, `synced_at`, `name`, `description`, `status`; close the sync row with its summary; release the claim only where `syncing_run_id` is still this run's sync id, so a slow run never clears a newer run's claim. Any thrown error sets `status = error` with its typed detail and leaves the skills as they were.

### Guard rails

- **Library skills are read-only in Rerun:** the update and delete actions refuse a skill with `source_library_id`, not only the UI.
- **Sizes:** the tarball is read with the existing archive bomb guards plus a total cap (200 MB uncompressed); a skill folder over 50 MB is skipped with its reason.
- **One library per repository per workspace**; one sync at a time per library.
- **Connection removed:** `deleteGlobalConnection` puts the workspace's libraries using it in `error` (`connection_removed`) before the row goes; `connection_id` becomes null. The page then offers only Disconnect.
- **Connection needing reconnect** (`needs_reconnect`): the library shows the error without trying GitHub.
- **Rate limits:** a `rate_limited` answer ends the run without marking the library in error and is retried on the next schedule.
- **Admins only** for connect, sync, disconnect, as for library skills; every action loads the library by `{ id, workspace_id }`.

### Self-hosted and Rerun Cloud

The OAuth path needs the GitHub OAuth app credentials (`RERUN_GITHUB_MCP_CLIENT_ID` / `SECRET`) that the GitHub connector already uses; Rerun Cloud has them. A self-hosted install without them uses an API-key `github` connection with a fine-grained token that has **Contents: read** on the repository.

An organization that restricts third-party OAuth apps must approve Rerun's app before its private repositories are listed; the Repository step says so when an org shows no repositories.

## Testing

- **Unit:** `format.ts` (YAML versions and errors, folder names, grouping, ignored paths, content hash stability); the sync diff against an in-memory GitHub client (new, changed, unchanged, removed, invalid, name taken, Replace adoption, claim and stale claim, partial failure).
- **Service:** the GitHub client's error mapping (401 marks the connection, 403/404, rate limit) with mocked `fetch`; admin checks; the read-only guard on library skills; disconnect keep and remove.
- **In the app (local stack):** connect a real library repository through a `github` connection (an API-key connection is enough locally), see the skill in the store with its badge, add it to a coworker, push a commit and **Sync now**, revoke access and see the error, disconnect both ways. Captures at phone, tablet and desktop widths, both themes.

## Risk to settle first

The GitHub OAuth connection's scopes come from the GitHub MCP server's protected-resource metadata, not from Rerun asking for `repo`. On 2026-11-21 that metadata (`https://api.githubcopilot.com/.well-known/oauth-protected-resource/mcp/`) lists `repo` and `read:org`, so the token should reach private repositories; organisations that restrict OAuth apps still need to approve Rerun's. The first implementation step checks, with a real OAuth `github` connection, that its token lists private organisation repositories and downloads a tarball through REST. If it cannot, the Account step offers only API-key `github` connections (fine-grained token, **Contents: read**) and the OAuth path waits for a dedicated scope request.

## Open questions

None blocking. Later: importing coworkers and teams, a Rerun GitHub App with push webhooks, and SSH for self-hosted engines.
