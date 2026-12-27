import type { Sport } from '../data'
import { shift } from '../metrics'
import { unsetFormulas, type Variants } from './formulas'
import type { SportProfile } from './sports'
import { bestWindows, type HrBin, type WorkoutAnalysis } from './workout'

export interface Row {
    day: string
    sport: Sport
    durationSec: number
    distanceM?: number
    elevationGainM?: number
    avgHr?: number
    treadmill?: boolean
    /** Its owner said that it was a race. */
    race?: boolean
    analysis?: WorkoutAnalysis
}

// Shares of heart-rate reserve, after Pfitzinger's training intensities. Those ranges overlap, so where one
// ends and the next begins is Split's own cut. src/methods.ts sets the two side by side.
/** Recovery, general aerobic, long run, marathon pace, lactate threshold, VO2max: each zone's lower bound. */
export const zoneBounds = [0, 0.62, 0.7, 0.73, 0.77, 0.88]
/** Pfitzinger's lactate threshold range. */
export const thresholdReserve = { low: 0.77, high: 0.88 } as const
/** Pfitzinger names no first threshold. This is where the recovery range ends. */
export const lt1Reserve = 0.7
/** How near that heart rate counts, and how much time there is enough. */
export const lt1Band = { bpm: 3, minSec: 600 } as const

/** How far back the estimates from speed look, and the max heart rate. */
export const effortDays = 90
export const maxHrDays = 365
/** The efforts critical speed is fitted to, and the fewest that make a line. */
export const criticalFit = { fromSec: 180, toSec: 1800, lengths: 3, workouts: 2 } as const
export const vo2maxMinSec = 300
export const predictMinSec = 600

export interface Heart {
    max: number
    rest: number
}

/** The heart rate, in beats per minute, a share (0 to 1) of the way from rest to max. */
export const atReserve = ({ max, rest }: Heart, share: number) => rest + share * (max - rest)

/** The `days` ending on `asOf`. */
export function within<T extends { day: string }>(items: T[], asOf: string, days: number): T[] {
    const before = shift(asOf, -days)
    return items.filter(item => item.day > before && item.day <= asOf)
}

/** Recent workouts whose speed counts toward the discipline's estimates. */
function outdoor(rows: Row[], asOf: string, profile: SportProfile): Row[] {
    return within(rows, asOf, effortDays).filter(row => !row.treadmill && profile.effortSports.includes(row.sport))
}

/** How close another workout's peak must come. A false reading rarely repeats. */
export const supportBpm = 5

/** The highest peak of the past year that another workout supports. */
export function maxHr(rows: { day: string; analysis?: Pick<WorkoutAnalysis, 'peakHr'> }[], asOf: string): number | undefined {
    const peaks = within(rows, asOf, maxHrDays)
        .flatMap(row => row.analysis?.peakHr ?? [])
        .sort((a, b) => b - a)
    return peaks.find((peak, i) => {
        const next = peaks[i + 1]
        return next !== undefined && peak - next <= supportBpm
    })
}

declare const passed: unique symbol
/** A workout's best speed over a window, run hard enough to show what the athlete can do. */
export interface HardEffort {
    workout: number
    seconds: number
    speed: number
    /** Only `hardEfforts` makes these, so no estimate from speed can skip its rule. */
    [passed]: true
}

/** The best efforts of the last 90 days whose own heart rate reached the threshold range, and all of those in a race. */
export function hardEfforts(rows: Row[], asOf: string, profile: SportProfile, heart: Heart | undefined): HardEffort[] {
    // Without a max heart rate nothing but a race is known to have been hard.
    const floor = heart ? atReserve(heart, thresholdReserve.low) : Infinity
    return outdoor(rows, asOf, profile).flatMap(({ analysis, race }, workout) =>
        bestWindows.flatMap(seconds => {
            const speed = analysis?.best[seconds]
            // Without a heart rate there is no telling an all-out effort from an easy one.
            // Analyses stored before version 2 have no heart rates, whatever the type of a fresh one says.
            const stored: Partial<Pick<WorkoutAnalysis, 'bestHr'>> | undefined = analysis
            const hr = stored?.bestHr?.[seconds]
            return speed && (race || (hr !== undefined && hr >= floor)) ? [{ workout, seconds, speed } as HardEffort] : []
        }),
    )
}

/** Critical speed in m/s from the hard efforts, or undefined when the sport has none or the efforts do not fit a line. */
export const criticalSpeed = (efforts: HardEffort[], profile: SportProfile) => profile.thresholdSpeed && fittedSpeed(efforts)

/** The slope of distance over time through the fastest hard effort of each length, in m/s. It holds for any sport with a speed. */
export function fittedSpeed(efforts: HardEffort[]): number | undefined {
    const all = efforts.filter(e => e.seconds >= criticalFit.fromSec && e.seconds <= criticalFit.toSec)
    const fastest = new Map<number, number>()
    for (const { seconds, speed } of all) fastest.set(seconds, Math.max(speed, fastest.get(seconds) ?? 0))
    if (fastest.size < criticalFit.lengths || new Set(all.map(e => e.workout)).size < criticalFit.workouts) return undefined

    const points = [...fastest].map(([time, speed]) => ({ time, distance: speed * time }))
    const meanTime = points.reduce((sum, p) => sum + p.time, 0) / points.length
    const meanDistance = points.reduce((sum, p) => sum + p.distance, 0) / points.length
    const slope =
        points.reduce((sum, p) => sum + (p.time - meanTime) * (p.distance - meanDistance), 0) /
        points.reduce((sum, p) => sum + (p.time - meanTime) ** 2, 0)
    // Equal speeds give an intercept of zero, give or take rounding.
    return slope > 0 && meanDistance - slope * meanTime > -1e-6 ? slope : undefined
}

