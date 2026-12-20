import { useMemo, useState } from 'react'
import { Button, Input, Text, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { dateTime, translate as t } from '../../i18n'
import { displayUserName, isPracticeMatchId, matchDisplayLabel, MatchScoutEntry, normalizeMatchId } from '../../types/scouting'
import { entryEventCode } from '../../data/events'
import { exportEntriesToExcel } from '../../utils/exportEntries'

type BrowseBy = 'team' | 'match'
const pageSize = 16
const opposite = { team: 'match', match: 'team' } as const
const entryKey = (entry: MatchScoutEntry, group: BrowseBy) =>
  group === 'team' ? entry.teamNumber : normalizeMatchId(entry.matchId)
const label = (group: BrowseBy, key: string, practiceMatches: ReadonlySet<string>) =>
  group === 'team' ? t('teamNumber', { number: key }) : matchDisplayLabel(key, practiceMatches)

export default function ScoutingBrowser({ entries, eventName, names, practiceMatches }: {
  entries: MatchScoutEntry[]
  eventName: string
  names: Record<string, string>
  practiceMatches: ReadonlySet<string>
}) {
  const [by, setBy] = useState<BrowseBy>('team')
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState('')
  const [limit, setLimit] = useState(pageSize)
  const groups = useMemo(() => {
    const results = new Map<string, MatchScoutEntry[]>()
    const q = (by === 'match' ? normalizeMatchId(query).replace(/^0+(?=\d)/, '') : query.trim()).toLowerCase()
    const exactMatch = by === 'match' && /^[pq]\d+$/.test(q)
    for (const entry of entries) {
      const key = entryKey(entry, by)
      const searchable = by === 'match' ? [key, matchDisplayLabel(key, practiceMatches)] : [key]
      if (!searchable.some((value) => exactMatch ? value.toLowerCase() === q : value.toLowerCase().includes(q))) continue
      const group = results.get(key)
      if (group) group.push(entry)
      else results.set(key, [entry])
    }
    return [...results].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
  }, [entries, by, query, practiceMatches])

  const changeMode = (mode: BrowseBy) => {
    setBy(mode)
    setQuery('')
    setExpanded('')
    setLimit(pageSize)
  }

  return (
    <>
      <View className='browser-controls'>
        <View className='browser-modes'>
          {(['team', 'match'] as const).map((mode) => (
            <Button key={mode} className={`browser-control ${mode === by ? 'selected' : ''}`}
              aria-pressed={mode === by} onClick={() => changeMode(mode)}
            >
              {t(mode === 'team' ? 'By team' : 'By match')}
            </Button>
          ))}
        </View>
        <Input className='search-input' value={query}
          placeholder={t(by === 'team' ? 'Search by team #' : 'Search by match #')}
          onInput={({ detail }) => {
            setQuery(detail.value)
            setExpanded('')
            setLimit(pageSize)
          }}
        />
      </View>

      {groups.length ? (
        <View className='browser-list'>
          {groups.slice(0, limit).map(([key, group]) => (
            <View className='browser-group' key={key}>
              <Button className='browser-row' aria-expanded={expanded === key}
                onClick={() => setExpanded(expanded === key ? '' : key)}
              >
                <Text>{label(by, key, practiceMatches)}</Text>
                {by === 'match' && (isPracticeMatchId(key) || practiceMatches.has(key)) && <Text className='browser-detail'>{t('Practice match')}</Text>}
                <View className='browser-disclosure-label'>
                  <Text className='browser-detail'>{t('observationCount', { count: group.length })}</Text>
                  <Text className={`browser-disclosure-arrow${expanded === key ? ' disclosure-arrow-open' : ''}`} aria-hidden>▾</Text>
                </View>
              </Button>
              <View className={`disclosure-panel${expanded === key ? ' disclosure-open' : ''}`} aria-hidden={expanded !== key}>
                <View className='browser-observations'>
                  {[...group].sort((a, b) =>
                  entryKey(a, opposite[by]).localeCompare(entryKey(b, opposite[by]), undefined, { numeric: true })
                    || b.updatedAt - a.updatedAt
                ).map((entry) => {
                  const observationKey = entry.observationKey ?? entry.scoutedBy ?? 'legacy'
                  const detailLabel = label(opposite[by], entryKey(entry, opposite[by]), practiceMatches)
                  const url = '/pages/entry/index?' + [
                    ['eventCode', entryEventCode(entry)], ['matchId', entry.matchId],
                    ['teamNumber', entry.teamNumber], ['observationKey', observationKey]
                  ].map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('&')
                  return (
                    <Button className='browser-row browser-observation'
                      key={url} onClick={() => Taro.navigateTo({ url })}
                    >
                      <View>
                        <Text className='browser-observation-title'>{detailLabel}</Text>
                        <Text className='browser-detail'>
                          {displayUserName((entry.scoutedBy && names[entry.scoutedBy]) || entry.scoutName || '—')} / {dateTime(entry.updatedAt)}
                        </Text>
                      </View>
                      <View className='browser-observation-status'>
                        <Text>{t(entry.alliance === 'red' ? 'Red' : 'Blue')}</Text>
                        {by === 'team' && (isPracticeMatchId(entry.matchId) || practiceMatches.has(normalizeMatchId(entry.matchId))) && <Text>{t('Practice match')}</Text>}
                        {entry.pendingSyncOperation && <Text className='entry-sync-pending'>{t('sync.queued')}</Text>}
                      </View>
                    </Button>
                  )
                })}
                </View>
              </View>
            </View>
          ))}
        </View>
      ) : (
        <Text className='empty-state'>{t(entries.length ? 'No entries match your search.' : 'No scouting data saved for this event.')}</Text>
      )}

      {limit < groups.length && (
        <Button className='browser-control browser-more' onClick={() => setLimit(limit + pageSize)}>{t('Show more')}</Button>
      )}
      {groups.length > 0 && (
        <Button className='browser-control browser-more' onClick={() => exportEntriesToExcel(groups.flatMap(([, group]) => group), eventName, names, practiceMatches)}>
          {t('Export to Excel')}
        </Button>
      )}
    </>
  )
}
