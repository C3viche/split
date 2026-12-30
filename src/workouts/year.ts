/** One year added up from the same rows that the search finds, so that the two cannot disagree. */
import type { Sport } from '../data'
import { coversGround, isRun, shift } from '../metrics'
import { disciplineOf } from '../analysis/sports'
import type { WorkoutRow } from './rows'
import { older } from './search'

/** Runs, rides and swims are each one row, and every other sport is its own. */
export type YearKind = 'run' | 'ride' | 'swim' | Sport

export interface YearSum {
    durationSec: number
    daysTrained: number
    /** Days of the year up to its end, today or `until`. */
    daysSoFar: number
    /** The same days of the year before. Null when that year has no workouts. */
    before: { durationSec: number } | null
    /** Run, ride and swim, then the others by time. */
    kinds: { kind: YearKind; count: number; distanceM: number; withoutDistance: number; durationSec: number }[]
    climbM: number
    withoutRoute: number
    /** All twelve, as YYYY-MM. */
    months: { month: string; runM: number; durationSec: number }[]
    /** The days with a workout, in order. */
    days: { day: string; kinds: { kind: YearKind; durationSec: number }[]; ids: string[] }[]
}

const yearIn = (day: string) => Number(day.slice(0, 4))
const total = (rows: WorkoutRow[], value: (row: WorkoutRow) => number) => rows.reduce((sum, row) => sum + value(row), 0)
const seconds = (row: WorkoutRow) => row.durationSec
const metersOf = (row: WorkoutRow) => (coversGround(row) ? row.distanceM : undefined)
const kindIn = ({ sport }: WorkoutRow): YearKind => {
    const discipline = disciplineOf[sport]
    return discipline === 'other' ? sport : discipline
}

/** The years with workouts, latest first. */
export const yearsWith = (rows: WorkoutRow[]) => [...new Set(rows.map(row => yearIn(row.day)))].sort((a, b) => b - a)

/** January and February look back on the year that just ended, if there is something to see. */
export function yearToOpen(today: string, years: number[]): number {
    const year = yearIn(today)
    return Number(today.slice(5, 7)) <= 2 && years.includes(year - 1) ? year - 1 : year
}

function groupBy<K>(rows: WorkoutRow[], key: (row: WorkoutRow) => K): Map<K, WorkoutRow[]> {
    const groups = new Map<K, WorkoutRow[]>()
    for (const row of rows) {
        const group = groups.get(key(row))
        if (group) group.push(row)
        else groups.set(key(row), [row])
    }
    return groups
}

const order: YearKind[] = ['run', 'ride', 'swim']
function kindsOf(rows: WorkoutRow[]) {
    const place = (kind: YearKind) => (order.includes(kind) ? order.indexOf(kind) : order.length)
    return [...groupBy(rows, kindIn)]
        .map(([kind, own]) => ({
            kind,
            count: own.length,
            distanceM: total(own, row => metersOf(row) ?? 0),
            withoutDistance: own.filter(row => metersOf(row) === undefined).length,
            durationSec: total(own, seconds),
        }))
        .sort((a, b) => place(a.kind) - place(b.kind) || b.durationSec - a.durationSec)
}

/** The sum of a year up to `until`, or up to today. */
export function yearOf(rows: WorkoutRow[], year: number, today: string, until?: string): YearSum {
    const first = year + '-01-01',
        last = year + '-12-31'
    const all = rows.filter(row => yearIn(row.day) === year).sort(older)
    // Where it is already tomorrow, a workout can lie one day after today.
    const tomorrow = shift(today, 1)
    const now = until ?? (all.some(row => row.day === tomorrow) ? tomorrow : today)
    const end = now < last ? now : last
    const done = all.filter(row => row.day <= end)

    // As text, February 29 lies between February 28 and March 1 in every year.
    const sameDay = year - 1 + end.slice(4)
    const earlier = rows.filter(row => yearIn(row.day) === year - 1)
    const byDay = groupBy(done, row => row.day)

    return {
        durationSec: total(done, seconds),
        daysTrained: byDay.size,
        daysSoFar: end < first ? 0 : Math.round((Date.parse(end) - Date.parse(first)) / 86_400_000) + 1,
        before: earlier.length
            ? {
                  durationSec: total(
                      earlier.filter(row => row.day <= sameDay),
                      seconds,
                  ),
              }
            : null,
        kinds: kindsOf(done),
        climbM: total(done, row => row.elevationGainM ?? 0),
        withoutRoute: done.filter(row => !row.route).length,
        months: Array.from({ length: 12 }, (_, i) => {
            const month = `${year}-${String(i + 1).padStart(2, '0')}`,
                own = done.filter(row => row.day.startsWith(month))
            return { month, runM: total(own, row => (isRun(row.sport) ? (metersOf(row) ?? 0) : 0)), durationSec: total(own, seconds) }
        }),
        days: [...byDay].map(([day, own]) => ({
            day,
            kinds: kindsOf(own).map(({ kind, durationSec }) => ({ kind, durationSec })),
            ids: own.map(row => row.id),
        })),
    }
}
