import { CompetitionEvent, CURRENT_EVENT_CODE, findEvent } from './events'
import { readScopedStorage, writeScopedStorage } from './storageScope'

const ACTIVE_EVENT_KEY = 'events:active-cache'
const VIEWED_EVENT_KEY = 'events:viewed'

export function readCachedActiveEvent(): CompetitionEvent {
  try {
    const cached = readScopedStorage<CompetitionEvent>(ACTIVE_EVENT_KEY)
    if (cached?.code && cached?.name && cached?.season) return cached
  } catch { /* Fall through to the bundled event. */ }

  const fallback = findEvent(CURRENT_EVENT_CODE)
  return {
    id: `bundled:${fallback.code}`,
    ...fallback,
    isActive: true
  }
}

export function cacheActiveEvent(event: CompetitionEvent) {
  try { writeScopedStorage(ACTIVE_EVENT_KEY, event) } catch { /* Offline cache is best-effort. */ }
}

export function readViewedEventCode(fallback = readCachedActiveEvent().code): string {
  try { return readScopedStorage<string>(VIEWED_EVENT_KEY) || fallback } catch { return fallback }
}

export function writeViewedEventCode(code: string) {
  if (!code) return
  try { writeScopedStorage(VIEWED_EVENT_KEY, code) } catch { /* Keep browsing usable without storage. */ }
}
