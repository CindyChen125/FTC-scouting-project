import { useState } from 'react'
import { View, Text, Input } from '@tarojs/components'
import { translate as t } from '../i18n'
import { useLanguage } from '../i18n/LanguageContext'
import { useAuth } from './AuthContext'
import './LoginScreen.scss'

export default function LoginScreen() {
  const { language, toggleLanguage } = useLanguage()
  const { signIn } = useAuth()
  const [teamNumber, setTeamNumber] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    if (busy) return
    const team = teamNumber.trim()
    const login = username.trim().toLowerCase()
    if (!/^[1-9][0-9]{0,5}$/.test(team) || !/^[a-z0-9._-]{1,40}$/.test(login) || !password) {
      setError('Check team number, username, and password')
      return
    }
    setBusy(true)
    setError('')
    try {
      await signIn(team, login, password)
    } catch (err) {
      setError((err as Error)?.message || 'Authentication service unavailable. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <View className='login-page'>
      <View className='login-language-btn' onClick={toggleLanguage}
        aria-label={language === 'zh' ? 'Switch to English' : '切换到中文'} role='button'
      >
        <Text>{language === 'zh' ? 'EN' : '中文'}</Text>
      </View>
      <View className='login-card'>
        <Text className='login-title'>{t('FTC Scouting')}</Text>
        <View className='login-field'>
          <Text className='login-label' id='login-team-number'>{t('FTC Team Number')}</Text>
          <Input className='login-input' type='number' value={teamNumber}
            nativeProps={{ 'aria-labelledby': 'login-team-number' }}
            onInput={(e) => setTeamNumber(e.detail.value)}
          />
        </View>
        <View className='login-field'>
          <Text className='login-label' id='login-username'>{t('用户名 Username')}</Text>
          <Input className='login-input' value={username} maxlength={40}
            nativeProps={{ 'aria-labelledby': 'login-username', autoComplete: 'username' }}
            onInput={(e) => setUsername(e.detail.value)}
          />
        </View>
        <View className='login-field'>
          <Text className='login-label' id='login-password'>{t('密码 Password')}</Text>
          <Input className='login-input' password value={password}
            nativeProps={{ 'aria-labelledby': 'login-password', autoComplete: 'current-password' }}
            onInput={(e) => setPassword(e.detail.value)} onConfirm={submit}
          />
        </View>
        {!!error && <Text className='login-error'>{t(error)}</Text>}
        <View className={`login-btn ${busy ? 'busy' : ''}`} role='button' onClick={busy ? undefined : submit}>
          {t(busy ? '登录中… Signing in…' : '登录 Sign In')}
        </View>
        <Text className='login-hint'>{t('Scouts: ask your team leader for an account.')}</Text>
      </View>
    </View>
  )
}
