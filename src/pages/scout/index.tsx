import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, View, Text, Input, Textarea } from '@tarojs/components'
import Taro, { useLoad } from '@tarojs/taro'
import { translate as t } from '../../i18n'
import { useLanguage } from '../../i18n/LanguageContext'
import AppHeader from '../../components/AppHeader'
import ConfirmDialog from '../../components/ConfirmDialog'
import SyncStatus, { SyncState } from '../../components/SyncStatus'
import {
  Alliance,
  AutoData,
  TeleopData,
  EndgameData,
  BiobuzzEntry,
  ObservationIdentity,
  emptyAuto,
  emptyTeleop,
  emptyEndgame,
  scoutEntryStorageKey,
  scoutBackupKey,
  displayUserName,
  isPracticeMatchId,
  normalizeMatchId,
  profileLabel,
  NOTE_OPTIONS,
  NOTE_OTHER,
  noteTagId,
  noteTagLabel,
  foulCategoryFor
} from '../../types/scouting'
import { submitScoutEntry, fetchScoutEntry, flushOutbox, pendingCount, type SubmitOutcome } from '../../supabase/scouting'
import {
  classifySyncFailure,
  reportDevelopmentError,
  storageFailure,
  type SyncFailure
} from '../../supabase/timeout'
import { useAuth } from '../../auth/AuthContext'
import { CURRENT_SEASON, findEvent, entryEventCode } from '../../data/events'
import { useActiveEvent } from '../../data/ActiveEventContext'
import './index.scss'

// Tap-to-count, so a scout can keep their eyes on the robot instead of typing.
function CounterField({ label, value, onChange }: {
  label: string
  value: number
  onChange: (n: number) => void
}) {
  useLanguage()
  return (
    <View className='field-row'>
      <Text className='field-label'>{t(label)}</Text>
      <View className='counter-line'>
        <View
          className={`counter-btn ${value === 0 ? 'disabled' : ''}`}
          onClick={() => onChange(Math.max(0, value - 1))}
        >
          −1
        </View>
        <Text className='counter-value'>{value}</Text>
        {[1, 2, 4].map((step) => (
          <View key={step} className='counter-btn' onClick={() => onChange(value + step)}>+{step}</View>
        ))}
      </View>
    </View>
  )
}

function YesNoField({ label, value, onChange }: { label: string, value: boolean, onChange: (v: boolean) => void }) {
  useLanguage()
  return (
    <View className='field-row'>
      <Text className='field-label'>{t(label)}</Text>
      <View className='pill-row'>
        <View className={`pill ${value ? 'active' : ''}`} onClick={() => onChange(true)}>
          {t('是 Yes')}
        </View>
        <View className={`pill ${!value ? 'active' : ''}`} onClick={() => onChange(false)}>
          {t('否 No')}
        </View>
      </View>
    </View>
  )
}

function TextField({ label, value, onChange }: { label: string, value: string, onChange: (s: string) => void }) {
  useLanguage()
  return (
    <View className='field-row'>
      <Text className='field-label'>{t(label)}</Text>
      <Input
        className='field-input'
        type='number'
        value={value}
        aria-label={label}
        // @ts-expect-error h5-only DOM attribute, prevents browser autofill from injecting saved values
        autoComplete='off'
        onInput={(e) => onChange(e.detail.value)}
      />
    </View>
  )
}

function draftKey(userId: string, entry: BiobuzzEntry) {
  const target = entry.editTarget ?? entry
  return scoutBackupKey(userId, target.eventCode ?? entryEventCode(entry), target.matchId, target.teamNumber, target.observationKey)
}

