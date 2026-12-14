import { useEffect, useState } from 'react'
import { fetchProfiles } from '../supabase/admin'
import { profileLabel } from '../types/scouting'

export function useScoutNames(userId: string | null) {
  const [names, setNames] = useState<Record<string, string>>({})

  useEffect(() => {
    setNames({})
    if (!userId) return
    let active = true
    fetchProfiles().then((profiles) => {
      if (active) setNames(Object.fromEntries(profiles.map((profile) => [profile.userId, profileLabel(profile)])))
    }).catch(() => {})
    return () => { active = false }
  }, [userId])

  return names
}
