import { useEffect, useMemo, useRef, useState } from 'react'
import { Input, Text, View } from '@tarojs/components'
import { useReachBottom } from '@tarojs/taro'
import { translate as t } from '../../i18n'
import { compareScheduledMatches, ImportedEvent, ScheduledMatch, STATIONS } from '../../data/ftcScout'
import { isPracticeMatchId, MatchScoutEntry, matchDisplayLabel } from '../../types/scouting'
import TeamSelect from './TeamSelect'

const pageSize = 16

export default function EventSchedule({ imported, loading, entries, legacyPracticeMatches }: {
  imported?: ImportedEvent
  loading: boolean
  entries: MatchScoutEntry[]
  legacyPracticeMatches: ReadonlySet<string>
}) {
  const [team, setTeam] = useState('')
  const [limit, setLimit] = useState(pageSize)
  const moreMatches = useRef<HTMLElement | null>(null)
  const practices = useMemo(() => {
    const groups = new Map<string, { red: Set<string>; blue: Set<string> }>()
    for (const entry of entries) {
      const label = matchDisplayLabel(entry.matchId, legacyPracticeMatches)
      if (!isPracticeMatchId(label)) continue
      const teams = groups.get(label) ?? { red: new Set<string>(), blue: new Set<string>() }
      teams[entry.alliance].add(entry.teamNumber)
      groups.set(label, teams)
    }
    return [...groups].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
  }, [entries, legacyPracticeMatches])
  const selectedPractices = practices.filter(([, teams]) => !team || teams.red.has(team) || teams.blue.has(team))
  const roster = imported?.teams ?? []
  const matches = [...(imported?.matches ?? [])].sort(compareScheduledMatches)
  const selectedMatches = team ? matches.filter((match) => Object.values(match.teams).includes(team)) : matches
  const next = selectedMatches.find((match) => match.started === false)
  const hasMatchStatus = selectedMatches.every((match) => match.started !== undefined)
  const hasMore = selectedMatches.length > limit
  useReachBottom(() => {
    if (process.env.TARO_ENV !== 'h5' && hasMore) setLimit((current) => current + pageSize)
  })
  useEffect(() => {
    if (process.env.TARO_ENV !== 'h5' || !hasMore || !moreMatches.current) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        observer.disconnect()
        setLimit((current) => current + pageSize)
      }
    }, { rootMargin: '160px' })
    observer.observe(moreMatches.current)
    return () => observer.disconnect()
  }, [hasMore, limit, team])
  const setSelectedTeam = (value: string) => {
    setTeam(value)
    setLimit(pageSize)
  }
  const matchLine = (match: ScheduledMatch) => (
    <>
      <View className='schedule-match-heading'>
        <Text className='schedule-match-title'>{match.label ?? `Q${match.number}`}</Text>
        {match.redScore !== undefined && match.blueScore !== undefined && (
          <Text className='browser-detail'>{t('allianceScore', { red: match.redScore, blue: match.blueScore })}</Text>
        )}
      </View>
      <View className='schedule-alliances'>
        <Text>{t('Red')} {STATIONS.slice(0, 2).map((station) => match.teams[station] ?? '—').join(' / ')}</Text>
        <Text>{t('Blue')} {STATIONS.slice(2).map((station) => match.teams[station] ?? '—').join(' / ')}</Text>
      </View>
    </>
  )

  return (
    <>
      {(roster.length > 0 || matches.length > 0 || practices.length > 0) && (
        <View className='browser-controls'>
          {roster.length > 0 && (
            <TeamSelect label={`${t('Event roster')} (${roster.length})`} value={team} onChange={setSelectedTeam}
              options={roster.map((number) => ({ number, title: t('teamNumber', { number }) }))} />
          )}
          {(matches.length > 0 || practices.length > 0) && (
            <Input className='search-input' type='number' value={team} placeholder={t('Search by team #')}
              aria-label={t('Search by team #')} onInput={({ detail }) => setSelectedTeam(detail.value.replace(/\D/g, ''))} />
          )}
        </View>
      )}
      {team && selectedMatches.length > 0 && (
        <View className='schedule-next'>
          <Text className='schedule-next-label'>{t('下一场 Next match')}</Text>
          {next ? matchLine(next) : <Text>{t(hasMatchStatus ? 'No upcoming match for this team.' : 'Match status unavailable.')}</Text>}
        </View>
      )}

      {selectedPractices.length > 0 && (
        <View className='browser-list practice-schedule' aria-label={t('Practice matches')}>
          <Text className='schedule-match-title'>{t('Practice matches')}</Text>
          {selectedPractices.map(([label, teams]) => (
            <View className='schedule-match' key={label}>
              <Text className='schedule-match-title'>{label}</Text>
              <View className='schedule-alliances'>
                <Text>{t('Red')} {[...teams.red].join(' / ') || '—'}</Text>
                <Text>{t('Blue')} {[...teams.blue].join(' / ') || '—'}</Text>
              </View>
            </View>
          ))}
        </View>
      )}
      {selectedMatches.length > 0 ? (
        <View className='browser-list' aria-label={t('Official schedule')}>
          {selectedPractices.length > 0 && <Text className='schedule-match-title'>{t('Official schedule')}</Text>}
          {selectedMatches.slice(0, limit).map((match) => (
            <View className='schedule-match' key={match.number}>
              {matchLine(match)}
            </View>
          ))}
        </View>
      ) : <Text className='empty-state'>{t(loading ? 'Loading event schedule…' :
        team && matches.length ? 'No scheduled matches for this team.' : 'Schedule unavailable.')}</Text>}
      {hasMore && <View className='schedule-sentinel' ref={(node) => { moreMatches.current = node as HTMLElement | null }} />}
    </>
  )
}