// Multi-select notes for Auto/Teleop: tap any number of presets; "其他 Other"
// reveals a free-text input for a custom note.
function NoteMultiField({ tags, text, onChange }: { tags: string[], text: string, onChange: (patch: { noteTags?: string[], noteText?: string }) => void }) {
  useLanguage()
  const toggle = (opt: string) => {
    const next = tags.includes(opt) ? tags.filter((tag) => tag !== opt) : [...tags, opt]
    onChange({ noteTags: next })
  }
  const isOther = tags.includes(NOTE_OTHER)
  return (
    <View className='field-row'>
      <Text className='field-label'>{t('备注 Notes')}</Text>
      <View className='chip-row'>
        {NOTE_OPTIONS.map((opt) => (
          <View
            key={opt}
            className={`chip ${tags.includes(opt) ? 'active' : ''}`}
            onClick={() => toggle(opt)}
          >
            {t(opt)}
          </View>
        ))}
      </View>
      {isOther && (
        <Input
          className='field-input note-other-input'
          value={text}
          placeholder={t('请输入 Describe…')}
          // @ts-expect-error h5-only DOM attribute, prevents browser autofill from injecting saved values
          autoComplete='off'
          onInput={(e) => onChange({ noteText: e.detail.value })}
        />
      )}
    </View>
  )
}

