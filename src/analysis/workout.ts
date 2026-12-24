import { timedDistances, type Sport, type StreamSample } from '../data'
import { isRun } from '../metrics'
import { pairs } from '../pairs'
import { disciplineOf, profiles } from './sports'

/** Raise when a change here means stored recordings have to be analyzed again. */
export const analysisVersion = 2
export const bestWindows = [60, 180, 300, 600, 1200, 1800, 3600] as const

export type HrBin = [bpm: number, seconds: number, meters: number]

export interface WorkoutAnalysis {
    version: number
    /** Window in seconds to mean speed in m/s. */
    best: Partial<Record<number, number>>
    /** Window in seconds to the mean heart rate over the stretch that set the best speed. */
    bestHr: Partial<Record<number, number>>
    /** Window in seconds to mean power in W. */
    bestPower: Partial<Record<number, number>>
    /** Metres to the fewest seconds they took, stops included. Only for outdoor runs, and not in version 1. */
    bestTimes?: Partial<Record<number, number>>
    hr: HrBin[]
    peakHr?: number
    /** Meters a minute per heartbeat a minute. */
    efficiency?: number
    /** Percent of efficiency lost from the first half to the second. */
    decoupling?: number
    missing: ('hr' | 'speed' | 'recording')[]
}

/** A longer interval between samples is a recording gap, and a longer standstill is a stop. */
export const breakSec = 15
export const stoppedMps = 0.5
/** A reading above this is not a heart rate and is left out. */
const maxHrBpm = 220
export const peakSec = 30
/** The largest coefficient of variation, over stretches this long, of a steady workout. */
export const steady = { variation: 0.15, stretchSec: 30 } as const
/** The least recorded time each needs, and how much of the start it leaves out. */
export const efficiencySpan = { minSec: 1200, skipSec: 300 } as const
export const decouplingSpan = { minSec: 2700, skipSec: 600 } as const

interface Interval {
    seconds: number
    speed?: number
    hr?: number
    power?: number
}

/** `null` marks a break that no window may cross. */
type Timeline = (Interval | null)[]

interface Part {
    seconds: number
    value: number
    hr?: number
}

interface Best {
    value: number
    /** Mean heart rate, when it covers at least half the window. */
    hr?: number
}

interface Moving {
    seconds: number
    speed: number
    hr: number
}

function timeline(streams: StreamSample[], maxSpeedMps: number): Timeline {
    const result: Timeline = []
    let previous: number | undefined
    for (const sample of streams) {
        if (previous === undefined) {
            previous = sample.elapsedSec
            continue
        }
        const seconds = sample.elapsedSec - previous
        if (seconds <= 0) continue
        previous = sample.elapsedSec
        if (seconds > breakSec) {
            result.push(null)
            continue
        }
        const { speedMps, hr, powerW } = sample
        result.push({
            seconds,
            speed: speedMps !== undefined && speedMps <= maxSpeedMps ? speedMps : undefined,
            hr: hr !== undefined && hr <= maxHrBpm ? hr : undefined,
            power: powerW,
        })
    }
    return result
}

/** Contiguous stretches in which every interval has the value. */
function segments<T extends { seconds: number; hr?: number }>(line: (T | null)[], value: (item: T) => number | undefined): Part[][] {
    const result: Part[][] = []
    let current: Part[] = []
    for (const item of [...line, null]) {
        const v = item === null ? undefined : value(item)
        if (item === null || v === undefined) {
            if (current.length) result.push(current)
            current = []
        } else {
            current.push({ seconds: item.seconds, value: v, hr: item.hr })
        }
    }
    return result
}

/** Breaks the timeline where the athlete stood still, so efforts cannot be joined across a rest. */
function withoutStops(line: Timeline): Timeline {
    const result = [...line]
    let from = 0
    let stopped = 0
    for (let i = 0; i <= line.length; i++) {
        const item = line[i]
        // A trainer may report no speed while the pedals still turn.
        if (item && item.speed !== undefined && item.speed < stoppedMps && !item.power) {
            stopped += item.seconds
            continue
        }
        if (stopped > breakSec) result.fill(null, from, i)
        stopped = 0
        from = i + 1
    }
    return result
}

const higher = (a: Best, b: Best) => (b.value > a.value || (b.value === a.value && (b.hr ?? 0) > (a.hr ?? 0)) ? b : a)

