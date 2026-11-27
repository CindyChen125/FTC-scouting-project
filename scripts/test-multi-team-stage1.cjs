const fs = require('fs')
const { PGlite } = require('@electric-sql/pglite')
const root = require('path').join(__dirname, '..')
const db = new PGlite()
const setup = `
create role anon; create role authenticated; create role service_role;
create schema auth; create schema storage;
grant usage on schema auth, public, storage to authenticated, anon;
create table auth.users (
 id uuid primary key, email text unique,
 raw_user_meta_data jsonb not null default '{}'::jsonb,
 raw_app_meta_data jsonb not null default '{}'::jsonb
);
create function auth.uid() returns uuid language sql stable as $$
 select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
grant execute on function auth.uid() to authenticated, anon;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
create function storage.foldername(name text) returns text[] language sql immutable as $$
 select string_to_array(regexp_replace(name, '/[^/]+$', ''), '/');
$$;
alter table storage.objects enable row level security;
grant select, insert, update, delete on storage.objects to authenticated;
create publication supabase_realtime;
`
const files = [
 'schema.sql', 'auth-schema.sql', 'pit-schema.sql',
 'scout-observation-key-migration.sql', 'owner-admin-migration.sql',
 'batch-upgrade.sql', 'event-management.sql', 'strategy-scenarios.sql',
 'strategy-collaboration.sql', 'scout-match-correction-migration.sql',
 'multi-team-stage1.sql'
]
const owner = '00000000-0000-4000-8000-000000000001'
async function run() {
  try {
    await db.exec(setup)
    for (const file of files) {
      if (file === 'owner-admin-migration.sql') {
        await db.exec(`
          insert into auth.users(id,email,raw_user_meta_data)
          values ('${owner}','cindy@dzscouting.local',
            '{"username":"cindy","display_name":"Cindy","role":"admin"}');
        `)
      }
      if (file === 'multi-team-stage1.sql') {
        await db.exec(`
          insert into public.scout_entries
            (event_code,match_id,team_number,observation_key,alliance,auto,teleop,endgame,updated_at)
          values ('LEGACY','Q1','19682','legacy','red','{}','{}','{}',1);
          insert into public.pit_entries (event_code,team_number,data,updated_at)
          values ('LEGACY','19682','{}',1);
          insert into public.event_imports (season,code,data) values (2026,'LEGACY','{}');
          insert into public.strategies (id,name,event_code,board)
          values ('00000000-0000-4000-8000-000000000100','Legacy','LEGACY','{}');
          insert into public.strategy_objects
            (strategy_id,object_key,kind,phase,object_id,value,revision)
          values ('00000000-0000-4000-8000-000000000100','robot:auto:red1',
            'robot','auto','red1','{"id":"red1"}',1);
          insert into public.strategy_presence (strategy_id,user_id,session_id)
          values ('00000000-0000-4000-8000-000000000100','${owner}',
            '00000000-0000-4000-8000-000000000999');
          insert into storage.objects (bucket_id,name)
          values ('robot-photos','${owner}/legacy.png');
        `)
      }
      let sql = fs.readFileSync(`${root}/supabase/${file}`, 'utf8')
      sql = sql.replaceAll('create extension if not exists pgcrypto;', '')
      try { await db.exec(sql); console.log('PASS', file) }
      catch (e) { console.error('FAIL', file, e.message); throw e }
    }
    const legacy = await db.query(`
      select
        (select team_id from public.scout_entries where event_code='LEGACY') = t.id as match_ok,
        (select team_id from public.pit_entries where event_code='LEGACY') = t.id as pit_ok,
        (select team_id from public.event_imports where code='LEGACY') = t.id as import_ok,
        (select team_id from public.strategies where event_code='LEGACY') = t.id as strategy_ok,
        (select team_id from public.strategy_objects
          where strategy_id='00000000-0000-4000-8000-000000000100') = t.id as object_ok,
        (select team_id from public.strategy_presence
          where strategy_id='00000000-0000-4000-8000-000000000100') = t.id as presence_ok,
        public.robot_photo_team('${owner}/legacy.png') = t.id as photo_ok
      from public.teams t where team_number='19682'
    `)
    if (legacy.rows.length !== 1 || !Object.values(legacy.rows[0]).every(Boolean)) {
      throw new Error('Legacy data backfill failed')
    }
    console.log('PASS legacy data preservation')
    await db.exec(`
      insert into public.strategies (id, team_id, name, event_code, board, source_strategy_id)
      values ('00000000-0000-4000-8000-000000000102',
        (select id from public.teams where team_number='19682'),
        'Derived', 'LEGACY', '{}', '00000000-0000-4000-8000-000000000100');
      delete from public.strategies where id='00000000-0000-4000-8000-000000000100';
    `)
    const cascade = await db.query(`
      select
        (select source_strategy_id from public.strategies
          where id='00000000-0000-4000-8000-000000000102') is null as source_cleared,
        not exists (select 1 from public.strategy_objects
          where strategy_id='00000000-0000-4000-8000-000000000100') as objects_cleared,
        not exists (select 1 from public.strategy_presence
          where strategy_id='00000000-0000-4000-8000-000000000100') as presence_cleared
    `)
    if (!Object.values(cascade.rows[0]).every(Boolean)) {
      throw new Error('Strategy delete behavior changed')
    }
    console.log('PASS strategy delete behavior')
    await db.exec(fs.readFileSync(`${root}/supabase/tests/multi-team-stage1.sql`, 'utf8'))
    console.log('PASS permissions and cross-team isolation')
    const stage2 = fs.readFileSync(`${root}/supabase/multi-team-stage2.sql`, 'utf8')
    await db.exec(stage2)
    console.log('PASS multi-team-stage2.sql')
    await db.exec(fs.readFileSync(`${root}/supabase/tests/multi-team-stage2.sql`, 'utf8'))
    console.log('PASS Stage 2 registration tickets, duplicate identity and rate limits')
    await db.exec(fs.readFileSync(`${root}/supabase/multi-team-stage3.sql`, 'utf8'))
    console.log('PASS multi-team-stage3.sql')
    await db.exec(fs.readFileSync(`${root}/supabase/tests/multi-team-stage3.sql`, 'utf8'))
    console.log('PASS Stage 3 leader management and team-scoped contributions/events')
    await db.exec(fs.readFileSync(`${root}/supabase/multi-team-stage4.sql`, 'utf8'))
    console.log('PASS multi-team-stage4.sql')
    await db.exec(fs.readFileSync(`${root}/supabase/tests/multi-team-stage4.sql`, 'utf8'))
    console.log('PASS Stage 4 owner-only directory and team management')
    await db.exec(fs.readFileSync(`${root}/supabase/multi-team-scout-creation-fix.sql`, 'utf8'))
    await db.exec(fs.readFileSync(`${root}/supabase/tests/multi-team-scout-creation-fix.sql`, 'utf8'))
    console.log('PASS scout ticket creation and permission checks')
  } finally { await db.close() }
}
run().catch((error) => { console.error(error); process.exitCode = 1 })
