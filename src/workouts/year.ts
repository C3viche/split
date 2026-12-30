/** One year added up from the same rows that the search finds, so that the two cannot disagree. */
import type { Sport } from '../data'
import { averageSecPerKm, coversGround, distance, isRun, monday, shift } from '../metrics'
import { disciplineOf } from '../analysis/sports'
import type { Place, WorkoutRow } from './rows'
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
    /** The races in order, then one of each other kind that there is. */
    moments: Moment[]
}

/**
 * `value` is in seconds for a race, in seconds per kilometer for the fastest run, and otherwise in meters.
 * `name` is that of the race or place. `from` and `to` are the first and last day.
 */
export interface Moment {
    kind: 'race' | 'week' | 'longestRun' | 'mostClimb' | 'fastestRun' | 'longestRide' | 'longestSwim' | 'farthest'
    ids: string[]
    name?: string
    value: number
    from: string
    to: string
}

/** A shorter run is no measure of a year. */
const fastFromKm = 5
/** Less climbing than this is no moment. */
const hillyM = 100
const awayM = 100_000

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

/** The sum of a year up to `until`, or up to today. `places` are those that the rows point into. */
export function yearOf(
    rows: WorkoutRow[],
    year: number,
    today: string,
    races: { activity: string; name: string }[],
    places: Place[],
    until?: string,
): YearSum {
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
        moments: momentsOf(done, races, places, homeOf(all), first, last),
    }
}

/** The place used most in the whole year, so that it stays the same while the year plays. */
function homeOf(rows: WorkoutRow[]): number | undefined {
    const [home] = [...groupBy(rows, row => row.place)].filter(([place]) => place !== undefined).sort(([, a], [, b]) => b.length - a.length)
    return home?.[0]
}

/** `rows` in order of time, which decides between equals. */
function momentsOf(
    rows: WorkoutRow[],
    races: { activity: string; name: string }[],
    places: Place[],
    home: number | undefined,
    first: string,
    last: string,
): Moment[] {
    const names = new Map(races.map(race => [race.activity, race.name]))
    const moments: Moment[] = rows.flatMap(row => {
        const name = names.get(row.id)
        return name === undefined ? [] : [{ kind: 'race', ids: [row.id], name, value: row.durationSec, from: row.day, to: row.day }]
    })
    /** Adds the workout with the highest score. A null score takes no part. */
    const add = (kind: Moment['kind'], among: WorkoutRow[], value: (row: WorkoutRow) => number | null | undefined, lowest = false) => {
        let best: { row: WorkoutRow; value: number } | undefined
        for (const row of among) {
            const own = value(row)
            if (own && (!best || (lowest ? own < best.value : own > best.value))) best = { row, value: own }
        }
        if (best) moments.push({ kind, ids: [best.row.id], value: best.value, from: best.row.day, to: best.row.day })
    }

    const runs = rows.filter(row => isRun(row.sport)),
        // A race has its own moment. Counted here too, it would hide the best of the training.
        training = runs.filter(row => !names.has(row.id))

    let week: { from: string; meters: number; rows: WorkoutRow[] } | undefined
    for (const [from, ran] of groupBy(runs, row => monday(row.day))) {
        const meters = total(ran, row => metersOf(row) ?? 0)
        if (meters > (week?.meters ?? 0)) week = { from, meters, rows: ran }
    }
    if (week) {
        const to = shift(week.from, 6)
        moments.push({
            kind: 'week',
            ids: week.rows.map(row => row.id),
            value: week.meters,
            // Across New Year only the days that were counted.
            from: week.from < first ? first : week.from,
            to: to > last ? last : to,
        })
    }
    add('longestRun', training, metersOf)
    add('mostClimb', runs, row => ((row.elevationGainM ?? 0) >= hillyM ? row.elevationGainM : null))
    add(
        'fastestRun',
        // As it reads, because a watch gives a measured 5 km as 4.98.
        training.filter(row => Number(distance(metersOf(row) ?? 0, 'km').toFixed(1)) >= fastFromKm),
        averageSecPerKm,
        true,
    )
    add(
        'longestRide',
        rows.filter(row => disciplineOf[row.sport] === 'ride'),
        metersOf,
    )
    add(
        'longestSwim',
        rows.filter(row => disciplineOf[row.sport] === 'swim'),
        metersOf,
    )

    const base = home === undefined ? undefined : places[home]
    if (!base) return moments
    let far: { place: Place; meters: number; rows: WorkoutRow[] } | undefined
    for (const [index, there] of groupBy(rows, row => row.place)) {
        const place = index === undefined ? undefined : places[index]
        if (!place) continue
        const meters = apart(base, place)
        if (meters > (far?.meters ?? awayM)) far = { place, meters, rows: there }
    }
    const start = far?.rows[0],
        end = far?.rows.at(-1)
    if (far && start && end)
        moments.push({
            kind: 'farthest',
            ids: far.rows.map(row => row.id),
            name: far.place.name,
            value: far.meters,
            from: start.day,
            to: end.day,
        })
    return moments
}

const radians = Math.PI / 180
/** Meters between two places along the surface. */
function apart(a: Place, b: Place): number {
    const north = Math.sin(((b.lat - a.lat) * radians) / 2),
        east = Math.sin(((b.lng - a.lng) * radians) / 2)
    const part = north * north + Math.cos(a.lat * radians) * Math.cos(b.lat * radians) * east * east
    return 2 * 6_371_000 * Math.asin(Math.sqrt(Math.min(1, part)))
}
