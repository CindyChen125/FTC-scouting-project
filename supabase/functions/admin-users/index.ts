// Account management for team leaders and the Platform Admin.
//
// These need Supabase's admin API, which only accepts the service_role key —
// a key that bypasses every RLS policy. It therefore cannot live in the
// browser bundle. It stays here, on Supabase's servers, and the app calls this
// function instead.
//
// Two independent checks guard every request:
//   1. Supabase's gateway rejects callers without a valid signed-in JWT before
//      this code runs (verify_jwt defaults to on).
//   2. Below, the caller's identity is read from their *token* and their
//      profile must be active. Team leaders are confined to their own team;
//      the configured owner can manage every team. Nothing in the request body
//      is trusted to say who the caller is.

import { createClient } from 'jsr:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
}

const EMAIL_DOMAIN = 'dzscouting.local'
const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const temporaryPassword = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (byte) => PASSWORD_ALPHABET[byte & 31]).join('')
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
  })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  )

  // --- who is calling? (from the token, never the body) ---
  const jwt = (req.headers.get('Authorization') ?? '').replace('Bearer ', '')
  if (!jwt) return json({ error: 'Not signed in' }, 401)

  const { data: userData, error: userErr } = await admin.auth.getUser(jwt)
  const caller = userData?.user
  if (userErr || !caller) return json({ error: 'Not signed in' }, 401)

  const { data: owner } = await admin
    .from('app_owner')
    .select('user_id')
    .eq('singleton', true)
    .maybeSingle()

  const { data: callerProfile } = await admin
    .from('profiles')
    .select('team_id, role, is_active')
    .eq('user_id', caller.id)
    .maybeSingle()

  const { data: callerTeam } = await admin
    .from('teams')
    .select('id, is_active, leader_user_id')
    .eq('id', callerProfile?.team_id ?? '')
    .maybeSingle()
  const isPlatformAdmin = owner?.user_id === caller.id && callerProfile?.role === 'admin'
  const isLeader = callerTeam?.leader_user_id === caller.id && callerProfile?.role === 'team_leader'
  let body: Record<string, string>
  try {
    body = await req.json()
  } catch {
    return json({ error: 'Expected a JSON body' }, 400)
  }
  const { action } = body

  if (action === 'changeOwnPassword') {
    if (!callerProfile?.is_active || !callerTeam?.is_active) {
      return json({ error: 'Active account required' }, 403)
    }
    const { currentPassword, newPassword } = body
    if (!currentPassword || !newPassword || newPassword.length < 8 || newPassword.length > 128
        || currentPassword === newPassword) {
      return json({ error: 'Enter your current password and a different new password (8+ characters)' }, 400)
    }
    const rateKey = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
      new TextEncoder().encode(`change-password:${caller.id}`))))
      .map((byte) => byte.toString(16).padStart(2, '0')).join('')
    const { data: allowed, error: rateError } = await admin.rpc('consume_team_auth_rate_limit', {
      rate_key: rateKey, max_attempts: 8, window_seconds: 3600
    })
    if (rateError || !allowed) return json({ error: 'Too many attempts. Try again later.' }, 429)
    const auth = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      auth: { persistSession: false, autoRefreshToken: false }
    })
    const { error: passwordError } = await auth.auth.signInWithPassword({
      email: caller.email!, password: currentPassword
    })
    if (passwordError) return json({ error: 'Current password is incorrect' }, 401)
    const { error: changeError } = await admin.auth.admin.updateUserById(caller.id, { password: newPassword })
    if (changeError) return json({ error: 'Password change failed' }, 400)
    const { error: profileError } = await admin.from('profiles')
      .update({ must_change_password: false }).eq('user_id', caller.id)
    if (profileError) return json({ error: 'Password changed; please retry sign-in' }, 503)
    return json({ ok: true })
  }

  if (!callerProfile?.is_active || !callerTeam?.is_active || (!isPlatformAdmin && !isLeader)) {
    return json({ error: 'Team leader access required' }, 403)
  }

  const targetTeam = async (teamId?: string) => {
    const id = teamId || callerProfile.team_id
    if (!isPlatformAdmin && id !== callerProfile.team_id) return null
    const { data } = await admin.from('teams').select('id, team_number, is_active').eq('id', id).maybeSingle()
    return data?.is_active ? data : null
  }

  // --- act ---

  if (action === 'createTeam') {
    if (!isPlatformAdmin) return json({ error: 'Platform Admin required' }, 403)
    const teamNumber = body.teamNumber?.trim()
    const teamName = body.teamName?.trim()
    const username = body.username?.trim().toLowerCase()
    if (!/^[1-9][0-9]{0,5}$/.test(teamNumber || '') || !teamName || teamName.length > 100
        || !/^[a-z0-9._-]{1,40}$/.test(username || '')) {
      return json({ error: 'Check team number, team name, and leader username' }, 400)
    }
    const { data: existing, error: lookupError } = await admin.from('teams')
      .select('id').eq('team_number', teamNumber).maybeSingle()
    if (lookupError) return json({ error: 'Could not check team number' }, 503)
    if (existing) return json({ error: 'Team number already registered' }, 409)

    // The Stage 2 Auth trigger creates the team and its sole leader in the
    // same Auth transaction. The one-use ticket is never sent to the browser.
    const ticketId = crypto.randomUUID()
    const email = `${username}@${teamNumber}.${EMAIL_DOMAIN}`
    const { error: ticketError } = await admin.from('team_registration_tickets').insert({
      id: ticketId, team_number: teamNumber, team_name: teamName, username, email
    })
    if (ticketError) return json({ error: 'Could not reserve team registration' }, 503)
    const password = temporaryPassword()
    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email, password, email_confirm: true,
      user_metadata: { registration_ticket: ticketId, team_number: teamNumber,
        team_name: teamName, username }
    })
    if (createError || !created.user) {
      await admin.from('team_registration_tickets').delete().eq('id', ticketId)
      return json({ error: 'Team creation failed. Check the team number and try again.' }, 400)
    }
    const { data: team } = await admin.from('teams')
      .select('id').eq('team_number', teamNumber).maybeSingle()
    const { error: flagError } = await admin.from('profiles')
      .update({ must_change_password: true }).eq('user_id', created.user.id)
    return json({ teamId: team?.id ?? null, userId: created.user.id, temporaryPassword: password,
      passwordChangeRequired: !flagError })
  }

  if (action === 'createUser') {
    const { username, displayName, teamId } = body
    if (!username || !/^[a-zA-Z0-9._-]{1,40}$/.test(username)) {
      return json({ error: 'Username may only contain letters, numbers, . _ and -' }, 400)
    }
    if (displayName && displayName.trim().length > 100) {
      return json({ error: 'Display name is too long' }, 400)
    }
    const team = await targetTeam(teamId)
    if (!team) return json({ error: 'Team not found or not permitted' }, 403)
    const normalizedUsername = username.toLowerCase()
    const password = temporaryPassword()
    const emailDomain = team.team_number === '19682'
      ? EMAIL_DOMAIN // Keep existing Imagineers sign-in compatible.
      : `${team.team_number}.${EMAIL_DOMAIN}`

    const ticketId = crypto.randomUUID()
    const email = `${normalizedUsername}@${emailDomain}`
    const { error: ticketError } = await admin.from('team_registration_tickets').insert({
      id: ticketId, team_number: team.team_number, team_name: '',
      username: normalizedUsername, email, member_team_id: team.id,
      member_display_name: displayName?.trim() || username
    })
    if (ticketError) return json({ error: 'Could not reserve scout account' }, 503)

    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      // These addresses receive no mail, so confirmation has to be implicit or
      // the account could never sign in.
      email_confirm: true,
      user_metadata: {
        registration_ticket: ticketId,
        username: normalizedUsername,
        display_name: displayName || username,
      }
    })
    if (error || !data.user) {
      await admin.from('team_registration_tickets').delete().eq('id', ticketId)
      return json({ error: error?.message || 'Scout creation failed' }, 400)
    }
    return json({ userId: data.user?.id, temporaryPassword: password })
  }

  if (action === 'resetPassword') {
    const { userId } = body
    if (!userId) return json({ error: 'userId is required' }, 400)
    const { data: target } = await admin
      .from('profiles')
      .select('role, team_id')
      .eq('user_id', userId)
      .maybeSingle()
    if (!target || !await targetTeam(target.team_id) ||
        (target.role !== 'scout' && !(isPlatformAdmin && target.role === 'team_leader'))) {
      return json({ error: 'Account not permitted' }, 403)
    }
    const password = temporaryPassword()
    const { error } = await admin.auth.admin.updateUserById(userId, { password })
    if (error) return json({ error: error.message }, 400)
    const { error: flagError } = await admin.from('profiles').update({ must_change_password: true })
      .eq('user_id', userId)
    if (flagError) return json({ error: 'Password reset; account flag update failed' }, 503)
    return json({ temporaryPassword: password })
  }

  if (action === 'deleteUser') {
    const { userId } = body
    if (!userId) return json({ error: 'userId is required' }, 400)
    if (userId === caller.id) {
      return json({ error: "You can't delete your own account" }, 400)
    }

    const { data: target } = await admin
      .from('profiles')
      .select('role, team_id')
      .eq('user_id', userId)
      .maybeSingle()
    if (!target || target.role !== 'scout' || !await targetTeam(target.team_id)) {
      return json({ error: 'Only permitted Scout accounts can be managed here' }, 403)
    }

    const { error } = await admin.auth.admin.deleteUser(userId)
    if (error) return json({ error: error.message }, 400)
    return json({ ok: true })
  }

  return json({ error: `Unknown action: ${action}` }, 400)
})
