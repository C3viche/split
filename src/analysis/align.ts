/** Puts recordings on a shared axis so their traces can be stacked and compared. Pure, no I/O. */
import type { StreamSample } from '../data'
import type { Unit } from '../metrics'
import type { SportProfile } from './sports'

export type Alignment = 'distance' | 'percent'

export interface TracePoint {
    /** Meters, or percent of elapsed duration. */
    x: number
    paceSecPerKm: number | null
    hr: number | null
    altitudeM: number | null
}

export const most = 600
/** As in workout analysis: a longer interval is a recording gap, and a slower speed is a standstill. */
const gapSec = 15
const stoppedMps = 0.5

const blank = (x: number): TracePoint => ({ x, paceSecPerKm: null, hr: null, altitudeM: null })
const isBlank = (point: TracePoint) => point.paceSecPerKm === null && point.hr === null && point.altitudeM === null

function mean(values: (number | undefined)[]): number | null {
    const known = values.filter(value => value !== undefined)
    return known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : null
}

/** A sample and where it lies on the axis. `gap` marks the first one after a break in the recording. */
export interface Position {
    sample: StreamSample
    x: number
    gap: boolean
}

const within = (speed: number | undefined, most: number) => (speed !== undefined && speed <= most ? speed : undefined)

/** Every sample on the axis, in order. By distance needs speed, and is empty without it. */
export function positions(streams: StreamSample[], by: Alignment, maxSpeedMps = Infinity): Position[] {
    if (by === 'distance' && streams.every(sample => within(sample.speedMps, maxSpeedMps) === undefined)) return []
    const samples: Position[] = []
    let meters = 0
    let previous: number | undefined
    for (const sample of streams) {
        const seconds = previous === undefined ? 0 : sample.elapsedSec - previous
        if (previous !== undefined && seconds <= 0) continue
        previous = sample.elapsedSec
        const gap = seconds > gapSec
        if (!gap) meters += (within(sample.speedMps, maxSpeedMps) ?? 0) * seconds
        samples.push({ sample, x: meters, gap })
    }
    const first = samples[0]
    const last = samples.at(-1)
    if (by === 'percent' && first && last) {
        const start = first.sample.elapsedSec
        const duration = last.sample.elapsedSec - start
        for (const item of samples) item.x = duration ? ((item.sample.elapsedSec - start) / duration) * 100 : 0
    }
    return samples
}

/** The first index whose value is at least `value`, in a list sorted by it. */
export function firstFrom<T>(items: T[], value: number, read: (item: T) => number) {
    let low = 0,
        high = items.length
    while (low < high) {
        // Halves the sum and rounds down.
        const middle = (low + high) >> 1
        // low <= middle < high <= items.length, so the item exists.
        if (read(items[middle]!) < value) low = middle + 1
        else high = middle
    }
    return low
}

const xOf = (item: Position) => item.x
const secondsOf = (item: Position) => item.sample.elapsedSec
/** Reads one axis at a value of the other, between the two samples that surround it. */
function convert(axis: Position[], value: number, from: typeof xOf, to: typeof xOf) {
    const next = firstFrom(axis, value, from)
    const b = axis[next]
    if (!b) return undefined
    const a = axis[next - 1]
    if (!a) return to(b)
    return to(a) + ((to(b) - to(a)) * (value - from(a))) / (from(b) - from(a))
}
/** The elapsed time at a place on the axis. Undefined beyond the end of the workout. */
export const timeAt = (axis: Position[], x: number) => convert(axis, x, xOf, secondsOf)
/** The place on the axis at an elapsed time. */
export const axisAt = (axis: Position[], t: number) => convert(axis, t, secondsOf, xOf) ?? axis.at(-1)?.x ?? 0

/**
 * At most 600 points in order of `x`. A point with every value null marks a recording gap.
 * Speeds above `maxSpeedMps` are dropouts. Aligning by distance needs speed, and is empty without it.
 */
