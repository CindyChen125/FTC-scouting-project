const assert = require('node:assert/strict')
const fs = require('node:fs')
const Module = require('node:module')
const ts = require('typescript')

let invocation
let response = { data: { temporaryPassword: 'server-generated' }, error: null }
const supabase = { functions: { invoke: async (name, options) => {
  invocation = { name, options }
  return response
} } }
const originalLoad = Module._load
Module._load = function (request, parent, ...args) {
  if (request === './config' && parent?.filename.endsWith('/src/supabase/admin.ts')) return { supabase }
  if (request === '../i18n' && parent?.filename.endsWith('/src/supabase/admin.ts')) {
    return { translate: (key) => key }
  }
  return originalLoad.call(this, request, parent, ...args)
}
require.extensions['.ts'] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020,
      esModuleInterop: true }
  }).outputText, filename)
}

const { createScout } = require('../src/supabase/admin')
async function run() {
  assert.deepEqual(await createScout({ username: 'newscout', displayName: 'New Scout' }),
    { temporaryPassword: 'server-generated' })
  assert.equal(invocation.name, 'admin-users')
  assert.deepEqual(invocation.options.body, {
    action: 'createUser', username: 'newscout', displayName: 'New Scout'
  }, 'Account actions use the shared Supabase client that forwards session auth')
  response = { data: null, error: { context: new Response(JSON.stringify({ error: 'Not permitted' }),
    { status: 403, headers: { 'Content-Type': 'application/json' } }) } }
  await assert.rejects(createScout({ username: 'blocked', displayName: 'Blocked' }), /Not permitted/)
  console.log('PASS account actions use authenticated function invocation and preserve server errors')
}
run().catch((error) => { console.error(error); process.exitCode = 1 })
