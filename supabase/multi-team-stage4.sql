-- Owner-only directory for the Platform Admin dashboard. No scouting rows.
begin;
create function public.platform_admin_overview()
returns table (id uuid, team_number text, name text, is_active boolean,
  leader_user_id uuid, leader_username text, leader_display_name text,
  leader_is_active boolean, member_count bigint, active_member_count bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then
    raise exception 'Platform Admin required' using errcode = '42501';
  end if;
  return query
    select t.id,t.team_number,t.name,t.is_active,t.leader_user_id,
      leader.username,leader.display_name,leader.is_active,
      count(p.user_id),count(p.user_id) filter (where p.is_active)
    from public.teams t
    join public.profiles leader on leader.user_id=t.leader_user_id and leader.team_id=t.id
    left join public.profiles p on p.team_id=t.id
    group by t.id,t.team_number,t.name,t.is_active,t.leader_user_id,
      leader.username,leader.display_name,leader.is_active
    order by t.team_number::integer;
end;
$$;
create function public.platform_admin_team_members(target_team_id uuid)
returns setof public.profiles
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then
    raise exception 'Platform Admin required' using errcode = '42501';
  end if;
  return query select p.* from public.profiles p
    where p.team_id=target_team_id order by p.created_at;
end;
$$;
revoke all on function public.platform_admin_overview(), public.platform_admin_team_members(uuid) from public;
grant execute on function public.platform_admin_overview(), public.platform_admin_team_members(uuid) to authenticated;
notify pgrst, 'reload schema';
commit;
