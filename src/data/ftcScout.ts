import Taro from '@tarojs/taro'
import { supabase } from '../supabase/config'
import { withTimeout } from '../supabase/timeout'
import type { EventInfo } from './events'
import { readScopedStorage, writeScopedStorage, storageScopeUserId } from './storageScope'

export const STATIONS = ['Red 1', 'Red 2', 'Blue 1', 'Blue 2'] as const
export type Station = typeof STATIONS[number]
export interface ScheduledMatch {
  number: number
  level?: 'qual' | 'playoff'
  label?: string
  scheduledAt?: number
  started?: boolean
  teams: Partial<Record<Station, string>>
  redScore?: number
  blueScore?: number
}
export interface ImportedEvent {
  code: string
  name: string
  season?: number
  matches: ScheduledMatch[]
  teams?: string[]
  fetchedAt?: number
}
export const compareScheduledMatches = (a: ScheduledMatch, b: ScheduledMatch) =>
  Number(a.level === 'playoff') - Number(b.level === 'playoff')
    || (a.scheduledAt ?? Number.MAX_SAFE_INTEGER) - (b.scheduledAt ?? Number.MAX_SAFE_INTEGER)
    || a.number - b.number

const key = 'ftcScoutEvents:2026'
export const readImportedEvents = (): ImportedEvent[] => {
  try { return readScopedStorage<ImportedEvent[]>(key) || [] } catch { return [] }
}

const eventSearchName = (name: string, season: number) => name.trim().replace(new RegExp(`^${season}\\b[\\s:–-]*`), '')
const normalizeEventName = (name: string, season: number) =>
  eventSearchName(name, season).toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

export async function findFtcScoutEvent(name: string, season = 2026): Promise<{ code: string; name: string } | null> {
  const url = `https://api.ftcscout.org/rest/v1/events/search/${season}?searchText=${encodeURIComponent(eventSearchName(name, season))}&limit=25`
  const response = await Taro.request<unknown>({ url, timeout: 10000 })
  if (response.statusCode !== 200 || !Array.isArray(response.data)) return null
  const results = response.data.filter((event) =>
    typeof event?.code === 'string' && typeof event?.name === 'string' && (!event.season || event.season === season)
  ) as Array<{ code: string; name: string; season?: number }>
  const normalizedName = normalizeEventName(name, season)
  const match = results.find((event) => normalizeEventName(event.name, season) === normalizedName)
  return match ? { code: match.code.toUpperCase(), name: match.name } : null
}

export function findImportedEvent(event: EventInfo, imports: ImportedEvent[]) {
  const code = event.ftcScoutCode ?? event.code
  const sameSeason = imports.filter((entry) => (entry.season ?? 2026) === event.season)
  return sameSeason.find((entry) => entry.code === code) ?? (event.ftcScoutCode ? undefined :
    sameSeason.find((entry) => normalizeEventName(entry.name, event.season) === normalizeEventName(event.name, event.season)))
}

export async function syncImportedEvents(): Promise<ImportedEvent[]> {
  const account = storageScopeUserId()
  if (!account) return []
  const { data, error } = await withTimeout(supabase.from('event_imports').select('data'))
  if (error) throw error
  if (storageScopeUserId() !== account) return []
  const eventKey = (event: ImportedEvent) => `${event.season ?? 2026}:${event.code}`
  const merged = new Map(readImportedEvents().map((event) => [eventKey(event), event]))
  for (const row of data ?? []) {
    const event = row.data as ImportedEvent | undefined
    if (typeof event?.code !== 'string' || !Array.isArray(event.matches)) continue
    const cacheKey = eventKey(event)
    if (!merged.has(cacheKey) || (event.fetchedAt ?? 0) > (merged.get(cacheKey)?.fetchedAt ?? 0)) {
      merged.set(cacheKey, event)
    }
  }
  const events = [...merged.values()]
  writeScopedStorage(key, events)
  return events
}

export function importEvent(code: string, season = 2026) {
  return fetchEvent(code, season, true)
}

