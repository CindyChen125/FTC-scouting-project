import { supabase } from './config'
import { normalizeMatchId, Profile, UserRole } from '../types/scouting'
import { translate as t } from '../i18n'

// Creating accounts, setting someone else's password and deleting accounts
// need the service_role key, which can't ship in the browser — they go through
// the admin-users Edge Function, which re-checks that the caller is an admin.
async function callAdminFunction(action: string, args: Record<string, unknown> = {}) {
  const { data, error } = await supabase.functions.invoke('admin-users', {
    body: { action, ...args }
  })
  if (error) {
    const response = (error as { context?: Response }).context
    const body = response && typeof response.json === 'function'
      ? await response.json().catch(() => null) : null
    throw new Error(body?.error || t('requestFailed', { status: response?.status ?? 0 }))
  }
  return data
}

export const createScout = (args: {
  username: string
  displayName: string
  teamId?: string
}) => callAdminFunction('createUser', args)

export const createTeam = (args: { teamNumber: string; teamName: string; username: string }) =>
  callAdminFunction('createTeam', args)

export const resetScoutPassword = (userId: string) =>
  callAdminFunction('resetPassword', { userId })

export const completeTemporaryPassword = (currentPassword: string, newPassword: string) =>
  callAdminFunction('changeOwnPassword', { currentPassword, newPassword })

export const deleteScout = (userId: string) => callAdminFunction('deleteUser', { userId })

export const profileFromRow = (row: {
  user_id: string
  team_id: string
  username: string
  display_name: string | null
  role: UserRole | null
  is_active: boolean
  must_change_password: boolean
}): Profile => ({
  userId: row.user_id,
  teamId: row.team_id,
  username: row.username,
  displayName: row.display_name ?? '',
  role: row.role ?? 'scout',
  isActive: row.is_active,
  mustChangePassword: row.must_change_password
})

// Everything below is ordinary table access — RLS and the profiles trigger
// decide what the caller is actually allowed to change.

export async function fetchProfiles(teamId?: string): Promise<Profile[]> {
  let query = supabase
    .from('profiles')
    .select('user_id, team_id, username, display_name, role, is_active, must_change_password')
  if (teamId) query = query.eq('team_id', teamId)
  const { data, error } = await query.order('created_at', { ascending: true })
  if (error) throw error
  return (data ?? []).map(profileFromRow)
}

async function updateProfile(userId: string, patch: Record<string, unknown>) {
  const { error } = await supabase.from('profiles').update(patch).eq('user_id', userId)
  if (error) throw error
}

export const setProfileActive = (userId: string, isActive: boolean) =>
  updateProfile(userId, { is_active: isActive })

export const setProfileDisplayName = (userId: string, displayName: string) =>
  updateProfile(userId, { display_name: displayName })

// RLS confines both sets of contributions to the signed-in team.
export async function fetchScoutCounts(): Promise<Record<string, { matches: number; pits: number }>> {
  const [matches, pits] = await Promise.all([
    supabase.from('scout_entries').select('scouted_by, event_code, match_id, team_number'),
    supabase.from('pit_entries').select('scouted_by')
  ])
  if (matches.error) throw matches.error
  if (pits.error) throw pits.error
  const counts: Record<string, { matches: number; pits: number }> = {}
  const observed = new Set<string>()
  for (const row of matches.data ?? []) {
    if (!row.scouted_by) continue
    const key = JSON.stringify([row.scouted_by, row.event_code, normalizeMatchId(row.match_id), row.team_number])
    if (observed.has(key)) continue
    observed.add(key)
    const scout = counts[row.scouted_by] ??= { matches: 0, pits: 0 }
    scout.matches += 1
  }
  for (const row of pits.data ?? []) {
    if (!row.scouted_by) continue
    const scout = counts[row.scouted_by] ??= { matches: 0, pits: 0 }
    scout.pits += 1
  }
  return counts
}
