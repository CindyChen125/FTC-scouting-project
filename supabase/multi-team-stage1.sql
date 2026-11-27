-- Stage 1: multi-team database architecture. Do not run against production until
-- the rollout steps in MULTI-TEAM-STAGE1.md have been reviewed and backed up.
-- Prerequisites: auth-schema.sql, owner-admin-migration.sql,
-- scout-observation-key-migration.sql, pit-schema.sql, batch-upgrade.sql.
-- Optional event/strategy tables are migrated only when present.
-- One transaction: a failed precondition or constraint leaves the old schema intact.
begin;

create extension if not exists pgcrypto;

do $$
begin
  if to_regclass('public.profiles') is null or to_regclass('public.app_owner') is null
     or to_regclass('public.scout_entries') is null or to_regclass('public.pit_entries') is null
     or to_regclass('public.event_imports') is null then
    raise exception 'Run the account, owner, pit, and batch migrations first';
  end if;
  if (select count(*) from public.app_owner where singleton) <> 1 then
    raise exception 'Select the existing owner in public.app_owner before multi-team migration';
  end if;
  if not exists (select 1 from public.app_owner o join public.profiles p on p.user_id = o.user_id
    where o.singleton and p.role = 'admin' and p.is_active) then
    raise exception 'The selected owner must have an active Admin profile';
  end if;
  if exists (select 1 from auth.users u left join public.profiles p on p.user_id = u.id
    where p.user_id is null) then
    raise exception 'Repair Auth accounts without profiles before multi-team migration';
  end if;
  if exists (select 1 from public.scout_entries where observation_key is null) then
    raise exception 'Run scout-observation-key-migration.sql first';
  end if;
  if (to_regclass('public.strategy_objects') is not null or to_regclass('public.strategy_presence') is not null)
     and to_regclass('public.strategies') is null then
    raise exception 'Strategy child tables require public.strategies';
  end if;
  if exists (select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname not in ('members read robot photos', 'members upload robot photos')
      and (coalesce(qual, '') ilike '%robot-photos%'
        or coalesce(with_check, '') ilike '%robot-photos%'
        or lower(btrim(coalesce(qual, ''))) = 'true'
        or lower(btrim(coalesce(with_check, ''))) = 'true')) then
    raise exception 'Review custom/broad Storage policies before tenant isolation';
  end if;
end;
$$;

