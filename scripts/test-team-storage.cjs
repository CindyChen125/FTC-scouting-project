const assert = require('node:assert/strict')
const fs = require('node:fs')
const Module = require('node:module')
const ts = require('typescript')

const storage = new Map()
const taro = {
  getStorageSync: (key) => storage.get(key),
  setStorageSync: (key, value) => storage.set(key, value)
}
const originalLoad = Module._load
Module._load = function (request, parent, ...args) {
  if (request === '@tarojs/taro') return taro
  return originalLoad.call(this, request, parent, ...args)
}
require.extensions['.ts'] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true }
  }).outputText, filename)
}

const { setStorageScope, readScopedStorage, writeScopedStorage } = require('../src/data/storageScope')
const { createOutbox } = require('../src/supabase/outbox')
const queue = createOutbox('outbox', (entry) => entry.id)

storage.set('ftcScoutEvents:2026', [{ code: 'LEGACY', matches: [] }])
storage.set('outbox', {
  first: { id: 'first', scoutedBy: 'imagineer' },
  second: { id: 'second', scoutedBy: 'other-imagineer' },
  edit: { id: 'edit', scoutedBy: 'other-imagineer', lastEditedBy: 'imagineer' }
})

setStorageScope('blue-scout', 'blue', '99999')
assert.deepEqual(readScopedStorage('ftcScoutEvents:2026'), undefined, 'New team cannot see legacy imports')
assert.deepEqual(queue.pending(), [], 'New team cannot see legacy pending entries')
writeScopedStorage('ftcScoutEvents:2026', [{ code: 'BLUE', matches: [] }])
queue.enqueue({ id: 'blue-entry', scoutedBy: 'blue-scout' })

setStorageScope('imagineer', 'imagineers', '19682')
assert.equal(readScopedStorage('ftcScoutEvents:2026')[0].code, 'LEGACY')
assert.deepEqual(queue.pending().map((entry) => entry.id), ['first', 'edit'],
  'Legacy queue migration keeps only this account’s records')
queue.dequeue({ id: 'first' })
queue.dequeue({ id: 'edit' })
assert.deepEqual(queue.pending(), [], 'Confirmed legacy records do not reappear')

setStorageScope('blue-scout', 'blue', '99999')
assert.equal(readScopedStorage('ftcScoutEvents:2026')[0].code, 'BLUE')
assert.deepEqual(queue.pending().map((entry) => entry.id), ['blue-entry'])
setStorageScope(null)
assert.equal(readScopedStorage('ftcScoutEvents:2026'), undefined, 'Signed-out cache is hidden')
assert.deepEqual(queue.pending(), [], 'Signed-out queue is hidden')
assert.equal(storage.get('outbox').first.id, 'first', 'Original legacy queue is preserved')
console.log('PASS account-scoped caches, offline queues, and Imagineers legacy migration')
