const assert = require('node:assert/strict')
const fs = require('node:fs')
const Module = require('node:module')
const ts = require('typescript')

const match = (id, tournamentLevel, fields = {}) => ({
  id, tournamentLevel, series: 0, hasBeenPlayed: false,
  teams: [
    { teamNumber: 417, alliance: 'Red', station: 'One' },
    { teamNumber: 536, alliance: 'Red', station: 'Two' }
  ],
  ...fields
})

const matches = [
  match(1, 'Quals', { hasBeenPlayed: true }),
  match(2, 'Quals', { actualStartTime: '2026-12-14T04:10:00Z' }),
  match(3, 'Quals', { scheduledStartTime: '2026-12-14T04:30:00Z' }),
  match(4, 'Quals', { scheduledStartTime: '2026-12-14T04:25:00Z' }),
  match(21001, 'DoubleElim', { series: 1, hasBeenPlayed: true,
    scores: { red: { totalPoints: 0 }, blue: { totalPoints: 3 } } })
]
let failedSchedule = false
let shared
let uploaded
const storage = new Map()
const request = async ({ url }) => {
  const search = new URL(url)
  if (search.pathname.endsWith('/search/2026')) {
    assert.equal(search.searchParams.get('searchText'), 'China Hangzhou #2 Qualifier')
    return { statusCode: 200, data: [
      { code: 'CNHAQ1', name: 'China Hangzhou #1 Qualifier', season: 2026 },
      { code: 'CNHAQ2', name: 'China Hangzhou #2 Qualifier', season: 2026 }
    ] }
  }
  if (search.pathname.includes('/CNHAQ2')) {
    if (url.endsWith('/matches')) return { statusCode: 200, data: matches }
    if (url.endsWith('/teams')) return { statusCode: 200, data: [{ teamNumber: 789 }] }
    return { statusCode: 200, data: { name: 'China Hangzhou #2 Qualifier' } }
  }
  assert.match(url, /^https:\/\/api\.ftcscout\.org\/rest\/v1\/events\/2026\/TESTEVENT/)
  if (url.endsWith('/matches')) return { statusCode: failedSchedule ? 503 : 200, data: matches }
  if (url.endsWith('/teams')) return { statusCode: 200, data: [{ teamNumber: 789 }] }
  return { statusCode: 200, data: { name: 'Fixture Event' } }
}
const originalLoad = Module._load
Module._load = function (specifier, ...args) {
  if (specifier === '@tarojs/taro') return { request, getStorageSync: (key) => storage.get(key), setStorageSync: (key, value) => storage.set(key, value) }
  if (specifier === '../supabase/config') return { supabase: { from: () => ({
    select: async () => ({ data: [{ data: shared }] }),
    upsert: async (row) => { uploaded = row.data; return { error: null } }
  }) } }
  return originalLoad.call(this, specifier, ...args)
}
require.extensions['.ts'] = (module, filename) => {
  const source = fs.readFileSync(filename, 'utf8')
  module._compile(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, filename)
}

const { findImportedEvent, importEvent, readImportedEvents, refreshEventImportIfStale, syncImportedEvents } = require('../src/data/ftcScout')
const { setStorageScope } = require('../src/data/storageScope')
const { officialOpr } = require('../src/utils/officialOpr')

async function main() {
  setStorageScope('fixture-user')
  const event = await importEvent('TESTEVENT')
  assert.deepEqual(event.teams, ['417', '536', '789'])
  assert.equal(event.matches.find((row) => row.label === 'Q1').started, true, 'A played match can have no score')
  assert.equal(event.matches.find((row) => row.label === 'Q2').started, true, 'A match already underway is not next')
  assert.equal(event.matches.find((row) => row.started === false).label, 'Q4', 'Use scheduled time for moved matches')
  const playoff = event.matches.find((row) => row.label === 'M-1')
  assert.equal(playoff.redScore, 0)
  const qualResults = [
    { number: 1, teams: { 'Red 1': '417', 'Red 2': '536' }, redScore: 8 },
    { number: 2, teams: { 'Red 1': '417', 'Red 2': '789' }, redScore: 9 },
    { number: 3, teams: { 'Red 1': '536', 'Red 2': '789' }, redScore: 11 }
  ]
  assert.deepEqual(officialOpr([...qualResults, playoff]), officialOpr(qualResults), 'OPR uses qualification scores')

  shared = { ...event, matches: [], fetchedAt: event.fetchedAt - 1 }
  assert.deepEqual((await syncImportedEvents())[0].matches, event.matches, 'An older shared copy cannot replace this device’s schedule')
  failedSchedule = true
  const partial = await importEvent('TESTEVENT')
  assert.deepEqual(partial.matches, event.matches, 'An unavailable schedule endpoint preserves cached matches')
  assert.equal(partial.fetchedAt, event.fetchedAt)
  assert.equal(uploaded, event, 'A roster-only response does not replace the shared schedule')

  const managedEvent = { code: '2026-CHINA-HANGZHOU-2-QUALIFIER', name: '2026 China Hangzhou #2 Qualifier', season: 2026 }
  const discovered = await refreshEventImportIfStale(managedEvent)
  assert.equal(discovered.code, 'CNHAQ2', 'Find the exact event even when the local title starts with the season')
  assert.deepEqual(discovered.matches, event.matches)
  assert.equal(findImportedEvent(managedEvent, readImportedEvents()).code, 'CNHAQ2', 'Restore the schedule for the local event from cache')
  assert.equal(uploaded, event, 'Browsing a discovered schedule does not write to shared storage')
  console.log('Passed: FTCScout event discovery, roster, match order/status, playoffs, and cached schedule fallback.')
}
main().catch((error) => { console.error(error); process.exitCode = 1 })
