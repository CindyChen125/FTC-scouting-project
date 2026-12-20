import * as XLSX from 'xlsx'
import { translate as t, dateTime } from '../i18n'
import { displayUserName, matchDisplayLabel, MatchScoutEntry } from '../types/scouting'
import { gameForEntry } from '../games'
import {
  PitEntry,
  optionLabel,
  formatPitAuto,
  formatColorSort,
  DRIVETRAIN_OPTIONS,
  BALL_OPTIONS,
  ROLE_OPTIONS
} from '../types/pit'

const fileStem = (eventName: string) => {
  const safeEventName = eventName.replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '').slice(0, 40)
  return `${safeEventName}_${new Date().toISOString().slice(0, 10)}`
}

// Writes rows to a downloaded .xlsx, sizing each column to its header or
// longest value, within reason.
function writeWorkbook(rows: Record<string, string | number>[], sheetName: string, fileName: string) {
  rows = rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [t(key), value])))
  const worksheet = XLSX.utils.json_to_sheet(rows)
  const headers = rows.length > 0 ? Object.keys(rows[0]) : []
  worksheet['!cols'] = headers.map((h) => ({
    wch: Math.min(40, Math.max(8, h.length + 2, ...rows.map((r) => String(r[h] ?? '').length + 2)))
  }))
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, worksheet, t(sheetName).replace(/[\/\\?*\[\]:]/g, ' ').slice(0, 31))
  XLSX.writeFile(workbook, `${fileName}.xlsx`)
}

// Exports whatever entries are passed in (already filtered by event/search
// by the caller) to a downloaded .xlsx file — one row per scouted team+match.
// Callers pass one event at a time, so every row has the same game columns.
export function exportEntriesToExcel(
  entries: MatchScoutEntry[],
  eventName: string,
  // user id -> display name, so a renamed scout exports under their current name
  names: Record<string, string> = {},
  practiceMatches?: ReadonlySet<string>
) {
  const rows = entries.map((e) => ({
    'Match ID': matchDisplayLabel(e.matchId, practiceMatches),
    'Team #': e.teamNumber,
    'Alliance': t(e.alliance === 'red' ? 'Red' : 'Blue'),
    'Scout': displayUserName((e.scoutedBy && names[e.scoutedBy]) || e.scoutName || ''),
    'Edited By':
      e.lastEditedBy && e.lastEditedBy !== e.scoutedBy ? names[e.lastEditedBy] || '' : '',
    'Updated': dateTime(e.updatedAt),
    ...gameForEntry(e).exportColumns(e),
    'Overall Notes': e.overallNotes || ''
  }))

  writeWorkbook(rows, 'Scouting Data', `scouting_${fileStem(eventName)}`)
}

// Pit profiles for one event, one row per team.
export function exportPitToExcel(
  entries: PitEntry[],
  eventName: string,
  names: Record<string, string> = {}
) {
  const rows = entries.map((e) => ({
    'Team #': e.teamNumber,
    'Scout': displayUserName((e.scoutedBy && names[e.scoutedBy]) || e.scoutName || ''),
    'Updated': dateTime(e.updatedAt),
    'Drivetrain': optionLabel(DRIVETRAIN_OPTIONS, e.data.drivetrain),
    'Shoots Into Hive': optionLabel(BALL_OPTIONS, e.data.hiveBalls),
    'Scores Flowers': optionLabel(BALL_OPTIONS, e.data.flowerBalls),
    'Rejects Opponent Nectar': formatColorSort(e.data.colorSort),
    'Auto': formatPitAuto(e.data.autoActions),
    'Preferred Role': optionLabel(ROLE_OPTIONS, e.data.role),
    'Notes': e.data.notes || ''
  }))
  writeWorkbook(rows, 'Pit Scouting', `pit_${fileStem(eventName)}`)
}