-- The owner is also the first team's leader. The pointer gives each team one
-- leader, even when that person has the platform_admin capability.
create table public.teams (
  id uuid primary key default gen_random_uuid(),
  team_number text not null unique check (team_number ~ '^[1-9][0-9]{0,5}$'),
  name text not null check (length(btrim(name)) between 1 and 100),
  leader_user_id uuid not null unique,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

insert into public.teams (team_number, name, leader_user_id)
select '19682', 'Imagineers', user_id from public.app_owner where singleton;

alter table public.profiles add column team_id uuid;
update public.profiles set team_id = (select id from public.teams where team_number = '19682');
alter table public.profiles alter column team_id set not null;
alter table public.profiles add constraint profiles_team_id_fkey
  foreign key (team_id) references public.teams(id) on delete restrict;
alter table public.profiles add constraint profiles_team_user_unique unique (team_id, user_id);
alter table public.profiles drop constraint if exists profiles_username_key;
create unique index profiles_team_username_unique on public.profiles (team_id, lower(username));
alter table public.profiles drop constraint if exists profiles_role_check;
-- SQL value admin is the existing app's Platform Admin role. Only app_owner
-- has that capability; stale historical admins are safely downgraded below.
alter table public.profiles add constraint profiles_role_check
  check (role in ('admin', 'team_leader', 'scout'));
update public.profiles set role = 'scout'
where role = 'admin' and user_id <> (select user_id from public.app_owner where singleton);
create unique index profiles_one_team_leader on public.profiles (team_id) where role = 'team_leader';
alter table public.teams add constraint teams_leader_same_team_fkey
  foreign key (id, leader_user_id) references public.profiles(team_id, user_id)
  deferrable initially deferred;

-- A team must always point at its only leader. A Platform Admin can lead only
-- their own team. Deferred checks allow team + profile creation in one Auth transaction.
create function public.check_team_leader() returns trigger
language plpgsql security definer set search_path = '' as $$
declare target_team uuid;
begin
  if tg_table_name = 'teams' then
    target_team := new.id;
  elsif tg_op = 'DELETE' then
    target_team := old.team_id;
  else
    target_team := new.team_id;
  end if;
  if exists (
    select 1 from public.teams t
    left join public.profiles p on p.team_id = t.id and p.user_id = t.leader_user_id
    where t.id = target_team and (
      p.user_id is null or p.role not in ('team_leader', 'admin')
      or (p.role = 'admin' and p.user_id <> (select user_id from public.app_owner where singleton))
      or exists (select 1 from public.profiles other
                 where other.team_id = t.id and other.role = 'team_leader'
                   and other.user_id <> t.leader_user_id)
    )
  ) then
    raise exception 'Team must have exactly its designated leader' using errcode = '23514';
  end if;
  return null;
end;
$$;
create constraint trigger teams_leader_check after insert or update on public.teams
  deferrable initially deferred for each row execute function public.check_team_leader();
create constraint trigger profiles_leader_check after insert or update or delete on public.profiles
  deferrable initially deferred for each row execute function public.check_team_leader();

alter table public.teams enable row level security;
revoke all on public.teams from anon, authenticated;
grant select on public.teams to authenticated;

-- These helpers deliberately read profiles as SECURITY DEFINER, avoiding RLS
-- recursion. No team ID is ever taken from a JWT user_metadata claim.
create or replace function public.current_team_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.team_id from public.profiles p join public.teams t on t.id = p.team_id
  where p.user_id = (select auth.uid()) and p.is_active and t.is_active;
$$;
create or replace function public.is_active_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select (select public.current_team_id()) is not null;
$$;
create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.app_owner o
    join public.profiles p on p.user_id = o.user_id
    join public.teams t on t.id = p.team_id
    where o.singleton and o.user_id = (select auth.uid())
      and p.role = 'admin' and p.is_active and t.is_active);
