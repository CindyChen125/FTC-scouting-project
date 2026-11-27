import Taro from '@tarojs/taro'

// A device can be shared by accounts from different teams. The account ID is
// stable and belongs to exactly one team; the team ID gates legacy migration.
let userId: string | null = null
let teamId: string | null = null
let teamNumber: string | null = null

export function setStorageScope(nextUserId: string | null, nextTeamId: string | null = null,
  nextTeamNumber: string | null = null) {
  userId = nextUserId
  teamId = nextTeamId
  teamNumber = nextTeamNumber
}

export const storageScopeUserId = () => userId
export const storageScopeTeamId = () => teamId

export const scopedStorageKey = (base: string) => userId ? `${base}:account:${userId}` : null

export function readScopedStorage<T>(base: string,
  legacyFilter?: (value: T) => T): T | undefined {
  const key = scopedStorageKey(base)
  if (!key) return undefined
  const stored = Taro.getStorageSync(key) as T | undefined
  if (stored !== undefined && stored !== null && stored !== '') return stored
  // Every legacy account belonged to Imagineers. Copy; never delete the old
  // value, so a failed migration cannot lose offline data.
  if (teamNumber !== '19682' || !teamId) return undefined
  const legacy = Taro.getStorageSync(base) as T | undefined
  if (legacy === undefined || legacy === null || legacy === '') return undefined
  const migrated = legacyFilter ? legacyFilter(legacy) : legacy
  Taro.setStorageSync(key, migrated)
  return migrated
}

export function writeScopedStorage(base: string, value: unknown) {
  const key = scopedStorageKey(base)
  if (!key) throw new Error('Sign in before saving local data')
  Taro.setStorageSync(key, value)
}
