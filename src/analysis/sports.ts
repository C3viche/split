import { SportSchema, type Sport } from '../data'
import { isRun } from '../metrics'

export type Discipline = 'run' | 'ride' | 'swim' | 'other'

export const disciplineOf = Object.fromEntries(
    SportSchema.options.map(sport => [
        sport,
        isRun(sport) ? 'run' : sport === 'cycling' ? 'ride' : sport === 'swimming' ? 'swim' : 'other',
    ]),
) as Record<Sport, Discipline>

export interface SportProfile {
    label: string
    paceUnit: 'per_km' | 'per_100m' | 'speed'
    /** Whose speed and power count toward best efforts. */
    effortSports: Sport[]
    /** Faster is a dropout. */
    maxSpeedMps: number
    vo2max?: (speedMps: number, seconds: number) => number
    thresholdSpeed?: (vo2max: number) => number
    predictExponent?: number
    /** Moving seconds after which the first and last quarter of a workout are compared. */
    formMinSec?: number
    /** Heartbeats spent on each kilometre of a steady effort. */
    cardiacCost?: (avgHr: number, durationSec: number, distanceM: number) => number
    raceDistances: [RegExp, number][]
}

const beatsPerKm = (avgHr: number, durationSec: number, distanceM: number) => (avgHr * durationSec) / 60 / (distanceM / 1000)

// Daniels–Gilbert: oxygen cost of running at v m/min is a + b·v + c·v².
export const cost = { a: -4.6, b: 0.182258, c: 0.000104 }
/** The share of VO2max that can be held for t minutes: base + Σ scale·e^(−rate·t). */
export const sustained = { base: 0.8, slow: { scale: 0.1894393, rate: 0.012778 }, fast: { scale: 0.2989558, rate: 0.1932605 } }
/** The top of Daniels' threshold range, 83 to 88% of VO2max. */
export const thresholdShare = 0.88
/** Riegel's exponent. */
export const enduranceExponent = 1.06
/** From how the speed of swimming records falls with time, to the power 0.043 for men and 0.030 for women: 1 / (1 − 0.0365). */
export const swimExponent = 1.04
export const formMinSec = 2700

/** The oxygen that running at a speed costs, in ml/kg/min. */
export function oxygenAt(speedMps: number): number {
    const v = speedMps * 60
    return cost.a + cost.b * v + cost.c * v * v
}

/** VO2max implied by an all-out effort. */
export function vdot(speedMps: number, seconds: number): number {
    const minutes = seconds / 60
    const { base, slow, fast } = sustained
    const fraction = base + slow.scale * Math.exp(-slow.rate * minutes) + fast.scale * Math.exp(-fast.rate * minutes)
    return oxygenAt(speedMps) / fraction
}

/** Speed in m/s whose oxygen cost is this share of VO2max. */
export function speedAt(vo2max: number, share: number): number {
    const c = cost.a - share * vo2max
    return (-cost.b + Math.sqrt(cost.b * cost.b - 4 * cost.c * c)) / (2 * cost.c) / 60
}

/** Speed in m/s whose oxygen cost is 88% of VO2max. */
export const thresholdSpeed = (vo2max: number) => speedAt(vo2max, thresholdShare)

/** People enter the swim and the ride of a triathlon by its name. */
const halfIronman = /\b(half[\s-]*ironman|70\.3)\b/i

export const profiles: Record<Discipline, SportProfile> = {
    run: {
        label: 'Running',
        paceUnit: 'per_km',
        effortSports: ['road_run', 'track_run'],
        maxSpeedMps: 12,
        vo2max: vdot,
        thresholdSpeed,
        predictExponent: enduranceExponent,
        formMinSec,
        cardiacCost: beatsPerKm,
        // A number before "mile" or "5K" would make it another distance.
        raceDistances: [
            [/\bhalf[\s-]*marathon\b/i, 21097.5],
            [/(?<!ultra[\s-]*)\bmarathon\b/i, 42195],
            [/(?<![\d.,])10\s?(k|km|,?000\s?m)\b/i, 10000],
            [/(?<![\d.,])5\s?(k|km|,?000\s?m)\b/i, 5000],
            [/(?<![\d.,])1,?500\s?m(et(er|re)s?)?\b/i, 1500],
            [/(?<!([02-9]|\d\d|half|quarter)[\s-]*)\bmile\b/i, 1609.344],
        ],
    },
    ride: {
        label: 'Cycling',
        paceUnit: 'speed',
        effortSports: ['cycling'],
        maxSpeedMps: 30,
        raceDistances: [
            [/\balpe\s+d['’]?\s?huez\b/i, 13800],
            [/\broubaix\b/i, 170000],
            [halfIronman, 90100],
            [/\b(ironman|kona)\b/i, 180200],
        ],
    },
    swim: {
        label: 'Swimming',
        paceUnit: 'per_100m',
        effortSports: ['swimming'],
        maxSpeedMps: 3,
        predictExponent: swimExponent,
        raceDistances: [
            [/(?<![\d.,])10\s?(k|km|,?000\s?m)\b/i, 10000],
            [/(?<![\d.,])5\s?(k|km|,?000\s?m)\b/i, 5000],
            [/(?<![\d.,])1,?500\s?m(et(er|re)s?)?\b/i, 1500],
            [halfIronman, 1900],
            [/\b(ironman|kona)\b/i, 3800],
            [/\balcatraz\b/i, 2414],
            [/\b(bosphorus|bosporus|boğaziçi)\b/i, 6500],
        ],
    },
    other: { label: 'Other', paceUnit: 'speed', effortSports: ['hiking'], maxSpeedMps: 30, raceDistances: [] },
}

/** The distance an event name stands for. Obstacle courses vary too much to have one. */
export function raceDistance(event: string, discipline: Discipline = 'run'): number | undefined {
    if (/spartan|obstacle|mudder|\bocr\b/i.test(event)) return undefined
    return profiles[discipline].raceDistances.find(([name]) => name.test(event))?.[1]
}
