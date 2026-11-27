-- Stage 2 authentication. Apply only after multi-team-stage1.sql.
-- Registration tickets are issued by the team-auth Edge Function with the
-- service key. Browser-supplied signup metadata alone can no longer add teams.
begin;

create table public.team_registration_tickets (
  id uuid primary key default gen_random_uuid(),
  team_number text not null,
  team_name text not null,
  username text not null,
  email text not null,
  expires_at timestamptz not null default now() + interval '10 minutes'
);
alter table public.team_registration_tickets enable row level security;
revoke all on public.team_registration_tickets from public, anon, authenticated;
grant select, insert, delete on public.team_registration_tickets to service_role;

create table public.team_auth_rate_limits (
  key text primary key,
  window_started timestamptz not null default now(),
  attempts integer not null default 1
);
alter table public.team_auth_rate_limits enable row level security;
revoke all on public.team_auth_rate_limits from public, anon, authenticated;

create function public.consume_team_auth_rate_limit(
  rate_key text, max_attempts integer, window_seconds integer
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare current_attempts integer;
begin
  if length(rate_key) <> 64 or rate_key !~ '^[0-9a-f]+$'
     or max_attempts not between 1 and 100
     or window_seconds not between 60 and 86400 then
    raise exception 'Invalid rate limit parameters' using errcode = '22023';
  end if;
  insert into public.team_auth_rate_limits as limits (key, window_started, attempts)
  values (rate_key, now(), 1)
  on conflict (key) do update set
    window_started = case when limits.window_started <= now() - make_interval(secs => window_seconds)
      then now() else limits.window_started end,
    attempts = case when limits.window_started <= now() - make_interval(secs => window_seconds)
      then 1 else limits.attempts + 1 end
  returning attempts into current_attempts;
  return current_attempts <= max_attempts;
end;
$$;
revoke all on function public.consume_team_auth_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_team_auth_rate_limit(text, integer, integer) to service_role;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  clean_username text := lower(btrim(new.raw_user_meta_data ->> 'username'));
  trusted_team_id uuid;
  assigned_team_id uuid;
  assigned_role text := 'scout';
  team_number text;
  ticket public.team_registration_tickets%rowtype;
begin
  if clean_username is null or clean_username !~ '^[a-z0-9._-]{1,40}$' then
    raise exception 'Invalid username' using errcode = '22023';
  end if;
  if nullif(new.raw_app_meta_data ->> 'team_id', '') is not null then
    -- Existing-team accounts are made only by the privileged admin-users API.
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
    -- Ticket is one use, short lived, and cannot be inserted by an anon user.
    -- Match every identity field so untrusted metadata cannot change the team.
    delete from public.team_registration_tickets
      where id = nullif(new.raw_user_meta_data ->> 'registration_ticket', '')::uuid
        and expires_at > now()
      returning * into ticket;
    if ticket.id is null
       or ticket.team_number is distinct from btrim(new.raw_user_meta_data ->> 'team_number')
       or ticket.team_name is distinct from btrim(new.raw_user_meta_data ->> 'team_name')
       or ticket.username is distinct from clean_username
       or ticket.email is distinct from lower(new.email) then
      raise exception 'Valid registration ticket required' using errcode = '42501';
    end if;
    insert into public.teams (team_number, name, leader_user_id)
      values (ticket.team_number, ticket.team_name, new.id)
      returning id into assigned_team_id;
    assigned_role := 'team_leader';
  end if;
  insert into public.profiles (user_id, team_id, username, display_name, role)
    values (new.id, assigned_team_id, clean_username, clean_username, assigned_role);
  return new;
end;
$$;

notify pgrst, 'reload schema';
commit;
