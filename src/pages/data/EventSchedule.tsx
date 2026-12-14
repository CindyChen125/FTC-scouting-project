import { useState } from 'react'
import { Button, Input, Picker, Text, View } from '@tarojs/components'
import { dateTime, translate as t } from '../../i18n'
import { compareScheduledMatches, ImportedEvent, ScheduledMatch, STATIONS } from '../../data/ftcScout'

const pageSize = 16

export default function EventSchedule({ imported, loading, cached }: {
  imported?: ImportedEvent
  loading: boolean
  cached: boolean
}) {
  const [team, setTeam] = useState('')
  const [limit, setLimit] = useState(pageSize)
  const roster = imported?.teams ?? []
  const matches = [...(imported?.matches ?? [])].sort(compareScheduledMatches)
  const selectedMatches = team ? matches.filter((match) => Object.values(match.teams).includes(team)) : matches
  const next = selectedMatches.find((match) => match.started === false)
  const hasMatchStatus = selectedMatches.every((match) => match.started !== undefined)
  const setSelectedTeam = (value: string) => {
    setTeam(value)
    setLimit(pageSize)
  }
  const matchLine = (match: ScheduledMatch) => (
    <>
      <Text className='schedule-match-title'>{match.label ?? `Q${match.number}`}{match.scheduledAt ? ` / ${dateTime(match.scheduledAt)}` : ''}</Text>
      <View className='schedule-alliances'>
        <Text>{t('Red')} {STATIONS.slice(0, 2).map((station) => match.teams[station] ?? '—').join(' / ')}</Text>
        <Text>{t('Blue')} {STATIONS.slice(2).map((station) => match.teams[station] ?? '—').join(' / ')}</Text>
      </View>
    </>
  )

  return (
    <>
      <View className='browser-controls'>
        {roster.length > 0 && (
          <Picker mode='selector' range={roster}
            value={Math.max(0, roster.indexOf(team))}
            textProps={{ okText: t('Confirm'), cancelText: t('Cancel') }}
            onChange={({ detail }) => {
              const choice = roster[Number(detail.value)]
              if (choice) setSelectedTeam(choice)
            }}
          >
            <Button className='browser-control schedule-roster'>{t('Event roster')} ({roster.length}) ▾</Button>
          </Picker>
        )}
        <Input className='search-input' type='number' value={team} placeholder={t('Search by team #')}
          onInput={({ detail }) => setSelectedTeam(detail.value.replace(/\D/g, ''))}
        />
      </View>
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
              {match.redScore !== undefined && match.blueScore !== undefined && (
                <Text className='browser-detail'>{t('allianceScore', { red: match.redScore, blue: match.blueScore })}</Text>
              )}
            </View>
          ))}
        </View>
      ) : <Text className='empty-state'>{t(loading ? 'Loading event schedule…' :
        team && matches.length ? 'No scheduled matches for this team.' : 'Schedule unavailable.')}</Text>}
      {limit < selectedMatches.length && (
        <Button className='browser-control browser-more' onClick={() => setLimit(limit + pageSize)}>{t('Show more')}</Button>
      )}
      {(roster.length > 0 || matches.length > 0) && (
        <Text className='schedule-source'>{t(cached ? 'Cached FTCScout data' : 'FTCScout schedule')}</Text>
      )}
    </>
  )
}
