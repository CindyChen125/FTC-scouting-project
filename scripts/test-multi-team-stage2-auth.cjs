const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const { webcrypto } = require('node:crypto')

const teams = [{ id: 'legacy-team', team_number: '19682', is_active: true }]
const profiles = [{ user_id: 'owner', team_id: 'legacy-team', username: 'cindy', is_active: true, role: 'admin' }]
const users = [{ id: 'owner', email: 'cindy@dzscouting.local', password: 'old-password' }]
const tickets = []
const counters = new Map()
let handler
let lastSignup
let registrationEnabled = false

const match = (row, filters) => filters.every(([field, value]) => String(row[field]).toLowerCase() === String(value).toLowerCase())
const table = (name) => {
  const rows = { teams, profiles, team_registration_tickets: tickets }[name]
  assert(rows, `Unexpected table ${name}`)
  const filters = []
  const query = {
    select() { return query },
    eq(field, value) { filters.push([field, value]); return query },
    ilike(field, value) { filters.push([field, value]); return query },
    async maybeSingle() { return { data: rows.find((row) => match(row, filters)) || null, error: null } },
    async insert(row) { rows.push(row); return { error: null } },
    delete() { return query },
    then(resolve) {
      for (const row of [...rows]) if (match(row, filters)) rows.splice(rows.indexOf(row), 1)
      return resolve({ error: null })
    }
  }
  return query
}
const admin = {
  from: table,
  rpc: async (_name, args) => {
    const count = (counters.get(args.rate_key) || 0) + 1
    counters.set(args.rate_key, count)
    return { data: count <= args.max_attempts, error: null }
  },
  auth: { admin: { getUserById: async (id) => ({
    data: { user: users.find((user) => user.id === id) }, error: null
  }) } }
}
const auth = { auth: {
  signInWithPassword: async ({ email, password }) => {
    const user = users.find((candidate) => candidate.email === email && candidate.password === password)
    return user ? { data: { session: { access_token: `access-${user.id}`, refresh_token: `refresh-${user.id}` } }, error: null }
      : { data: { session: null }, error: new Error('Invalid login') }
  },
  signUp: async ({ email, password, options }) => {
    lastSignup = options.data
    const ticket = tickets.find((candidate) => candidate.id === options.data.registration_ticket)
    if (!ticket || users.some((user) => user.email === email)) return { error: new Error('Registration failed') }
    const id = `new-user-${users.length}`
    users.push({ id, email, password })
    teams.push({ id: `team-${ticket.team_number}`, team_number: ticket.team_number, is_active: true })
    profiles.push({ user_id: id, team_id: `team-${ticket.team_number}`,
      username: ticket.username, role: 'team_leader', is_active: true })
    tickets.splice(tickets.indexOf(ticket), 1)
    return { data: { session: null }, error: null }
  }
} }

const source = fs.readFileSync(path.join(__dirname, '../supabase/functions/team-auth/index.ts'), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS,
  target: ts.ScriptTarget.ES2022 } }).outputText
vm.runInNewContext(compiled, {
  exports: {},
  require: () => ({ createClient: (_url, key) => key === 'service-key' ? admin : auth }),
  Deno: { env: { get: (name) => ({ SUPABASE_URL: 'https://test.invalid',
    SUPABASE_ANON_KEY: 'anon-key', SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    ENABLE_PUBLIC_TEAM_REGISTRATION: registrationEnabled ? 'true' : undefined })[name] },
    serve: (fn) => { handler = fn } },
  Response, TextEncoder, Uint8Array, crypto: webcrypto, console
})

const call = async (body, ip = '192.0.2.1') => {
  const response = await handler(new Request('https://test.invalid/team-auth', {
    method: 'POST', headers: { 'x-real-ip': ip, 'content-type': 'application/json' },
    body: JSON.stringify(body)
  }))
  return { status: response.status, data: await response.json() }
}

async function run() {
  const registration = { action: 'register', teamNumber: '12345', teamName: 'New Team',
    username: 'Leader', email: 'leader@example.org', password: 'good-password' }
  assert.equal((await call(registration)).status, 403, 'Public registration is closed by default')
  assert.equal(tickets.length, 0, 'Closed registration issues no ticket')
  registrationEnabled = true
  assert.equal((await call(registration)).status, 200)
  assert.equal(teams.find((team) => team.team_number === '12345').id, 'team-12345')
  assert.equal(profiles.find((profile) => profile.team_id === 'team-12345').role, 'team_leader')
  assert(!('role' in lastSignup) && !('team_id' in lastSignup), 'Signup metadata cannot choose role or team ID')
  assert.equal((await call(registration)).status, 409, 'Duplicate team number rejected')
  assert.equal((await call({ ...registration, teamNumber: '54321', email: 'leader2@example.org',
    password: 'other-password' })).status, 200)
  assert.equal(profiles.filter((profile) => profile.username === 'leader').length, 2,
    'Same username can lead distinct teams')
  assert.equal((await call({ action: 'login', teamNumber: '19682', username: 'cindy',
    password: 'old-password' })).status, 200, 'Legacy Team 19682 credentials work')
  assert.equal((await call({ action: 'login', teamNumber: '12345', username: 'leader',
    password: 'good-password' })).data.access_token, 'access-new-user-1')
  assert.equal((await call({ action: 'login', teamNumber: '54321', username: 'leader',
    password: 'good-password' })).status, 401, 'Wrong-team login rejected')
  assert.equal((await call({ action: 'login', teamNumber: '12345', username: 'leader',
    password: 'wrong' })).status, 401, 'Wrong password rejected')
  teams.find((team) => team.team_number === '12345').is_active = false
  assert.equal((await call({ action: 'login', teamNumber: '12345', username: 'leader',
    password: 'good-password' })).status, 401, 'Suspended team cannot log in')
  const probe = { action: 'login', teamNumber: '999999', username: 'nobody', password: 'wrong' }
  let limited = false
  for (let i = 0; i < 14; i++) {
    const result = await call(probe, '192.0.2.9')
    if (result.status === 429) limited = true
  }
  assert(limited, 'Server limits repeated account attempts')
  registrationEnabled = false
  assert.equal((await call({ action: 'login', teamNumber: '19682', username: 'cindy',
    password: 'old-password' })).status, 200, 'Closing registration does not affect existing login')
  console.log('PASS closed public registration, future reactivation, legacy/team login, and rate limiting')
}
run().catch((error) => { console.error(error); process.exitCode = 1 })
