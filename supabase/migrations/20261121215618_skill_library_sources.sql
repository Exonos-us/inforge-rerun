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
