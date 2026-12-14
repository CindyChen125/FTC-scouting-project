import Taro from '@tarojs/taro'
import { createContext, PropsWithChildren, useCallback, useContext, useEffect, useState } from 'react'
import { CompetitionEvent, registerManagedEvents } from './events'
import { cacheActiveEvent, readCachedActiveEvent } from './selectedEvent'
import { fetchCompetitionEvents, subscribeCompetitionEvents } from '../supabase/events'
import { useAuth } from '../auth/AuthContext'
import { storageScopeUserId } from './storageScope'

interface ActiveEventValue {
  activeEvent: CompetitionEvent
  events: CompetitionEvent[]
  offline: boolean
  refresh: () => Promise<void>
}

const fallback = readCachedActiveEvent()
const ActiveEventContext = createContext<ActiveEventValue>({
  activeEvent: fallback,
  events: [fallback],
  offline: false,
  refresh: async () => {}
})

export const useActiveEvent = () => useContext(ActiveEventContext)

export function ActiveEventProvider({ children }: PropsWithChildren) {
  const { userId, profile } = useAuth()
  const [activeEvent, setActiveEvent] = useState(readCachedActiveEvent)
  const [events, setEvents] = useState<CompetitionEvent[]>([readCachedActiveEvent()])
  const [offline, setOffline] = useState(false)

  const applyEvents = useCallback((next: CompetitionEvent[]) => {
    registerManagedEvents(next)
    setEvents(next)
    const confirmed = next.find((event) => event.isActive)
    if (confirmed) {
      setActiveEvent(confirmed)
      cacheActiveEvent(confirmed)
    }
    setOffline(false)
  }, [])

  const refresh = useCallback(async () => {
    try {
      const next = await fetchCompetitionEvents()
      if (storageScopeUserId() === userId) applyEvents(next)
    } catch (error) {
      if (storageScopeUserId() === userId) setOffline(true)
      throw error
    }
  }, [applyEvents, userId])

  useEffect(() => {
    const cached = readCachedActiveEvent()
    registerManagedEvents([cached])
    setActiveEvent(cached)
    setEvents([cached])
    setOffline(false)
    if (!userId) return
    return subscribeCompetitionEvents(applyEvents, () => setOffline(true))
  }, [applyEvents, userId, profile?.teamId, profile?.mustChangePassword])

  useEffect(() => {
    if (!userId || typeof Taro.onNetworkStatusChange !== 'function') return
    const handleNetwork = (status: { isConnected: boolean }) => {
      if (status.isConnected) refresh().catch(() => {})
    }
    Taro.onNetworkStatusChange(handleNetwork)
    return () => Taro.offNetworkStatusChange?.(handleNetwork)
  }, [refresh, userId])

  return (
    <ActiveEventContext.Provider value={{ activeEvent, events, offline, refresh }}>
      {children}
    </ActiveEventContext.Provider>
  )
}
