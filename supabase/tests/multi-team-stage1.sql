-- Run only against a disposable/staging database after multi-team-stage1.sql.
-- The transaction rolls back every fixture. Requires a privileged SQL session.
begin;
select set_config('test.owner_id', (select user_id::text from public.app_owner where singleton), true);

-- Independent registration creates a team and its one leader; the same
-- username is legal in a different team because identity is team-scoped.
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-4000-8000-000000000002', 'leader@999997.dzscouting.local',
  '{"username":"leader","team_number":"999997","team_name":"Test Red"}'),
 ('00000000-0000-4000-8000-000000000003', 'leader@999998.dzscouting.local',
  '{"username":"leader","team_number":"999998","team_name":"Test Blue"}');

insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values
 ('00000000-0000-4000-8000-000000000004', 'scout@999997.dzscouting.local',
  '{"username":"scout","role":"admin"}',
  jsonb_build_object('team_id', (select id from public.teams where team_number = '999997'))),
 ('00000000-0000-4000-8000-000000000005', 'scout@999998.dzscouting.local',
  '{"username":"scout"}',
  jsonb_build_object('team_id', (select id from public.teams where team_number = '999998')));
set constraints all immediate;

do $$ begin
  if (select count(*) from public.teams where team_number in ('999997','999998')) <> 2 then
    raise exception 'Independent registration failed';
  end if;
  if (select count(*) from public.profiles where username = 'leader' and role = 'team_leader') <> 2 then
    raise exception 'Team-scoped username or leader role failed';
  end if;
  if (select role from public.profiles where user_id = '00000000-0000-4000-8000-000000000004') <> 'scout' then
    raise exception 'Untrusted user metadata granted a role';
  end if;
  if (select count(*) from public.profiles where team_id =
    (select id from public.teams where team_number='19682') and role='admin') <> 1 then
    raise exception 'Legacy owner was not preserved';
  end if;
  begin
    insert into auth.users (id,email,raw_user_meta_data) values
      ('00000000-0000-4000-8000-000000000006','extra@999997.dzscouting.local',
       '{"username":"extra","team_number":"999997","team_name":"Duplicate"}');
    raise exception 'Duplicate team registration was allowed';
  exception when unique_violation then null;
  end;
end $$;

-- Identical event, match and pit keys may coexist across teams.
insert into public.scout_entries
  (team_id,event_code,match_id,team_number,observation_key,alliance,auto,teleop,endgame,updated_at)
select id,'TEST','Q1','417','legacy','red','{}','{}','{}',1 from public.teams
where team_number in ('999997','999998');
insert into public.pit_entries (team_id,event_code,team_number,data,updated_at)
select id,'TEST','417','{}',1 from public.teams where team_number in ('999997','999998');
insert into public.event_imports (team_id,season,code,data)
select id,2026,'TEST','{}' from public.teams where team_number in ('999997','999998');
insert into public.competition_events (team_id,code,name,season)
select id,'TEST','Test Event',2026 from public.teams where team_number in ('999997','999998');
insert into public.strategies (id,team_id,name,event_code,board)
values ('00000000-0000-4000-8000-000000000101',
  (select id from public.teams where team_number='999997'),'Test','TEST','{}');
insert into storage.objects (bucket_id,name) values
 ('robot-photos','00000000-0000-4000-8000-000000000004/legacy.png'),
 ('robot-photos',(select id::text from public.teams where team_number='999998') ||
  '/00000000-0000-4000-8000-000000000005/new.png');
select set_config('test.blue_team_id',
  (select id::text from public.teams where team_number='999998'), true);
select set_config('test.red_event_id',
  (select id::text from public.competition_events where code='TEST' and team_id =
    (select id from public.teams where team_number='999997')), true);

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',true);
do $$ begin
  if (select count(*) from public.scout_entries where event_code='TEST') <> 1
     or (select count(*) from public.pit_entries where event_code='TEST') <> 1
     or (select count(*) from public.event_imports where code='TEST') <> 1
     or (select count(*) from public.competition_events where code='TEST') <> 1
     or (select count(*) from public.profiles where username='scout') <> 1
     or (select count(*) from public.teams where team_number in ('999997','999998')) <> 1
     or (select count(*) from storage.objects where bucket_id='robot-photos') <> 1 then
    raise exception 'Team Red can read Team Blue data';
  end if;
  if not public.is_team_leader(public.current_team_id()) then
    raise exception 'Team Red leader role missing';
  end if;
  begin
    perform public.set_team_active(current_setting('test.blue_team_id')::uuid, false);
    raise exception 'Team leader could suspend another team';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.profiles set role='admin'
      where user_id='00000000-0000-4000-8000-000000000004';
    raise exception 'Team leader could promote a Scout';
  exception when insufficient_privilege then null;
  end;
end $$;
-- Leader can manage their scout, but a cross-team UPDATE finds no row.
update public.profiles set is_active=false where user_id='00000000-0000-4000-8000-000000000004';
do $$ begin
  if (select is_active from public.profiles where user_id='00000000-0000-4000-8000-000000000004') then
    raise exception 'Leader cannot deactivate own scout';
  end if;
end $$;
update public.profiles set is_active=false where user_id='00000000-0000-4000-8000-000000000005';
update public.pit_entries set updated_at=2 where team_number='417' and team_id =
  current_setting('test.blue_team_id')::uuid;
