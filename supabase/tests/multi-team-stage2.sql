-- Run on disposable staging only, after Stage 2 migration. All rows roll back.
begin;

-- A direct public Auth signup has no trusted ticket and cannot create a team.
do $$ begin
  begin
    insert into auth.users (id, email, raw_user_meta_data) values
      ('00000000-0000-4000-8000-000000000201', 'no-ticket@example.org',
       '{"username":"leader","team_number":"999991","team_name":"Untrusted","role":"admin"}');
    raise exception 'Unticketed registration succeeded';
  exception when insufficient_privilege then null;
  end;
end $$;

insert into public.team_registration_tickets (id,team_number,team_name,username,email) values
  ('00000000-0000-4000-8000-000000000210','999991','Red Team','leader','leader-red@example.org'),
  ('00000000-0000-4000-8000-000000000211','999992','Blue Team','leader','leader-blue@example.org'),
  ('00000000-0000-4000-8000-000000000212','999993','Expired Team','leader','expired@example.org');
update public.team_registration_tickets set expires_at = now() - interval '1 minute'
  where team_number = '999993';

do $$ begin
  begin
    insert into auth.users (id,email,raw_user_meta_data) values
      ('00000000-0000-4000-8000-000000000202','leader-red@example.org',
       '{"username":"wrong","team_number":"999991","team_name":"Red Team", "registration_ticket":"00000000-0000-4000-8000-000000000210"}');
    raise exception 'Ticket identity mismatch succeeded';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into auth.users (id,email,raw_user_meta_data) values
      ('00000000-0000-4000-8000-000000000203','expired@example.org',
       '{"username":"leader","team_number":"999993","team_name":"Expired Team", "registration_ticket":"00000000-0000-4000-8000-000000000212"}');
    raise exception 'Expired ticket succeeded';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Real email registration gives exactly one leader per team; role metadata is ignored.
insert into auth.users (id,email,raw_user_meta_data) values
  ('00000000-0000-4000-8000-000000000204','leader-red@example.org',
   '{"username":"leader","team_number":"999991","team_name":"Red Team","role":"admin", "registration_ticket":"00000000-0000-4000-8000-000000000210"}'),
  ('00000000-0000-4000-8000-000000000205','leader-blue@example.org',
   '{"username":"leader","team_number":"999992","team_name":"Blue Team", "registration_ticket":"00000000-0000-4000-8000-000000000211"}');
set constraints all immediate;

do $$ begin
  if (select count(*) from public.profiles where user_id in
      ('00000000-0000-4000-8000-000000000204','00000000-0000-4000-8000-000000000205')
      and role = 'team_leader') <> 2 then
    raise exception 'Independent team leaders not created';
  end if;
  if (select count(*) from public.team_registration_tickets where id in
      ('00000000-0000-4000-8000-000000000210','00000000-0000-4000-8000-000000000211')) <> 0 then
    raise exception 'Tickets not consumed';
  end if;
  if (select email from auth.users where id = (select user_id from public.app_owner where singleton))
      <> 'cindy@dzscouting.local' then
    raise exception 'Legacy account email changed';
  end if;
  insert into public.team_registration_tickets (id,team_number,team_name,username,email)
    values ('00000000-0000-4000-8000-000000000213','999991','Duplicate','another','duplicate@example.org');
  begin
    insert into auth.users (id,email,raw_user_meta_data) values
      ('00000000-0000-4000-8000-000000000207','duplicate@example.org',
       '{"username":"another","team_number":"999991","team_name":"Duplicate", "registration_ticket":"00000000-0000-4000-8000-000000000213"}');
    raise exception 'Duplicate team number succeeded';
  exception when unique_violation then null;
  end;
  begin
    insert into auth.users (id,email,raw_user_meta_data) values
      ('00000000-0000-4000-8000-000000000206','replay@example.org',
       '{"username":"leader","team_number":"999991","team_name":"Red Team", "registration_ticket":"00000000-0000-4000-8000-000000000210"}');
    raise exception 'Replayed ticket succeeded';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Rate counter is shared across requests and blocks after the threshold.
do $$ begin
  if not public.consume_team_auth_rate_limit(repeat('a',64), 2, 900)
    or not public.consume_team_auth_rate_limit(repeat('a',64), 2, 900)
    or public.consume_team_auth_rate_limit(repeat('a',64), 2, 900) then
    raise exception 'Rate limit did not reject the third attempt';
  end if;
end $$;

-- A browser role cannot use the privileged rate-limit RPC.
set local role authenticated;
do $$ begin
  begin
    perform public.consume_team_auth_rate_limit(repeat('b',64), 1, 900);
    raise exception 'Public rate limit RPC access succeeded';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
rollback;