/** Highest mean over windows that end where an interval ends. */
function meanEndingOnSample(parts: Part[], window: number): Best {
    let best: Best = { value: -Infinity }
    let first = 0
    let seconds = 0
    let total = 0
    let beats = 0
    let measured = 0
    const add = (part: Part, sign: 1 | -1) => {
        seconds += sign * part.seconds
        total += sign * part.seconds * part.value
        if (part.hr === undefined) return
        beats += sign * part.seconds * part.hr
        measured += sign * part.seconds
    }
    for (const part of parts) {
        add(part, 1)
        let head = parts[first]
        while (head && seconds - head.seconds >= window) {
            add(head, -1)
            head = parts[++first]
        }
        if (!head || seconds < window) continue
        // The first interval may only partly fall inside the window.
        const excess = seconds - window
        const { value, hr } = head
        const covered = measured - (hr === undefined ? 0 : excess)
        best = higher(best, {
            value: (total - excess * value) / window,
            hr: covered >= window / 2 ? (beats - excess * (hr ?? 0)) / covered : undefined,
        })
    }
    return best
}

function bestMean(stretches: Part[][], window: number): Best | undefined {
    let best: Best = { value: -Infinity }
    for (const parts of stretches) {
        // With uneven sampling the best window may start on a sample and end between two.
        best = higher(higher(best, meanEndingOnSample(parts, window)), meanEndingOnSample([...parts].reverse(), window))
    }
    return best.value === -Infinity ? undefined : best
}

function efforts(stretches: Part[][]) {
    const values: Partial<Record<number, number>> = {}
    const hr: Partial<Record<number, number>> = {}
    for (const window of bestWindows) {
        const best = bestMean(stretches, window)
        if (best === undefined) continue
        values[window] = best.value
        if (best.hr !== undefined) hr[window] = Math.round(best.hr * 10) / 10
    }
    return { values, hr }
}

function histogram(line: Timeline): HrBin[] {
    const bins = new Map<number, HrBin>()
    for (const item of line) {
        if (item?.hr === undefined) continue
        const bpm = Math.round(item.hr)
        const bin = bins.get(bpm) ?? [bpm, 0, 0]
        bin[1] += item.seconds
        bin[2] += (item.speed ?? 0) * item.seconds
        bins.set(bpm, bin)
    }
    const round = (value: number) => Math.round(value * 100) / 100
    return [...bins.values()].sort((a, b) => a[0] - b[0]).map(([bpm, seconds, meters]) => [bpm, round(seconds), round(meters)])
}

const total = (stretch: Moving[]) => stretch.reduce((sum, item) => sum + item.seconds, 0)

/** The intervals between two points in recorded time, cutting those that straddle either one. */
function between(stretch: Moving[], from: number, to: number): Moving[] {
    let end = 0
    return stretch.flatMap(item => {
        const start = end
        end += item.seconds
        const seconds = Math.min(end, to) - Math.max(start, from)
        return seconds > 0 ? [{ ...item, seconds }] : []
    })
}

/** Meters a minute for each beat a minute. */
function factor(stretch: Moving[]): number {
    const meters = stretch.reduce((sum, item) => sum + item.speed * item.seconds, 0)
    const beats = stretch.reduce((sum, item) => sum + item.hr * item.seconds, 0)
    return (60 * meters) / beats
}

/** Whether the coefficient of variation of 30 s mean speed is small, after skipping the start. */
function isSteady(line: (Moving | null)[], skip: number): boolean {
    const means: number[] = []
    let elapsed = 0
    let seconds = 0
    let meters = 0
    for (const item of line) {
        if (item === null) {
            seconds = meters = 0
            continue
        }
        elapsed += item.seconds
        if (elapsed <= skip) continue
        seconds += item.seconds
        meters += item.speed * item.seconds
        if (seconds >= steady.stretchSec) {
            means.push(meters / seconds)
            seconds = meters = 0
        }
    }
    const mean = means.reduce((sum, value) => sum + value, 0) / means.length
    const variance = means.reduce((sum, value) => sum + (value - mean) ** 2, 0) / means.length
    return Math.sqrt(variance) / mean <= steady.variation
}

/**
 * Efficiency needs 20 minutes and decoupling 45 minutes of moving time with both speed and heart rate, and a steady pace once
 * the start is skipped. Decoupling is the percent that efficiency falls from the first half to the second.
 */
function aerobic(line: Timeline): Pick<WorkoutAnalysis, 'efficiency' | 'decoupling'> {
    const moving = line.map(item =>
        item?.speed !== undefined && item.hr !== undefined ? { seconds: item.seconds, speed: item.speed, hr: item.hr } : null,
    )
    const all = moving.filter(item => item !== null)
    const duration = total(all)
    const result: Pick<WorkoutAnalysis, 'efficiency' | 'decoupling'> = {}
    if (duration >= efficiencySpan.minSec && isSteady(moving, efficiencySpan.skipSec))
        result.efficiency = factor(between(all, efficiencySpan.skipSec, duration))
    if (duration >= decouplingSpan.minSec && isSteady(moving, decouplingSpan.skipSec)) {
        const middle = (decouplingSpan.skipSec + duration) / 2
        const first = factor(between(all, decouplingSpan.skipSec, middle))
        result.decoupling = (100 * (first - factor(between(all, middle, duration)))) / first
    }
    return result
}