async function fetchEvent(input: string, season: number, share = false): Promise<ImportedEvent> {
  const account = storageScopeUserId()
  if (!account) throw new Error('Sign in before importing an event.')
  const code = input.trim().toUpperCase()
  if (!/^[A-Z0-9]{2,24}$/.test(code)) throw new Error('Enter an FTCScout event code.')
  const url = `https://api.ftcscout.org/rest/v1/events/${season}/${code}`
  const [event, schedule, roster] = await Promise.all([
    Taro.request<{ name: string }>({ url, timeout: 10000 }),
    Taro.request<unknown>({ url: `${url}/matches`, timeout: 10000 }).catch(() => null),
    Taro.request<unknown>({ url: `${url}/teams`, timeout: 10000 }).catch(() => null)
  ])
  if (event.statusCode !== 200) {
    throw new Error('Could not load this event. Check the code and your connection.')
  }
  const cached = readImportedEvents().find((entry) => entry.code === code && (entry.season ?? 2026) === season)
  const scheduleRows = schedule?.statusCode === 200 && Array.isArray(schedule.data) ? schedule.data : null
  const rosterRows = roster?.statusCode === 200 && Array.isArray(roster.data) ? roster.data : null
  if (!scheduleRows && !rosterRows) throw new Error('FTCScout schedule and roster are unavailable.')
  const matches: ScheduledMatch[] = scheduleRows ? [] : cached?.matches ?? []
  for (const match of scheduleRows ?? []) {
    if (!Number.isSafeInteger(match?.id) || !Array.isArray(match.teams)) continue
    const matchNumber = match.id % 1000
    let label: string
    switch (match.tournamentLevel) {
      case 'Quals': label = `Q${matchNumber}`; break
      case 'Semis': label = `SF${match.series}-${matchNumber}`; break
      case 'Finals': label = `F-${matchNumber}`; break
      case 'DoubleElim': label = matchNumber > 1 ? `M-${match.series}.${matchNumber}` : `M-${match.series}`; break
      default: continue
    }
    const teams: ScheduledMatch['teams'] = {}
    for (const team of match.teams) {
      const alliance = team?.alliance
      const station = team?.station === 'One' ? 1 : team?.station === 'Two' ? 2 : 0
      if ((alliance === 'Red' || alliance === 'Blue') && station && Number.isSafeInteger(team.teamNumber) && team.teamNumber > 0) {
        teams[`${alliance} ${station}` as Station] = String(team.teamNumber)
      }
    }
    const scheduledAt = Date.parse(match.scheduledStartTime)
    matches.push({
      number: match.id,
      level: match.tournamentLevel === 'Quals' ? 'qual' : 'playoff',
      label,
      scheduledAt: Number.isFinite(scheduledAt) ? scheduledAt : undefined,
      started: match.hasBeenPlayed === true || match.actualStartTime || match.postResultTime
        ? true : match.hasBeenPlayed === false ? false : undefined,
      teams,
      redScore: match.hasBeenPlayed && Number.isFinite(match.scores?.red?.totalPoints) ? match.scores.red.totalPoints : undefined,
      blueScore: match.hasBeenPlayed && Number.isFinite(match.scores?.blue?.totalPoints) ? match.scores.blue.totalPoints : undefined
    })
  }
  const listedTeams = rosterRows
    ? rosterRows.filter((team) => Number.isSafeInteger(team?.teamNumber) && team.teamNumber > 0).map((team) => String(team.teamNumber))
    : cached?.teams ?? []
  const teams = [...new Set([...listedTeams, ...matches.flatMap((match) => Object.values(match.teams))])]
    .sort((a, b) => Number(a) - Number(b))
  const result = {
    code, name: event.data?.name || code, season, matches: [...matches].sort(compareScheduledMatches), teams,
    fetchedAt: scheduleRows ? Date.now() : cached?.fetchedAt
  }
  if (storageScopeUserId() !== account) throw new Error('Account changed during event import.')
  writeScopedStorage(key, [...readImportedEvents().filter((e) => e.code !== code || (e.season ?? 2026) !== season), result])
  if (!share || !scheduleRows) return result
  const row = {
    season, code, data: result, updated_at: new Date().toISOString()
  }
  let { error } = await withTimeout(supabase.from('event_imports').upsert(row,
    { onConflict: 'team_id,season,code' }))
  if (error && ['42P10', '42703'].includes(error.code)) {
    ({ error } = await withTimeout(supabase.from('event_imports').upsert(row,
      { onConflict: 'season,code' })))
  }
  if (error) throw new Error('Saved on this device, but sharing failed. Check database setup and retry import.')
  return result
}

const refreshes = new Map<string, Promise<ImportedEvent>>()
export async function refreshEventImportIfStale(event: EventInfo, maxAgeMs = 12 * 60 * 60 * 1000) {
  const account = storageScopeUserId()
  if (!account) return
  const { season } = event
  const current = findImportedEvent(event, readImportedEvents())
  if (current?.fetchedAt && Date.now() - current.fetchedAt < maxAgeMs &&
      current.matches.every((match) => match.level !== undefined)) return current
  const code = event.ftcScoutCode ?? current?.code ?? (await findFtcScoutEvent(event.name, season))?.code
  if (!code || storageScopeUserId() !== account) return
  const requestKey = `${account}:${season}:${code}`
  const existing = refreshes.get(requestKey)
  if (existing) return existing
  const request = fetchEvent(code, season).finally(() => refreshes.delete(requestKey))
  refreshes.set(requestKey, request)
  return request
}
