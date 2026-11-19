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
    using (workspace_id in (select workspace_members.workspace_id from public.workspace_members where workspace_members.user_id = (select auth.uid())));

-- "Used by" follows the member's Box scope: a link is visible only on an agent they can see.
create policy "agent_library_skills_select_visible_agents"
    on public.agent_library_skills
    for select
    to authenticated
    using (agent_id in (select public.visible_agent_ids()));
