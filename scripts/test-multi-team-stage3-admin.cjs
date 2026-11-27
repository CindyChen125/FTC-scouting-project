const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const { webcrypto } = require('node:crypto')

const teams = [
  { id: 'imagineers', team_number: '19682', is_active: true, leader_user_id: 'owner' },
  { id: 'red', team_number: '999981', is_active: true, leader_user_id: 'red-leader' },
  { id: 'blue', team_number: '999982', is_active: true, leader_user_id: 'blue-leader' }
]
const profiles = [
  { user_id: 'owner', team_id: 'imagineers', role: 'admin', is_active: true },
  { user_id: 'red-leader', team_id: 'red', role: 'team_leader', is_active: true },
  { user_id: 'blue-leader', team_id: 'blue', role: 'team_leader', is_active: true },
  { user_id: 'blue-scout', team_id: 'blue', role: 'scout', is_active: true }
]
const owners = [{ singleton: true, user_id: 'owner' }]
const tickets = []
const passwords = new Map()
const emails = new Map([['owner', 'owner@dzscouting.local'],
  ['red-leader', 'leader@999981.dzscouting.local'],
  ['blue-leader', 'leader@999982.dzscouting.local'],
  ['blue-scout', 'scout@999982.dzscouting.local']])
let handler
let createdOptions

const table = (name) => {
  const rows = { teams, profiles, app_owner: owners, team_registration_tickets: tickets }[name]
  assert(rows, `Unexpected table ${name}`)
  const filters = []
  let patch = null
  let deleting = false
  const q = {
    select() { return q },
    eq(field, value) { filters.push([field, value]); return q },
    update(next) { patch = next; return q },
    async insert(row) { rows.push(row); return { error: null } },
    delete() { deleting = true; return q },
    async maybeSingle() { return { data: rows.find((row) => filters.every(([key, value]) => row[key] === value)) || null } },
    then(resolve) {
      if (deleting) for (const row of [...rows]) {
        if (filters.every(([key, value]) => row[key] === value)) rows.splice(rows.indexOf(row), 1)
      }
      if (patch) for (const row of rows) {
        if (filters.every(([key, value]) => row[key] === value)) Object.assign(row, patch)
      }
      return resolve({ error: null })
    }
  }
  return q
}
const admin = {
  from: table,
  rpc: async () => ({ data: true, error: null }),
  auth: {
    getUser: async (jwt) => emails.has(jwt)
      ? { data: { user: { id: jwt, email: emails.get(jwt) } }, error: null }
      : { data: { user: null }, error: new Error('Invalid JWT') },
    admin: {
      createUser: async (options) => {
        createdOptions = options
        if (options.user_metadata?.registration_ticket) {
          const ticket = tickets.find((item) => item.id === options.user_metadata.registration_ticket)
          if (!ticket) return { data: { user: null }, error: new Error('Missing ticket') }
          if (ticket.member_team_id) {
            const team = teams.find((item) => item.id === ticket.member_team_id)
            if (!team || !team.is_active || team.team_number !== ticket.team_number ||
                ticket.email !== options.email || ticket.username !== options.user_metadata.username) {
              return { data: { user: null }, error: new Error('Invalid scout ticket') }
            }
            const userId = 'red-scout'
            profiles.push({ user_id: userId, team_id: ticket.member_team_id,
              role: 'scout', display_name: ticket.member_display_name,
              is_active: true, must_change_password: true })
            tickets.splice(tickets.indexOf(ticket), 1)
            emails.set(userId, options.email)
            passwords.set(userId, options.password)
            return { data: { user: { id: userId } }, error: null }
          }
          if (teams.some((team) => team.team_number === ticket.team_number)) {
            return { data: { user: null }, error: new Error('Duplicate team') }
          }
          const userId = `leader-${ticket.team_number}`
          const teamId = `team-${ticket.team_number}`
          teams.push({ id: teamId, team_number: ticket.team_number, is_active: true,
            leader_user_id: userId })
          profiles.push({ user_id: userId, team_id: teamId, role: 'team_leader',
            username: ticket.username, is_active: true, must_change_password: false })
          tickets.splice(tickets.indexOf(ticket), 1)
          emails.set(userId, options.email)
          passwords.set(userId, options.password)
          return { data: { user: { id: userId } }, error: null }
        }
        return { data: { user: null }, error: new Error('Unticketed Auth insert') }
      },
      updateUserById: async (id, options) => {
        passwords.set(id, options.password)
        return { error: null }
      },
      deleteUser: async (id) => {
        const index = profiles.findIndex((p) => p.user_id === id)
        if (index >= 0) profiles.splice(index, 1)
        return { error: null }
      }
    }
  }
}
const auth = { auth: { signInWithPassword: async ({ email, password }) => {
  const id = [...emails].find(([, value]) => value === email)?.[0]
  return { error: id && passwords.get(id) === password ? null : new Error('Invalid login') }
} } }
const source = fs.readFileSync(path.join(__dirname, '../supabase/functions/admin-users/index.ts'), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022
} }).outputText
vm.runInNewContext(compiled, {
  exports: {}, require: () => ({ createClient: (_url, key) => key === 'service' ? admin : auth }),
  Deno: { env: { get: (name) => name === 'SUPABASE_SERVICE_ROLE_KEY' ? 'service' : 'anon' },
    serve: (fn) => { handler = fn } },
  Response, crypto: webcrypto, Uint8Array, TextEncoder
})

