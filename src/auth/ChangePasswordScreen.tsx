import { useState } from 'react'
import { View, Text, Input } from '@tarojs/components'
import { translate as t } from '../i18n'
import { useLanguage } from '../i18n/LanguageContext'
import { completeTemporaryPassword } from '../supabase/admin'
import { useAuth } from './AuthContext'
import './LoginScreen.scss'

export default function ChangePasswordScreen({ onChanged }: { onChanged: () => Promise<void> }) {
  const { language, toggleLanguage } = useLanguage()
  const { signOut } = useAuth()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async () => {
    if (busy) return
    if (!current || next.length < 8 || current === next) {
      setError('Enter your current password and a different new password (8+ characters)')
      return
    }
    setBusy(true)
    setError('')
    try {
      await completeTemporaryPassword(current, next)
      setCurrent('')
      setNext('')
      await onChanged()
    } catch (err) { setError((err as Error)?.message || 'Password change failed') }
    finally { setBusy(false) }
  }
  return <View className='login-page'>
    <View className='login-language-btn' onClick={toggleLanguage} role='button'>
      <Text>{language === 'zh' ? 'EN' : '中文'}</Text>
    </View>
    <View className='login-card'>
      <Text className='login-title'>{t('Set a new password')}</Text>
      <Text className='login-hint'>{t('Replace your temporary password to continue scouting.')}</Text>
      <View className='login-field'>
        <Text className='login-label'>{t('Current temporary password')}</Text>
        <Input className='login-input' password value={current}
          onInput={(e) => setCurrent(e.detail.value)} />
      </View>
      <View className='login-field'>
        <Text className='login-label'>{t('New password (8+ characters)')}</Text>
        <Input className='login-input' password value={next}
          onInput={(e) => setNext(e.detail.value)} onConfirm={submit} />
      </View>
      {!!error && <Text className='login-error'>{t(error)}</Text>}
      <View className={`login-btn ${busy ? 'busy' : ''}`} role='button'
        onClick={busy ? undefined : submit}>{t(busy ? 'Updating password…' : 'Save new password')}</View>
      <View className='login-switch' role='button' onClick={signOut}>{t('Sign out')}</View>
    </View>
  </View>
}