/**
 * The longest interval that still counts as running: twice what nine in ten samples keep to. A watch that pauses
 * itself at a light leaves a longer one, and may report running speed on the first sample after it.
 */
function pauseSec(streams: StreamSample[]): number {
    const intervals = pairs(streams)
        .map(([before, after]) => after.elapsedSec - before.elapsedSec)
        .filter(seconds => seconds > 0)
        .sort((a, b) => a - b)
    return Math.min(breakSec, Math.max(3, 2 * (intervals[Math.floor(intervals.length * 0.9)] ?? 1)))
}

/**
 * The fewest seconds in which each distance was covered. The clock runs through stops and gaps, as it does in a
 * race. No distance is assumed where none was recorded, or where the speed is impossible.
 */
function fastest(streams: StreamSample[], maxSpeedMps: number): Partial<Record<number, number>> {
    interface Mark {
        time: number
        covered: number
    }
    let latest: Mark = { time: 0, covered: 0 }
    const marks = [latest],
        longest = pauseSec(streams)
    let previous: number | undefined
    for (const { elapsedSec, speedMps } of streams) {
        const seconds = previous === undefined ? 0 : elapsedSec - previous
        if (previous !== undefined && seconds <= 0) continue
        previous = elapsedSec
        if (!seconds) continue
        const speed = seconds <= longest && speedMps !== undefined && speedMps <= maxSpeedMps ? speedMps : 0
        latest = { time: latest.time + seconds, covered: latest.covered + speed * seconds }
        marks.push(latest)
    }
    /** When a distance was reached, within the interval from `start` to `end`. */
    const at = (meters: number, start: Mark, end: Mark) =>
        end.time - ((end.covered - meters) / (end.covered - start.covered)) * (end.time - start.time)
    const result: Partial<Record<number, number>> = {}
    for (const length of timedDistances) {
        if (latest.covered < length) break
        let best = Infinity
        // The fastest stretch starts or ends on a sample.
        for (let from = 0, to = 1; from < marks.length; from++) {
            const start = marks[from]
            if (!start) break
            while ((marks[to]?.covered ?? Infinity) < start.covered + length) to++
            const end = marks[to],
                before = marks[to - 1]
            if (!end || !before) break
            best = Math.min(best, at(start.covered + length, before, end) - start.time)
        }
        for (let from = 1, to = 1; to < marks.length; to++) {
            const end = marks[to]
            if (!end) break
            if (end.covered < length) continue
            while ((marks[from]?.covered ?? Infinity) <= end.covered - length) from++
            const start = marks[from],
                before = marks[from - 1]
            if (!start || !before) break
            best = Math.min(best, end.time - at(end.covered - length, before, start))
        }
        // Rounded up, so that no time reads faster than it was. The tiny allowance is for adding fractions.
        result[length] = Math.ceil(best * 10 - 1e-6) / 10
    }
    return result
}

/**
 * Everything worked out from one recording. `missing` says what could not be read. Best efforts and efficiency are skipped for
 * a treadmill run, whose speed is a wrist estimate, and for sports that have no efforts.
 */
export function analyzeWorkout(input: { sport: Sport; treadmill?: boolean; streams: StreamSample[] }): WorkoutAnalysis {
    const { sport, treadmill, streams } = input
    const empty: WorkoutAnalysis = { version: analysisVersion, best: {}, bestHr: {}, bestPower: {}, hr: [], missing: [] }
    if (!streams.length) return { ...empty, missing: ['recording'] }

    const profile = profiles[disciplineOf[sport]]
    const line = timeline(streams, profile.maxSpeedMps)
    const result: WorkoutAnalysis = { ...empty, hr: histogram(line) }
    if (streams.every(sample => sample.hr === undefined || sample.hr > maxHrBpm)) result.missing.push('hr')
    if (streams.every(sample => sample.speedMps === undefined)) result.missing.push('speed')
    const peak = bestMean(
        segments(line, item => item.hr),
        peakSec,
    )?.value
    if (peak !== undefined) result.peakHr = Math.round(peak)

    if (isRun(sport) && !treadmill && !result.missing.includes('speed')) result.bestTimes = fastest(streams, profile.maxSpeedMps)

    // Treadmill speed is usually a wrist estimate, so nothing is derived from it.
    if (treadmill || !profile.effortSports.includes(sport)) return result
    const continuous = withoutStops(line)
    const speed = efforts(segments(continuous, item => item.speed))
    result.best = speed.values
    result.bestHr = speed.hr
    result.bestPower = efforts(segments(continuous, item => item.power)).values
    return { ...result, ...aerobic(line) }
}
