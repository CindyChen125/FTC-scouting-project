-- Run after scout-practice-matches.sql and scout-match-correction-migration.sql.
-- Move saved practice observations to P IDs before reusing Q IDs for qualifications.
begin;

update public.scout_entries as entry
set match_id = regexp_replace(btrim(status.match_id), '^Q0*([0-9]+)$', 'P\1', 'i')
from public.scout_match_status as status
where status.is_practice and btrim(status.match_id) ~* '^Q[0-9]+$'
  and entry.team_id = status.team_id and entry.event_code = status.event_code
  and regexp_replace(btrim(entry.match_id), '^Q0*([0-9]+)$', 'Q\1', 'i')
      = regexp_replace(btrim(status.match_id), '^Q0*([0-9]+)$', 'Q\1', 'i');

update public.scout_match_status
set is_practice = false
where is_practice and btrim(match_id) ~* '^Q[0-9]+$';

create or replace function public.scout_move_match(p_event_code text, p_match_id text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_team uuid := public.current_team_id();
  source_id text := regexp_replace(upper(btrim(p_match_id)), '^([QP])0*([0-9]+)$', '\1\2');
  destination_id text;
begin
  if caller_team is null then
    raise exception 'Active team membership required' using errcode = '42501';
  end if;
  if source_id is null or source_id !~ '^[QP][0-9]+$' then
    raise exception 'Invalid match ID' using errcode = '22023';
  end if;
  destination_id := case left(source_id, 1) when 'Q' then 'P' else 'Q' end || substr(source_id, 2);

  lock table public.scout_entries in share row exclusive mode;
  if exists (
    select 1 from public.scout_entries
    where team_id = caller_team and event_code = p_event_code
      and regexp_replace(upper(btrim(match_id)), '^([QP])0*([0-9]+)$', '\1\2') = destination_id
  ) then
    raise exception 'The destination match already has scouting records' using errcode = '23505';
  end if;

  update public.scout_entries
  set match_id = destination_id
  where team_id = caller_team and event_code = p_event_code
    and regexp_replace(upper(btrim(match_id)), '^([QP])0*([0-9]+)$', '\1\2') = source_id;
  if not found then
    raise exception 'The match has no saved observations' using errcode = 'P0002';
  end if;

  return destination_id;
end;
$$;

revoke all on function public.scout_move_match(text, text) from public;
grant execute on function public.scout_move_match(text, text) to authenticated;

commit;