const call = async (caller, body) => {
  const response = await handler(new Request('https://test.invalid/admin-users', {
    method: 'POST', headers: { authorization: `Bearer ${caller}`, 'content-type': 'application/json' },
    body: JSON.stringify(body)
  }))
  return { status: response.status, data: await response.json(),
    cacheControl: response.headers.get('cache-control') }
}

async function run() {
  assert.equal((await call('invalid-token', { action: 'createUser', username: 'blocked' })).status, 401,
    'Invalid JWT is rejected before account management')
  const foreign = await call('red-leader', { action: 'createUser', teamId: 'blue',
    username: 'newscout', role: 'admin', password: 'chosen-password' })
  assert.equal(foreign.status, 403, 'Leader cannot create in another team')
  const created = await call('red-leader', { action: 'createUser', username: 'newscout',
    role: 'admin', password: 'chosen-password' })
  assert.equal(created.status, 200)
  assert.equal(created.cacheControl, 'no-store')
  assert.equal(created.data.temporaryPassword.length, 16)
  assert.notEqual(created.data.temporaryPassword, 'chosen-password', 'Server controls password')
  assert.equal(createdOptions.app_metadata, undefined, 'Team must be assigned at Auth INSERT')
  assert(createdOptions.user_metadata.registration_ticket)
  assert.equal(createdOptions.email, 'newscout@999981.dzscouting.local')
  assert.equal(profiles.find((p) => p.user_id === 'red-scout').role, 'scout')
  assert.equal(profiles.find((p) => p.user_id === 'red-scout').team_id, 'red')
  assert.equal(profiles.find((p) => p.user_id === 'red-scout').must_change_password, true)
  assert.equal(tickets.length, 0, 'Scout ticket is consumed by Auth trigger')
  assert.equal((await call('red-scout', { action: 'changeOwnPassword',
    currentPassword: 'wrong', newPassword: 'replacement-password' })).status, 401)
  assert.equal((await call('red-scout', { action: 'changeOwnPassword',
    currentPassword: created.data.temporaryPassword,
    newPassword: 'replacement-password' })).status, 200)
  assert.equal(profiles.find((p) => p.user_id === 'red-scout').must_change_password, false)
  assert.equal((await call('red-leader', { action: 'resetPassword', userId: 'blue-scout' })).status, 403)
  assert.equal((await call('red-leader', { action: 'resetPassword', userId: 'blue-leader' })).status, 403)
  const leaderReset = await call('owner', { action: 'resetPassword', userId: 'blue-leader' })
  assert.equal(leaderReset.status, 200, 'Owner can reset another team leader')
  assert.equal(passwords.get('blue-leader'), leaderReset.data.temporaryPassword)
  assert.equal(profiles.find((p) => p.user_id === 'blue-leader').must_change_password, true)
  assert.equal((await call('owner', { action: 'resetPassword', userId: 'owner' })).status, 403)
  assert.equal((await call('red-leader', { action: 'deleteUser', userId: 'blue-scout' })).status, 403)
  assert.equal((await call('red-leader', { action: 'deleteUser', userId: 'blue-leader' })).status, 403)
  const reset = await call('red-leader', { action: 'resetPassword', userId: 'red-scout',
    password: 'chosen-password' })
  assert.equal(reset.status, 200)
  assert.equal(reset.data.temporaryPassword.length, 16)
  assert.notEqual(reset.data.temporaryPassword, created.data.temporaryPassword)
  assert.equal(passwords.get('red-scout'), reset.data.temporaryPassword)
  assert.equal(profiles.find((p) => p.user_id === 'red-scout').must_change_password, true)
  assert.equal((await call('red-leader', { action: 'deleteUser', userId: 'red-scout' })).status, 200)
  assert(!profiles.some((p) => p.user_id === 'red-scout'))
  const newTeam = { action: 'createTeam', teamNumber: '12345', teamName: 'New Team', username: 'Captain' }
  assert.equal((await call('red-leader', newTeam)).status, 403, 'Team leaders cannot create teams')
  assert.equal((await call('blue-scout', newTeam)).status, 403, 'Scouts cannot create teams')
  assert.equal((await call('owner', { ...newTeam, teamNumber: '19682' })).status, 409,
    'Duplicate team number is rejected')
  const added = await call('owner', newTeam)
  assert.equal(added.status, 200, 'Only the owner creates a team and leader')
  assert.equal(added.data.temporaryPassword.length, 16)
  assert.equal(createdOptions.email, 'captain@12345.dzscouting.local')
  assert.equal(createdOptions.email_confirm, true, 'Leader account needs no email verification')
  assert.equal(profiles.find((p) => p.user_id === 'leader-12345').role, 'team_leader')
  assert.equal(profiles.find((p) => p.user_id === 'leader-12345').must_change_password, true)
  assert.equal(teams.find((team) => team.team_number === '19682').leader_user_id, 'owner')
  assert.equal(tickets.length, 0, 'Admin ticket is consumed in account creation')
  profiles.find((p) => p.user_id === 'red-leader').is_active = false
  assert.equal((await call('red-leader', { action: 'createUser', username: 'blocked' })).status, 403)
  console.log('PASS admin team creation, secure passwords, leader management, and cross-team denial')
}
run().catch((error) => { console.error(error); process.exitCode = 1 })
