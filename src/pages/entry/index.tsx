import { useEffect, useState } from 'react'
import { View, Text, Button } from '@tarojs/components'
import Taro, { useLoad } from '@tarojs/taro'
import { translate as t, dateTime } from '../../i18n'
import { useLanguage } from '../../i18n/LanguageContext'
import AppHeader from '../../components/AppHeader'
import ConfirmDialog from '../../components/ConfirmDialog'
import { displayUserName, isPracticeMatchId, matchDisplayLabel, MatchScoutEntry, normalizeMatchId } from '../../types/scouting'
import { subscribeScoutEntry } from '../../supabase/scouting'
import { useAuth } from '../../auth/AuthContext'
import { useScoutNames } from '../../data/useScoutNames'
import { findEvent, eventLabel, entryEventCode, CURRENT_SEASON } from '../../data/events'
import { moveScoutMatch, usePracticeMatches } from '../../data/usePracticeMatches'
import { gameForEntry } from '../../games'
import './index.scss'

function DetailRow({ label, value }: { label: string, value: string }) {
  return (
    <View className='detail-row'>
      <Text className='detail-label'>{label}</Text>
      <Text className='detail-value'>{value}</Text>
    </View>
  )
}

export default function EntryDetail() {
  useLanguage()
  const { userId } = useAuth()
  const [eventCode, setEventCode] = useState('')
  const [matchId, setMatchId] = useState('')
  const [teamNumber, setTeamNumber] = useState('')
  const [observationKey, setObservationKey] = useState('')
  const [entry, setEntry] = useState<MatchScoutEntry | null>(null)
  const [loaded, setLoaded] = useState(false)
  const names = useScoutNames(userId)
  const [confirmPractice, setConfirmPractice] = useState<boolean | null>(null)
  const [savingPractice, setSavingPractice] = useState(false)
  const practiceEventCode = entry ? entryEventCode(entry) : eventCode
  const { ids: practiceMatches, status: practiceStatus } = usePracticeMatches(userId, practiceEventCode)

  useLoad((options) => {
    if (options?.eventCode) setEventCode(decodeURIComponent(options.eventCode))
    if (options?.matchId) setMatchId(decodeURIComponent(options.matchId))
    if (options?.teamNumber) setTeamNumber(decodeURIComponent(options.teamNumber))
    if (options?.observationKey) setObservationKey(decodeURIComponent(options.observationKey))
  })

  // Live-subscribed so this view reflects an edit immediately (this device
  // or any other scout's) rather than showing stale data.
  useEffect(() => {
    if (!eventCode || !matchId || !teamNumber) return
    const unsubscribe = subscribeScoutEntry(userId, eventCode, matchId, teamNumber, (loadedEntry) => {
      setEntry(loadedEntry)
      setLoaded(true)
    }, undefined, observationKey)
    return unsubscribe
  }, [userId, eventCode, matchId, teamNumber, observationKey])

  const goEdit = () => {
    if (!entry) return
    // A locally queued correction is shown under its new numbers, but the
    // server row still has the original identity until synchronization wins.
    const target = entry.editTarget ?? {
      eventCode: entryEventCode(entry), matchId: entry.matchId, teamNumber: entry.teamNumber,
      observationKey: entry.observationKey || entry.scoutedBy || 'legacy'
    }
    Taro.navigateTo({
      url: `/pages/scout/index?mode=edit&eventCode=${encodeURIComponent(target.eventCode)}&matchId=${encodeURIComponent(target.matchId)}&teamNumber=${encodeURIComponent(target.teamNumber)}&observationKey=${encodeURIComponent(target.observationKey)}`
    })
  }

  if (!entry) {
    return (
      <View className='entry-detail-page'>
        <AppHeader title={t("Match Detail")} showBack />
        <View className='page-content'>
          <Text className='empty-state'>{loaded ? t("Entry not found.") : t("Loading…")}</Text>
        </View>
      </View>
    )
  }

  const event = findEvent(entryEventCode(entry))
  // Only the current game's form exists, so past seasons' entries are view-only.
  const editable = event.season === CURRENT_SEASON && entry.scoutedBy === userId
  const game = gameForEntry(entry)
  const legacyPractice = practiceMatches.has(normalizeMatchId(entry.matchId))
  const isPractice = isPracticeMatchId(entry.matchId) || legacyPractice
  const practiceAction = isPractice ? t('Include in rankings') : t('Mark as practice')
  const changePractice = async () => {
    if (confirmPractice === null || savingPractice || practiceStatus !== 'ready') return
    setConfirmPractice(null)
    setSavingPractice(true)
    try {
      const destination = await moveScoutMatch(practiceEventCode, entry.matchId)
      await Taro.redirectTo({
        url: '/pages/entry/index?' + [
          ['eventCode', practiceEventCode], ['matchId', destination], ['teamNumber', entry.teamNumber],
          ['observationKey', entry.observationKey ?? entry.scoutedBy ?? 'legacy']
        ].map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&')
      })
    } catch (error) {
      if ((error as { code?: string })?.code === '23505') {
        void Taro.showToast({ title: t('The destination match already has scouting records.'), icon: 'none' })
        return
      }
      void Taro.showToast({ title: t('Could not update match status.'), icon: 'none' })
    } finally {
      setSavingPractice(false)
    }
  }

  return (
    <View className='entry-detail-page'>
      <AppHeader title={t("Match Detail")} showBack />

      <View className='page-content'>
        <View className='header-card'>
          <View className='detail-header-row'>
            <Text className='detail-title'>{matchDisplayLabel(entry.matchId, practiceMatches)} · {t('teamNumber', { number: entry.teamNumber })}</Text>
            {editable && <View className='edit-btn' onClick={goEdit}>{t("Edit")}</View>}
          </View>
          <Text className={`entry-alliance ${entry.alliance}`}>{t(entry.alliance === 'red' ? 'Red' : 'Blue')}</Text>

          <DetailRow label={t("赛事 Event")} value={`${eventLabel(event)} · ${game.name}`} />
          <DetailRow
            label={t("侦查员 Scout")}
            value={displayUserName((entry.scoutedBy && names[entry.scoutedBy]) || entry.scoutName || '—')}
          />
          {!!entry.lastEditedBy && entry.lastEditedBy !== entry.scoutedBy && (
            <DetailRow
              label={t("最后编辑 Edited by")}
              value={displayUserName(names[entry.lastEditedBy] || '—')}
            />
          )}
          <DetailRow label={t("更新时间 Updated")} value={dateTime(entry.updatedAt)} />
          {!event.results && (
            <View className='practice-controls'>
              {isPractice && <Text className='practice-status'>{t('Practice match · Excluded from rankings')}</Text>}
              {practiceStatus === 'error' && <Text className='practice-status'>{t('Could not load match status.')}</Text>}
              {userId && !legacyPractice && /^[QP]\d+$/.test(normalizeMatchId(entry.matchId)) && !entry.pendingSyncOperation && (
                <Button className='edit-btn practice-btn' size='mini' onClick={() => setConfirmPractice(!isPractice)}
                  disabled={savingPractice || practiceStatus !== 'ready'} loading={savingPractice}>
                  {practiceAction}
                </Button>
              )}
            </View>
          )}
        </View>

        {game.detailSections(entry).map((section) => (
          <View className='section-card' key={t(section.title)}>
            <Text className='section-title'>{t(section.title)}</Text>
            {section.rows.map((row) => (
              <DetailRow key={row.label} label={t(row.label)} value={row.value} />
            ))}
          </View>
        ))}

        <View className='section-card'>
          <Text className='section-title'>{t("总体备注 Overall notes")}</Text>
          <Text className='detail-notes-block'>{entry.overallNotes || '—'}</Text>
        </View>
      </View>
      {confirmPractice !== null && (
        <ConfirmDialog
          title={confirmPractice ? t('Mark as practice') : t('Include in rankings')}
          description={confirmPractice
            ? t('Exclude all scouting records for this match from the event rankings?')
            : t('Include all scouting records for this match in the event rankings?')}
          cancelText={t('Cancel')}
          confirmText={t('Confirm')}
          onCancel={() => setConfirmPractice(null)}
          onConfirm={() => {
            if (practiceStatus === 'ready') void changePractice()
            else setConfirmPractice(null)
          }}
        />
      )}
    </View>
  )
}