do $$ begin
  begin
    insert into public.pit_entries (team_id,event_code,team_number,data,scouted_by,updated_at)
    values (current_setting('test.blue_team_id')::uuid,'TEST','999',
      '{}'::jsonb,'00000000-0000-4000-8000-000000000002',1);
    raise exception 'Cross-team pit insert was allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.scout_entries
      (team_id,event_code,match_id,team_number,observation_key,alliance,
       scouted_by,auto,teleop,endgame,updated_at)
    values (current_setting('test.blue_team_id')::uuid,'TEST','Q2','417',
      '00000000-0000-4000-8000-000000000002','red',
      '00000000-0000-4000-8000-000000000002','{}','{}','{}',1);
    raise exception 'Cross-team match insert was allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.event_imports (team_id,season,code,data)
    values (current_setting('test.blue_team_id')::uuid,2026,'SPOOF','{}'::jsonb);
    raise exception 'Cross-team import insert was allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into storage.objects (bucket_id,name) values
      ('robot-photos',current_setting('test.blue_team_id') ||
        '/00000000-0000-4000-8000-000000000002/spoof.png');
    raise exception 'Cross-team photo upload was allowed';
  exception when insufficient_privilege then null;
  end;
end $$;

-- SECURITY DEFINER collaboration RPC must reject the other team's scenario.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000003',true);
do $$ begin
  if exists (select 1 from public.strategies where id='00000000-0000-4000-8000-000000000101') then
    raise exception 'Other team strategy was visible';
  end if;
  begin
    perform public.apply_strategy_object('00000000-0000-4000-8000-000000000101',
      'robot','auto',null,'red1','{"id":"red1"}'::jsonb,0);
    raise exception 'Cross-team strategy RPC was allowed';
  exception when sqlstate 'P0002' then null;
  end;
  begin
    perform public.set_active_competition_event(current_setting('test.red_event_id')::uuid);
    raise exception 'Cross-team event activation was allowed';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Platform Admin can manage teams and members but cannot read another team's
-- scouting. Their own team stays assigned to their account.
select set_config('request.jwt.claim.sub',current_setting('test.owner_id'),true);
do $$ begin
  if not public.is_platform_admin() or
     (select count(*) from public.teams where team_number in ('999997','999998')) <> 2 or
     (select count(*) from public.profiles where username='scout') <> 2 then
    raise exception 'Platform Admin management scope failed';
  end if;
  if exists (select 1 from public.scout_entries where event_code='TEST') or
     exists (select 1 from public.pit_entries where event_code='TEST') or
     exists (select 1 from public.event_imports where code='TEST') or
     exists (select 1 from public.competition_events where code='TEST') or
     exists (select 1 from public.strategies where event_code='TEST') then
    raise exception 'Platform Admin crossed scouting-data boundary';
  end if;
end $$;
update public.profiles set is_active=false
  where user_id='00000000-0000-4000-8000-000000000005';
do $$ begin
  if (select is_active from public.profiles where user_id='00000000-0000-4000-8000-000000000005') then
    raise exception 'Platform Admin could not manage a remote Scout';
  end if;
end $$;
update public.profiles set is_active=true
  where user_id='00000000-0000-4000-8000-000000000005';
select public.rename_team(current_setting('test.blue_team_id')::uuid, 'Test Blue Renamed');
select public.transfer_team_leader(current_setting('test.blue_team_id')::uuid,
  '00000000-0000-4000-8000-000000000005');
set constraints all immediate;
do $$ begin
  if (select leader_user_id from public.teams where id=current_setting('test.blue_team_id')::uuid)
       <> '00000000-0000-4000-8000-000000000005'
     or (select role from public.profiles where user_id='00000000-0000-4000-8000-000000000003') <> 'scout'
     or (select role from public.profiles where user_id='00000000-0000-4000-8000-000000000005') <> 'team_leader' then
    raise exception 'Leader transfer failed';
  end if;
end $$;
select public.set_team_active((select id from public.teams where team_number='999998'),false);
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000003',true);
do $$ begin
  if public.current_team_id() is not null or
     exists (select 1 from public.pit_entries where event_code='TEST') then
    raise exception 'Suspended team retained access';
  end if;
end $$;

reset role;
select set_config('request.jwt.claim.sub','',true);
do $$ begin
  begin
    update public.profiles set role='team_leader'
      where user_id='00000000-0000-4000-8000-000000000004';
    raise exception 'Second leader was allowed';
  exception when unique_violation then null;
  end;
  begin
    update public.profiles set team_id=current_setting('test.blue_team_id')::uuid
      where user_id='00000000-0000-4000-8000-000000000004';
    raise exception 'Account moved between teams';
  exception when insufficient_privilege then null;
  end;
  if (select count(*) from public.scout_entries where event_code='TEST') <> 2 or
     (select count(*) from public.pit_entries where event_code='TEST') <> 2 or
     (select count(*) from public.event_imports where code='TEST') <> 2 then
    raise exception 'Cross-team writes changed or lost records';
  end if;
  if not (select is_active from public.profiles where user_id='00000000-0000-4000-8000-000000000005') then
    raise exception 'Team Red changed Team Blue member';
  end if;
  if (select count(*) from public.teams where team_number='999997' and
      leader_user_id='00000000-0000-4000-8000-000000000002') <> 1 then
    raise exception 'Leader ownership changed';
  end if;
end $$;
rollback;