$$;
create or replace function public.is_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_owner();
$$;
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_platform_admin();
$$;
create or replace function public.is_team_leader(target_team_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select target_team_id = (select public.current_team_id()) and exists (
    select 1 from public.teams t where t.id = target_team_id
      and t.leader_user_id = (select auth.uid())
  );
$$;
create or replace function public.can_manage_team(target_team_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select (select public.is_platform_admin()) or (select public.is_team_leader(target_team_id));
$$;
revoke all on function public.current_team_id() from public;
revoke all on function public.is_active_member() from public;
revoke all on function public.is_owner() from public;
revoke all on function public.is_admin() from public;
revoke all on function public.is_platform_admin() from public;
revoke all on function public.is_team_leader(uuid) from public;
revoke all on function public.can_manage_team(uuid) from public;
grant execute on function public.current_team_id(), public.is_active_member(), public.is_owner(),
  public.is_admin(), public.is_platform_admin(), public.is_team_leader(uuid),
  public.can_manage_team(uuid) to authenticated;

create policy "team members see own team; platform admin sees all" on public.teams
  for select to authenticated using
  (id = (select public.current_team_id()) or (select public.is_platform_admin()));

-- New-team registration is an Auth sign-up with team_number/team_name/username
-- in user_metadata and a namespaced email: username@12345.dzscouting.local.
-- User metadata can never join an existing team or choose a privileged role.
-- Adding scouts to an existing team requires server-controlled app_metadata.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  clean_username text := lower(btrim(new.raw_user_meta_data ->> 'username'));
  requested_number text := btrim(new.raw_user_meta_data ->> 'team_number');
  requested_name text := btrim(new.raw_user_meta_data ->> 'team_name');
  trusted_team_id uuid;
  assigned_team_id uuid;
  assigned_role text := 'scout';
  team_number text;
begin
  if clean_username is null or clean_username !~ '^[a-z0-9._-]{1,40}$' then
    raise exception 'Invalid username' using errcode = '22023';
  end if;
  if nullif(new.raw_app_meta_data ->> 'team_id', '') is not null then
    trusted_team_id := (new.raw_app_meta_data ->> 'team_id')::uuid;
    select id, t.team_number into assigned_team_id, team_number
    from public.teams t where id = trusted_team_id and is_active;
    if assigned_team_id is null then raise exception 'Team not found' using errcode = '23503'; end if;
    if team_number = '19682' then
      if lower(new.email) <> clean_username || '@dzscouting.local' then
        raise exception 'Invalid account email for team' using errcode = '22023';
      end if;
    elsif lower(new.email) <> clean_username || '@' || team_number || '.dzscouting.local' then
      raise exception 'Invalid account email for team' using errcode = '22023';
    end if;
  else
    if requested_number is null or requested_number !~ '^[1-9][0-9]{0,5}$'
       or requested_name is null or length(requested_name) not between 1 and 100 then
      raise exception 'Team registration requires a number and name' using errcode = '22023';
    end if;
    if lower(new.email) <> clean_username || '@' || requested_number || '.dzscouting.local' then
      raise exception 'Invalid registration email' using errcode = '22023';
    end if;
    insert into public.teams (team_number, name, leader_user_id)
    values (requested_number, requested_name, new.id)
    returning id into assigned_team_id;
    assigned_role := 'team_leader';
  end if;
  insert into public.profiles (user_id, team_id, username, display_name, role)
  values (new.id, assigned_team_id, clean_username,
    coalesce(nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''), clean_username), assigned_role);
  return new;
end;
$$;

-- Team assignment, username and role cannot be changed from a browser.
-- Team leaders can activate/deactivate their own scouts; Platform Admin can
-- do this for every team's scouts. Only trusted server maintenance can transfer
-- a leader or change role, and the deferred leader check still applies.
create or replace function public.guard_profile_changes() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.user_id is distinct from old.user_id or new.team_id is distinct from old.team_id then
    raise exception 'Account team and identity cannot change' using errcode = '42501';
  end if;
  if old.user_id = (select user_id from public.app_owner where singleton) then
    new.role := 'admin';
    new.is_active := true;
  elsif (select auth.uid()) is not null then
    new.username := old.username;
    if current_setting('app.leader_transfer', true) is distinct from 'on' then
      new.role := old.role;
    end if;
    if old.role <> 'scout' or not public.can_manage_team(old.team_id) then
      new.is_active := old.is_active;
    end if;
  end if;
  return new;
end;
$$;

-- Every data row carries the tenant ID, including imports, strategies, room
-- objects and presence. A trigger rejects client attempts to move or spoof it.
create or replace function public.guard_team_ownership() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.team_id is distinct from old.team_id then
    raise exception 'Team ownership cannot change' using errcode = '42501';
  end if;
  if (select auth.uid()) is not null and
     (new.team_id is distinct from (select public.current_team_id())) then
    raise exception 'Wrong team' using errcode = '42501';
  end if;
  return new;
end;
$$;

alter table public.scout_entries add column team_id uuid references public.teams(id);
update public.scout_entries set team_id = (select id from public.teams where team_number = '19682');
alter table public.scout_entries alter column team_id set default public.current_team_id();
alter table public.scout_entries alter column team_id set not null;
alter table public.scout_entries drop constraint scout_entries_pkey;
alter table public.scout_entries add constraint scout_entries_pkey
  primary key (team_id, event_code, match_id, team_number, observation_key);
create index scout_entries_team_updated_idx on public.scout_entries (team_id, updated_at desc);
create trigger scout_entries_team_guard before insert or update on public.scout_entries
  for each row execute function public.guard_team_ownership();

alter table public.pit_entries add column team_id uuid references public.teams(id);
update public.pit_entries set team_id = (select id from public.teams where team_number = '19682');
alter table public.pit_entries alter column team_id set default public.current_team_id();
alter table public.pit_entries alter column team_id set not null;
alter table public.pit_entries drop constraint pit_entries_pkey;
alter table public.pit_entries add constraint pit_entries_pkey
  primary key (team_id, event_code, team_number);
create index pit_entries_team_updated_idx on public.pit_entries (team_id, updated_at desc);
create trigger pit_entries_team_guard before insert or update on public.pit_entries
  for each row execute function public.guard_team_ownership();

alter table public.event_imports add column team_id uuid references public.teams(id);
update public.event_imports set team_id = (select id from public.teams where team_number = '19682');
alter table public.event_imports alter column team_id set default public.current_team_id();
alter table public.event_imports alter column team_id set not null;
alter table public.event_imports drop constraint event_imports_pkey;
alter table public.event_imports add constraint event_imports_pkey primary key (team_id, season, code);
create trigger event_imports_team_guard before insert or update on public.event_imports
  for each row execute function public.guard_team_ownership();

-- Existing custom events are team-owned and retain their original IDs/codes.
-- Global uniqueness is replaced with per-team uniqueness.
do $$
begin
  if to_regclass('public.competition_events') is not null then
    alter table public.competition_events add column team_id uuid references public.teams(id);
    update public.competition_events set team_id = (select id from public.teams where team_number = '19682');
    alter table public.competition_events alter column team_id set default public.current_team_id();
    alter table public.competition_events alter column team_id set not null;
    alter table public.competition_events drop constraint if exists competition_events_code_key;
    alter table public.competition_events drop constraint if exists competition_events_ftcscout_code_key;
    drop index if exists public.competition_events_name_season_unique;
    drop index if exists public.competition_events_single_active;
    create unique index competition_events_team_code_unique on public.competition_events (team_id, code);
    create unique index competition_events_team_ftcscout_unique on public.competition_events (team_id, ftcscout_code)
      where ftcscout_code is not null;
    create unique index competition_events_team_name_season_unique on public.competition_events
      (team_id, season, lower(btrim(name)));
    create unique index competition_events_team_single_active on public.competition_events (team_id) where is_active;
    create trigger competition_events_team_guard before insert or update on public.competition_events
      for each row execute function public.guard_team_ownership();
  end if;
end;
$$;

-- Strategies use UUID IDs but all ownership and child FKs are tenant-bound.
do $$
begin
  if to_regclass('public.strategies') is not null then
    alter table public.strategies add column team_id uuid references public.teams(id);
    update public.strategies set team_id = (select id from public.teams where team_number = '19682');
    alter table public.strategies alter column team_id set default public.current_team_id();
    alter table public.strategies alter column team_id set not null;
    alter table public.strategies add constraint strategies_team_id_unique unique (team_id, id);
    alter table public.strategies drop constraint if exists strategies_source_strategy_id_fkey;
    alter table public.strategies add constraint strategies_source_same_team_fkey
      foreign key (team_id, source_strategy_id) references public.strategies(team_id, id) on delete set null (source_strategy_id);
    create index strategies_team_updated_idx on public.strategies (team_id, updated_at desc);
    create trigger strategies_team_guard before insert or update on public.strategies
      for each row execute function public.guard_team_ownership();
  end if;
  if to_regclass('public.strategy_objects') is not null then
    alter table public.strategy_objects add column team_id uuid references public.teams(id);
    update public.strategy_objects o set team_id = s.team_id from public.strategies s where s.id = o.strategy_id;
    alter table public.strategy_objects alter column team_id set default public.current_team_id();
    alter table public.strategy_objects alter column team_id set not null;
    alter table public.strategy_objects add constraint strategy_objects_parent_same_team_fkey
      foreign key (team_id, strategy_id) references public.strategies(team_id, id) on delete cascade;
    create trigger strategy_objects_team_guard before insert or update on public.strategy_objects
      for each row execute function public.guard_team_ownership();
  end if;
  if to_regclass('public.strategy_presence') is not null then
    alter table public.strategy_presence add column team_id uuid references public.teams(id);
    update public.strategy_presence p set team_id = s.team_id from public.strategies s where s.id = p.strategy_id;
    alter table public.strategy_presence alter column team_id set default public.current_team_id();
    alter table public.strategy_presence alter column team_id set not null;
    alter table public.strategy_presence add constraint strategy_presence_parent_same_team_fkey
      foreign key (team_id, strategy_id) references public.strategies(team_id, id) on delete cascade;
    alter table public.strategy_presence add constraint strategy_presence_user_same_team_fkey
      foreign key (team_id, user_id) references public.profiles(team_id, user_id) on delete cascade;
    create trigger strategy_presence_team_guard before insert or update on public.strategy_presence
      for each row execute function public.guard_team_ownership();
  end if;
end;
$$;

-- Remove every previous permissive policy on these app-owned tables. Leaving
-- even one USING (is_active_member()) policy would OR open all team rows.
do $$
declare target text; policy_name text;
begin
  foreach target in array array['profiles','scout_entries','pit_entries','event_imports',
    'competition_events','strategies','strategy_objects','strategy_presence'] loop
    if to_regclass('public.' || target) is not null then
      for policy_name in select policyname from pg_policies
        where schemaname = 'public' and tablename = target loop
        execute format('drop policy %I on public.%I', policy_name, target);
      end loop;
    end if;
  end loop;
end;
$$;

create policy "team or platform admin read profiles" on public.profiles
  for select to authenticated using
  (team_id = (select public.current_team_id()) or (select public.is_platform_admin()));
create policy "self or team manager update profiles" on public.profiles
  for update to authenticated
  using (user_id = (select auth.uid()) or public.can_manage_team(team_id))
  with check (user_id = (select auth.uid()) or public.can_manage_team(team_id));

create policy "team read match scouting" on public.scout_entries
  for select to authenticated using (team_id = (select public.current_team_id()));
create policy "team create own observation" on public.scout_entries
  for insert to authenticated with check
  (team_id = (select public.current_team_id()) and scouted_by = (select auth.uid())
   and observation_key = (select auth.uid())::text);
create policy "team update own observation" on public.scout_entries
  for update to authenticated using
  (team_id = (select public.current_team_id()) and scouted_by = (select auth.uid()))
  with check (team_id = (select public.current_team_id()) and scouted_by = (select auth.uid()));
create policy "team leader delete match observation" on public.scout_entries
  for delete to authenticated using
  (team_id = (select public.current_team_id()) and public.is_team_leader(team_id));

create policy "team read pit scouting" on public.pit_entries
  for select to authenticated using (team_id = (select public.current_team_id()));
create policy "team create pit scouting" on public.pit_entries
  for insert to authenticated with check
  (team_id = (select public.current_team_id()) and scouted_by = (select auth.uid()));
create policy "team update pit scouting" on public.pit_entries
  for update to authenticated using (team_id = (select public.current_team_id()))
  with check (team_id = (select public.current_team_id()));
create policy "team leader delete pit scouting" on public.pit_entries
  for delete to authenticated using
  (team_id = (select public.current_team_id()) and public.is_team_leader(team_id));

create policy "team read event imports" on public.event_imports
  for select to authenticated using (team_id = (select public.current_team_id()));
create policy "team create event imports" on public.event_imports
  for insert to authenticated with check (team_id = (select public.current_team_id()));
create policy "team update event imports" on public.event_imports
  for update to authenticated using (team_id = (select public.current_team_id()))
  with check (team_id = (select public.current_team_id()));

do $$
begin
  if to_regclass('public.competition_events') is not null then
    create policy "team read competition events" on public.competition_events
      for select to authenticated using (team_id = (select public.current_team_id()));
  end if;
  if to_regclass('public.strategies') is not null then
    create policy "team read strategies" on public.strategies
      for select to authenticated using (team_id = (select public.current_team_id()));
    create policy "team create strategies" on public.strategies
      for insert to authenticated with check
      (team_id = (select public.current_team_id()) and created_by = (select auth.uid()));
    create policy "team author or leader update strategies" on public.strategies
      for update to authenticated using
      (team_id = (select public.current_team_id()) and
       (created_by = (select auth.uid()) or public.is_team_leader(team_id)))
      with check (team_id = (select public.current_team_id()) and
       (created_by = (select auth.uid()) or public.is_team_leader(team_id)));
    create policy "team author or leader delete strategies" on public.strategies
      for delete to authenticated using
      (team_id = (select public.current_team_id()) and
       (created_by = (select auth.uid()) or public.is_team_leader(team_id)));
  end if;
  if to_regclass('public.strategy_objects') is not null then
    create policy "team read strategy objects" on public.strategy_objects
      for select to authenticated using (team_id = (select public.current_team_id()));
  end if;
  if to_regclass('public.strategy_presence') is not null then
    create policy "team read strategy presence" on public.strategy_presence
      for select to authenticated using (team_id = (select public.current_team_id()));
    create policy "team create own presence" on public.strategy_presence
      for insert to authenticated with check
      (team_id = (select public.current_team_id()) and user_id = (select auth.uid()));
    create policy "team update own presence" on public.strategy_presence
      for update to authenticated using
      (team_id = (select public.current_team_id()) and user_id = (select auth.uid()))
      with check (team_id = (select public.current_team_id()) and user_id = (select auth.uid()));
    create policy "team remove own presence" on public.strategy_presence
      for delete to authenticated using
      (team_id = (select public.current_team_id()) and user_id = (select auth.uid()));
  end if;
end;
$$;

-- New roles do not gain table writes through broad SQL grants.
revoke all on public.profiles from anon, authenticated;
grant select, update (display_name, is_active) on public.profiles to authenticated;
revoke all on public.scout_entries, public.pit_entries, public.event_imports from anon;

-- The original event RPCs are replaced with tenant-scoped versions, retaining
-- their signatures for the current client.
do $$
begin
  if to_regclass('public.competition_events') is not null then
    execute $rpc$
    create or replace function public.create_competition_event(
      event_name text, event_season integer default 2026, event_ftcscout_code text default null
    ) returns setof public.competition_events
    language plpgsql security definer set search_path = '' as $body$
    declare
      target_team uuid := public.current_team_id();
      clean_name text := btrim(event_name);
      clean_ftc text := nullif(upper(btrim(event_ftcscout_code)), '');
      base_code text;
      candidate text;
      suffix integer := 1;
      created public.competition_events;
    begin
      if target_team is null or not public.can_manage_team(target_team) then
        raise exception 'Team leader access required' using errcode = '42501';
      end if;
      if clean_name is null or clean_name = '' then raise exception 'Event name is required'; end if;
      if event_season is null or event_season < 2025 or event_season > 2099 then raise exception 'Invalid season'; end if;
      if clean_ftc is not null and clean_ftc !~ '^[A-Z0-9]{2,24}$' then raise exception 'Invalid FTCScout code'; end if;
      lock table public.competition_events in share row exclusive mode;
      if exists (select 1 from public.competition_events
        where team_id = target_team and season = event_season and lower(btrim(name)) = lower(clean_name)) then
        raise exception 'Event name already registered';
      end if;
      if clean_ftc is not null and exists (select 1 from public.competition_events
        where team_id = target_team and (ftcscout_code = clean_ftc or code = clean_ftc)) then
        raise exception 'FTCScout event already registered';
      end if;
      base_code := coalesce(clean_ftc,
        event_season::text || '-' || trim(both '-' from regexp_replace(upper(clean_name), '[^A-Z0-9]+', '-', 'g')));
      if base_code = event_season::text || '-' then base_code := event_season::text || '-EVENT'; end if;
      base_code := left(base_code, 56);
      candidate := base_code;
      while exists (select 1 from public.competition_events where team_id = target_team and code = candidate) loop
        suffix := suffix + 1;
        candidate := left(base_code, 56) || '-' || suffix::text;
      end loop;
      insert into public.competition_events (team_id, code, name, season, ftcscout_code, created_by)
      values (target_team, candidate, clean_name, event_season, clean_ftc, auth.uid())
      returning * into created;
      return next created;
    end;
    $body$;
    $rpc$;
    execute $rpc$
    create or replace function public.set_active_competition_event(target_event_id uuid)
    returns setof public.competition_events
    language plpgsql security definer set search_path = '' as $body$
    declare activated public.competition_events; target_team uuid;
    begin
      select team_id into target_team from public.competition_events where id = target_event_id;
      if target_team is null or target_team is distinct from public.current_team_id()
         or not public.can_manage_team(target_team) then
        raise exception 'Event not found or team leader access required' using errcode = '42501';
      end if;
      lock table public.competition_events in share row exclusive mode;
      update public.competition_events set is_active = false, updated_at = now()
        where team_id = target_team and is_active and id <> target_event_id;
      update public.competition_events set is_active = true, updated_at = now()
        where id = target_event_id and team_id = target_team returning * into activated;
      return next activated;
    end;
    $body$;
    $rpc$;
    execute 'revoke all on function public.create_competition_event(text,integer,text) from public';
    execute 'revoke all on function public.set_active_competition_event(uuid) from public';
    execute 'grant execute on function public.create_competition_event(text,integer,text) to authenticated';
    execute 'grant execute on function public.set_active_competition_event(uuid) to authenticated';
  end if;
end;
$$;

-- SECURITY DEFINER room writes must check the parent team explicitly: RLS is
-- bypassed inside the function. The original revision/conflict logic remains.
do $$
begin
  if to_regclass('public.strategy_objects') is not null then
    execute $rpc$
    create or replace function public.apply_strategy_object(
      p_strategy_id uuid, p_kind text, p_phase text, p_robot_id text,
      p_object_id text, p_value jsonb, p_expected_revision integer
    ) returns public.strategy_objects
    language plpgsql security definer set search_path = '' as $body$
    declare target_key text; old_revision integer; saved public.strategy_objects;
    begin
      if public.current_team_id() is null then raise exception 'Active member required' using errcode = '42501'; end if;
      if p_phase is null or p_kind is null or p_phase not in ('auto','teleop')
         or p_kind not in ('robot','annotation','waypoint') then
        raise exception 'Invalid strategy object kind or phase' using errcode = '22023';
      end if;
      if p_object_id is null or p_object_id !~ '^[A-Za-z0-9_-]{1,80}$' then
        raise exception 'Invalid strategy object ID' using errcode = '22023';
      end if;
      if p_kind = 'robot' and (p_object_id not in ('red1','red2','blue1','blue2')
         or p_robot_id is not null or p_value is null) then
        raise exception 'Invalid robot patch' using errcode = '22023';
      end if;
      if p_kind = 'waypoint' and (p_robot_id is null or p_robot_id not in ('red1','red2','blue1','blue2')) then
        raise exception 'Invalid waypoint robot' using errcode = '22023';
      end if;
      if p_kind = 'annotation' and p_robot_id is not null then
        raise exception 'Annotation cannot have robot ID' using errcode = '22023';
      end if;
      if p_value is not null and (jsonb_typeof(p_value) <> 'object'
         or p_value->>'id' is distinct from p_object_id or pg_column_size(p_value) > 200000) then
        raise exception 'Invalid strategy object payload' using errcode = '22023';
      end if;
      if p_expected_revision is null or p_expected_revision < 0 then
        raise exception 'Expected revision required' using errcode = '22023';
      end if;
      perform 1 from public.strategies
        where id = p_strategy_id and team_id = public.current_team_id() for update;
      if not found then raise exception 'Strategy not found' using errcode = 'P0002'; end if;
      target_key := p_kind || ':' || p_phase || ':' ||
        case when p_kind = 'waypoint' then p_robot_id || ':' else '' end || p_object_id;
      select revision into old_revision from public.strategy_objects
        where team_id = public.current_team_id() and strategy_id = p_strategy_id
          and object_key = target_key for update;
      if old_revision is null then
        if p_expected_revision <> 0 then raise exception 'Strategy object conflict' using errcode = '40001'; end if;
        insert into public.strategy_objects
          (team_id, strategy_id, object_key, kind, phase, robot_id, object_id, value, revision, updated_by)
        values (public.current_team_id(), p_strategy_id, target_key, p_kind, p_phase,
          p_robot_id, p_object_id, p_value, 1, auth.uid()) returning * into saved;
      else
        if old_revision <> p_expected_revision then raise exception 'Strategy object conflict' using errcode = '40001'; end if;
        update public.strategy_objects set value = p_value, revision = old_revision + 1,
          updated_by = auth.uid(), updated_at = now()
          where team_id = public.current_team_id() and strategy_id = p_strategy_id
            and object_key = target_key returning * into saved;
      end if;
      return saved;
    end;
    $body$;
    $rpc$;
    execute 'revoke all on function public.apply_strategy_object(uuid,text,text,text,text,jsonb,integer) from public';
    execute 'grant execute on function public.apply_strategy_object(uuid,text,text,text,text,jsonb,integer) to authenticated';
  end if;
end;
$$;

-- Private robot photos: old uid/file paths remain valid and inherit their
-- owner's migrated team. New paths may use team_id/uid/file. Both forms verify
-- the owner profile's team, so a forged prefix never grants access.
create or replace function public.robot_photo_owner(object_name text) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare first_part text := split_part(object_name, '/', 1);
        second_part text := split_part(object_name, '/', 2);
        candidate uuid;
begin
  if first_part !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return null; end if;
  if second_part ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    candidate := second_part::uuid;
    if exists (select 1 from public.profiles p where p.user_id = candidate and p.team_id = first_part::uuid) then
      return candidate;
    end if;
    return null;
  end if;
  candidate := first_part::uuid;
  if exists (select 1 from public.profiles p where p.user_id = candidate) then return candidate; end if;
  return null;
end;
$$;
create or replace function public.robot_photo_team(object_name text) returns uuid
language sql stable security definer set search_path = '' as $$
  select p.team_id from public.profiles p
  where p.user_id = public.robot_photo_owner(object_name);
$$;
revoke all on function public.robot_photo_owner(text), public.robot_photo_team(text) from public;
grant execute on function public.robot_photo_owner(text), public.robot_photo_team(text) to authenticated;
drop policy if exists "members read robot photos" on storage.objects;
drop policy if exists "members upload robot photos" on storage.objects;
create policy "team read robot photos" on storage.objects for select to authenticated
  using (bucket_id = 'robot-photos' and public.robot_photo_team(name) = (select public.current_team_id()));
create policy "team upload own robot photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'robot-photos' and public.robot_photo_team(name) = (select public.current_team_id())
    and public.robot_photo_owner(name) = (select auth.uid()));

