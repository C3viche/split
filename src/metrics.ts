import type { NormalizedActivity, Sport } from './data'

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

export function isRun(sport: Sport): boolean {
    return sport === 'road_run' || sport === 'track_run' || sport === 'trail_run' || sport === 'ocr'
}

export function localDay(activity: NormalizedActivity): string {
    const local = Date.parse(activity.startTimeUtc) + activity.tzOffsetMinutes * 60_000
    return new Date(local).toISOString().slice(0, 10)
}

export function shift(day: string, days: number): string {
    const date = new Date(day)
    date.setUTCDate(date.getUTCDate() + days)
    return date.toISOString().slice(0, 10)
}

export function monday(day: string): string {
    const sinceMonday = (new Date(day).getUTCDay() + 6) % 7
    return shift(day, -sinceMonday)
}

const metersPerUnit = { km: 1000, mi: 1609.344 }

export function distance(meters: number, unit: Unit): number {
    return meters / metersPerUnit[unit]
}

function minutesAndSeconds(seconds: number): string {
    return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}

export function duration(seconds: number): string {
    const rounded = Math.round(seconds)
    if (rounded < 3600) return minutesAndSeconds(rounded)
    return Math.floor(rounded / 3600) + ':' + minutesAndSeconds(rounded % 3600).padStart(5, '0')
}

export function pace(secondsPerKm: number, unit: Unit): string {
    return minutesAndSeconds(Math.round(secondsPerKm * metersPerUnit[unit] / 1000))
}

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
        paceSecPerKm: distanceM ? runningSeconds * 1000 / distanceM : null,
        elevationM,
        partialElevation: missingElevation && elevationM !== null,
    }
}

export function series(items: NormalizedActivity[], today: string, days: number, cumulative: boolean): Point[] {
    const byDay = new Map<string, NormalizedActivity[]>()
    for (const item of items) {
        const day = localDay(item)
        const list = byDay.get(day)
        if (list) list.push(item)
        else byDay.set(day, [item])
    }

    // Start at the first visible week's Monday so the initial point includes earlier workouts.
    const first = shift(today, 1 - days)
    const points: Point[] = []
    const week: NormalizedActivity[] = []
    for (let day = cumulative ? monday(first) : first; day <= today; day = shift(day, 1)) {
        if (new Date(day).getUTCDay() === 1) week.length = 0
        const workouts = byDay.get(day) ?? []
        if (cumulative) week.push(...workouts)
        if (day < first) continue
        const daily = summarize(workouts)
        points.push({
            day,
            daily,
            total: cumulative ? summarize(week) : daily,
            sports: [...new Set(workouts.map(item => item.sport))],
        })
    }
    return points
}
