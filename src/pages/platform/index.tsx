import { useCallback, useEffect, useRef, useState } from 'react'
import { View, Text, Input } from '@tarojs/components'
import Taro from '@tarojs/taro'
import AppHeader from '../../components/AppHeader'
import { useAuth } from '../../auth/AuthContext'
import { translate as t } from '../../i18n'
import { useLanguage } from '../../i18n/LanguageContext'
import { displayUserName, Profile, profileLabel } from '../../types/scouting'
import { createScout, createTeam, deleteScout, resetScoutPassword, setProfileActive, setProfileDisplayName } from '../../supabase/admin'
import { TeamOverview, fetchTeamOverview, fetchTeamMembers, setTeamActive, transferTeamLeader } from '../../supabase/platformAdmin'
import '../admin/index.scss'
import './index.scss'

const toast = (message: string) => Taro.showToast({ title: t(message), icon: 'none' })

export default function PlatformAdmin() {
  useLanguage()
  const { isAdmin, loading, userId } = useAuth()
  const [teams, setTeams] = useState<TeamOverview[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [members, setMembers] = useState<Profile[]>([])
  const [busy, setBusy] = useState(false)
  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [newTeamNumber, setNewTeamNumber] = useState('')
  const [newTeamName, setNewTeamName] = useState('')
  const [newLeaderUsername, setNewLeaderUsername] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draftName, setDraftName] = useState('')
  const [password, setPassword] = useState<{ username: string; value: string; leader?: boolean; teamNumber?: string } | null>(null)
  const loadVersion = useRef(0)
  const selected = teams.find((team) => team.id === selectedId)

  const reload = useCallback(async () => {
    const version = ++loadVersion.current
    const [nextTeams, nextMembers] = await Promise.all([
      fetchTeamOverview(), selectedId ? fetchTeamMembers(selectedId) : Promise.resolve([])
    ])
    if (version !== loadVersion.current) return
    setTeams(nextTeams)
    setMembers(nextMembers)
  }, [selectedId])

  useEffect(() => { if (isAdmin) reload().catch((error) => toast(error.message)) }, [isAdmin, reload])

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    try { await work(); await reload() } catch (error) { toast((error as Error).message) }
    finally { setBusy(false) }
  }

  const selectTeam = (teamId: string) => {
    loadVersion.current += 1
    setSelectedId(teamId)
    setMembers([])
    setEditingId(null)
  }

  const choose = (teamId: string) => {
    if (busy || teamId === selectedId) return
    selectTeam(teamId)
    setPassword(null)
  }

  const addScout = async () => {
    if (!selected || !username.trim()) { toast('Enter a scout username'); return }
    setBusy(true)
    try {
      const result = await createScout({ teamId: selected.id, username: username.trim(),
        displayName: displayName.trim() || username.trim() })
      setPassword({ username: username.trim(), value: result.temporaryPassword })
      setUsername(''); setDisplayName('')
      await reload()
    } catch (error) { toast((error as Error).message) }
    finally { setBusy(false) }
  }

  const addTeam = async () => {
    const teamNumber = newTeamNumber.trim()
    const teamName = newTeamName.trim()
    const leaderUsername = newLeaderUsername.trim().toLowerCase()
    if (!/^[1-9][0-9]{0,5}$/.test(teamNumber) || !teamName || teamName.length > 100
        || !/^[a-z0-9._-]{1,40}$/.test(leaderUsername)) {
      toast('Check team number, team name, and leader username')
      return
    }
    setBusy(true)
    try {
      const result = await createTeam({ teamNumber, teamName, username: leaderUsername })
      setPassword({ username: leaderUsername, value: result.temporaryPassword, leader: true, teamNumber })
      setNewTeamNumber(''); setNewTeamName(''); setNewLeaderUsername('')
      if (result.teamId) selectTeam(result.teamId)
      else await reload()
    } catch (error) { toast((error as Error).message) }
    finally { setBusy(false) }
  }

  const resetPassword = async (member: Profile) => {
    setBusy(true)
    try {
      const result = await resetScoutPassword(member.userId)
      setPassword({ username: member.username, value: result.temporaryPassword })
      await reload()
    } catch (error) { toast((error as Error).message) }
    finally { setBusy(false) }
  }

  const confirm = (title: string, content: string, work: () => Promise<unknown>) => {
    Taro.showModal({ title: t(title), content: t(content),
      confirmText: t('Confirm'), cancelText: t('Cancel'),
      success: (result) => { if (result.confirm) run(work) } })
  }

  if (!loading && !isAdmin) return <View className='admin-page'>
    <AppHeader title={t('Platform Admin Dashboard')} showBack />
    <View className='page-content'><Text className='empty-state'>{t('Platform Admin only')}</Text></View>
  </View>

  return <View className='admin-page platform-page'>
    <AppHeader title={t('Platform Admin Dashboard')} showBack />
    <View className='page-content'>
      {password && <View className='section-card one-time-password'>
        <Text className='section-title'>{t('Temporary password for')} {password.teamNumber && `#${password.teamNumber} `}@{displayUserName(password.username)}</Text>
        <Text className='temporary-password-value'>{password.value}</Text>
        <Text className='admin-hint'>{t(password.leader
          ? 'Share this privately with the leader. No email verification is needed; they should change it at first sign-in.'
          : 'Share this privately with the scout. It is shown only here; ask them to change it in Settings.')}</Text>
        <View className='chip primary' onClick={() => setPassword(null)}>{t('Done — hide password')}</View>
      </View>}
      <View className='section-card platform-create-team'>
        <Text className='section-title'>{t('Create a team')}</Text>
        <Text className='admin-hint'>{t('A temporary leader password will be shown once. No email address is needed.')}</Text>
        <Input className='field-input' type='number' value={newTeamNumber} placeholder={t('FTC Team Number')}
          onInput={(event) => setNewTeamNumber(event.detail.value)}
        />
        <Input className='field-input' value={newTeamName} maxlength={100} placeholder={t('Team Name')}
          onInput={(event) => setNewTeamName(event.detail.value)}
        />
        <Input className='field-input' value={newLeaderUsername} maxlength={40} placeholder={t('Leader Username')}
          onInput={(event) => setNewLeaderUsername(event.detail.value)}
        />
        <View className={`admin-btn ${busy ? 'busy' : ''}`} onClick={busy ? undefined : addTeam}>{t('Create team and leader')}</View>
      </View>
      <View className='section-card'>
        <Text className='section-title'>{t('Registered teams')} ({teams.length})</Text>
        <View className='platform-team-list'>
          {teams.map((team) => <View key={team.id}
            className={`platform-team ${team.id === selectedId ? 'selected' : ''}`}
            onClick={() => choose(team.id)} role='button' aria-disabled={busy}
          >
            <View className='platform-team-head'>
              <Text className='member-name'>#{team.teamNumber} {team.name}</Text>
              <Text className={`platform-status ${team.isActive ? 'active' : ''}`}>
                {t(team.isActive ? 'Active account' : 'Suspended team')}
              </Text>
            </View>
            <Text className='member-meta'>{t('Team Leader')}: {displayUserName(team.leaderDisplayName || team.leaderUsername || '—')}
              {' · '}{team.activeMemberCount}/{team.memberCount} {t('active members')}
              {!team.leaderIsActive ? ` · ${t('Leader inactive')}` : ''}
            </Text>
          </View>)}
        </View>
      </View>
      {selected && <View className='section-card'>
        <View className='section-heading-inline'>
          <Text className='section-title'>#{selected.teamNumber} {selected.name}</Text>
          {selected.id !== teams.find((team) => team.leaderUserId === userId)?.id &&
            <View className={`chip ${busy ? 'busy' : ''}`} onClick={() => confirm(
              selected.isActive ? 'Suspend team' : 'Reactivate team',
              selected.isActive ? 'Members will lose access until the team is reactivated.' : 'Restore access to this team?',
              () => setTeamActive(selected.id, !selected.isActive)
            )}
            >{t(selected.isActive ? 'Suspend team' : 'Reactivate team')}</View>}
        </View>
        {!selected.isActive && <Text className='admin-hint'>{t('Reactivate this team before resetting or creating accounts.')}</Text>}
        <Text className='section-title'>{t('Members')} ({members.length})</Text>
        {members.map((member) => <View className='member-row' key={member.userId}>
          <View className='member-head'>
            <Text className='member-name'>{displayUserName(profileLabel(member))}</Text>
            <Text className={`member-badge ${member.role}`}>
              {t(member.role === 'admin' ? 'Platform Admin' : member.role === 'team_leader' ? 'Team Leader' : 'Scout')}
            </Text>
          </View>
          <Text className='member-meta'>@{displayUserName(member.username)} · {t(member.isActive ? 'Active account' : 'Deactivated account')}
            {member.mustChangePassword ? ` · ${t('Password change required')}` : ''}</Text>
          {editingId === member.userId && <View className='member-editor'>
            <Input className='field-input' value={draftName} maxlength={100}
              onInput={(event) => setDraftName(event.detail.value)}
            />
            <View className='member-actions'>
              <View className='chip primary' onClick={() => {
                if (!draftName.trim()) { toast('Name required'); return }
                run(() => setProfileDisplayName(member.userId, draftName.trim())).then(() => setEditingId(null))
              }}
              >{t('保存 Save')}</View>
              <View className='chip' onClick={() => setEditingId(null)}>{t('Cancel')}</View>
            </View>
          </View>}
          {member.role === 'scout' && <View className='member-actions'>
            <View className='chip' onClick={() => { setEditingId(member.userId); setDraftName(profileLabel(member)) }}>{t('重命名 Rename')}</View>
            <View className='chip' aria-disabled={busy || !selected.isActive}
              onClick={busy || !selected.isActive ? undefined : () => resetPassword(member)}>{t('重置密码 Password')}</View>
            <View className='chip' onClick={() => run(() => setProfileActive(member.userId, !member.isActive))}>
              {t(member.isActive ? '停用 Deactivate' : '启用 Reactivate')}</View>
            <View className='chip danger' onClick={() => confirm('删除账号 Delete account',
              t('deleteAccount', { name: displayUserName(profileLabel(member)) }), () => deleteScout(member.userId))}
            >{t('删除 Delete')}</View>
            {member.isActive && selected.leaderUserId !== userId && <View className='chip primary'
              onClick={() => confirm('Replace team leader', 'Make this Scout the new Team Leader?',
                () => transferTeamLeader(selected.id, member.userId))}
            >{t('Make Team Leader')}</View>}
          </View>}
          {member.role === 'team_leader' && selected.isActive &&
            <View className='member-actions'><View className='chip' aria-disabled={busy}
              onClick={busy ? undefined : () => resetPassword(member)}
            >{t('重置密码 Password')}</View></View>}
          {member.userId === userId && <Text className='member-protection'>{t('Team 19682 leadership is protected.')}</Text>}
        </View>)}
        {selected.isActive && <View className='platform-add'>
          <Text className='section-title'>{t('添加侦查员 Add scout')}</Text>
          <Input className='field-input' value={username} placeholder={t('用户名 Username')}
            onInput={(event) => setUsername(event.detail.value)}
          />
          <Input className='field-input' value={displayName} placeholder={t('显示名 Display name')}
            onInput={(event) => setDisplayName(event.detail.value)}
          />
          <View className={`admin-btn ${busy ? 'busy' : ''}`} onClick={busy ? undefined : addScout}>{t('添加 Add scout')}</View>
        </View>}
      </View>}
    </View>
  </View>
}
