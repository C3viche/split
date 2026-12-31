/** The words that the Workouts and Year pages share, and those of the Workouts page beside its sentence. Pure, no I/O. */
import { disciplineOf, profiles } from '../analysis/sports'
import { paceScale } from '../analysis/align'
import { averageSecPerKm, coversGround, distance, duration, type Unit } from '../metrics'
import { formatDay, gain, lengthText, sportInfo } from '../ui'
import type { Place, WorkoutRow } from './rows'
import { hasDistance, type Filter, type Kind, type Measure, type Order } from './search'
import { isCounted, kindName } from './sentence'

export const orders: [Order, string][] = [
    ['newest', 'Newest'],
    ['oldest', 'Oldest'],
    ['longest', 'Longest'],
    ['fastest', 'Fastest'],
    ['climb', 'Most climbing'],
]
export const measureNames: Record<Measure, string> = {
    distance: 'Distance',
    pace: 'Pace',
    time: 'Time',
    climb: 'Climbing',
    heartRate: 'Heart rate',
    hour: 'Time of day',
}

/** "28 runs", "1 ride" and "12 workouts". */
export function countText(count: number, kind: Kind) {
    const noun = isCounted(kind) ? kindName(kind).toLowerCase() : 'workouts'
    return [count.toLocaleString('en-US'), count === 1 ? noun.slice(0, -1) : noun] as const
}

/** A sum is read at a glance, so it has a decimal only while it is small. */
export const whole = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: value < 10 ? 1 : 0 })
/** The distance and hours of what was found. No distance where nothing covered any ground. */
export function sums(rows: WorkoutRow[], unit: Unit): { length: string | null; hours: string } {
    let meters = 0,
        seconds = 0
    for (const row of rows) {
        seconds += row.durationSec
        if (coversGround(row)) meters += row.distanceM ?? 0
    }
    return { length: meters ? whole(distance(meters, unit)) + ' ' + unit : null, hours: whole(seconds / 3600) + ' h' }
}
/** The same for a screen reader, which would spell out the short forms. */
export function spokenSums(rows: WorkoutRow[], kind: Kind, unit: Unit) {
    const { length, hours } = sums(rows, unit)
    return [
        countText(rows.length, kind).join(' ') + ' found',
        ...(rows.length && length ? [length.replace(unit, unit === 'mi' ? 'miles' : 'kilometers')] : []),
        ...(rows.length ? [hours.replace('h', 'hours')] : []),
    ].join(', ')
}

const lacking: Record<Measure, string> = {
    distance: 'a distance',
    pace: 'a pace',
    time: 'a time',
    climb: 'climbing',
    heartRate: 'a heart rate',
    hour: 'a time of day',
}
/** How many were left out because they lack what is asked for. */
export function withoutText(without: Partial<Record<Measure, number>>): string | null {
    const parts = (Object.keys(without) as Measure[]).map(
        measure => `${without[measure]!.toLocaleString('en-US')} without ${lacking[measure]}`,
    )
    return parts.length ? 'Left out: ' + parts.join(', ') : null
}

/** What a filter says once it is given up. */
export const loose: Record<Filter, string> = {
    distance: 'Any distance',
    pace: 'Any pace',
    time: 'Any length of time',
    climb: 'Any climbing',
    heartRate: 'Any heart rate',
    hour: 'Any time of day',
    kind: 'Every sport',
    place: 'Anywhere',
    dates: 'All years',
    ids: 'Any route',
    check: 'Any climb',
}

/** Minutes under an hour, and hours and minutes from there. */
export function lengthOfTime(seconds: number) {
    const minutes = Math.round(seconds / 60)
    return minutes < 60 ? minutes + ' min' : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`
}

/** What a workout is known by: its distance and pace, or its time and sport. */
export function lead(row: WorkoutRow, unit: Unit): [strong: string, more: string] {
    if (!coversGround(row) || row.distanceM === undefined) return [lengthOfTime(row.durationSec), sportInfo[row.sport][0]]
    const seconds = averageSecPerKm(row),
        scale = paceScale(profiles[disciplineOf[row.sport]].paceUnit, unit)
    return [lengthText(row.distanceM, unit), seconds === null ? '' : `${scale.format(scale.value(seconds))} ${scale.suffix}`]
}

/** Where it was: a town, the treadmill, or the word that it has no route when one would be expected. */
export function whereText(row: WorkoutRow, places: Place[]): string {
    if (row.treadmill) return 'Treadmill'
    const place = row.place === undefined ? undefined : places[row.place]
    if (place) return place.name
    return row.route || !hasDistance(row.sport) || row.sport === 'swimming' ? '' : 'no route'
}

/** The line under it: the race or sport, the day and the place. A plain run on the road is known by its pace. */
export function about(row: WorkoutRow, places: Place[], withYear: boolean, race?: string): string {
    const day = formatDay(row.day, { weekday: 'short', month: 'short', day: 'numeric', ...(withYear && { year: 'numeric' }) }),
        plain = row.sport === 'road_run' || !coversGround(row) || row.distanceM === undefined
    return [race ?? (plain ? '' : sportInfo[row.sport][0]), day, whereText(row, places)].filter(Boolean).join(', ')
}

export const facts = (row: WorkoutRow, unit: Unit): [string, string][] => [
    ['Time', duration(row.durationSec)],
    ...(row.avgHr === undefined ? [] : [['Heart rate', Math.round(row.avgHr) + ' bpm'] as [string, string]]),
    ...(row.elevationGainM === undefined ? [] : [['Climb', gain(row.elevationGainM, unit)] as [string, string]]),
]

/** What a day held, for the words over the strip. */
export function dayText(rows: WorkoutRow[], unit: Unit): string {
    if (!rows.length) return 'Rest'
    return rows.map(row => `${lead(row, unit)[0]} ${sportInfo[row.sport][0].toLowerCase()}`).join(', ')
}
