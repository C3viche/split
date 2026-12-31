import { needsDistance, type DashboardData, type NormalizedActivity, type Sport } from './data'

export type Unit = 'km' | 'mi'
export type Metric = 'distance' | 'time'

export interface Summary {
    distanceM: number | null
    durationSec: number
    paceSecPerKm: number | null
    elevationM: number | null
    partialElevation: boolean
    count: number
}

export interface Point {
    day: string
    daily: Summary
    total: Summary
    sports: Sport[]
}

/** Whether the sport is a kind of run. */
export function isRun(sport: Sport): boolean {
    return sport === 'road_run' || sport === 'track_run' || sport === 'trail_run' || sport === 'ocr'
}

/** Many sports are not about covering ground, and their watch records none or next to none. */
export const coversGround = ({ sport, distanceM }: Pick<NormalizedActivity, 'sport' | 'distanceM'>) =>
    sport !== 'strength' && (needsDistance(sport) || !!distanceM)

/** The average pace, from distance and time where the watch gave none. Null without a distance. */
export function averageSecPerKm(item: Pick<NormalizedActivity, 'sport' | 'distanceM' | 'durationSec' | 'avgPaceSecPerKm'>): number | null {
    if (!coversGround(item)) return null
    return item.avgPaceSecPerKm ?? (item.distanceM ? (item.durationSec * 1000) / item.distanceM : null)
}

/** The calendar day (YYYY-MM-DD) the workout began on at the place it was done, from its UTC start and offset. */
export function localDay(activity: NormalizedActivity): string {
    const local = Date.parse(activity.startTimeUtc) + activity.tzOffsetMinutes * 60_000
    return new Date(local).toISOString().slice(0, 10)
}

/** The time zone of this browser or device. */
export const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

/** The date it is now in a time zone, or in UTC when the zone is missing or unknown. */
export function todayIn(zone: string | undefined, now = new Date()) {
    const day = (timeZone: string) =>
        Object.fromEntries(
            new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
                .formatToParts(now)
                .map(part => [part.type, part.value]),
        )
    let parts = day('UTC')
    try {
        if (zone) parts = day(zone)
    } catch {
        /* A zone this runtime does not know. */
    }
    return `${parts.year}-${parts.month}-${parts.day}`
}

/** A YYYY-MM-DD day moved by whole days, which may be negative. */
export function shift(day: string, days: number): string {
    const date = new Date(day)
    date.setUTCDate(date.getUTCDate() + days)
    return date.toISOString().slice(0, 10)
}

/** The Monday of the week that holds a YYYY-MM-DD day, as a YYYY-MM-DD day. */
export function monday(day: string): string {
    const sinceMonday = (new Date(day).getUTCDay() + 6) % 7
    return shift(day, -sinceMonday)
}

export const metersPerUnit = { km: 1000, mi: 1609.344 }

/** Meters in kilometers or miles. */
export function distance(meters: number, unit: Unit): number {
    return meters / metersPerUnit[unit]
}

function minutesAndSeconds(seconds: number): string {
    return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}

/** Seconds as m:ss under an hour, and h:mm:ss from there. */
export function duration(seconds: number): string {
    const rounded = Math.round(seconds)
    if (rounded < 3600) return minutesAndSeconds(rounded)
    return Math.floor(rounded / 3600) + ':' + minutesAndSeconds(rounded % 3600).padStart(5, '0')
}

/** A pace given in seconds per kilometer, as m:ss per kilometer or per mile. */
export function pace(secondsPerKm: number, unit: Unit): string {
    return minutesAndSeconds(Math.round((secondsPerKm * metersPerUnit[unit]) / 1000))
}

/**
 * Totals of some workouts. Distance, pace and elevation count runs only. A run without a distance makes the distance null,
 * and some runs without elevation make the climb partial.
 */
export function summarize(items: NormalizedActivity[]): Summary {
    let durationSec = 0
    let runningSeconds = 0
    let distanceM: number | null = 0
    let elevationM: number | null = null
    let missingElevation = false

    for (const item of items) {
        durationSec += item.durationSec
        if (!isRun(item.sport)) continue
        if (item.distanceM == null) distanceM = null
        else if (distanceM !== null && item.distanceM > 0) {
            distanceM += item.distanceM
            runningSeconds += item.durationSec
        }
        if (item.elevationGainM == null) missingElevation = true
        else elevationM = (elevationM ?? 0) + item.elevationGainM
    }

    return {
        count: items.length,
        distanceM,
        durationSec,
        paceSecPerKm: distanceM ? (runningSeconds * 1000) / distanceM : null,
        elevationM,
        partialElevation: missingElevation && elevationM !== null,
    }
}

function points<T>(
    entries: T[],
    dayOf: (entry: T) => string,
    total: (entries: T[]) => Summary,
    sports: (entries: T[]) => Sport[],
    today: string,
    days: number,
    cumulative: boolean,
): Point[] {
    const byDay = new Map<string, T[]>()
    for (const entry of entries) {
        const day = dayOf(entry)
        const list = byDay.get(day)
        if (list) list.push(entry)
        else byDay.set(day, [entry])
    }

    // Start at the first visible week's Monday so the initial point includes earlier workouts.
    const first = shift(today, 1 - days)
    const result: Point[] = []
    const week: T[] = []
    for (let day = cumulative ? monday(first) : first; day <= today; day = shift(day, 1)) {
        if (new Date(day).getUTCDay() === 1) week.length = 0
        const found = byDay.get(day) ?? []
        if (cumulative) week.push(...found)
        if (day < first) continue
        const daily = total(found)
        result.push({ day, daily, total: cumulative ? total(week) : daily, sports: sports(found) })
    }
    return result
}

/**
 * One point for each of the `days` days that end today. `daily` is that day's totals, and when `cumulative` is set `total` is
 * the week so far, which starts again each Monday.
 */
export function series(items: NormalizedActivity[], today: string, days: number, cumulative: boolean): Point[] {
    return points(items, localDay, summarize, found => [...new Set(found.map(item => item.sport))], today, days, cumulative)
}

/** One day's totals, of a member who shows their mileage and not their workouts. */
export type DayTotal = NonNullable<DashboardData['volume']>[number]

/** Daily totals added up. Which workouts made them, and at what pace, is not known. */
export function totalDays(days: DayTotal[]): Summary {
    let durationSec = 0
    let distanceM: number | null = 0
    let elevationM: number | null = null
    for (const day of days) {
        durationSec += day.durationSec
        distanceM = distanceM === null || day.distanceM === null ? null : distanceM + day.distanceM
        if (day.elevationM !== null) elevationM = (elevationM ?? 0) + day.elevationM
    }
    const partialElevation = elevationM !== null && days.some(day => day.partialElevation)
    // The count only says that there was training on these days.
    return { count: days.length, distanceM, durationSec, paceSecPerKm: null, elevationM, partialElevation }
}

export function volumeSeries(volume: DayTotal[], today: string, days: number, cumulative: boolean): Point[] {
    return points(
        volume,
        day => day.date,
        totalDays,
        () => [],
        today,
        days,
        cumulative,
    )
}
