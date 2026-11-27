// Public registration and team-aware password login. Deploy with
// verify_jwt=false; all validation, rate limits and lookups happen here.
import { createClient } from 'jsr:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
})
const normalized = (value: unknown) => typeof value === 'string' ? value.trim() : ''
const loginError = () => json({ error: 'Invalid team number, username, or password' }, 401)

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  if (Number(req.headers.get('content-length') || 0) > 4096) return json({ error: 'Request too large' }, 413)
  let body: Record<string, unknown>
  try {
    body = await req.json()
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw Error('Invalid body')
  } catch { return json({ error: 'Expected JSON' }, 400) }

  const url = Deno.env.get('SUPABASE_URL')!
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false }
  })
  const auth = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  })
  const action = body.action
  if (action !== 'register' && action !== 'login') return json({ error: 'Unknown action' }, 400)
  // Keep the registration code for later, but default to invitation-only.
  if (action === 'register' && Deno.env.get('ENABLE_PUBLIC_TEAM_REGISTRATION') !== 'true') {
    return json({ error: 'Public team registration is closed. Ask the Platform Admin.' }, 403)
  }

  const teamNumber = normalized(body.teamNumber)
  const username = normalized(body.username).toLowerCase()
  const password = body.password
  if (!/^[1-9][0-9]{0,5}$/.test(teamNumber) || !/^[a-z0-9._-]{1,40}$/.test(username)
      || typeof password !== 'string') {
    return json({ error: 'Invalid account details' }, 400)
  }

  // The gateway supplies connecting IP headers; the account/team key remains
  // effective even when a caller can change a forwarded IP header.
  const ip = req.headers.get('cf-connecting-ip') || req.headers.get('x-real-ip')
    || req.headers.get('x-forwarded-for')?.split(',')[0] || 'unknown'
  const hash = async (value: string) => Array.from(new Uint8Array(await crypto.subtle.digest(
    'SHA-256', new TextEncoder().encode(value)
  ))).map((byte) => byte.toString(16).padStart(2, '0')).join('')
  const limit = async (scope: string, max: number, seconds: number) => {
    const { data, error } = await admin.rpc('consume_team_auth_rate_limit', {
      rate_key: await hash(scope), max_attempts: max, window_seconds: seconds
    })
    if (error) throw error // Fail closed if the limiter cannot be reached.
    return data === true
  }

  try {
    if (action === 'login') {
      if (!password) return json({ error: 'Invalid account details' }, 400)
      if (!await limit(`login:ip:${ip}`, 30, 900)
          || !await limit(`login:account:${teamNumber}:${username}`, 12, 900)) {
        return json({ error: 'Too many attempts. Try again later.' }, 429)
      }
      const { data: team, error: teamError } = await admin.from('teams')
        .select('id, is_active').eq('team_number', teamNumber).maybeSingle()
      if (teamError) throw teamError
      const { data: profile, error: profileError } = team?.is_active
        ? await admin.from('profiles').select('user_id, is_active')
          .eq('team_id', team.id).eq('username', username).maybeSingle()
        : { data: null, error: null }
      if (profileError) throw profileError
      let email = `missing-${crypto.randomUUID()}@invalid.local`
      if (profile?.is_active) {
        const { data, error } = await admin.auth.admin.getUserById(profile.user_id)
        if (error) throw error
        email = data.user?.email || email
      }
      const { data, error } = await auth.auth.signInWithPassword({ email, password })
      if (error || !profile?.is_active || !data.session) return loginError()
      return json({ access_token: data.session.access_token,
        refresh_token: data.session.refresh_token })
    }

    const teamName = normalized(body.teamName)
    const email = normalized(body.email).toLowerCase()
    if (teamName.length < 1 || teamName.length > 100 || email.length > 254
        || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
        || typeof password !== 'string' || password.length < 8 || password.length > 128) {
      return json({ error: 'Check the team name, email, and password' }, 400)
    }
    if (!await limit(`register:ip:${ip}`, 5, 3600)
        || !await limit(`register:team:${teamNumber}`, 5, 3600)
        || !await limit(`register:email:${email}`, 3, 3600)) {
      return json({ error: 'Too many attempts. Try again later.' }, 429)
    }
    const { data: existing, error: lookupError } = await admin.from('teams')
      .select('id').eq('team_number', teamNumber).maybeSingle()
    if (lookupError) throw lookupError
    if (existing) return json({ error: 'Team number already registered' }, 409)

    const ticketId = crypto.randomUUID()
    const { error: ticketError } = await admin.from('team_registration_tickets').insert({
      id: ticketId, team_number: teamNumber, team_name: teamName,
      username, email
    })
    if (ticketError) throw ticketError
    const { error: signupError } = await auth.auth.signUp({
      email, password,
      options: { data: {
        registration_ticket: ticketId, team_number: teamNumber,
        team_name: teamName, username
      } }
    })
    if (signupError) {
      await admin.from('team_registration_tickets').delete().eq('id', ticketId)
      if (signupError.message.toLowerCase().includes('already registered')) {
        return json({ error: 'Email already registered' }, 409)
      }
      if (signupError.message.toLowerCase().includes('duplicate key')) {
        return json({ error: 'Team number already registered' }, 409)
      }
      return json({ error: 'Registration failed. Please try again.' }, 400)
    }
    // Auth may return an obfuscated success for an existing email. Require
    // the trigger's newly created team before announcing registration.
    const { data: created } = await admin.from('teams').select('id')
      .eq('team_number', teamNumber).maybeSingle()
    if (!created) return json({ error: 'Registration failed. Please try another email.' }, 400)
    return json({ ok: true })
  } catch {
    return json({ error: 'Authentication service unavailable. Please try again.' }, 503)
  }
})