/** The best VO2max (ml/kg/min) any long enough hard effort implies, or undefined without one. */
export function vo2maxEstimate(efforts: HardEffort[], profile: SportProfile): number | undefined {
    const formula = profile.vo2max
    if (!formula) return undefined
    const values = efforts.filter(e => e.seconds >= vo2maxMinSec).map(e => formula(e.speed, e.seconds))
    return values.length ? Math.max(...values) : undefined
}

/** The usual speed at the heart rate near the first threshold. */
export function lt1(rows: Row[], asOf: string, heart: Heart, profile: SportProfile): { speed: number; hr: number } | undefined {
    if (!profile.thresholdSpeed) return undefined
    const hr = Math.round(atReserve(heart, lt1Reserve))
    let seconds = 0
    let meters = 0
    for (const row of outdoor(rows, asOf, profile)) {
        // Every week reads all of these again, so a bin is only taken apart when it counts.
        for (const bin of row.analysis?.hr ?? []) {
            // A bin without distance is standing or had no speed.
            if (Math.abs(bin[0] - hr) > lt1Band.bpm || !bin[2]) continue
            seconds += bin[1]
            meters += bin[2]
        }
    }
    return seconds >= lt1Band.minSec ? { speed: meters / seconds, hr } : undefined
}

/** Seconds spent in each heart rate zone, by zone number from the first. Bins that are not numbers are left out. */
export function zoneSeconds(bins: HrBin[], heart: Heart): number[] {
    const zones = zoneBounds.map(() => 0)
    // Below resting heart rate still counts as the first zone.
    const floors = zoneBounds.map((share, i) => (i ? atReserve(heart, share) - 1e-9 : -Infinity))
    for (const [bpm, seconds] of bins) {
        const zone = floors.findLastIndex(floor => bpm >= floor)
        if (zone >= 0) zones[zone] = (zones[zone] ?? 0) + seconds
    }
    return zones
}

interface LoadWeight {
    scale: number
    rate: number
}
/** How steeply Banister's training impulse rises with heart rate. */
export const trimpWeights: Variants<LoadWeight> = {
    women: { scale: 0.86, rate: 1.67 },
    men: { scale: 0.64, rate: 1.92 },
}

/** Banister's training impulse, or nothing when there is no heart rate to judge by. */
export function trimp(
    row: Row,
    max: number,
    restHr: number,
    { scale, rate }: LoadWeight = trimpWeights[unsetFormulas],
): number | undefined {
    if (max <= restHr) return undefined
    const bins: (readonly [bpm: number, seconds: number, ...rest: number[]])[] = row.analysis?.hr.length
        ? row.analysis.hr
        : row.avgHr === undefined
          ? []
          : [[row.avgHr, row.durationSec]]
    if (!bins.length) return undefined
    return bins.reduce((sum, [bpm, seconds]) => {
        const reserve = Math.min(1, Math.max(0, (bpm - restHr) / (max - restHr)))
        return sum + (seconds / 60) * reserve * scale * Math.exp(rate * reserve)
    }, 0)
}

/** Riegel's extrapolation from the best long effort. */
export function predictSeconds(efforts: HardEffort[], distanceM: number, profile: SportProfile): number | undefined {
    const exponent = profile.predictExponent
    if (!exponent) return undefined
    const times = efforts.filter(e => e.seconds >= predictMinSec).map(e => e.seconds * (distanceM / (e.speed * e.seconds)) ** exponent)
    return times.length ? Math.min(...times) : undefined
}

/** From here on a target of two numbers is in hours and minutes. */
const longM = 21000

/** The target of a race in seconds. "1:05" for a swim or a climb is an hour and five minutes when nobody could do it in 65 seconds. */
export function targetSeconds(target: string | undefined, distanceM: number | null, { maxSpeedMps }: SportProfile): number | null {
    const seconds = target ? parseTarget(target, distanceM ?? undefined) : undefined
    if (!seconds) return null
    return distanceM && distanceM < longM && distanceM / seconds > maxSpeedMps ? seconds * 60 : seconds
}

/** Seconds in a target such as `3:10:00`, `43:00`, or `3:10` for a long race. */
export function parseTarget(target: string, distanceM?: number): number | undefined {
    const match = /^(\d{1,3}):([0-5]\d)(?::([0-5]\d))?$/.exec(target.trim())
    if (!match) return undefined
    // The pattern always captures the first two groups.
    const [first, second, third] = [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)]
    // Fifty or more cannot be a half marathon in hours, so `95:00` stays minutes.
    const hours = match[3] !== undefined || ((distanceM ?? 0) >= longM && first < 50)
    const seconds = hours ? first * 3600 + second * 60 + third : first * 60 + second
    return seconds || undefined
}
