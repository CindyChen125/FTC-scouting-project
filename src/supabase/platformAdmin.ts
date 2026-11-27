import { supabase } from './config'
import { Profile, UserRole } from '../types/scouting'

export interface TeamOverview {
  id: string
  teamNumber: string
  name: string
  isActive: boolean
  leaderUserId: string
  leaderUsername: string
  leaderDisplayName: string
  leaderIsActive: boolean
  memberCount: number
  activeMemberCount: number
}

export async function fetchTeamOverview(): Promise<TeamOverview[]> {
  const { data, error } = await supabase.rpc('platform_admin_overview')
  if (error) throw error
  return (data ?? []).map((row) => ({
    id: row.id, teamNumber: row.team_number, name: row.name,
    isActive: row.is_active, leaderUserId: row.leader_user_id,
    leaderUsername: row.leader_username, leaderDisplayName: row.leader_display_name,
    leaderIsActive: row.leader_is_active, memberCount: Number(row.member_count),
    activeMemberCount: Number(row.active_member_count)
  }))
}

export async function fetchTeamMembers(teamId: string): Promise<Profile[]> {
  const { data, error } = await supabase.rpc('platform_admin_team_members', { target_team_id: teamId })
  if (error) throw error
  return (data ?? []).map((row) => ({
    userId: row.user_id, teamId: row.team_id, username: row.username,
    displayName: row.display_name, role: row.role as UserRole,
    isActive: row.is_active, mustChangePassword: row.must_change_password
  }))
}

export async function setTeamActive(teamId: string, active: boolean) {
  const { error } = await supabase.rpc('set_team_active', { target_team_id: teamId, active })
  if (error) throw error
}

export async function transferTeamLeader(teamId: string, userId: string) {
  const { error } = await supabase.rpc('transfer_team_leader', {
    target_team_id: teamId, new_leader_user_id: userId
  })
  if (error) throw error
}
