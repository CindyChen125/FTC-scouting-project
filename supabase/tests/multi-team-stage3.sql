-- Disposable staging only. Test Team Leader profile and event permissions.
begin;
insert into public.team_registration_tickets (id,team_number,team_name,username,email) values
  ('00000000-0000-4000-8000-000000000310','999981','Red','leader','red-leader@example.org'),
  ('00000000-0000-4000-8000-000000000311','999982','Blue','leader','blue-leader@example.org');
insert into auth.users (id,email,raw_user_meta_data) values
  ('00000000-0000-4000-8000-000000000312','red-leader@example.org',
   '{"username":"leader","team_number":"999981","team_name":"Red","registration_ticket":"00000000-0000-4000-8000-000000000310"}'),
  ('00000000-0000-4000-8000-000000000313','blue-leader@example.org',
   '{"username":"leader","team_number":"999982","team_name":"Blue","registration_ticket":"00000000-0000-4000-8000-000000000311"}');
insert into auth.users (id,email,raw_user_meta_data,raw_app_meta_data) values
  ('00000000-0000-4000-8000-000000000314','scout@999981.dzscouting.local',
   '{"username":"scout","role":"admin"}',
   jsonb_build_object('team_id',(select id from public.teams where team_number='999981'))),
  ('00000000-0000-4000-8000-000000000315','scout@999982.dzscouting.local',
   '{"username":"scout"}',
   jsonb_build_object('team_id',(select id from public.teams where team_number='999982')));
set constraints all immediate;

insert into public.scout_entries
  (team_id,event_code,match_id,team_number,observation_key,alliance,auto,teleop,endgame,updated_at,scouted_by)
select p.team_id,'STAGE3','Q1','417',p.user_id::text,'red','{}','{}','{}',1,p.user_id
  from public.profiles p where p.user_id in
  ('00000000-0000-4000-8000-000000000314','00000000-0000-4000-8000-000000000315');
insert into public.pit_entries (team_id,event_code,team_number,data,updated_at,scouted_by)
select p.team_id,'STAGE3','417','{}',1,p.user_id from public.profiles p where p.user_id in
  ('00000000-0000-4000-8000-000000000314','00000000-0000-4000-8000-000000000315');

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000314',true);
do $$ begin
  if (select count(*) from public.profiles where user_id='00000000-0000-4000-8000-000000000314') <> 1
    or (select must_change_password from public.profiles where user_id='00000000-0000-4000-8000-000000000314') is not true
    or public.current_team_id() is not null
    or (select count(*) from public.scout_entries where event_code='STAGE3') <> 0 then
    raise exception 'Temporary-password Scout reached scouting data';
  end if;
  begin
    update public.profiles set must_change_password=false
      where user_id='00000000-0000-4000-8000-000000000314';
    raise exception 'Scout cleared password requirement directly';
  exception when insufficient_privilege then null;
  end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000312',true);
do $$ begin
  if (select count(*) from public.profiles where username='scout') <> 1
    or (select count(*) from public.scout_entries where event_code='STAGE3') <> 1
    or (select count(*) from public.pit_entries where event_code='STAGE3') <> 1 then
    raise exception 'Leader sees another team or contribution counts leak';
  end if;
end $$;
update public.profiles set display_name='Renamed Scout', is_active=false
  where user_id='00000000-0000-4000-8000-000000000314';
do $$ begin
  if (select display_name from public.profiles where user_id='00000000-0000-4000-8000-000000000314')
    <> 'Renamed Scout' or
    (select is_active from public.profiles where user_id='00000000-0000-4000-8000-000000000314') then
    raise exception 'Leader could not edit or deactivate own scout';
  end if;
end $$;
update public.profiles set display_name='Forbidden' where user_id='00000000-0000-4000-8000-000000000315';
do $$ begin
  if exists (select 1 from public.profiles where user_id='00000000-0000-4000-8000-000000000315') then
    raise exception 'Leader can see another team scout';
  end if;
  begin
    update public.profiles set team_id=(select id from public.teams where team_number='999982')
      where user_id='00000000-0000-4000-8000-000000000314';
    raise exception 'Leader changed scout membership';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.profiles set role='admin' where user_id='00000000-0000-4000-8000-000000000314';
  exception when insufficient_privilege then null;
  end;
  if (select role from public.profiles where user_id='00000000-0000-4000-8000-000000000314') <> 'scout' then
    raise exception 'Leader promoted scout';
  end if;
end $$;
update public.profiles set is_active=true where user_id='00000000-0000-4000-8000-000000000314';
select public.create_competition_event('Stage 3 Red',2026,null);
do $$ begin
  if (select count(*) from public.competition_events where name='Stage 3 Red') <> 1 then
    raise exception 'Leader could not create own event';
  end if;
end $$;

-- A different leader can create the same event name and cannot see Red's event.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000313',true);
select public.create_competition_event('Stage 3 Red',2026,null);
do $$ begin
  if (select count(*) from public.competition_events where name='Stage 3 Red') <> 1 then
    raise exception 'Competition events are not team isolated';
  end if;
end $$;
rollback;
