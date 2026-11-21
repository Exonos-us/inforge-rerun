# Rerun library format, version 1

A **library** is a GitHub repository that holds skills for a Rerun workspace's store. An admin connects it once; its skills appear in the store, follow the repository's branch, and reach every coworker that uses them.

## What Rerun reads

```
rerun-library.yaml          required
skills/<folder>/SKILL.md    one folder per skill
```

Everything else in the repository is ignored by this version: `coworkers/`, `teams/`, `tests/`, `docs/`, a README, and any other file.

### rerun-library.yaml

```yaml
format: 1                 # required; Rerun refuses a version it does not read
name: Acme                # required; shown in the store
description: Skills for Acme's workspace.   # optional
```

Only these top-level keys are read. Unknown keys and nested blocks are ignored, so a library can carry its own notes.

### Skills

Each folder under `skills/` is one skill. The folder name is its id in the library: lowercase letters, digits and hyphens (`weekly-status`). Renaming a folder while keeping the skill's name moves the skill; the coworkers that use it keep it.

The folder needs a `SKILL.md` with a name, a description and instructions:

```markdown
---
name: "Weekly status"
description: "Use when writing the weekly status update."
---

The instructions.
```

Everything else in the folder ships with the skill: `references/`, `scripts/`, `assets/`, templates.

- Files and folders only, no links.
- At most 200 files, 10 MB per file and 50 MB per skill.
- A script keeps its executable bit; commit it with `git update-index --chmod=+x`.
- Skill names are unique in a workspace, ignoring case. A folder whose name is already taken by another skill is skipped and the sync says so.

A folder that breaks a rule is reported on the library's page and keeps its previous version; the other skills still sync.

## Connecting a library

1. Connect a GitHub account in **Settings › Global apps › GitHub**: GitHub sign-in, or a fine-grained token with **Contents: read** on the repository.
2. In the store, **Connect a library**: pick the account, the repository and its branch, review what comes in, connect.

If a skill of the same name was uploaded by hand earlier, the review offers to **replace** it (coworkers keep it, and it follows the repository from then on) or to **skip** the folder.

An organisation that restricts third-party OAuth apps must approve Rerun on GitHub before its private repositories show up.

## Keeping it in sync

Rerun checks the branch every 15 minutes, and on **Sync now**. A skill from a library is read-only in Rerun: change it with a pull request on the repository. A folder removed from the repository leaves its skill in the store as an ordinary skill; it is never deleted by a sync.

**Disconnect library** asks whether to keep its skills in the store (they become editable again) or remove them from the store and from the coworkers that use them.
