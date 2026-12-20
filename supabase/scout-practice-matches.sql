-- Run after multi-team-stage1.sql.
begin;

create table if not exists public.scout_match_status (
  team_id uuid not null default public.current_team_id() references public.teams(id) on delete cascade,
  event_code text not null check (btrim(event_code) <> ''),
  match_id text not null check (btrim(match_id) <> ''),
  is_practice boolean not null,
  primary key (team_id, event_code, match_id)
);

alter table public.scout_match_status enable row level security;

revoke all on public.scout_match_status from anon, authenticated;
grant select, insert, update on public.scout_match_status to authenticated;

drop policy if exists "team read match status" on public.scout_match_status;
create policy "team read match status" on public.scout_match_status
  for select to authenticated using (team_id = (select public.current_team_id()));

drop policy if exists "team create match status" on public.scout_match_status;
create policy "team create match status" on public.scout_match_status
  for insert to authenticated with check (team_id = (select public.current_team_id()));

drop policy if exists "team update match status" on public.scout_match_status;
create policy "team update match status" on public.scout_match_status
  for update to authenticated using (team_id = (select public.current_team_id()))
  with check (team_id = (select public.current_team_id()));

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'scout_match_status'
    ) then
    alter publication supabase_realtime add table public.scout_match_status;
  end if;
end $$;

commit;
