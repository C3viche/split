/** Distances and times of a plan, as they are typed and shown. Stored in metres and seconds. */
import { duration, type Unit } from './metrics'
import { RangeSchema, type PlanSport, type Range, type Strides } from './plan'

/** Swims are measured in metres, or in yards by those who think in miles. */
export type LengthUnit = Unit | 'm' | 'yd'
export const unitOf = (sport: PlanSport, unit: Unit): LengthUnit => (sport !== 'swim' ? unit : unit === 'mi' ? 'yd' : 'm')
const metersIn: Record<LengthUnit, number> = { km: 1000, mi: 1609.344, m: 1, yd: 0.9144 }

/** A distance in the viewer's unit, without the unit. What was typed as 9 mi comes back as 9. */
export function amount(meters: number, sport: PlanSport, unit: Unit, digits = sport === 'swim' ? 0 : 2): string {
    const name = unitOf(sport, unit)
    return (meters / metersIn[name]).toLocaleString('en-US', { maximumFractionDigits: digits })
}
export const length = (meters: number, sport: PlanSport, unit: Unit, digits?: number) =>
    amount(meters, sport, unit, digits) + ' ' + unitOf(sport, unit)

/** "9" or "9–13". */
export function rangeAmount({ min, max }: Range, sport: PlanSport, unit: Unit): string {
    const [from, to] = [amount(min, sport, unit), amount(max, sport, unit)]
    return from === to ? to : from + '–' + to
}
export const rangeText = (range: Range, sport: PlanSport, unit: Unit) => rangeAmount(range, sport, unit) + ' ' + unitOf(sport, unit)

/** 9.5, 9,5 and 1,500. */
function number(text: string) {
    const plain = /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(text) ? text.replaceAll(',', '') : text.replace(',', '.')
    return /^(\d+\.?\d*|\.\d+)$/.test(plain) ? Number(plain) : NaN
}
const units: Record<string, LengthUnit> = { mi: 'mi', mile: 'mi', miles: 'mi', km: 'km', k: 'km', m: 'm', yd: 'yd', yds: 'yd', yards: 'yd' }

/**
 * A distance as typed: "9", "9-13", "9 to 13" or "15 km". Nothing typed is undefined, and null is what cannot be read.
 * Text that still says what is `stored` keeps the stored metres, so looking at a plan in the other unit never changes it.
 */
export function readRange(text: string, sport: PlanSport, unit: Unit, stored?: Range): Range | undefined | null {
    const typed = text.trim().toLowerCase()
    if (!typed) return undefined
    if (stored && typed === rangeAmount(stored, sport, unit)) return stored
    const match = /^([\d.,]+)\s*(?:(?:-|–|—|to)\s*([\d.,]+))?\s*([a-z]*)$/.exec(typed)
    const scale = match && metersIn[match[3] ? ((units[match[3]] ?? 'none') as LengthUnit) : unitOf(sport, unit)]
    if (!match || !scale) return null
    const min = number(match[1]!) * scale
    return RangeSchema.safeParse({ min, max: match[2] === undefined ? min : number(match[2]) * scale }).data ?? null
}

/**
 * A time as typed: "45" is minutes, "48:30" minutes and seconds, "1:12:05" with hours. "1:30" is an hour and a half,
 * because nobody plans a workout of 90 seconds. What was `done` can be that short, and is read as it says.
 * Text that still says one of the times in `stored` is that time.
 */
export function readTime(text: string, { done = false, stored = [] as number[] } = {}): number | undefined | null {
    const typed = text.trim()
    if (!typed) return undefined
    const same = stored.find(seconds => timeText(seconds) === typed)
    if (same) return same
    const parts = typed.split(':')
    if (parts.length === 1) {
        const minutes = number(typed)
        return minutes > 0 && minutes <= 10_080 ? minutes * 60 : null
    }
    if (parts.length > 3 || parts.some((part, i) => !(i ? /^[0-5]\d$/ : /^\d{1,3}$/).test(part))) return null
    const seconds = parts.reduce((sum, part) => sum * 60 + Number(part), 0)
    const meant = parts.length === 2 && seconds < 300 && !done ? seconds * 60 : seconds
    return meant > 0 && meant <= 604_800 ? meant : null
}
export const timeText = (seconds: number | undefined) => (seconds ? duration(seconds) : '')
/** "45 min" or "1 h 30 min". */
export function minutesText(seconds: number): string {
    const minutes = Math.round(seconds / 60),
        hours = Math.floor(minutes / 60)
    return [hours && hours + ' h', (minutes % 60 || !hours) && (minutes % 60) + ' min'].filter(Boolean).join(' ')
}

/** "6 × 100 m strides after". In metres for everyone, as on a track. */
export function stridesText({ count, when, distanceM, durationSec }: Strides): string {
    const length = distanceM
        ? distanceM.toLocaleString('en-US', { maximumFractionDigits: 1 }) + ' m'
        : durationSec
          ? durationSec + ' s'
          : ''
    return [count, length && '× ' + length, count === 1 ? 'stride' : 'strides', when].filter(Boolean).join(' ')
}
