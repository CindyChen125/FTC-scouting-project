import { createContext, useCallback, useContext, useEffect, useRef, useState, PropsWithChildren } from 'react'
import { View, Text } from '@tarojs/components'
import type { Session } from '@supabase/supabase-js'
import { translate as t } from '../i18n'
import { useLanguage } from '../i18n/LanguageContext'
import { supabase } from '../supabase/config'
import { signInToTeam } from './teamAuth'
import { withTimeout } from '../supabase/timeout'
import { Profile } from '../types/scouting'
import LoginScreen from './LoginScreen'
import ChangePasswordScreen from './ChangePasswordScreen'
import { completeTemporaryPassword, profileFromRow } from '../supabase/admin'
import { setStorageScope } from '../data/storageScope'

interface AuthValue {
  profile: Profile | null
  /** True until the stored session has been read — pages should wait on this. */
  loading: boolean
  isAdmin: boolean
  userId: string | null
  signIn: (teamNumber: string, username: string, password: string) => Promise<void>
  signOut: () => Promise<void>
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>
}

const AuthContext = createContext<AuthValue>({
  profile: null,
  loading: true,
  isAdmin: false,
  userId: null,
  signIn: async () => {},
  signOut: async () => {},
  changePassword: async () => {}
})

export const useAuth = () => useContext(AuthContext)

export function AuthProvider({ children }: PropsWithChildren) {
  useLanguage()
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [isOwner, setIsOwner] = useState(false)
  const [loading, setLoading] = useState(true)

  const userId = session?.user.id ?? null
  const accessToken = session?.access_token
  const activeUserId = useRef<string | null>(null)

  const loadProfile = useCallback(async (account: string) => {
    // A network failure should leave an offline scout signed in.
    try {
      const [{ data, error }, { data: owner, error: ownerError },
        { data: activeTeam, error: teamError }] = await Promise.all([
        withTimeout(
          supabase
            .from('profiles')
            .select('user_id, team_id, username, display_name, role, is_active, must_change_password')
            .eq('user_id', account)
            .maybeSingle()
        ),
        withTimeout(supabase.rpc('is_owner')),
        withTimeout(supabase.rpc('current_team_id'))
      ])
      if (error) throw error
      if (ownerError) throw ownerError
      if (teamError) throw teamError

      if (activeUserId.current !== account) return
      if (!data || !data.is_active || (!data.must_change_password && !activeTeam)) {
        await supabase.auth.signOut()
        return
      }

      const { data: team, error: teamLookupError } = await withTimeout(supabase.from('teams')
        .select('team_number').eq('id', data.team_id).maybeSingle())
      if (teamLookupError) throw teamLookupError
      if (activeUserId.current !== account) return
      setStorageScope(account, data.team_id, team?.team_number ?? null)
      setProfile(profileFromRow(data))
      setIsOwner(owner === true)
    } catch {
      // Keep the last confirmed profile when the server is unreachable.
    }
  }, [])

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, next) => {
      const account = next?.user.id ?? null
      if (activeUserId.current !== account) {
        activeUserId.current = account
        setStorageScope(account)
        setProfile(null)
        setIsOwner(false)
        setLoading(Boolean(account))
      } else if (!account) {
        setLoading(false)
      }
      setSession(next)
    })

    return () => subscription.unsubscribe()
  }, [])

  useEffect(() => {
    if (!userId) return
    let active = true
    void loadProfile(userId).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [userId, accessToken, loadProfile])

  const signIn = async (teamNumber: string, username: string, password: string) => {
    await signInToTeam({ teamNumber, username, password })
  }

  const signOut = async () => {
    await supabase.auth.signOut()
  }

  const changePassword = async (currentPassword: string, newPassword: string) => {
    await completeTemporaryPassword(currentPassword, newPassword)
    if (userId) await loadProfile(userId)
  }

  return (
    <AuthContext.Provider
      value={{
        profile,
        loading,
        isAdmin: isOwner && !!profile?.isActive,
        userId,
        signIn,
        signOut,
        changePassword
      }}
    >
      {/* Taro needs the page mounted beneath the sign-in overlay. */}
      {children}
      {!loading && !session && (
        <View className='auth-overlay'>
          <LoginScreen />
        </View>
      )}
      {!loading && session && profile?.mustChangePassword && (
        <View className='auth-overlay'>
          <ChangePasswordScreen />
        </View>
      )}
      {loading && (
        <View className='auth-overlay auth-loading'>
          <Text>{t("加载中… Loading…")}</Text>
        </View>
      )}
    </AuthContext.Provider>
  )
}