-- Owner-only team suspension. Never allow suspending the owner's own team.
create function public.set_team_active(target_team_id uuid, active boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise exception 'Platform Admin required' using errcode = '42501'; end if;
  if target_team_id = public.current_team_id() and not active then
    raise exception 'Cannot suspend the Platform Admin team' using errcode = '42501';
  end if;
  update public.teams set is_active = active where id = target_team_id;
  if not found then raise exception 'Team not found' using errcode = 'P0002'; end if;
end;
$$;
revoke all on function public.set_team_active(uuid,boolean) from public;
grant execute on function public.set_team_active(uuid,boolean) to authenticated;

-- The Platform Admin can rename teams and transfer leadership to an active
-- Scout in the same team. The owner remains the Imagineers' leader.
create function public.rename_team(target_team_id uuid, new_name text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise exception 'Platform Admin required' using errcode = '42501'; end if;
  if new_name is null or length(btrim(new_name)) not between 1 and 100 then
    raise exception 'Invalid team name' using errcode = '22023';
  end if;
  update public.teams set name = btrim(new_name) where id = target_team_id;
  if not found then raise exception 'Team not found' using errcode = 'P0002'; end if;
end;
$$;
create function public.transfer_team_leader(target_team_id uuid, new_leader_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare previous_leader uuid;
begin
  if not public.is_platform_admin() then raise exception 'Platform Admin required' using errcode = '42501'; end if;
  select leader_user_id into previous_leader from public.teams where id = target_team_id for update;
  if previous_leader is null then raise exception 'Team not found' using errcode = 'P0002'; end if;
  if previous_leader = (select user_id from public.app_owner where singleton) then
    raise exception 'Cannot transfer the owner team' using errcode = '42501';
  end if;
  if previous_leader = new_leader_user_id then return; end if;
  if not exists (select 1 from public.profiles where team_id = target_team_id
    and user_id = new_leader_user_id and role = 'scout' and is_active) then
    raise exception 'New leader must be an active Scout in this team' using errcode = '22023';
  end if;
  set constraints public.profiles_leader_check, public.teams_leader_check deferred;
  perform set_config('app.leader_transfer', 'on', true);
  update public.profiles set role = 'scout' where user_id = previous_leader;
  update public.profiles set role = 'team_leader' where user_id = new_leader_user_id;
  update public.teams set leader_user_id = new_leader_user_id where id = target_team_id;
  perform set_config('app.leader_transfer', 'off', true);
  set constraints public.profiles_leader_check, public.teams_leader_check immediate;
end;
$$;
revoke all on function public.rename_team(uuid,text), public.transfer_team_leader(uuid,uuid) from public;
grant execute on function public.rename_team(uuid,text), public.transfer_team_leader(uuid,uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