export function align(streams: StreamSample[], by: Alignment, maxSpeedMps = Infinity): TracePoint[] {
    const samples = positions(streams, by, maxSpeedMps)
    const first = samples[0]
    const final = samples.at(-1)
    if (!first || !final) return []

    const end = final.x
    const bin = (x: number) => (end ? Math.min(most - 1, Math.floor((x / end) * most)) : 0)
    const points: TracePoint[] = []
    let members: typeof samples = []
    const flush = () => {
        if (!members.length) return
        const speed = mean(
            members.map(item => {
                const value = within(item.sample.speedMps, maxSpeedMps)
                return value !== undefined && value >= stoppedMps ? value : undefined
            }),
        )
        points.push({
            x: mean(members.map(item => item.x))!,
            paceSecPerKm: speed === null ? null : 1000 / speed,
            hr: mean(members.map(item => item.sample.hr)),
            altitudeM: mean(members.map(item => item.sample.altitudeM)),
        })
        members = []
    }
    for (const item of samples) {
        const last = members.at(-1)
        if (last && bin(item.x) !== bin(last.x)) {
            flush()
            // Break only where the gap leaves a whole bin empty. The break takes that bin's place.
            if (item.gap && bin(item.x) - bin(last.x) > 1) points.push(blank((last.x + item.x) / 2))
        }
        members.push(item)
    }
    flush()
    const firstPoint = points[0]
    const lastPoint = points.at(-1)
    if (firstPoint && lastPoint) {
        firstPoint.x = first.x
        lastPoint.x = end
    }
    return points
}

/** The point to read at `x`: blank inside a gap, and nothing beyond the end of a shorter trace. */
export function nearest(points: TracePoint[], x: number): TracePoint | undefined {
    const last = points.at(-1)
    // Up to half a percent past its end still reads the last point.
    if (!last || x > last.x * 1.005) return undefined
    const next = points.findIndex(point => point.x >= x)
    if (next < 0) return last
    if (next === 0) return points[0]
    const before = points[next - 1]
    const after = points[next]
    if (!before || !after) return last
    if (isBlank(before)) return before
    if (isBlank(after)) return after
    return x - before.x <= after.x - x ? before : after
}

/** How a sport's profile says speed is read: pace per distance, or speed. */
export function paceScale(paceUnit: SportProfile['paceUnit'], unit: Unit) {
    const kmPerUnit = unit === 'mi' ? 1.609344 : 1
    const clock = (seconds: number) => {
        const rounded = Math.round(seconds)
        return Math.floor(rounded / 60) + ':' + String(rounded % 60).padStart(2, '0')
    }
    if (paceUnit === 'speed')
        return {
            name: 'Speed',
            suffix: unit === 'mi' ? 'mph' : 'km/h',
            fasterIsLower: false,
            value: (secondsPerKm: number) => 3600 / secondsPerKm / kmPerUnit,
            format: (value: number) => value.toFixed(1),
            steps: [1, 2, 5, 10, 20],
            minSpan: 10,
        }
    return {
        name: 'Pace',
        suffix: paceUnit === 'per_100m' ? '/100 m' : '/' + unit,
        fasterIsLower: true,
        value: (secondsPerKm: number) => (paceUnit === 'per_100m' ? secondsPerKm / 10 : secondsPerKm * kmPerUnit),
        format: clock,
        steps: paceUnit === 'per_100m' ? [5, 10, 15, 30, 60, 120] : [10, 15, 30, 60, 120, 300, 600],
        // The smallest range a chart shows, so that small wobbles do not fill a panel: twice the second step.
        minSpan: paceUnit === 'per_100m' ? 20 : 30,
    }
}

/**
 * The range an axis covers. `trim` leaves that share of outliers off each end,
 * and `span` is the smallest range, so small wobbles do not fill a panel.
 */
export function domain(values: number[], { trim = 0, span }: { trim?: number; span: number }): [number, number] {
    if (!values.length) return [0, span]
    const sorted = [...values].sort((a, b) => a - b)
    const at = (share: number) => sorted[Math.round((sorted.length - 1) * share)]
    const low = at(trim)
    const high = at(1 - trim)
    if (low === undefined || high === undefined) return [0, span]
    if (high - low < span) return [(low + high - span) / 2, (low + high + span) / 2]
    const pad = (high - low) * 0.08
    return [low - pad, high + pad]
}

/** Multiples of the smallest step that gives no more than `count` of them inside the range. */
export function ticks(min: number, max: number, steps: number[], count = 4): number[] {
    let result: number[] = []
    for (const step of steps) {
        result = []
        for (let value = Math.ceil(min / step) * step; value <= max; value += step) result.push(value)
        if (result.length <= count) break
    }
    return result
}
