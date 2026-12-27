/** How the track page says lengths and times, and how it reads what someone types. */
import { distance, duration, type Unit } from '../metrics'
import { trackLimits } from './model'
import { lapM, mileM, type TrackPlan } from './types'

export const clockText = duration

/** How long something takes, in words. */
export function spanText(seconds: number): string {
    if (seconds < 90) return `${Math.round(seconds)} s`
    const minutes = Math.round(seconds / 60)
    return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

/** A length on the track, in metres, and in miles where it is a mile, or quarters of one for someone who counts in miles. */
export function lengthText(meters: number, unit: Unit): string {
    const miles = Math.round((meters / mileM) * 4) / 4
    // Whole hundreds of metres are never meant as miles, however near they come.
    const inMiles = meters > 1000 && Math.round(meters) % 100 !== 0 && Math.abs(meters - miles * mileM) < 1
    if (inMiles && (unit === 'mi' || miles === 1)) return `${miles} ${miles === 1 ? 'mile' : 'miles'}`
    return meters >= 2000 && meters % 1000 === 0 ? `${meters / 1000} km` : `${Math.round(meters)} m`
}
export const distanceText = (meters: number, unit: Unit) => `${distance(meters, unit).toFixed(1)} ${unit}`
/** Someone's week, to the nearest whole mile or kilometer. */
export function weekText(meters: number, unit: Unit): string {
    const count = Math.round(distance(meters, unit))
    return `${count} ${unit === 'km' ? 'km' : count === 1 ? 'mile' : 'miles'}`
}

export const halfMarathonM = 21097.5
export const raceText = (meters: number, unit: Unit) => (Math.abs(meters - halfMarathonM) < 60 ? 'half marathon' : lengthText(meters, unit))

export const paceUnits = {
    lap: { label: 'a lap', meters: lapM },
    mile: { label: 'a mile', meters: mileM },
    km: { label: 'a km', meters: 1000 },
}
export type PaceUnit = keyof typeof paceUnits
export const paceText = (speed: number, by: PaceUnit) => clockText(paceUnits[by].meters / speed)

/** Metres in "800", "800 m", "1,500", "1k", "1.5 miles" or "2 laps". A small number alone is in the member's unit. */
export function readLength(text: string, unit: Unit): number | undefined {
    const plain = text
        .trim()
        .toLowerCase()
        // A comma before three digits and no unit but metres parts the thousands. Any other one is a decimal comma.
        .replace(/^(\d{1,2}),(\d{3})(?=\D*$)(?!\s*(k|mi|l))/, '$1$2')
        .replace(',', '.')
    const match = /^(\d*\.?\d+)\s*(m|meters?|metres?|k|km|mi|miles?|laps?)?$/.exec(plain)
    if (!match) return undefined
    const count = Number(match[1]),
        small = count < 10 || (count < 26 && count % 1 !== 0),
        named = match[2] ?? (small ? unit : 'm')
    return count * (named.startsWith('k') ? 1000 : named.startsWith('mi') ? mileM : named.startsWith('l') ? lapM : 1)
}
export const readRace = (text: string, unit: Unit) => (/^half\b/i.test(text.trim()) ? halfMarathonM : readLength(text, unit))

/** Seconds in "1:27", "1:31:35", "90 s" or "2 min", and in "127" and "13135", because the number keys of a phone have no colon. */
export function readTime(text: string): number | undefined {
    const plain = text.trim().toLowerCase().replace(',', '.')
    const clock = /^(?:(\d):?(?=\d\d:?\d\d$))?(\d{1,2}):?([0-5]\d)$/.exec(plain)
    if (clock && (clock[1] === undefined || Number(clock[2]) < 60))
        return Number(clock[1] ?? 0) * 3600 + Number(clock[2]) * 60 + Number(clock[3])
    const named = /^(\d*\.?\d+)\s*(s|sec|seconds?|min|minutes?)$/.exec(plain)
    if (named) return Number(named[1]) * (named[2]!.startsWith('m') ? 60 : 1)
    return /^\d\d$/.test(plain) ? Number(plain) : undefined
}

/** What a typed rest changes in the plan. A number alone is a distance or a time, whichever the plan goes by. */
export function readRest(text: string, plan: TrackPlan, unit: Unit): Partial<TrackPlan> | undefined {
    const byDistance = plan.restBy === 'distance' && !plan.stand,
        meters = /^\d+$/.test(text.trim()) && !byDistance ? undefined : readLength(text, unit)
    if (meters !== undefined) return meters <= trackLimits.restM.high ? { stand: false, restBy: 'distance', restM: meters } : undefined
    const seconds = readTime(text)
    if (seconds === undefined || seconds > trackLimits.restSec.high) return undefined
    return { restSec: seconds, ...(plan.stand ? {} : { restBy: 'time' }) }
}
