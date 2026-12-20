import { useEffect, useState } from 'react'
import { normalizeMatchId } from '../types/scouting'
import { supabase } from '../supabase/config'
import { reportDevelopmentError, withTimeout } from '../supabase/timeout'
import { readScopedStorage, storageScopeTeamId, storageScopeUserId, writeScopedStorage } from './storageScope'

const TABLE = 'scout_match_status'
const EMPTY: ReadonlySet<string> = new Set()
let channelSequence = 0

export async function moveScoutMatch(eventCode: string, matchId: string): Promise<string> {
  const { data, error } = await withTimeout(supabase.rpc('scout_move_match', {
    p_event_code: eventCode, p_match_id: matchId
  }))
  if (error) throw error
  return data as string
}

interface PracticeState {
  key: string
  ids: ReadonlySet<string>
  status: 'loading' | 'ready' | 'error'
}

export function usePracticeMatches(userId: string | null, eventCode: string) {
  const teamId = storageScopeTeamId()
  const cacheKey = `practiceMatches:${teamId}:${eventCode}`
  const key = `${userId}:${cacheKey}`
  const [state, setState] = useState<PracticeState>()
  useEffect(() => {
    if (!userId || !teamId || !eventCode || storageScopeUserId() !== userId) return
    let ids = EMPTY
    try { ids = new Set(readScopedStorage<string[]>(cacheKey) ?? []) }
    catch (error) { reportDevelopmentError(TABLE, error) }
    setState({ key, ids, status: 'loading' })

    let active = true
    let request = 0
    const load = async () => {
      const current = ++request
      const isCurrent = () => active && current === request &&
        storageScopeUserId() === userId && storageScopeTeamId() === teamId
      try {
        const { data, error } = await withTimeout(supabase.from(TABLE).select('match_id')
          .eq('team_id', teamId).eq('event_code', eventCode).eq('is_practice', true))
        if (!isCurrent()) return
        if (error) throw error
        ids = new Set(data.map((row) => normalizeMatchId(row.match_id as string)))
        setState({ key, ids, status: 'ready' })
        try { writeScopedStorage(cacheKey, [...ids]) }
        catch (error) { reportDevelopmentError(TABLE, error) }
      } catch (error) {
        if (!isCurrent()) return
        setState({ key, ids, status: 'error' })
        reportDevelopmentError(TABLE, error)
      }
    }

    const scope = { schema: 'public', table: TABLE, filter: `team_id=eq.${teamId}` }
    const channel = supabase.channel(`scout_match_status_${++channelSequence}`)
      .on('postgres_changes', { ...scope, event: 'INSERT' }, load)
      .on('postgres_changes', { ...scope, event: 'UPDATE' }, load)
      .subscribe((status) => { if (status === 'SUBSCRIBED') void load() })
    void load()
    const poll = setInterval(load, 30000)
    return () => {
      active = false
      clearInterval(poll)
      void supabase.removeChannel(channel)
    }
  }, [userId, teamId, eventCode, cacheKey, key])

  return state?.key === key ? state : { ids: EMPTY, status: 'loading' as const }
}
