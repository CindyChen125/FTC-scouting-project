import { useEffect, useMemo, useState } from 'react'
import { View, Text, Input, Button } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { translate as t } from '../../i18n'
import { useLanguage } from '../../i18n/LanguageContext'
import AppHeader from '../../components/AppHeader'
import RangeSlider from '../../components/RangeSlider'
import { BiobuzzEntry, displayUserName, isPracticeMatchId, MatchScoutEntry, normalizeMatchId } from '../../types/scouting'
import { subscribeScoutEntries, pendingCount } from '../../supabase/scouting'
import { subscribePitEntries } from '../../supabase/pit'
import {
  PitEntry,
  optionLabel,
  formatPitAuto,
  formatColorSort,
  BALL_OPTIONS,
  ROLE_OPTIONS
} from '../../types/pit'
import {
  computeRankings,
  modelForSeason,
  decodeRows,
  biobuzzRows,
  RankingModel,
  RankingWeights
} from '../../utils/ranking'
import { EVENTS, CURRENT_EVENT_CODE, CURRENT_SEASON, findEvent, eventLabel, entryEventCode } from '../../data/events'
import { findImportedEvent, readImportedEvents, refreshEventImportIfStale, syncImportedEvents } from '../../data/ftcScout'
import { readViewedEventCode, writeViewedEventCode } from '../../data/selectedEvent'
import { readScopedStorage, writeScopedStorage } from '../../data/storageScope'
import { useActiveEvent } from '../../data/ActiveEventContext'
import { usePracticeMatches } from '../../data/usePracticeMatches'
import { officialOpr } from '../../utils/officialOpr'
import EventSchedule from './EventSchedule'
import ScoutingBrowser from './ScoutingBrowser'
import TeamSelect from './TeamSelect'
import { useAuth } from '../../auth/AuthContext'
import { useScoutNames } from '../../data/useScoutNames'
import { exportPitToExcel } from '../../utils/exportEntries'
import './index.scss'

type MainTab = 'mine' | 'rankings' | 'pit' | 'schedule'

const meanOf = (breakdown: Record<string, number>, factors: string[]) =>
  factors.reduce((sum, f) => sum + breakdown[f], 0) / factors.length

// Each season remembers its own slider positions — the factors differ.
const loadStoredWeights = (model: RankingModel): RankingWeights => {
  const stored = readScopedStorage<RankingWeights>(model.storageKey)
  return stored ? { ...model.defaultWeights, ...stored } : { ...model.defaultWeights }
}