export default function Index() {
  useLanguage()
  const submitLock = useRef(false)
  const confirmationResolver = useRef<((confirmed: boolean) => void) | null>(null)
  const explicitEvent = useRef(false)
  const eventLocked = useRef(false)
  const [submitting, setSubmitting] = useState(false)
  const [confirmationOpen, setConfirmationOpen] = useState(false)
  const { userId, profile } = useAuth()
  const { activeEvent, offline: activeEventOffline } = useActiveEvent()
  const scoutName = profile ? profileLabel(profile) : ''

  const [eventCode, setEventCode] = useState(activeEvent.code)
  const [matchId, setMatchId] = useState('')
  const [teamNumber, setTeamNumber] = useState('')
  const [editMode, setEditMode] = useState(false)
  const [editTarget, setEditTarget] = useState<ObservationIdentity | null>(null)
  const savedEditTarget = useRef<ObservationIdentity | null>(null)
  const [alliance, setAlliance] = useState<Alliance>('red')

  const [auto, setAuto] = useState<AutoData>(emptyAuto())
  const [teleop, setTeleop] = useState<TeleopData>(emptyTeleop())
  const [endgame, setEndgame] = useState<EndgameData>(emptyEndgame())
  const [overallNotes, setOverallNotes] = useState('')
  const [syncState, setSyncState] = useState<SyncState | null>(null)
  const [syncFailure, setSyncFailure] = useState<SyncFailure | undefined>()

  const hasObservation = !!overallNotes ||
    auto.leave || auto.cellBalls > 0 || auto.park || auto.noteTags.length > 0 || !!auto.noteText ||
    teleop.cellPollen > 0 || teleop.cellNectar > 0 || teleop.noteTags.length > 0 || !!teleop.noteText ||
    endgame.flowerPollen > 0 || endgame.flowerNectar > 0
  const formStarted = !!matchId || !!teamNumber || hasObservation

  useEffect(() => {
    if (formStarted) eventLocked.current = true
    if (!explicitEvent.current && !eventLocked.current) setEventCode(activeEvent.code)
  }, [activeEvent.code, formStarted])

  useLoad((options) => {
    // Deep-linked from a "My Scouting Data" entry's Edit button. This form
    // only knows the current game, so an older season's event is ignored
    // rather than overwritten with BIOBUZZ-shaped data.
    if (options?.eventCode) {
      const code = decodeURIComponent(options.eventCode)
      if (findEvent(code).code === code && findEvent(code).season === CURRENT_SEASON) {
        explicitEvent.current = true
        setEventCode(code)
      }
    }
    if (options?.matchId) {
      const requestedMatchId = decodeURIComponent(options.matchId)
      setMatchId(options.mode === 'edit' ? requestedMatchId : requestedMatchId.replace(/^P(?=\d+$)/i, 'Q'))
    }
    if (options?.teamNumber) setTeamNumber(decodeURIComponent(options.teamNumber))
    if (options?.mode === 'edit') {
      setEditMode(true)
      if (options.eventCode && options.matchId && options.teamNumber && options.observationKey) {
        setEditTarget({
          eventCode: decodeURIComponent(options.eventCode),
          matchId: decodeURIComponent(options.matchId),
          teamNumber: decodeURIComponent(options.teamNumber),
          observationKey: decodeURIComponent(options.observationKey)
        })
      }
    }
  })

  // The author of a loaded entry, preserved so editing someone else's work
  // doesn't reassign it to the editor.
  const [scoutedBy, setScoutedBy] = useState<string | null>(null)
  const [originalScoutName, setOriginalScoutName] = useState<string | null>(null)
  const [loadedIdentity, setLoadedIdentity] = useState('')
  const [loadError, setLoadError] = useState('')
  const targetObservationKey = editMode ? (editTarget?.observationKey ?? '') : (userId ?? '')
  const loadEventCode = editMode ? (editTarget?.eventCode ?? '') : eventCode
  const canonicalMatchId = normalizeMatchId(matchId)
  const matchPrefix = editTarget && isPracticeMatchId(editTarget.matchId) ? 'P' : 'Q'
  const matchNumber = matchId.replace(/^[QP]/i, '')
  const loadMatchId = editMode ? (editTarget?.matchId ?? '') : canonicalMatchId
  const loadTeamNumber = editMode ? (editTarget?.teamNumber ?? '') : teamNumber
  const identity = `${userId}:${loadEventCode}:${loadMatchId}:${loadTeamNumber}:${editMode ? 'edit' : 'new'}:${targetObservationKey}`

  const requestSubmitConfirmation = useCallback(() => new Promise<boolean>((resolve) => {
    confirmationResolver.current = resolve
    setConfirmationOpen(true)
  }), [])

  const settleSubmitConfirmation = useCallback((confirmed: boolean) => {
    const resolve = confirmationResolver.current
    if (!resolve) return
    confirmationResolver.current = null
    setConfirmationOpen(false)
    resolve(confirmed)
  }, [])

  useEffect(() => () => {
    confirmationResolver.current?.(false)
    confirmationResolver.current = null
  }, [])

  // Edit mode loads only the selected observation key. New mode resumes only
  // a matching draft; it never silently turns an old submitted row into the
  // current form's edit target.
  useEffect(() => {
    setLoadedIdentity('')
    setLoadError('')
    if (!userId) return
    if (editMode && !editTarget) {
      setLoadError('Could not identify the observation to edit. Reopen it from Match Details.')
      return
    }
    if (!loadMatchId || !loadTeamNumber || !loadEventCode) return

    const applyLoaded = (saved: Partial<BiobuzzEntry>) => {
      if (editMode && saved.matchId && saved.teamNumber) {
        setMatchId(saved.matchId)
        setTeamNumber(saved.teamNumber)
        if (saved.editTarget && (!editTarget ||
          saved.editTarget.eventCode !== editTarget.eventCode ||
          saved.editTarget.matchId !== editTarget.matchId ||
          saved.editTarget.teamNumber !== editTarget.teamNumber ||
          saved.editTarget.observationKey !== editTarget.observationKey)) {
          setEditTarget(saved.editTarget)
        }
      }
      setAlliance(saved.alliance ?? 'red')
      setScoutedBy(saved.scoutedBy ?? null)
      setOriginalScoutName(saved.scoutName ?? null)
      setAuto({ ...emptyAuto(), ...saved.auto, noteTags: (saved.auto?.noteTags ?? []).map(noteTagLabel) })
      setTeleop({
        ...emptyTeleop(),
        ...saved.teleop,
        foulCategory: foulCategoryFor(saved.teleop ?? {}),
        noteTags: (saved.teleop?.noteTags ?? []).map(noteTagLabel)
      })
      setEndgame({ ...emptyEndgame(), ...saved.endgame })
      setOverallNotes(saved.overallNotes ?? '')
    }

    let cancelled = false
    const finishLoading = (saved: Partial<BiobuzzEntry> | null) => {
      if (cancelled) return
      if (!saved) {
        if (editMode) setLoadError('This observation no longer exists. Reload it before saving.')
        else applyLoaded({ alliance: 'red' })
      } else {
        applyLoaded(saved)
      }
      setLoadedIdentity(identity)
    }

    if (editMode) {
      const timer = setTimeout(() => {
        fetchScoutEntry(userId, loadEventCode, loadMatchId, loadTeamNumber, targetObservationKey)
          .then((entry) => finishLoading(entry as BiobuzzEntry | null))
          .catch(() => finishLoading(null))
      }, 450)
      return () => {
        cancelled = true
        clearTimeout(timer)
      }
    }

    const backup = (
      Taro.getStorageSync(scoutBackupKey(userId, loadEventCode, loadMatchId, loadTeamNumber, targetObservationKey)) ||
      Taro.getStorageSync(scoutBackupKey(userId, loadEventCode, loadMatchId, loadTeamNumber))
    ) as BiobuzzEntry | undefined
    const isMatchingDraft = (draft?: BiobuzzEntry) => draft && !draft.editTarget &&
      entryEventCode(draft) === loadEventCode && normalizeMatchId(draft.matchId) === loadMatchId && draft.teamNumber === loadTeamNumber &&
      (draft.observationKey ?? draft.scoutedBy ?? userId) === targetObservationKey
    const legacyDraft = isMatchingDraft(backup) ? backup : Taro.getStorageInfoSync().keys
      .filter((key) => key.startsWith(`backup:${userId}:${loadEventCode}:`))
      .map((key) => Taro.getStorageSync(key) as BiobuzzEntry)
      .filter(isMatchingDraft)
      .sort((a, b) => b.updatedAt - a.updatedAt)[0]
    finishLoading(legacyDraft ?? null)
  }, [loadEventCode, loadMatchId, loadTeamNumber, userId, editMode, editTarget, identity, targetObservationKey])

  const currentEntry = (): BiobuzzEntry => {
    const target = savedEditTarget.current ?? editTarget
    return {
      observationKey: targetObservationKey || undefined,
      eventCode,
      matchId: target?.teamNumber === teamNumber && normalizeMatchId(target.matchId) === canonicalMatchId ? target.matchId : canonicalMatchId,
      teamNumber,
      alliance,
      // Keep the author identity stable while recording the signed-in editor.
      scoutName: editMode ? originalScoutName ?? scoutName : scoutName,
      scoutedBy: editMode ? scoutedBy : userId,
      lastEditedBy: editMode ? userId : null,
      editTarget: target ?? undefined,
      auto: { ...auto, noteTags: auto.noteTags.map(noteTagId) },
      teleop: { ...teleop, noteTags: teleop.noteTags.map(noteTagId) },
      endgame,
      overallNotes,
      updatedAt: Date.now()
    }
  }

  // Auto-save a backup on every change so nothing is lost if the app closes
  // mid-match (offline-first). Backups are never shown or uploaded — only a
  // submitted entry appears in "My Scouting Data".
  useEffect(() => {
    if (!matchId || !teamNumber || !userId || loadedIdentity !== identity) return
    try {
      const entry = currentEntry()
      Taro.setStorageSync(draftKey(userId, entry), entry)
      setSyncFailure(undefined)
      setSyncState(null)
    } catch (error) {
      reportDevelopmentError('match-scout:draft-save', error)
      setSyncFailure(storageFailure(error, 'Could not save the draft on this device'))
      setSyncState('error')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventCode, matchId, teamNumber, loadEventCode, loadMatchId, loadTeamNumber, userId, targetObservationKey, alliance, scoutName, auto, teleop, endgame, overallNotes, loadedIdentity, identity])

  const handleSubmit = async () => {
    if (submitLock.current) return
    if (loadedIdentity !== identity) {
      Taro.showToast({ title: t("Loading this match…"), icon: 'none' })
      return
    }
    if (loadError) {
      Taro.showToast({ title: t(loadError), icon: 'none' })
      return
    }
    if (!matchNumber || !teamNumber) {
      Taro.showToast({ title: t("请先填写场次和队号 Enter Match ID and Team #"), icon: 'none' })
      return
    }
    if (!userId) {
      Taro.showToast({ title: t("请先登录 Sign in to submit"), icon: 'none' })
      return
    }
    submitLock.current = true
    try {
      const confirmed = await requestSubmitConfirmation()
      if (!confirmed) return
      setSubmitting(true)

      let entry: BiobuzzEntry
      try {
        entry = currentEntry()
        // Preserve the working copy before any network request. New rows also
        // get a submitted cache entry so a disconnected scout still sees it.
        const observationKey = entry.observationKey ?? userId
        Taro.setStorageSync(draftKey(userId, entry), entry)
        if (!editMode) {
          Taro.setStorageSync(scoutEntryStorageKey(userId, eventCode, entry.matchId, teamNumber, observationKey), entry)
        }
        setSyncFailure(undefined)
        setSyncState(null)
      } catch (error) {
        reportDevelopmentError('match-scout:local-save', error)
        setSyncFailure(storageFailure(error, 'Could not save the submitted copy on this device'))
        setSyncState('error')
        Taro.showToast({
          title: t('无法在本机保存；表单仍保留 Could not save locally — form remains open'),
          icon: 'none'
        })
        return
      }

      let outcome: SubmitOutcome
      try {
        outcome = await submitScoutEntry(entry, editMode ? 'update' : 'upsert')
      } catch (error) {
        // submitScoutEntry normally returns a classified outcome. This catch
        // protects against unexpected synchronous/client-storage exceptions;
        // the submitted snapshot above remains available for another attempt.
        reportDevelopmentError('match-scout:submit', error)
        setSyncFailure(classifySyncFailure(error))
        setSyncState('error')
        Taro.showToast({
          title: t('提交中断；本机副本已保留 Submission interrupted — local copy retained'),
          icon: 'none'
        })
        return
      }
      setSyncFailure(outcome.failure)
      if (outcome.editTargetMissing) {
        setSyncState('error')
        Taro.showToast({ title: t('This observation no longer exists. Reload it before saving.'), icon: 'none' })
        return
      }
      if (outcome.editConflict) {
        setSyncState('error')
        Taro.showToast({ title: t('You already have an observation for that match and team.'), icon: 'none' })
        return
      }
      const observationKey = entry.observationKey ?? userId
      const previousTarget = entry.editTarget
      const moved = previousTarget && (previousTarget.matchId !== entry.matchId || previousTarget.teamNumber !== teamNumber)
      if (outcome.status === 'synced' && moved) {
        savedEditTarget.current = { eventCode, matchId: entry.matchId, teamNumber, observationKey }
      }
      try {
        const submittedKey = scoutEntryStorageKey(userId, eventCode, entry.matchId, teamNumber, observationKey)
        const submittedCopy = { ...entry }
        if (outcome.status === 'synced') {
          delete submittedCopy.editTarget
        } else {
          submittedCopy.pendingSyncOperation = editMode ? 'update' : 'upsert'
        }
        Taro.setStorageSync(submittedKey, submittedCopy)
        if (moved) {
          if (outcome.status === 'synced') {
            Taro.setStorageSync(draftKey(userId, submittedCopy), submittedCopy)
            Taro.removeStorageSync(draftKey(userId, entry))
          }
          for (const oldKey of [
            scoutEntryStorageKey(userId, previousTarget.eventCode, previousTarget.matchId, previousTarget.teamNumber, observationKey),
            scoutEntryStorageKey(userId, previousTarget.eventCode, previousTarget.matchId, previousTarget.teamNumber)
          ]) {
            if (oldKey === submittedKey) continue
            const oldCopy = Taro.getStorageSync(oldKey) as BiobuzzEntry | undefined
            if (oldCopy && (oldCopy.observationKey ?? oldCopy.scoutedBy ?? 'legacy') === observationKey) {
              Taro.removeStorageSync(oldKey)
            }
          }
        }
      } catch (error) {
        reportDevelopmentError('match-scout:submitted-cache', error)
      }
      if (outcome.status === 'error') {
        setSyncState('error')
        Taro.showToast({ title: outcome.failure?.kind === 'permission'
          ? t('You are not authorized to edit this scouting observation.')
          : t('未能同步；数据仍在本机 Sync failed — data remains local'), icon: 'none' })
        return
      }

      setSyncState(outcome.status === 'synced' ? 'synced' : 'queued')

      Taro.showToast({
        title:
          outcome.status === 'synced'
            ? t("已提交 Submitted ✓")
            : t("已保存，联网后自动上传 Saved — uploads when back online"),
        icon: outcome.status === 'synced' ? 'success' : 'none'
      })
    } finally {
      submitLock.current = false
      setSubmitting(false)
    }
  }

  const retrySync = async () => {
    setSyncState('queued')
    try {
      const result = await flushOutbox()
      setSyncFailure(result.failure)
      setSyncState(result.pending === 0 ? 'synced' : result.failure?.kind === 'network' ? 'queued' : 'error')
    } catch (error) {
      reportDevelopmentError('match-scout:retry', error)
      setSyncFailure(classifySyncFailure(error))
      setSyncState('error')
    }
  }

  const patchAuto = (patch: Partial<AutoData>) => setAuto((prev) => ({ ...prev, ...patch }))
  const patchTeleop = (patch: Partial<TeleopData>) => setTeleop((prev) => ({ ...prev, ...patch }))
  const patchEndgame = (patch: Partial<EndgameData>) => setEndgame((prev) => ({ ...prev, ...patch }))

  const submitDisabled = submitting || confirmationOpen || !matchNumber || !teamNumber || loadedIdentity !== identity || !!loadError
  const nextDisabled = submitting || confirmationOpen || (!!matchId && hasObservation && (!teamNumber || loadedIdentity !== identity || syncFailure?.kind === 'storage'))
  const advanceMatch = () => {
    if (nextDisabled) return
    const number = Number(canonicalMatchId.slice(1))
    if (matchId) {
      setTeamNumber('')
      setAlliance('red')
      setScoutedBy(null)
      setOriginalScoutName(null)
      setAuto(emptyAuto())
      setTeleop(emptyTeleop())
      setEndgame(emptyEndgame())
      setOverallNotes('')
      setSyncState(null)
      setSyncFailure(undefined)
    }
    setMatchId(`${matchPrefix}${matchNumber && Number.isSafeInteger(number) ? number + 1 : 1}`)
    void Taro.pageScrollTo({ scrollTop: 0, duration: 160 })
  }

  return (
    <View className='scout-page'>
      <AppHeader title={t('开始侦查 Start Scouting')} showBack />

      <View className='page-content'>
      <View className='header-card'>
        {!!loadError && <Text className='sync-error'>{t(loadError)}</Text>}
        {activeEventOffline && (
          <View className='event-context-row'><Text className='event-offline'>{t('离线缓存 Offline cache')}</Text></View>
        )}
        <View className='two-col'>
          <TextField
            label={t(matchPrefix === 'P' ? 'Practice Match #' : 'Qualification Match #')}
            value={matchNumber}
            onChange={(value) => {
              const number = value.replace(/\D/g, '')
              setMatchId(number ? matchPrefix + number : '')
            }}
          />
          <TextField
            label={t("队号 Team #")}
            value={teamNumber}
            onChange={(value) => setTeamNumber(value.replace(/\D/g, ''))}
          />
        </View>
        <View className='field-row'>
          <Text className='field-label'>{t("联盟 Alliance")}</Text>
          <View className='pill-row'>
            <View className={`pill alliance-option red ${alliance === 'red' ? 'selected' : ''}`} onClick={() => setAlliance('red')}>{t("Red")}</View>
            <View className={`pill alliance-option blue ${alliance === 'blue' ? 'selected' : ''}`} onClick={() => setAlliance('blue')}>{t("Blue")}</View>
          </View>
        </View>
        <View className='field-row'>
          <Text className='field-label'>{t("侦查员 Scout")}</Text>
          <Text className='scout-identity'>
            {originalScoutName && originalScoutName !== scoutName
              ? t('editedScout', { author: displayUserName(originalScoutName), editor: displayUserName(scoutName) })
              : displayUserName(scoutName) || '—'}
          </Text>
        </View>
      </View>

      <View className='section-card'>
        <Text className='section-title'>{t('自动阶段 Auto')}</Text>

        <YesNoField label={t("远离 Leave (离开场地边墙 off the wall)")} value={auto.leave} onChange={(v) => patchAuto({ leave: v })} />
        <CounterField label={t("射入蜂房 Balls into hive")} value={auto.cellBalls} onChange={(n) => patchAuto({ cellBalls: n })} />
        <YesNoField label={t("自动停泊装载区 Auto park in loading zone")} value={auto.park} onChange={(v) => patchAuto({ park: v })} />

        <NoteMultiField tags={auto.noteTags} text={auto.noteText} onChange={patchAuto} />
      </View>

      <View className='section-card'>
        <Text className='section-title'>{t('手动阶段 Teleop')}</Text>

        <Text className='subsection-title'>{t('射入蜂房 Balls into hive')}</Text>
        <View className='two-col'>
          <CounterField label={t("花粉 Pollen")} value={teleop.cellPollen} onChange={(n) => patchTeleop({ cellPollen: n })} />
          <CounterField label={t("花蜜 Nectar")} value={teleop.cellNectar} onChange={(n) => patchTeleop({ cellNectar: n })} />
        </View>

        <Text className='subsection-title'>{t('放入花朵 Balls into flowers')}</Text>
        <View className='two-col'>
          <CounterField label={t("花粉 Pollen")} value={endgame.flowerPollen} onChange={(n) => patchEndgame({ flowerPollen: n })} />
          <CounterField label={t("花蜜 Nectar")} value={endgame.flowerNectar} onChange={(n) => patchEndgame({ flowerNectar: n })} />
        </View>
        <NoteMultiField tags={teleop.noteTags} text={teleop.noteText} onChange={patchTeleop} />
      </View>

      <View className='section-card'>
        <Text className='section-title'>{t('总体备注 Overall notes')}</Text>
        <View className='field-row'>
          <View className='field-textarea'>
            <Textarea
              className='field-textarea-input'
              value={overallNotes}
              onInput={(e) => setOverallNotes(e.detail.value)}
            />
          </View>
        </View>
      </View>

      {matchId && teamNumber && syncState && (
        <SyncStatus state={syncState} failure={syncFailure} onRetry={syncState === 'error' && syncFailure?.kind !== 'missing' && pendingCount() > 0 ? retrySync : undefined} />
      )}

      <View className='scout-actions'>
        <Button
          className={`submit-btn${submitDisabled ? ' submit-btn-disabled' : ''}`}
          type='default'
          hoverClass='submit-btn-pressed'
          disabled={submitDisabled}
          loading={submitting}
          onClick={handleSubmit}
        >
          {submitting ? t('提交中 Saving…') : t('提交 Submit')}
        </Button>
        {!editMode && <Button className='next-match-btn' disabled={nextDisabled} onClick={advanceMatch}>{t('下一场 Next match')}</Button>}
      </View>
      </View>
      {confirmationOpen && (
        <ConfirmDialog
          title={t('确认提交 Confirm submit')}
          description={t('submitMatch', { match: canonicalMatchId, team: teamNumber })}
          cancelText={t('取消')}
          confirmText={t('提交')}
          onCancel={() => settleSubmitConfirmation(false)}
          onConfirm={() => settleSubmitConfirmation(true)}
        />
      )}
    </View>
  )
}
