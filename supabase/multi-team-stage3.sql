-- Stage 3: newly created and reset Scout passwords must be replaced before
-- scouting access. Existing accounts/data remain usable without a reset.
begin;

alter table public.profiles add column must_change_password boolean not null default false;

create function public.require_new_scout_password() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.role = 'scout' then new.must_change_password := true; end if;
  return new;
end;
$$;
create trigger profiles_new_scout_password before insert on public.profiles
  for each row execute function public.require_new_scout_password();

create or replace function public.current_team_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.team_id from public.profiles p join public.teams t on t.id = p.team_id
  where p.user_id = (select auth.uid()) and p.is_active and t.is_active
    and not p.must_change_password;
$$;

drop policy "team or platform admin read profiles" on public.profiles;
create policy "self, team, or platform admin read profiles" on public.profiles
  for select to authenticated using
  (user_id = (select auth.uid()) or team_id = (select public.current_team_id())
   or (select public.is_platform_admin()));

create or replace function public.guard_profile_changes() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.user_id is distinct from old.user_id or new.team_id is distinct from old.team_id then
    raise exception 'Account team and identity cannot change' using errcode = '42501';
  end if;
  if old.user_id = (select user_id from public.app_owner where singleton) then
    new.role := 'admin';
    new.is_active := true;
    new.must_change_password := false;
  elsif (select auth.uid()) is not null then
    new.username := old.username;
    new.must_change_password := old.must_change_password;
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

notify pgrst, 'reload schema';
commit;
