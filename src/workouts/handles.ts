/** The two handles on a histogram, and the boxes to type in: where a value lies, and what was typed. Pure, no I/O. */
import type { Unit } from '../metrics'
import { distance } from '../metrics'
import type { Discipline } from '../analysis/sports'
import type { Measure, Range } from './search'

export interface Bar {
    from: number
    to: number
}

/** Where a value stands on the bars, from 0 to 1. All bars are equally wide, though the outermost may hold more. */
export function shareOf(bars: Bar[], value: number): number {
    const i = bars.findIndex(bar => value < bar.to)
    if (i < 0) return 1
    const { from, to } = bars[i]!
    return (i + Math.max(0, value - from) / (to - from)) / bars.length
}
export function valueAt(bars: Bar[], share: number): number {
    const at = Math.max(0, Math.min(1, share)) * bars.length,
        bar = bars[Math.min(bars.length - 1, Math.floor(at))]!
    return bar.from + (bar.to - bar.from) * (at - bars.indexOf(bar))
}

/** How far a handle moves at least. */
export function stepOf(measure: Measure, bars: Bar[], discipline: Discipline | null, unit: Unit): number {
    const [first, second] = bars,
        // The first may hold far outliers.
        wide = second && bars.length > 2 ? second.to - second.from : first ? first.to - first.from : 1
    switch (measure) {
        case 'distance':
            return wide <= 1 ? 0.1 : 0.5
        case 'pace':
            return discipline === 'ride' ? 0.5 : discipline === 'swim' ? 1 : 5
        case 'time':
            return wide <= 600 ? 60 : 300
        case 'climb':
            return unit === 'mi' ? 25 : 10
        case 'heartRate':
            return 1
        case 'hour':
            return 0.5
    }
}

/**
 * The range after a handle was moved. At the outer end of the bars it is open, and open on both sides is none.
 * The two do not pass each other, except for the time of day, which may run past midnight.
 */
export function moved(
    range: Range | undefined,
    end: 'least' | 'most',
    to: number,
    { bars, step, measure }: { bars: Bar[]; step: number; measure: Measure },
): Range | null {
    const low = bars[0]!.from,
        high = bars.at(-1)!.to
    // A tenth is not exact, and 7.3000000000000007 is not what anybody chose.
    let value = Number((Math.round(to / step) * step).toFixed(6))
    const least = range?.least ?? null,
        most = range?.most ?? null
    if (measure !== 'hour') {
        if (end === 'least') value = Math.min(value, (most ?? high) - step)
        else value = Math.max(value, (least ?? low) + step)
    }
    value = Number(Math.max(low, Math.min(high, value)).toFixed(6))
    return rangeOf(end === 'least' ? (value <= low ? null : value) : least, end === 'most' ? (value >= high ? null : value) : most)
}
export const rangeOf = (least: number | null, most: number | null): Range | null =>
    least === null && most === null ? null : { least, most }

/** What was typed for an end, in the unit of the range. Null for anything that is not one. */
export function readEnd(typed: string, measure: Measure, discipline: Discipline | null): number | null {
    const text = typed.trim().toLowerCase()
    if (measure === 'hour') {
        const found = /^(\d{1,2})(?:[:.](\d{2}))?\s*([ap])?\.?m?\.?$/.exec(text)
        if (!found) return null
        const hour = Number(found[1]),
            minutes = Number(found[2] ?? 0),
            half = found[3]
        if (hour > (half ? 12 : 24) || minutes > 59 || (hour === 24 && minutes)) return null
        return (half ? (hour % 12) + (half === 'p' ? 12 : 0) : hour) + minutes / 60
    }
    const clock = /^(\d{1,3})(?::(\d{2}))?(?::(\d{2}))?\s*(?:min|m)?$/.exec(text)
    if (measure === 'time') {
        if (!clock) return null
        const [first, second, third] = [Number(clock[1]), Number(clock[2] ?? 0), Number(clock[3] ?? 0)]
        if (second > 59 || third > 59) return null
        // "90" is minutes and "1:30" is hours, as the sentence writes it. Nobody trains for 45 hours, so "45:30" is minutes.
        if (clock[2] === undefined) return first * 60
        if (clock[3] === undefined && first >= 24) return first * 60 + second
        return first * 3600 + second * 60 + third
    }
    if (measure === 'pace' && discipline !== 'ride') {
        if (!clock || clock[3] !== undefined || Number(clock[2] ?? 0) > 59) return null
        return Number(clock[1]) * 60 + Number(clock[2] ?? 0) || null
    }
    // A comma before three digits groups thousands, and any other is a decimal point.
    const plain = text.replace(/,(?=\d{3}\b)/g, '').replace(',', '.')
    return /^(\d+\.?\d*|\.\d+)$/.test(plain) ? Number(plain) : null
}
/** What to type, for someone who typed something else. */
export const example: Record<Measure, string> = {
    distance: 'Type a distance, such as 10.',
    pace: 'Type it as it stands there, such as 8:15.',
    time: 'Type minutes, or hours and minutes, such as 1:30.',
    climb: 'Type a number, such as 500.',
    heartRate: 'Type a number, such as 150.',
    hour: 'Type a time, such as 6:30 or 5 pm.',
}

/** Usual race distances with some room, because a watch never measures exactly that. */
const races = [
    ['5K', 4500, 5800],
    ['10K', 9300, 10_900],
    ['Half', 20_300, 22_200],
    ['Marathon', 41_000, 43_500],
] as const
export function quickPicks(bars: Bar[], unit: Unit): { name: string; range: Range }[] {
    const low = bars[0]?.from ?? 0,
        high = bars.at(-1)?.to ?? 0
    return races
        .map(([name, ...ends]) => ({ name, ends: ends.map(meters => Number(distance(meters, unit).toFixed(1))) as [number, number] }))
        .filter(({ ends: [least, most] }) => least < high && most > low)
        .map(({ name, ends: [least, most] }) => ({ name, range: { least, most } }))
}
