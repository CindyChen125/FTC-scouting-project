-- Disposable database test; no rows persist.
begin;

insert into public.team_registration_tickets
  (id, team_number, team_name, username, email, member_team_id, member_display_name)
values
  ('00000000-0000-4000-8000-000000000301', '19682', '', 'ticket-scout',
   'ticket-scout@dzscouting.local',
   (select id from public.teams where team_number = '19682'), 'Ticket Scout'),
  ('00000000-0000-4000-8000-000000000302', '19682', '', 'wrong-scout',
   'wrong-scout@dzscouting.local',
   (select id from public.teams where team_number = '19682'), 'Wrong Scout'),
  ('00000000-0000-4000-8000-000000000306', '999999', '', 'foreign-scout',
   'foreign-scout@999999.dzscouting.local',
   (select id from public.teams where team_number = '19682'), 'Foreign Scout');

-- App metadata is absent on Auth INSERT. The trusted ticket still assigns a Scout.
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-000000000303', 'ticket-scout@dzscouting.local',
   '{"username":"ticket-scout","role":"admin","registration_ticket":"00000000-0000-4000-8000-000000000301"}');

do $$ begin
  if not exists (
    select 1 from public.profiles p join public.teams t on t.id = p.team_id
    where p.user_id = '00000000-0000-4000-8000-000000000303'
      and t.team_number = '19682' and p.role = 'scout'
      and p.display_name = 'Ticket Scout' and p.must_change_password
  ) then raise exception 'Scout was not created in its assigned team'; end if;
  if exists (select 1 from public.team_registration_tickets
    where id = '00000000-0000-4000-8000-000000000301') then
    raise exception 'Scout ticket was not consumed';
  end if;
  begin
    insert into auth.users (id, email, raw_user_meta_data) values
      ('00000000-0000-4000-8000-000000000304', 'wrong-scout@dzscouting.local',
       '{"username":"other-scout","registration_ticket":"00000000-0000-4000-8000-000000000302"}');
    raise exception 'Mismatched scout ticket succeeded';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into auth.users (id, email, raw_user_meta_data) values
      ('00000000-0000-4000-8000-000000000305', 'ticket-scout2@dzscouting.local',
       '{"username":"ticket-scout2","registration_ticket":"00000000-0000-4000-8000-000000000301"}');
    raise exception 'Replayed scout ticket succeeded';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into auth.users (id, email, raw_user_meta_data) values
      ('00000000-0000-4000-8000-000000000307', 'foreign-scout@999999.dzscouting.local',
       '{"username":"foreign-scout","registration_ticket":"00000000-0000-4000-8000-000000000306"}');
    raise exception 'Cross-team scout ticket succeeded';
  exception when foreign_key_violation then null;
  end;
  begin
    insert into auth.users (id, email, raw_user_meta_data) values
      ('00000000-0000-4000-8000-000000000308', 'unticketed@dzscouting.local',
       '{"username":"unticketed"}');
    raise exception 'Unticketed scout creation succeeded';
  exception when insufficient_privilege then null;
  end;
end $$;

set local role authenticated;
do $$ begin
  begin
    insert into public.team_registration_tickets
      (team_number, team_name, username, email, member_team_id)
    values ('19682', '', 'forged', 'forged@dzscouting.local',
      (select id from public.teams where team_number = '19682'));
    raise exception 'Browser role issued a scout ticket';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
rollback;
