import { createContext, useContext, useEffect, useState, PropsWithChildren } from 'react'
import { View, Text } from '@tarojs/components'
import type { Session } from '@supabase/supabase-js'
import { translate as t } from '../i18n'
import { useLanguage } from '../i18n/LanguageContext'
import { supabase } from '../supabase/config'
import { signInToTeam } from './teamAuth'
import { withTimeout } from '../supabase/timeout'
import { Profile, UserRole } from '../types/scouting'
import LoginScreen from './LoginScreen'
import ChangePasswordScreen from './ChangePasswordScreen'
import { completeTemporaryPassword } from '../supabase/admin'
import { setStorageScope } from '../data/storageScope'

interface AuthValue {
  session: Session | null
  profile: Profile | null
  /** True until the stored session has been read — pages should wait on this. */
  loading: boolean
  isAdmin: boolean
  userId: string | null
  signIn: (teamNumber: string, username: string, password: string) => Promise<void>
  signOut: () => Promise<void>
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>
  reloadProfile: () => Promise<void>
}

const AuthContext = createContext<AuthValue>({
  session: null,
  profile: null,
  loading: true,
  isAdmin: false,
  userId: null,
  signIn: async () => {},
  signOut: async () => {},
  changePassword: async () => {},
  reloadProfile: async () => {}
})

export const useAuth = () => useContext(AuthContext)

export function AuthProvider({ children }: PropsWithChildren) {
  useLanguage()
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [isOwner, setIsOwner] = useState(false)
  const [loading, setLoading] = useState(true)

  const loadProfile = async (userId: string | undefined) => {
    if (!userId) {
      setStorageScope(null)
      setProfile(null)
      setIsOwner(false)
      return
    }

    // A signed-in session keeps working until its token expires, so deleting
    // or deactivating someone doesn't cut them off on its own. Their writes
    // are refused by RLS either way, but the app has to notice and sign them
    // out rather than leave them in a broken half-signed-in state.
    //
    // Crucially this only acts on a *definitive* answer from the server. A
    // scout with no signal must stay signed in — being logged out at a venue
    // would be far worse than the problem this solves.
    try {
      const [{ data, error }, { data: owner, error: ownerError },
        { data: activeTeam, error: teamError }] = await Promise.all([
        withTimeout(
          supabase
            .from('profiles')
            .select('user_id, team_id, username, display_name, role, is_active, must_change_password')
            .eq('user_id', userId)
            .maybeSingle()
        ),
        withTimeout(supabase.rpc('is_owner')),
        withTimeout(supabase.rpc('current_team_id'))
      ])
      if (error) throw error
      if (ownerError) throw ownerError
      if (teamError) throw teamError

      if (!data || !data.is_active || (!data.must_change_password && !activeTeam)) {
        // A deleted, deactivated, or suspended account cannot enter the app.
        await supabase.auth.signOut()
        setStorageScope(null)
        setProfile(null)
        setIsOwner(false)
        return
      }

      const { data: team, error: teamLookupError } = await withTimeout(supabase.from('teams')
        .select('team_number').eq('id', data.team_id).maybeSingle())
      if (teamLookupError) throw teamLookupError
      setStorageScope(userId, data.team_id, team?.team_number ?? null)

      setProfile({
        userId: data.user_id,
        teamId: data.team_id,
        username: data.username,
        displayName: data.display_name ?? '',
        role: (data.role as UserRole) ?? 'scout',
        isActive: !!data.is_active,
        mustChangePassword: !!data.must_change_password
      })
      setIsOwner(owner === true)
    } catch {
      // Couldn't reach the server. Keep whatever profile we already have and
      // stay signed in — this is the offline case, not a revoked account.
    }
  }

  useEffect(() => {
    let active = true

    supabase.auth.getSession().then(({ data }) => {
      if (!active) return
      setStorageScope(data.session?.user?.id ?? null)
      setSession(data.session)
      loadProfile(data.session?.user?.id).finally(() => {
        if (active) setLoading(false)
      })
    })

    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => {
      if (!active) return
      setStorageScope(next?.user?.id ?? null)
      setSession(next)
      loadProfile(next?.user?.id)
    })

    return () => {
      active = false
      sub.subscription.unsubscribe()
    }
  }, [])

  const signIn = async (teamNumber: string, username: string, password: string) => {
    await signInToTeam({ teamNumber, username, password })
  }

  const signOut = async () => {
    await supabase.auth.signOut()
    setStorageScope(null)
    setProfile(null)
    setIsOwner(false)
  }

  const changePassword = async (currentPassword: string, newPassword: string) => {
    await completeTemporaryPassword(currentPassword, newPassword)
    await loadProfile(session?.user?.id)
  }

  return (
    <AuthContext.Provider
      value={{
        session,
        profile,
        loading,
        isAdmin: isOwner && !!profile?.isActive,
        userId: session?.user?.id ?? null,
        signIn,
        signOut,
        changePassword,
        reloadProfile: () => loadProfile(session?.user?.id)
      }}
    >
      {/*
        Gating by overlay rather than redirecting: Taro's H5 hash router let a
        signed-out visitor land straight on a page URL before any redirect
        fired, and replacing `children` outright breaks Taro ("no page
        instance found") because the page component must still mount. So the
        page renders underneath and a full-screen login covers it. Nothing
        sensitive is exposed either way — every table is closed to callers
        without a session, so the page beneath simply has no data to show.
      */}
      {children}
      {!loading && !session && (
        <View className='auth-overlay'>
          <LoginScreen />
        </View>
      )}
      {!loading && session && profile?.mustChangePassword && (
        <View className='auth-overlay'>
          <ChangePasswordScreen onChanged={() => loadProfile(session.user.id)} />
        </View>
      )}
      {loading && (
        <View className='auth-overlay auth-loading'>
          <Text>{t("载入中… Loading…")}</Text>
        </View>
      )}
    </AuthContext.Provider>
  )
}
