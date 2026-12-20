export type Alliance = 'red' | 'blue'

// FTC seasons are named by their starting year: 2025 = DECODE (2025-2026),
// 2026 = BIOBUZZ (2026-2027). Each event carries its season (see
// src/data/events.ts), and that is what decides which shape an entry's
// auto/teleop/endgame data has — the JSON columns don't record it themselves.
export type Season = 2025 | 2026

export const NOTE_OTHER = '其他 Other'

const NOTE_LABELS: Record<string, string> = {
  disconnected: '机器断联 Robot disconnected',
  'mechanical-failure': '机械故障 Mechanical failure',
  defense: '防守 Played defense',
  'early-nectar': '提前放花蜜 Early nectar in flower',
  'over-control-limit': '持有超过4个 Held more than 4',
  'stuck-on-hive': '卡在蜂巢 Stuck on hive',
  other: NOTE_OTHER
}

export const NOTE_OPTIONS = Object.entries(NOTE_LABELS)
  .filter(([id]) => id !== 'stuck-on-hive')
  .map(([, label]) => label)

// Accept either stored IDs or the original bilingual labels.
export const noteTagId = (tag: string): string =>
  Object.entries(NOTE_LABELS).find(([, label]) => label === tag)?.[0] ?? tag

export const noteTagLabel = (tag: string): string =>
  Object.prototype.hasOwnProperty.call(NOTE_LABELS, tag) ? NOTE_LABELS[tag] : tag

export type UserRole = 'admin' | 'team_leader' | 'scout'
export type FoulCategory = 'none' | 'few' | 'many'

export interface Profile {
  userId: string
  teamId?: string
  username: string
  displayName: string
  role: UserRole
  isActive: boolean
  mustChangePassword?: boolean
}

export const profileLabel = (p: Pick<Profile, 'displayName' | 'username'>) =>
  p.displayName || p.username

export const displayUserName = (name: string) => name.replace(/^./u, (initial) => initial.toUpperCase())

export const normalizeMatchId = (matchId: string) =>
  matchId.trim().replace(/^([pq])0*(\d+)$/i, (_, prefix, number) => prefix.toUpperCase() + number)

export const isPracticeMatchId = (matchId: string) => /^P\d+$/.test(normalizeMatchId(matchId))

export function matchDisplayLabel(matchId: string, practiceMatches?: ReadonlySet<string>) {
  const id = normalizeMatchId(matchId)
  return practiceMatches?.has(id) ? id.replace(/^Q(?=\d+$)/, 'P') : id
}

export interface ObservationIdentity {
  eventCode: string
  matchId: string
  teamNumber: string
  observationKey: string
}

interface EntryBase {
  observationKey?: string
  // Entries submitted before this field existed have no eventCode — treat
  // that as LEGACY_EVENT_CODE (see src/data/events.ts).
  eventCode?: string
  matchId: string
  teamNumber: string
  alliance: Alliance
  // Snapshot of the author's display name at submit time. Kept alongside
  // scoutedBy so exports stay readable and old entries survive an account
  // being removed.
  scoutName: string
  // Verified author, pinned server-side from the caller's token — this is the
  // trustworthy answer to "who scouted this match".
  scoutedBy?: string | null
  // Set whenever anyone edits the entry, which may not be the author.
  lastEditedBy?: string | null
  // Internal retry metadata. This is never written to Supabase.
  pendingSyncOperation?: 'upsert' | 'update'
  // Original row identity when correcting a match or team number.
  editTarget?: ObservationIdentity
  overallNotes: string
  updatedAt: number
}

// ---- DECODE 2025-2026 — read-only history, no longer entered ----

export type DecodeParkStatus = 'none' | 'partial' | 'full'

export interface DecodeAuto {
  leftStart: boolean
  nearGoalsMade: number
  farGoalsMade: number
  noteTags: string[]
  noteText: string
}

export interface DecodeTeleop {
  nearGoalsMade: number
  farGoalsMade: number
  noteTags: string[]
  noteText: string
}

export interface DecodeEndgame {
  hasLift: boolean
  parkStatus: DecodeParkStatus
}

export interface DecodeEntry extends EntryBase {
  auto: DecodeAuto
  teleop: DecodeTeleop
  endgame: DecodeEndgame
}

// ---- BIOBUZZ 2026-2027 ----
export interface AutoData {
  leave: boolean
  // Balls this robot launched into its alliance's upward-facing cell.
  cellBalls: number
  allianceTips?: number // Historical alliance total.
  park: boolean
  noteTags: string[]
  noteText: string
}

export interface TeleopData {
  // New BIOBUZZ observations store one stable category. The numeric fields
  // remain optional so historical entries continue to deserialize and export.
  foulCategory?: FoulCategory
  minorFouls?: number
  majorFouls?: number
  cellPollen: number
  cellNectar: number
  allianceTips?: number // Historical alliance total.
  noteTags: string[]
  noteText: string
}

export interface EndgameData {
  flowerPollen: number
  flowerNectar: number
  park: boolean
}

export interface BiobuzzEntry extends EntryBase {
  auto: AutoData
  teleop: TeleopData
  endgame: EndgameData
}

export type MatchScoutEntry = DecodeEntry | BiobuzzEntry

export const emptyAuto = (): AutoData => ({
  leave: false,
  cellBalls: 0,
  park: false,
  noteTags: [],
  noteText: ''
})

export const emptyTeleop = (): TeleopData => ({
  foulCategory: 'none',
  cellPollen: 0,
  cellNectar: 0,
  noteTags: [],
  noteText: ''
})

export const foulCategoryFor = (teleop: Pick<TeleopData, 'foulCategory' | 'minorFouls' | 'majorFouls'>): FoulCategory => {
  if (teleop.foulCategory) return teleop.foulCategory
  const historicalTotal = Math.max(0, teleop.minorFouls ?? 0) + Math.max(0, teleop.majorFouls ?? 0)
  if (historicalTotal === 0) return 'none'
  return historicalTotal <= 3 ? 'few' : 'many'
}

export const foulCategoryLabel = (category: FoulCategory) => ({
  none: '无犯规 No Fouls',
  few: '少量犯规 Few Fouls (1–3)',
  many: '多次犯规 Many Fouls (>3)'
}[category])

export const emptyEndgame = (): EndgameData => ({
  flowerPollen: 0,
  flowerNectar: 0,
  park: false
})

// Local keys are namespaced by user and event. Without the event, "Q1 / Team
// 417" at KDays and at the CaoLu Cup overwrite each other; without the user,
// two scouts sharing one phone would see each other's drafts.
const localKey = (
  prefix: string,
  userId: string,
  eventCode: string,
  matchId: string,
  teamNumber: string,
  observationKey?: string
) => `${prefix}:${userId}:${eventCode}:${matchId}:${teamNumber}${observationKey ? `:${observationKey}` : ''}`

// Submitted entries (shown in "My Scouting Data") use the `scout:` prefix.
export const scoutEntryStorageKey = (
  userId: string,
  eventCode: string,
  matchId: string,
  teamNumber: string,
  observationKey?: string
) => localKey('scout', userId, eventCode, matchId, teamNumber, observationKey)

// Auto-saved backups (offline-first safety net, never uploaded) use `backup:`.
export const scoutBackupKey = (
  userId: string,
  eventCode: string,
  matchId: string,
  teamNumber: string,
  observationKey?: string
) => localKey('backup', userId, eventCode, matchId, teamNumber, observationKey)

// Matches every locally submitted entry belonging to one user.
export const scoutEntryKeyPrefix = (userId: string) => `scout:${userId}:`
