-- Apply after multi-team-stage2.sql (and before deploying the matching admin-users function).
-- Auth inserts the user before applying createUser's app_metadata. A one-use
-- service-issued ticket supplies the scout's team to the INSERT trigger.
begin;

alter table public.team_registration_tickets
  add column member_team_id uuid references public.teams(id) on delete restrict,
  add column member_display_name text;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  clean_username text := lower(btrim(new.raw_user_meta_data ->> 'username'));
  trusted_team_id uuid;
  assigned_team_id uuid;
  assigned_role text := 'scout';
  assigned_display_name text := clean_username;
  team_number text;
  ticket public.team_registration_tickets%rowtype;
begin
  if clean_username is null or clean_username !~ '^[a-z0-9._-]{1,40}$' then
    raise exception 'Invalid username' using errcode = '22023';
  end if;
  if nullif(new.raw_user_meta_data ->> 'registration_ticket', '') is not null then
    delete from public.team_registration_tickets
      where id = (new.raw_user_meta_data ->> 'registration_ticket')::uuid
        and expires_at > now()
      returning * into ticket;
    if ticket.id is null or ticket.username is distinct from clean_username
       or ticket.email is distinct from lower(new.email) then
      raise exception 'Valid registration ticket required' using errcode = '42501';
    end if;
    if ticket.member_team_id is not null then
      select t.id into assigned_team_id from public.teams t
        where t.id = ticket.member_team_id and t.team_number = ticket.team_number
          and t.is_active;
      if assigned_team_id is null then
        raise exception 'Active team required' using errcode = '23503';
      end if;
      if lower(new.email) <> clean_username || '@' ||
          (case when ticket.team_number = '19682' then 'dzscouting.local'
                else ticket.team_number || '.dzscouting.local' end) then
        raise exception 'Invalid account email for team' using errcode = '22023';
      end if;
      assigned_display_name := coalesce(nullif(btrim(ticket.member_display_name), ''), clean_username);
      if length(assigned_display_name) > 100 then
        raise exception 'Display name is too long' using errcode = '22023';
      end if;
    else
      if ticket.team_number is distinct from btrim(new.raw_user_meta_data ->> 'team_number')
         or ticket.team_name is distinct from btrim(new.raw_user_meta_data ->> 'team_name')
         or lower(new.email) <> clean_username || '@' || ticket.team_number || '.dzscouting.local' then
        raise exception 'Valid registration ticket required' using errcode = '42501';
      end if;
      insert into public.teams (team_number, name, leader_user_id)
        values (ticket.team_number, ticket.team_name, new.id)
        returning id into assigned_team_id;
      assigned_role := 'team_leader';
    end if;
  elsif nullif(new.raw_app_meta_data ->> 'team_id', '') is not null then
    -- Retain compatibility for trusted callers that insert app_metadata upfront.
    trusted_team_id := (new.raw_app_meta_data ->> 'team_id')::uuid;
    select t.id, t.team_number into assigned_team_id, team_number
      from public.teams t where t.id = trusted_team_id and t.is_active;
    if assigned_team_id is null then raise exception 'Team not found' using errcode = '23503'; end if;
    if lower(new.email) <> clean_username || '@' ||
        (case when team_number = '19682' then 'dzscouting.local'
              else team_number || '.dzscouting.local' end) then
      raise exception 'Invalid account email for team' using errcode = '22023';
    end if;
    assigned_display_name := coalesce(nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''), clean_username);
  else
    raise exception 'Valid registration ticket required' using errcode = '42501';
  end if;
  insert into public.profiles (user_id, team_id, username, display_name, role)
    values (new.id, assigned_team_id, clean_username, assigned_display_name, assigned_role);
  return new;
end;
$$;

notify pgrst, 'reload schema';
commit;
