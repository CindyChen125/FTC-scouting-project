import { useState } from 'react'
import { View, Text, Input } from '@tarojs/components'
import { translate as t } from '../i18n'
import { useLanguage } from '../i18n/LanguageContext'
import { useAuth } from './AuthContext'
import { registerTeam } from './teamAuth'
import './LoginScreen.scss'

const teamNumberValid = (value: string) => /^[1-9][0-9]{0,5}$/.test(value.trim())
const usernameValid = (value: string) => /^[a-z0-9._-]{1,40}$/.test(value.trim().toLowerCase())
// Keep the registration form for a later public launch.
const PUBLIC_TEAM_REGISTRATION_ENABLED = false

export default function LoginScreen() {
  const { language, toggleLanguage } = useLanguage()
  const { signIn } = useAuth()
  const [registering, setRegistering] = useState(false)
  const [teamNumber, setTeamNumber] = useState('')
  const [teamName, setTeamName] = useState('')
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)
  const [busy, setBusy] = useState(false)

  const switchMode = (next: boolean) => {
    setRegistering(next)
    setError('')
    setSuccess(false)
    setPassword('')
  }

  const submit = async () => {
    if (busy) return
    if (!teamNumberValid(teamNumber) || !usernameValid(username) || !password) {
      setError('Check team number, username, and password')
      return
    }
    if (registering && (!teamName.trim() || teamName.trim().length > 100
        || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || password.length < 8)) {
      setError('Check team name, email, and password')
      return
    }
    setBusy(true)
    setError('')
    try {
      if (registering) {
        await registerTeam({ teamNumber: teamNumber.trim(), teamName: teamName.trim(),
          username: username.trim().toLowerCase(), email: email.trim(), password })
        setSuccess(true)
        setPassword('')
      } else {
        await signIn(teamNumber.trim(), username.trim().toLowerCase(), password)
      }
    } catch (err) {
      setError((err as Error)?.message || 'Authentication service unavailable. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <View className='login-page'>
      <View className='login-language-btn' onClick={toggleLanguage}
        aria-label={language === 'zh' ? 'Switch to English' : '切换到中文'} role='button'>
        <Text>{language === 'zh' ? 'EN' : '中文'}</Text>
      </View>
      <View className='login-card'>
        <Text className='login-title'>{t(registering ? 'Register Your Team' : 'FTC Scouting')}</Text>
        {success ? <>
          <Text className='login-success'>{t('Check your email to verify your account. Then sign in with your team number and username.')}</Text>
          <View className='login-btn' role='button' onClick={() => switchMode(false)}>{t('Back to Sign In')}</View>
        </> : <>
          <View className='login-field'>
            <Text className='login-label'>{t('FTC Team Number')}</Text>
            <Input className='login-input' type='number' value={teamNumber}
              placeholder='19682' onInput={(e) => setTeamNumber(e.detail.value)} />
          </View>
          {registering && <View className='login-field'>
            <Text className='login-label'>{t('Team Name')}</Text>
            <Input className='login-input' value={teamName} maxlength={100}
              placeholder={t('Your team name')} onInput={(e) => setTeamName(e.detail.value)} />
          </View>}
          <View className='login-field'>
            <Text className='login-label'>{t(registering ? 'Leader Username' : '用户名 Username')}</Text>
            <Input className='login-input' value={username} maxlength={40}
              placeholder={t('your username')}
              // @ts-expect-error h5-only DOM attribute
              autoComplete='username' onInput={(e) => setUsername(e.detail.value)} />
          </View>
          {registering && <View className='login-field'>
            <Text className='login-label'>{t('Email')}</Text>
            <Input className='login-input' type='text' value={email}
              placeholder={t('Your email address')}
              // @ts-expect-error h5-only DOM attribute
              autoComplete='email' onInput={(e) => setEmail(e.detail.value)} />
          </View>}
          <View className='login-field'>
            <Text className='login-label'>{t('密码 Password')}</Text>
            <Input className='login-input' password value={password} placeholder='••••••••'
              // @ts-expect-error h5-only DOM attribute
              autoComplete={registering ? 'new-password' : 'current-password'}
              onInput={(e) => setPassword(e.detail.value)} onConfirm={submit} />
            {registering && <Text className='login-field-hint'>{t('Use at least 8 characters.')}</Text>}
          </View>
          {!!error && <Text className='login-error'>{t(error)}</Text>}
          <View className={`login-btn ${busy ? 'busy' : ''}`} role='button'
            onClick={busy ? undefined : submit}>
            {t(busy ? (registering ? 'Registering…' : '登录中… Signing in…')
              : (registering ? 'Register Team' : '登录 Sign In'))}
          </View>
          {PUBLIC_TEAM_REGISTRATION_ENABLED && <View className='login-switch' role='button' onClick={() => switchMode(!registering)}>
            {t(registering ? 'Already have an account? Sign in' : 'New team? Register your team')}
          </View>}
          {!registering && <Text className='login-hint'>{t('Scouts: ask your team leader for an account.')}</Text>}
        </>}
      </View>
    </View>
  )
}