export default function CurrentData() {
  const { language } = useLanguage()
  const { userId } = useAuth()
  const { activeEvent, events: managedEvents } = useActiveEvent()
  const [mainTab, setMainTab] = useState<MainTab>('mine')
  const [entries, setEntries] = useState<MatchScoutEntry[]>([])
  const [pitEntries, setPitEntries] = useState<PitEntry[]>([])
  const [syncError, setSyncError] = useState(false)
  const [queued, setQueued] = useState(0)
  const [query, setQuery] = useState('')
  // Empty selection = Overall (weighted composite). One or more selected =
  // rank by the average of those factors' scores.
  const [factorSelection, setFactorSelection] = useState<string[]>([])
  const [selection, setSelection] = useState<{ userId: string | null; code: string }>()
  const eventCode = selection && selection.userId === userId ? selection.code : readViewedEventCode(activeEvent.code)
  const [importedEvents, setImportedEvents] = useState(readImportedEvents)
  useEffect(() => {
    if (!userId) return
    let active = true
    syncImportedEvents().then((events) => { if (active) setImportedEvents(events) }).catch(() => {})
    return () => { active = false }
  }, [userId])
  const linkedImports = new Set(managedEvents.map((event) => findImportedEvent(event, importedEvents)?.code))
  const eventOptions = [...new Set([
    ...EVENTS.map((event) => event.code),
    ...managedEvents.map((event) => event.code),
    ...importedEvents.filter((event) => !linkedImports.has(event.code)).map((event) => event.code),
    ...entries.map(entryEventCode),
    ...pitEntries.map((entry) => entry.eventCode)
  ])].map(findEvent)
  const selectedEvent = managedEvents.find((event) => event.code === eventCode) ?? findEvent(eventCode)
  const { ftcScoutCode, name: eventName, season } = selectedEvent
  const importedEvent = findImportedEvent(selectedEvent, importedEvents)
  const [scheduleLoading, setScheduleLoading] = useState(false)
  useEffect(() => {
    const shouldLoad = userId && eventCode !== CURRENT_EVENT_CODE && (mainTab === 'schedule' || mainTab === 'rankings')
    setScheduleLoading(Boolean(shouldLoad && mainTab === 'schedule'))
    if (!shouldLoad) return

    let active = true
    const refresh = async () => {
      try {
        await refreshEventImportIfStale({ code: eventCode, name: eventName, season, ftcScoutCode }, 60_000)
      } catch {
        // Keep showing the last local schedule when a refresh fails.
      } finally {
        if (active) {
          setImportedEvents(readImportedEvents())
          setScheduleLoading(false)
        }
      }
    }
    void refresh()
    const timer = mainTab === 'schedule' ? setInterval(refresh, 60_000) : undefined
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [eventCode, eventName, ftcScoutCode, season, userId, mainTab])
  const { ids: practiceMatches, status: practiceStatus } = usePracticeMatches(userId, eventCode)
  const opr = useMemo(() => officialOpr(importedEvent?.matches ?? []), [importedEvent])
  const [comparison, setComparison] = useState({ eventCode: '', left: '', right: '' })
  const [partnerTeam, setPartnerTeam] = useState({ eventCode: '', number: '' })
  const baseModel = modelForSeason(selectedEvent.season)
  const rankingModel = useMemo(() => opr.size && baseModel === modelForSeason(CURRENT_SEASON)
    ? { ...baseModel, factors: [...baseModel.factors, { key: 'officialOpr', label: 'Official score OPR' }] }
    : baseModel, [baseModel, opr.size])
  const [weights, setWeights] = useState<RankingWeights>(() => loadStoredWeights(rankingModel))
  useEffect(() => {
    setEntries([])
    setPitEntries([])
    setQueued(0)
    setImportedEvents(readImportedEvents())
  }, [userId])
  useEffect(() => {
    setFactorSelection([])
    setWeights(loadStoredWeights(baseModel))
  }, [eventCode, userId, baseModel])
  const [eventPickerOpen, setEventPickerOpen] = useState(false)
  const names = useScoutNames(userId)
  const selectedFactors = useMemo(
    () => factorSelection.filter((key) => rankingModel.factors.some((factor) => factor.key === key)),
    [factorSelection, rankingModel]
  )

  const isOverall = selectedFactors.length === 0

  // Displayed weight percentages are each slider's share of the total, so
  // they always add up to 100% regardless of the raw slider values.
  const totalWeight = rankingModel.factors.reduce((sum, f) => sum + (weights[f.key] ?? 0), 0)
  const weightPercent = (factor: string) =>
    totalWeight === 0 ? 0 : Math.round(((weights[factor] ?? 0) / totalWeight) * 100)

  const selectEvent = (code: string) => {
    setSelection({ userId, code })
    writeViewedEventCode(code)
    setEventPickerOpen(false)
  }

  const toggleFactor = (factor: string) => {
    setFactorSelection((prev) =>
      prev.includes(factor) ? prev.filter((f) => f !== factor) : [...prev, factor]
    )
  }

  // Live-subscribed to every scout's submitted entries across devices (Supabase).
  // Emits immediately from local storage, then again on every realtime change.
  useEffect(() => {
    const unsubscribe = subscribeScoutEntries(
      userId,
      (loaded) => {
        setEntries(loaded)
        setSyncError(false)
        setQueued(pendingCount())
      },
      () => {
        setSyncError(true)
        setQueued(pendingCount())
      }
    )
    return unsubscribe
  }, [userId])

  // Offline for pit data shows up through the match subscription's warning,
  // which fails at the same time, so no second banner.
  useEffect(() => subscribePitEntries(userId, setPitEntries), [userId])

  const saveWeights = (next: RankingWeights) => {
    setWeights(next)
    writeScopedStorage(rankingModel.storageKey, next)
  }

  const changeTab = (tab: MainTab) => {
    if (tab === mainTab) return
    setMainTab(tab)
    setQuery('')
  }

  const eventEntries = useMemo(
    () => entries.filter((entry) => entryEventCode(entry) === eventCode),
    [entries, eventCode]
  )

  const rankedEntries = useMemo(
    () => eventEntries.filter((entry) => !isPracticeMatchId(entry.matchId) && !practiceMatches.has(normalizeMatchId(entry.matchId))),
    [eventEntries, practiceMatches]
  )

  const eventPitEntries = useMemo(
    () =>
      pitEntries
        .filter((p) => p.eventCode === eventCode)
        .sort((a, b) => a.teamNumber.localeCompare(b.teamNumber, undefined, { numeric: true })),
    [pitEntries, eventCode]
  )

  const pitByTeam = useMemo(
    () => new Map(eventPitEntries.map((p) => [p.teamNumber.trim(), p])),
    [eventPitEntries]
  )

  const visiblePitEntries = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? eventPitEntries.filter((p) => p.teamNumber.toLowerCase().includes(q)) : eventPitEntries
  }, [eventPitEntries, query])

  // Compute the weighted composite + per-factor breakdown, then order by the
  // selected mode: Overall = composite, otherwise by the average of the
  // chosen factors.
  // Past DECODE events rank from their official ftcscout results; BIOBUZZ
  // events rank from what our scouts recorded.
  const rankRows = useMemo(
    () =>
      selectedEvent.results
        ? decodeRows(selectedEvent.results.teams)
        : biobuzzRows(rankedEntries as BiobuzzEntry[]).map((row) => ({
          ...row,
          raw: { ...row.raw, ...(opr.has(row.number) ? { officialOpr: opr.get(row.number)! } : {}) }
        })),
    // Row summaries are translated when constructed; refresh them on language changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedEvent, rankedEntries, opr, language]
  )

  const rankedTeams = useMemo(() => {
    const ranked = computeRankings(rankRows, rankingModel, weights)
    if (selectedFactors.length === 0) return ranked
    return [...ranked].sort(
      (a, b) => meanOf(b.breakdown, selectedFactors) - meanOf(a.breakdown, selectedFactors)
    )
  }, [rankRows, rankingModel, weights, selectedFactors])

  const visibleRankedTeams = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rankedTeams.map((team, index) => ({ team, rank: index + 1 }))
      .filter(({ team }) => team.row.title.toLowerCase().includes(q))
  }, [rankedTeams, query])

  const scoreFor = (rt: typeof rankedTeams[number]) =>
    isOverall ? rt.compositeScore : meanOf(rt.breakdown, selectedFactors)
  const teamChoices = [...rankRows].sort((a, b) => Number(a.number) - Number(b.number))

  return (
    <View className='data-page'>
      <AppHeader title={t('Event Data')} showBack />

      <View className='page-content'>
        <View className='event-selector'>
          <View className='event-selector-header' aria-expanded={eventPickerOpen} onClick={() => setEventPickerOpen((open) => !open)}>
            <View>
              <Text className='event-selector-context'>{t('Viewing event')}</Text>
              <Text className='event-selector-name'>{eventLabel(selectedEvent)}{eventCode === activeEvent.code ? ` (${t('当前 Active')})` : ''}</Text>
            </View>
            <Text className={`event-selector-arrow${eventPickerOpen ? ' disclosure-arrow-open' : ''}`} aria-hidden>▾</Text>
          </View>
          <View className={`disclosure-panel${eventPickerOpen ? ' disclosure-open' : ''}`} aria-hidden={!eventPickerOpen}>
            <View className='event-selector-list'>
              {eventOptions.map((ev) => (
                <View
                  key={ev.code}
                  className={`event-selector-option ${ev.code === eventCode ? 'active' : ''}`}
                  onClick={() => selectEvent(ev.code)}
                >
                  {eventLabel(ev)}{ev.code === activeEvent.code ? ` (${t('当前 Active')})` : ''}
                </View>
              ))}
            </View>
          </View>
        </View>

        <View className='tab-bar'>
          {([['mine', 'Scouting'], ['schedule', 'Schedule'], ['rankings', 'Rankings'], ['pit', 'Pit']] as const)
            .map(([tab, label]) => (
              <Button key={tab} className={`tab-item ${mainTab === tab ? 'active' : ''}`}
                aria-pressed={mainTab === tab} onClick={() => changeTab(tab)}
              >{t(label)}</Button>
            ))}
        </View>

        {mainTab === 'mine' && (
          <>
            {syncError && (
              <Text className='sync-error'>{t('Showing saved data.')}{queued > 0 ? ` ${t('queuedEntries', { count: queued })}` : ''}</Text>
            )}
            <ScoutingBrowser key={`${userId}:${eventCode}`} entries={eventEntries} eventName={selectedEvent.name} names={names}
              practiceMatches={practiceMatches} />
          </>
        )}

        {mainTab === 'schedule' && <EventSchedule key={`${userId}:${eventCode}`} imported={importedEvent} loading={scheduleLoading}
          entries={eventEntries} legacyPracticeMatches={practiceMatches} />}

        {mainTab === 'rankings' && (
          <>
            {!selectedEvent.results && practiceStatus === 'error' && (
              <Text className='sync-error'>{t('Could not refresh practice matches. Rankings may be out of date.')}</Text>
            )}
            {selectedEvent.season === CURRENT_SEASON && rankRows.length > 1 && (() => {
              const own = partnerTeam.eventCode === eventCode ? rankRows.find((row) => row.number === partnerTeam.number) : undefined
              const dimensions = ['hive', 'auto', 'flowers', 'park']
              const weakest = own && dimensions
                .map((key) => ({
                  key,
                  relative: rankRows.filter((row) => row.raw[key] < own.raw[key]).length / (rankRows.length - 1),
                  spread: rankRows.some((row) => row.raw[key] !== own.raw[key])
                }))
                .filter(({ spread }) => spread)
                .sort((a, b) => a.relative - b.relative)[0]?.key
              const label = baseModel.factors.find((factor) => factor.key === weakest)?.label
              const suggestions = weakest && own ? rankRows.filter((row) => row.number !== own.number && row.raw[weakest] > own.raw[weakest])
                .sort((a, b) => b.raw[weakest] - a.raw[weakest]).slice(0, 3) : []
              return (
                <View className='weights-panel partner-panel'>
                  <Text className='weights-panel-title'>{t("搭档推荐 Partner finder")}</Text>
                  <TeamSelect label={t('选择我方队伍 Choose our team')} value={own?.number ?? ''} options={teamChoices}
                    onChange={(number) => setPartnerTeam({ eventCode, number })} />
                  {own && (suggestions.length > 0
                    ? <Text>{t('strengthen', { factor: t(label ?? ''), teams: suggestions.map((row) => row.title).join(', ') })}</Text>
                    : <Text>{t("No partner suggestion yet.")}</Text>)}
                </View>
              )
            })()}
            {rankRows.length >= 2 && (() => {
              const selected = comparison.eventCode === eventCode ? comparison : { left: '', right: '' }
              const left = teamChoices.find((row) => row.number === selected.left)
              const right = teamChoices.find((row) => row.number === selected.right)
              return (
                <View className='weights-panel'>
                  <Text className='weights-panel-title'>{t("队伍对比 Compare teams")}</Text>
                  <View className='comparison-grid'>
                    <Text>{t("指标 Metric")}</Text>
                    {(['left', 'right'] as const).map((side) => (
                      <TeamSelect key={side} label={t(side === 'left' ? 'Team A' : 'Team B')}
                        value={selected[side]} options={teamChoices}
                        onChange={(number) => setComparison({ ...selected, eventCode, [side]: number })} />
                    ))}
                    {left && right && left.number !== right.number && rankingModel.factors.map((factor) => (
                      <View key={factor.key} className='comparison-row'>
                        <Text>{t(factor.label)}</Text>
                        {[left, right].map((row) => (
                          <Text key={row.number}>{factor.key === 'reliability'
                            ? `${(row.raw[factor.key] * 100).toFixed(0)}%`
                            : row.raw[factor.key]?.toFixed(1) ?? '—'}</Text>
                        ))}
                      </View>
                    ))}
                  </View>
                  {left && right && left.number === right.number && <Text>{t("请选择两支不同队伍 Choose two different teams.")}</Text>}
                </View>
              )
            })()}

            <View className='mode-bar'>
              <View
                className={`mode-item ${isOverall ? 'active' : ''}`}
                onClick={() => setFactorSelection([])}
              >{t("Overall")}</View>
              {rankingModel.factors.map((f) => (
                <View
                  key={f.key}
                  className={`mode-item ${selectedFactors.includes(f.key) ? 'active' : ''}`}
                  onClick={() => toggleFactor(f.key)}
                >
                  {t(f.label)}
                </View>
              ))}
            </View>

            {!isOverall && (
              <Text className='mode-hint'>{t("Ranking by average of:")} {selectedFactors.map((f) => t(rankingModel.factors.find((x) => x.key === f)?.label ?? f)).join(' · ')}
              </Text>
            )}

            {isOverall && (
              <View className='weights-panel'>
                <View className='weights-panel-head'>
                  <Text className='weights-panel-title'>{t("Adjust weights")}</Text>
                  <Text className='weights-reset' onClick={() => saveWeights({ ...rankingModel.defaultWeights })}>{t("Reset")}</Text>
                </View>
                {rankingModel.factors.map((f) => (
                  <View className='weight-row' key={f.key}>
                    <View className='weight-row-head'>
                      <Text className='weight-label'>{t(f.label)}</Text>
                      <Text className='weight-value'>{weightPercent(f.key)}%</Text>
                    </View>
                    <RangeSlider
                      min={0}
                      max={1}
                      step={0.05}
                      value={weights[f.key] ?? 0}
                      onChange={(value) => saveWeights({ ...weights, [f.key]: value })}
                    />
                  </View>
                ))}
              </View>
            )}

            {rankRows.length > 0 && (
              <View className='browser-controls'>
                <Input className='search-input' value={query} placeholder={t('Search by team # or name')}
                  aria-label={t('Search by team # or name')} onInput={(e) => setQuery(e.detail.value)} />
              </View>
            )}

            {visibleRankedTeams.length === 0 && (
              <Text className='empty-state'>
                {rankRows.length === 0
                  ? t('noEventEntries', { event: eventLabel(selectedEvent) })
                  : t("No teams match your search.")}
              </Text>
            )}

            {visibleRankedTeams.map(({ team: rt, rank }) => {
              const official = opr.get(rt.row.number)
              const pit = pitByTeam.get(rt.row.number)
              const facts = official === undefined ? rt.row.facts : [...rt.row.facts, { label: t('Official score OPR'), value: official.toFixed(1) }]
              return (
                <View className='team-card' key={rt.row.number}>
                  <View className='team-header'>
                    <Text className='team-composite-rank'>#{rank}</Text>
                    <Text className='team-title'>{rt.row.title}</Text>
                    <Text className='team-score'>{scoreFor(rt).toFixed(1)}</Text>
                  </View>

                  <View className='team-facts'>
                    {facts.map(({ label, value }) => (
                      <View className='team-fact' key={label}>
                        <Text className='team-fact-label'>{label}</Text>
                        <Text className='team-fact-value'>{value}</Text>
                      </View>
                    ))}
                  </View>
                  {pit && (
                    <View className='team-pit-summary'>
                      <Text className='team-pit-title'>{t('Pit')}</Text>
                      <Text>{t('射入蜂巢 Hive:')} {optionLabel(BALL_OPTIONS, pit.data.hiveBalls)}</Text>
                      <Text>{t('放入花朵 Flowers:')} {optionLabel(BALL_OPTIONS, pit.data.flowerBalls)}</Text>
                      <Text>{t('角色 Role:')} {optionLabel(ROLE_OPTIONS, pit.data.role)}</Text>
                    </View>
                  )}
                  <View className='team-breakdown'>
                    {rankingModel.factors.map((f) => (
                      <View className={`breakdown-row ${selectedFactors.includes(f.key) ? 'highlight' : ''}`} key={f.key}>
                        <Text className='breakdown-label'>{t(f.label)}</Text>
                        <View className='breakdown-bar-track'>
                          <View className='breakdown-bar-fill' style={{ width: `${rt.breakdown[f.key]}%` }} />
                        </View>
                      </View>
                    ))}
                  </View>
                </View>
              )
            })}
          </>
        )}

        {mainTab === 'pit' && (
          <>
            {selectedEvent.season !== CURRENT_SEASON ? (
              <Text className='empty-state'>{t("Pit scouting started with BIOBUZZ — none for this event.")}</Text>
            ) : (
              <>
                {eventPitEntries.length > 0 && (
                  <View className='browser-controls'>
                    <Input className='search-input' type='number' value={query} placeholder={t('Search by team #')}
                      aria-label={t('Search by team #')} onInput={(e) => setQuery(e.detail.value)} />
                  </View>
                )}
                {visiblePitEntries.length > 0 && (
                  <View
                    className='export-btn'
                    onClick={() => exportPitToExcel(visiblePitEntries, selectedEvent.name, names)}
                  >{t('Export to Excel')} ({visiblePitEntries.length})
                  </View>
                )}

                {visiblePitEntries.length === 0 && (
                  <Text className='empty-state'>
                    {eventPitEntries.length === 0
                      ? t('该赛事暂无赛前数据。 No pit data for this event.')
                      : t("No teams match your search.")}
                  </Text>
                )}

                {visiblePitEntries.map((p) => (
                  <View
                    className='entry-card'
                    key={p.teamNumber}
                    onClick={() =>
                      Taro.navigateTo({
                        url: `/pages/pit/index?eventCode=${encodeURIComponent(p.eventCode)}&teamNumber=${encodeURIComponent(p.teamNumber)}`
                      })
                    }
                  >
                    <View className='entry-header'>
                      <Text className='entry-title'>{t('teamNumber', { number: p.teamNumber })}</Text>
                    </View>
                    <Text className='entry-meta'>{t("Scout:")} {displayUserName((p.scoutedBy && names[p.scoutedBy]) || p.scoutName || '—')}
                      {p.lastEditedBy && p.lastEditedBy !== p.scoutedBy
                        ? t('editedBy', { name: displayUserName(names[p.lastEditedBy] || '—') })
                        : ''}
                    </Text>

                    <View className='pit-facts'>
                      <Text className='pit-fact'>{t("射入蜂巢 Hive:")} {optionLabel(BALL_OPTIONS, p.data.hiveBalls)}</Text>
                      <Text className='pit-fact'>{t("放入花朵 Flowers:")} {optionLabel(BALL_OPTIONS, p.data.flowerBalls)}</Text>
                      <Text className='pit-fact'>{t("颜色分拣 Color sort:")} {formatColorSort(p.data.colorSort)}</Text>
                      <Text className='pit-fact'>{t("自动 Auto:")} {formatPitAuto(p.data.autoActions)}</Text>
                      <Text className='pit-fact'>{t("角色 Role:")} {optionLabel(ROLE_OPTIONS, p.data.role)}</Text>
                      {!!p.data.notes && <Text className='pit-fact'>{t("备注 Notes:")} {p.data.notes}</Text>}
                    </View>
                  </View>
                ))}
              </>
            )}
          </>
        )}
      </View>
    </View>
  )
}
