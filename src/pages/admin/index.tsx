import { useCallback, useEffect, useState } from 'react'
import { View, Text, Input, Picker } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { translate as t } from '../../i18n'
import { useLanguage } from '../../i18n/LanguageContext'
import AppHeader from '../../components/AppHeader'
import { useAuth } from '../../auth/AuthContext'
import { displayUserName, Profile, profileLabel } from '../../types/scouting'
import { CURRENT_SEASON } from '../../data/events'
import { useActiveEvent } from '../../data/ActiveEventContext'
import { createCompetitionEvent, activateCompetitionEvent } from '../../supabase/events'
import { findFtcScoutEvent, importEvent } from '../../data/ftcScout'
import {
  fetchProfiles,
  fetchScoutCounts,
  createScout,
  resetScoutPassword,
  deleteScout,
  setProfileActive,
  setProfileDisplayName
} from '../../supabase/admin'
import './index.scss'

const toast = (title: string, icon: 'success' | 'none' = 'none') =>
  Taro.showToast({ title: t(title), icon })

export default function Admin() {
  useLanguage()
  const { isAdmin, userId, profile, loading } = useAuth()
  const canManageTeam = isAdmin || profile?.role === 'team_leader'
  const { activeEvent, events, offline: eventsOffline, refresh: refreshEvents } = useActiveEvent()
  const [members, setMembers] = useState<Profile[]>([])
  const [counts, setCounts] = useState<Record<string, { matches: number; pits: number }>>({})
  const [busy, setBusy] = useState(false)

  const [newUsername, setNewUsername] = useState('')
  const [newDisplayName, setNewDisplayName] = useState('')
  const [oneTimePassword, setOneTimePassword] = useState<{ username: string; password: string } | null>(null)
  const [eventName, setEventName] = useState('')
  const [eventCode, setEventCode] = useState('')
  const [eventSeason, setEventSeason] = useState(CURRENT_SEASON)
  const [eventBusy, setEventBusy] = useState(false)

  // Taro's H5 showModal has no `editable` support, so anything needing typed
  // input is an inline field revealed under the member instead of a prompt.
  // Declared here with the other hooks: the non-admin guard below returns
  // early, and a useState after it would run a different number of hooks
  // between renders.
  const [editing, setEditing] = useState<{ userId: string; kind: 'rename' } | null>(null)
  const [draft, setDraft] = useState('')

  const reload = useCallback(async () => {
    try {
      const [profiles, entryCounts] = await Promise.all([fetchProfiles(profile?.teamId), fetchScoutCounts()])
      setMembers(profiles)
      setCounts(entryCounts)
    } catch (err) {
      toast((err as Error).message)
    }
  }, [profile?.teamId])

  useEffect(() => {
    if (canManageTeam) reload()
  }, [canManageTeam, reload])

  // Guard the page itself. The database enforces this too — every admin action
  // is re-checked server-side — so this is only about not showing controls that
  // would fail.
  if (!loading && !canManageTeam) {
    return (
      <View className='admin-page'>
        <AppHeader title={t('Team Leader Dashboard')} showBack />
        <View className='page-content'>
          <Text className='empty-state'>{t('Team leaders only')}</Text>
        </View>
      </View>
    )
  }

  const run = async (work: () => Promise<unknown>, okMessage: string) => {
    setBusy(true)
    try {
      await work()
      await reload()
      toast(okMessage, 'success')
    } catch (err) {
      toast((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const addScout = async () => {
    if (!newUsername.trim()) {
      toast('Enter a scout username')
      return
    }
    setBusy(true)
    try {
      const result = await createScout({
        username: newUsername.trim(), displayName: newDisplayName.trim() || newUsername.trim()
      })
      setOneTimePassword({ username: newUsername.trim(), password: result.temporaryPassword })
      setNewUsername('')
      setNewDisplayName('')
      await reload()
      toast('已创建 Scout created ✓', 'success')
    } catch (err) { toast((err as Error).message) }
    finally { setBusy(false) }
  }

  const resetPassword = async (member: Profile) => {
    setBusy(true)
    try {
      const result = await resetScoutPassword(member.userId)
      setOneTimePassword({ username: member.username, password: result.temporaryPassword })
      toast('密码已重置 Password reset ✓', 'success')
    } catch (err) { toast((err as Error).message) }
    finally { setBusy(false) }
  }

  const createEvent = async () => {
    const name = eventName.trim()
    if (!name) {
      toast('赛事名称必填 Event name required')
      return
    }

    const codeInput = eventCode.trim().toUpperCase()
    if (codeInput && !/^[A-Z0-9]{2,24}$/.test(codeInput)) {
      toast('Enter a valid event code.')
      return
    }

    setEventBusy(true)
    try {
      const code = codeInput || (await findFtcScoutEvent(name, eventSeason).catch(() => null))?.code
      await createCompetitionEvent({ name, season: eventSeason, ftcScoutCode: code })
      if (code) await importEvent(code, eventSeason).catch(() => {})
      await refreshEvents()
      setEventName('')
      setEventCode('')
      toast('赛事已创建 Event created', 'success')
    } catch (error) {
      toast((error as Error).message)
    } finally {
      setEventBusy(false)
    }
  }

  const activateEvent = async (eventId: string) => {
    setEventBusy(true)
    try {
      await activateCompetitionEvent(eventId)
      await refreshEvents()
      toast('已启用赛事 Event activated', 'success')
    } catch (error) {
      toast((error as Error).message)
    } finally {
      setEventBusy(false)
    }
  }

  const openEditor = (member: Profile) => {
    setEditing({ userId: member.userId, kind: 'rename' })
    setDraft(profileLabel(member))
  }

  const closeEditor = () => {
    setEditing(null)
    setDraft('')
  }

  const saveEditor = (member: Profile) => {
    const value = draft.trim()
    if (!value) {
      toast(t("名字不能为空 Name required"))
      return
    }
    run(() => setProfileDisplayName(member.userId, value), t("已更新 Renamed ✓")).then(closeEditor)
  }

  const confirmDelete = (member: Profile) => {
    Taro.showModal({
      title: t("删除账号 Delete account"),
      content: t('deleteAccount', { name: displayUserName(profileLabel(member)) }),
      confirmText: t("删除"),
      cancelText: t("取消"),
      confirmColor: '#e05252',
      success: (res) => {
        if (res.confirm) run(() => deleteScout(member.userId), t("已删除 Deleted ✓"))
      }
    })
  }

  return (
    <View className='admin-page'>
      <AppHeader title={t('Team Leader Dashboard')} showBack />

      <View className='page-content'>
        {oneTimePassword && <View className='section-card one-time-password'>
          <Text className='section-title'>{t('Temporary password for')} @{displayUserName(oneTimePassword.username)}</Text>
          <Text className='temporary-password-value'>{oneTimePassword.password}</Text>
          <Text className='admin-hint'>{t('Share this privately with the scout. It is shown only here; ask them to change it in Settings.')}</Text>
          <View className='chip primary' onClick={() => setOneTimePassword(null)}>{t('Done — hide password')}</View>
        </View>}
        <View className='section-card event-management'>
          <View className='section-heading-inline'>
            <Text className='section-title'>{t('赛事管理 Event Management')}</Text>
            <Text className='active-event-chip'>{t('当前 Active')}: {activeEvent.name}</Text>
          </View>

          <View className='event-form-grid'>
            <View className='field-row'>
              <Text className='field-label'>{t('赛事名称 Event name')}</Text>
              <Input
                className='field-input'
                value={eventName}
                placeholder={t('例如：杭州资格赛 2 Hangzhou Qualifier 2')}
                onInput={(event) => setEventName(event.detail.value)}
              />
            </View>
            <View className='field-row'>
              <Text className='field-label'>{t('FTCScout event code (optional)')}</Text>
              <Input className='field-input' value={eventCode} maxlength={24}
                onInput={(event) => setEventCode(event.detail.value)}
              />
            </View>
            <View className='field-row'>
              <Text className='field-label'>{t('赛季 Season')}</Text>
              <Picker
                textProps={{ okText: t('Confirm'), cancelText: t('Cancel') }}
                mode='selector'
                range={[String(CURRENT_SEASON), '2025']}
                value={eventSeason === CURRENT_SEASON ? 0 : 1}
                onChange={(event) => setEventSeason(Number(event.detail.value) === 0 ? CURRENT_SEASON : 2025)}
              >
                <View className='field-input picker-field'>{eventSeason}</View>
              </Picker>
            </View>
          </View>
          <View className={`admin-btn ${eventBusy ? 'busy' : ''}`} onClick={eventBusy ? undefined : createEvent}>
            {eventBusy ? t('处理中 Working…') : t('创建赛事 Create event')}
          </View>
          {eventsOffline && <Text className='admin-error'>{t('离线时无法管理赛事 Event management requires a connection.')}</Text>}

          <View className='event-list'>
            {events.map((event) => (
              <View className={`event-row ${event.isActive ? 'active' : ''}`} key={event.id}>
                <View className='event-row-copy'>
                  <Text className='event-row-name'>{event.name}</Text>
                  <Text className='event-row-meta'>{event.season} / {event.ftcScoutCode ?? event.code}</Text>
                </View>
                {event.isActive ? (
                  <Text className='active-event-chip'>{t('当前 Active')}</Text>
                ) : (
                  <View className={`chip primary ${eventBusy ? 'busy' : ''}`} onClick={eventBusy ? undefined : () => activateEvent(event.id)}>
                    {t('启用 Activate')}
                  </View>
                )}
              </View>
            ))}
          </View>
        </View>

        <View className='section-card'>
          <Text className='section-title'>{t("添加侦查员 Add scout")}</Text>
          <View className='field-row'>
            <Text className='field-label'>{t("用户名 Username")}</Text>
            <Input
              className='field-input'
              value={newUsername}
              placeholder={t("e.g. alice")}
              // @ts-expect-error h5-only DOM attribute
              autoComplete='off'
              onInput={(e) => setNewUsername(e.detail.value)}
            />
          </View>
          <View className='field-row'>
            <Text className='field-label'>{t("显示名 Display name")}</Text>
            <Input
              className='field-input'
              value={newDisplayName}
              placeholder={t("e.g. Alice Wang")}
              // @ts-expect-error h5-only DOM attribute
              autoComplete='off'
              onInput={(e) => setNewDisplayName(e.detail.value)}
            />
          </View>
          <View className={`admin-btn ${busy ? 'busy' : ''}`} onClick={busy ? undefined : addScout}>{t("添加 Add scout")}</View>
          <Text className='admin-hint'>{t('A secure starter password is generated and shown once after creation.')}</Text>
        </View>

        <View className='section-card'>
          <Text className='section-title'>{t("队员 Members (")}{members.length})</Text>

          {members.map((member) => (
            <View className='member-row' key={member.userId}>
              <View className='member-head'>
                <Text className='member-name'>
                  {displayUserName(profileLabel(member))}
                  {member.userId === userId ? t("（你 you）") : ''}
                </Text>
                <Text className={`member-badge ${member.role}`}>
                  {member.role === 'admin' ? t("管理员 Admin") : member.role === 'team_leader' ? t('Team Leader') : t("侦查员 Scout")}
                </Text>
              </View>
              <Text className='member-meta'>
                @{displayUserName(member.username)} · {member.isActive ? t('Active account') : t('Deactivated account')}
                {member.mustChangePassword ? ` · ${t('Password change required')}` : ''}
                {' · '}{counts[member.userId]?.matches ?? 0}{t('场 matches')}
                {' · '}{counts[member.userId]?.pits ?? 0}{t('pit reports')}
              </Text>

              {editing?.userId === member.userId && (
                <View className='member-editor'>
                  <Input
                    className='field-input'
                    value={draft}
                    placeholder={
                      t("新的显示名 New display name")
                    }
                    // @ts-expect-error h5-only DOM attribute
                    autoComplete='off'
                    onInput={(e) => setDraft(e.detail.value)}
                    onConfirm={() => saveEditor(member)}
                  />
                  <View className='member-actions'>
                    <View className='chip primary' onClick={() => saveEditor(member)}>{t("保存 Save")}</View>
                    <View className='chip' onClick={closeEditor}>{t("取消 Cancel")}</View>
                  </View>
                </View>
              )}

              {member.userId === userId ? (
                <Text className='member-protection'>{isAdmin
                  ? t('永久所有者账号：不可降级、停用或删除 Permanent owner — cannot be demoted, deactivated, or deleted.')
                  : t('Your leader account is managed separately from Scout accounts.')}</Text>
              ) : member.role !== 'scout' ? (
                <Text className='member-protection'>{t('旧管理员账号已锁定；请按迁移说明人工审核 Legacy admin locked — review using the migration guide.')}</Text>
              ) : (
                <View className='member-actions'>
                  <View className='chip' onClick={() => openEditor(member)}>{t("重命名 Rename")}</View>
                  <View className='chip' aria-disabled={busy} onClick={busy ? undefined : () => resetPassword(member)}>{t("重置密码 Password")}</View>
                  <View
                    className='chip'
                    onClick={() =>
                      run(
                        () => setProfileActive(member.userId, !member.isActive),
                        member.isActive ? t("已停用 Deactivated ✓") : t("已启用 Reactivated ✓")
                      )
                    }
                  >
                    {member.isActive ? t("停用 Deactivate") : t("启用 Reactivate")}
                  </View>
                  <View className='chip danger' onClick={() => confirmDelete(member)}>{t("删除 Delete")}</View>
                </View>
              )}
            </View>
          ))}
        </View>
      </View>
    </View>
  )
}
