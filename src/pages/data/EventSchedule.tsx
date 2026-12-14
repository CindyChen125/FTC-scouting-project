import { useEffect, useRef, useState } from 'react'
import { Input, Text, View } from '@tarojs/components'
import { useReachBottom } from '@tarojs/taro'
import { translate as t } from '../../i18n'
import { compareScheduledMatches, ImportedEvent, ScheduledMatch, STATIONS } from '../../data/ftcScout'
import TeamSelect from './TeamSelect'

const pageSize = 16

export default function EventSchedule({ imported, loading }: {
  imported?: ImportedEvent
  loading: boolean
}) {
  const [team, setTeam] = useState('')
  const [limit, setLimit] = useState(pageSize)
  const moreMatches = useRef<HTMLElement | null>(null)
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
      {(roster.length > 0 || matches.length > 0) && (
        <View className='browser-controls'>
          {roster.length > 0 && (
            <TeamSelect label={`${t('Event roster')} (${roster.length})`} value={team} onChange={setSelectedTeam}
              options={roster.map((number) => ({ number, title: t('teamNumber', { number }) }))} />
          )}
          {matches.length > 0 && (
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

      {selectedMatches.length > 0 ? (
        <View className='browser-list'>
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
