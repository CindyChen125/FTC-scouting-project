-- Disposable staging only. Owner-only team directory and management.
begin;
select set_config('test.owner_id',(select user_id::text from public.app_owner where singleton),true);
insert into public.team_registration_tickets (id,team_number,team_name,username,email) values
 ('00000000-0000-4000-8000-000000000410','999971','Red','leader','red4@example.org'),
 ('00000000-0000-4000-8000-000000000411','999972','Blue','leader','blue4@example.org');
insert into auth.users(id,email,raw_user_meta_data) values
 ('00000000-0000-4000-8000-000000000412','red4@example.org',
  '{"username":"leader","team_number":"999971","team_name":"Red","registration_ticket":"00000000-0000-4000-8000-000000000410"}'),
 ('00000000-0000-4000-8000-000000000413','blue4@example.org',
  '{"username":"leader","team_number":"999972","team_name":"Blue","registration_ticket":"00000000-0000-4000-8000-000000000411"}');
insert into auth.users(id,email,raw_user_meta_data,raw_app_meta_data) values
 ('00000000-0000-4000-8000-000000000414','scout@999971.dzscouting.local','{"username":"scout"}',
  jsonb_build_object('team_id',(select id from public.teams where team_number='999971')));
set constraints all immediate;
insert into public.scout_entries(team_id,event_code,match_id,team_number,observation_key,
 alliance,auto,teleop,endgame,updated_at,scouted_by)
select team_id,'STAGE4','Q1','417',user_id::text,'red','{}','{}','{}',1,user_id
from public.profiles where user_id='00000000-0000-4000-8000-000000000412';

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000412',true);
do $$ begin
  begin
    perform public.platform_admin_overview();
    raise exception 'Leader accessed platform directory';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.platform_admin_team_members((select id from public.teams where team_number='999971'));
    raise exception 'Leader accessed platform members';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.set_team_active((select id from public.teams where team_number='999972'),false);
    raise exception 'Leader suspended another team';
  exception when insufficient_privilege then null;
  end;
end $$;

select set_config('request.jwt.claim.sub',current_setting('test.owner_id'),true);
do $$ begin
  if (select count(*) from public.platform_admin_overview() where team_number in ('19682','999971','999972')) <> 3
    or (select member_count from public.platform_admin_overview() where team_number='999971') <> 2
    or (select count(*) from public.platform_admin_team_members(
      (select id from public.teams where team_number='999971'))) <> 2 then
    raise exception 'Owner team directory incomplete';
  end if;
  if (select count(*) from public.scout_entries where event_code='STAGE4') <> 0 then
    raise exception 'Owner accessed another team scouting';
  end if;
  begin
    perform public.set_team_active((select id from public.teams where team_number='19682'),false);
    raise exception 'Owner team was suspended';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.transfer_team_leader((select id from public.teams where team_number='19682'),
      '00000000-0000-4000-8000-000000000414');
    raise exception 'Owner leadership was transferred';
  exception when insufficient_privilege then null;
  end;
  perform public.transfer_team_leader((select id from public.teams where team_number='999971'),
    '00000000-0000-4000-8000-000000000414');
  if (select leader_user_id from public.teams where team_number='999971')
      <> '00000000-0000-4000-8000-000000000414' then
    raise exception 'Owner could not replace another team leader';
  end if;
  perform public.set_team_active((select id from public.teams where team_number='999972'),false);
  if (select is_active from public.teams where team_number='999972') then
    raise exception 'Owner could not suspend team';
  end if;
  perform public.set_team_active((select id from public.teams where team_number='999972'),true);
  if not (select is_active from public.teams where team_number='999972') then
    raise exception 'Owner could not reactivate team';
  end if;
end $$;
rollback;
