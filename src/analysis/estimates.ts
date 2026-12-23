import type { Sport } from '../data'
import { shift } from '../metrics'
import type { SportProfile } from './sports'
import { bestWindows, type HrBin, type WorkoutAnalysis } from './workout'

export interface Row {
    day: string
    sport: Sport
    durationSec: number
    distanceM?: number
    avgHr?: number
    treadmill?: boolean
    analysis?: WorkoutAnalysis
}

/** Lower bound of each heart-rate zone as a fraction of max. */
const zoneBounds = [0, .6, .7, .8, .87, .93]
const lt1Fraction = 0.78
/** Share of the heart-rate reserve an effort must average to count toward the threshold. */
const effortReserve = 0.75

export interface Heart { max: number, rest: number }

/** The `days` ending on `asOf`. */
export function within<T extends {day: string}>(items: T[], asOf: string, days: number): T[] {
    const before = shift(asOf, -days)
    return items.filter(item => item.day > before && item.day <= asOf)
}

/** Recent workouts whose speed counts toward the discipline's estimates. */
function outdoor(rows: Row[], asOf: string, profile: SportProfile): Row[] {
    return within(rows, asOf, 90).filter(row => !row.treadmill && profile.effortSports.includes(row.sport))
}

function efforts(rows: Row[], windows: readonly number[]) {
    return rows.flatMap((row, workout) => windows.flatMap(seconds => {
        const speed = row.analysis?.best[seconds]
        return speed ? [{workout, seconds, speed, hr: row.analysis?.bestHr?.[seconds]}] : []
    }))
}

export function maxHr(rows: Row[], asOf: string): number | undefined {
    const peaks = within(rows, asOf, 365).flatMap(row => row.analysis?.peakHr ?? [])
    return peaks.length ? Math.max(...peaks) : undefined
}

export function criticalSpeed(rows: Row[], asOf: string, profile: SportProfile, heart: Heart | undefined): number | undefined {
    if (!profile.thresholdSpeed || !heart) return undefined
    const floor = heart.rest + effortReserve * (heart.max - heart.rest)
    // Without a heart rate there is no telling an all-out effort from an easy one.
    const all = efforts(outdoor(rows, asOf, profile), bestWindows.filter(t => t >= 180 && t <= 1800))
        .filter(e => e.hr !== undefined && e.hr >= floor)
    const fastest = new Map<number, number>()
    for (const {seconds, speed} of all) fastest.set(seconds, Math.max(speed, fastest.get(seconds) ?? 0))
    if (fastest.size < 3 || new Set(all.map(e => e.workout)).size < 2) return undefined

    const points = [...fastest].map(([time, speed]) => ({time, distance: speed * time}))
    const meanTime = points.reduce((sum, p) => sum + p.time, 0) / points.length
    const meanDistance = points.reduce((sum, p) => sum + p.distance, 0) / points.length
    const slope = points.reduce((sum, p) => sum + (p.time - meanTime) * (p.distance - meanDistance), 0)
        / points.reduce((sum, p) => sum + (p.time - meanTime) ** 2, 0)
    // Equal speeds give an intercept of zero, give or take rounding.
    return slope > 0 && meanDistance - slope * meanTime > -1e-6 ? slope : undefined
}

export function vo2maxEstimate(rows: Row[], asOf: string, profile: SportProfile): number | undefined {
    const formula = profile.vo2max
    if (!formula) return undefined
    const values = efforts(outdoor(rows, asOf, profile), bestWindows.filter(t => t >= 300))
        .map(e => formula(e.speed, e.seconds))
    return values.length ? Math.max(...values) : undefined
}

/** The usual speed at the heart rate near the first threshold. */
export function lt1(rows: Row[], asOf: string, max: number, profile: SportProfile): {speed: number, hr: number} | undefined {
    if (!profile.thresholdSpeed) return undefined
    const hr = Math.round(lt1Fraction * max)
    let seconds = 0
    let meters = 0
    for (const row of outdoor(rows, asOf, profile)) {
        for (const [bpm, time, distance] of row.analysis?.hr ?? []) {
            // A bin without distance is standing or had no speed.
            if (Math.abs(bpm - hr) > 3 || !distance) continue
            seconds += time
            meters += distance
        }
    }
    return seconds >= 600 ? {speed: meters / seconds, hr} : undefined
}

export function zoneSeconds(bins: HrBin[], max: number): number[] {
    const zones = zoneBounds.map(() => 0)
    for (const [bpm, seconds] of bins) zones[zoneBounds.findLastIndex(bound => bpm / max >= bound)] += seconds
    return zones
}

/** Banister's training impulse, or nothing when there is no heart rate to judge by. */
export function trimp(row: Row, max: number, restHr: number): number | undefined {
    if (max <= restHr) return undefined
    const bins = row.analysis?.hr.length ? row.analysis.hr
        : row.avgHr === undefined ? [] : [[row.avgHr, row.durationSec]]
    if (!bins.length) return undefined
    return bins.reduce((sum, [bpm, seconds]) => {
        const reserve = Math.min(1, Math.max(0, (bpm - restHr) / (max - restHr)))
        return sum + seconds / 60 * reserve * 0.64 * Math.exp(1.92 * reserve)
    }, 0)
}

/** Riegel's extrapolation from the best long effort. */
export function predictSeconds(rows: Row[], asOf: string, distanceM: number, profile: SportProfile): number | undefined {
    const exponent = profile.predictExponent
    if (!exponent) return undefined
    const times = efforts(outdoor(rows, asOf, profile), bestWindows.filter(t => t >= 600))
        .map(e => e.seconds * (distanceM / (e.speed * e.seconds)) ** exponent)
    return times.length ? Math.min(...times) : undefined
}

/** Seconds in a target such as `3:10:00`, `43:00`, or `3:10` for a long race. */
export function parseTarget(target: string, distanceM?: number): number | undefined {
    const match = /^(\d{1,3}):([0-5]\d)(?::([0-5]\d))?$/.exec(target.trim())
    if (!match) return undefined
    const [first, second, third] = match.slice(1).map(Number)
    // Fifty or more cannot be a half marathon in hours, so `95:00` stays minutes.
    const hours = match[3] !== undefined || ((distanceM ?? 0) >= 21000 && first < 50)
    const seconds = hours ? first * 3600 + second * 60 + (third || 0) : first * 60 + second
    return seconds || undefined
}
