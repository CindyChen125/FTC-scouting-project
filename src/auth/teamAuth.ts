import { supabase } from '../supabase/config'

interface TeamCredentials {
  teamNumber: string
  username: string
  password: string
}
interface TeamRegistration extends TeamCredentials {
  teamName: string
  email: string
}

async function callTeamAuth(body: Record<string, string>) {
  const { data, error } = await supabase.functions.invoke('team-auth', { body })
  if (error) {
    const response = (error as { context?: Response }).context
    const payload = response && typeof response.json === 'function'
      ? await response.json().catch(() => null) : null
    throw new Error(payload?.error || 'Authentication service unavailable. Please try again.')
  }
  return data
}

export async function signInToTeam({ teamNumber, username, password }: TeamCredentials) {
  const data = await callTeamAuth({ action: 'login', teamNumber, username, password })
  if (!data?.access_token || !data?.refresh_token) throw new Error('Invalid login response')
  const { error } = await supabase.auth.setSession({
    access_token: data.access_token, refresh_token: data.refresh_token
  })
  if (error) throw error
}

export async function registerTeam({ teamNumber, teamName, username, email, password }: TeamRegistration) {
  await callTeamAuth({ action: 'register', teamNumber, teamName, username, email, password })
}
