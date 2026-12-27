/** Pure helpers for the Progress page: comparisons, ranges, axes and units. */
import type { Block, Progress, Week } from './analysis/progress'
import { profiles, type SportProfile } from './analysis/sports'
import { duration, monday, shift, type Unit } from './metrics'
import { pairs } from './pairs'

export interface TrendPoint {
    day: string
    value: number | null
}

/** Pfitzinger's zones, easiest first. */
export const zoneNames = ['Recovery', 'General aerobic', 'Long/medium-long', 'Marathon pace', 'Lactate threshold', 'VO2max']

/** The latest value minus the value `weeks` earlier, when both are known. */
export function change(points: TrendPoint[], weeks: number): number | undefined {
    const latest = points.at(-1)
    if (latest?.value == null) return undefined
    const day = shift(latest.day, -7 * weeks)
    const before = points.find(point => point.day === day)?.value
    return before == null ? undefined : latest.value - before
}

/** Such as "Threshold pace is 6 s/km faster than 12 weeks ago". Undefined while either end is unknown. A change that reads the same as zero is "unchanged". */
export function changeSentence(
    points: TrendPoint[],
    o: {
        name: string
        weeks: number
        better: 'lower' | 'higher'
        /** The size of a change with its unit. */
        format: (delta: number) => string
        /** How an improvement and a decline read, when the usual words do not fit. */
        words?: readonly [string, string]
    },
): string | undefined {
    const delta = change(points, o.weeks)
    if (delta === undefined) return undefined
    const size = o.format(Math.abs(delta))
    if (size === o.format(0)) return `${o.name} is unchanged from ${o.weeks} weeks ago`
    const [improved, declined] = o.words ?? (o.better === 'lower' ? ['faster', 'slower'] : ['higher', 'lower'])
    const word = (o.better === 'lower') === delta < 0 ? improved : declined
    return `${o.name} is ${size} ${word} than ${o.weeks} weeks ago`
}

const rangeDays = { '1M': 30, '6M': 182, '1Y': 365, '3Y': 1095 }
/** `All` goes back to the first day with data. */
export type Range = keyof typeof rangeDays | 'All'
/** Whether the same date comes more than once in a range, so that it needs its year. */
export const needsYear = (range: Range) => range === '1Y' || range === '3Y' || range === 'All'

/** Items that reach into the range. `span` is how many days one item covers. */
export function inRange<T>(items: T[], day: (item: T) => string, today: string, range: Range, span: number): T[] {
    if (range === 'All') return items
    const before = shift(today, -rangeDays[range])
    return items.filter(item => shift(day(item), span - 1) > before)
}

/** How many full weeks the mileage and climbing averages take. */
export const averagedWeeks = 4

/** The mean of each complete week and the `size - 1` before it. An unknown week leaves it blank. */
export function rollingAverage<T extends { week: string }>(
    weeks: T[],
    value: (week: T) => number | null,
    today: string,
    size = averagedWeeks,
): TrendPoint[] {
    const complete = weeks.filter(week => shift(week.week, 6) <= today)
    return complete.map((week, i) => {
        const values = complete.slice(Math.max(0, i + 1 - size), i + 1).map(value)
        const known = values.filter(v => v !== null)
        return { day: week.week, value: known.length === size ? known.reduce((sum, v) => sum + v, 0) / size : null }
    })
}

export type Span = Block & { from: string; to: string }

/** The first and last of the given weeks each block touches. `endOf` gives the last day of one, when they are months. */
export function blockSpans(blocks: Block[], weeks: string[], endOf = (week: string) => shift(week, 6)): Span[] {
    return blocks.flatMap(block => {
        const covered = weeks.filter(week => week <= block.end && endOf(week) >= block.start)
        const from = covered[0],
            to = covered.at(-1)
        return from !== undefined && to !== undefined ? [{ ...block, from, to }] : []
    })
}

const clockSteps = [1, 2, 5, 10, 15, 20, 30, 60, 120, 300, 600, 900, 1200, 1800, 3600, 7200]

/** A domain with round ticks, about four steps unless `steps` says. `time` steps in seconds and minutes. */
export function niceScale(
    values: number[],
    options: { zero?: boolean; time?: boolean; steps?: number } = {},
): { domain: [number, number]; ticks: number[] } {
    const finite = values.filter(Number.isFinite)
    let low = finite.length ? Math.min(...finite) : 0
    let high = finite.length ? Math.max(...finite) : 0
    if (options.zero) {
        low = Math.min(0, low)
        high = Math.max(0, high)
    }
    if (low === high) {
        const pad = options.time ? 10 : Math.max(1, Math.abs(high) * 0.05)
        if (options.zero && low === 0) high = 1
        else {
            low -= pad
            high += pad
        }
    }
    const rough = (high - low) / (options.steps ?? 4)
    const power = 10 ** Math.floor(Math.log10(rough))
    const step = options.time
        ? (clockSteps.find(s => s >= rough) ?? Math.ceil(rough / 3600) * 3600)
        : ([1, 2, 2.5, 5, 10].map(s => s * power).find(s => s >= rough * 0.999) ?? 10 * power)
    const first = Math.floor(low / step + 1e-9)
    const last = Math.ceil(high / step - 1e-9)
    const ticks = Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toFixed(6)))
    const [start] = ticks,
        end = ticks.at(-1)
    return { domain: start === undefined || end === undefined ? [low, high] : [start, end], ticks }
}

const dateText = (day: string, options: Intl.DateTimeFormatOptions) =>
    new Date(day).toLocaleDateString('en-US', { ...options, timeZone: 'UTC' })

/** The days from the first to the last of a sorted list. */
function spanOf(days: string[]) {
    const [first] = days,
        last = days.at(-1)
    return first !== undefined && last !== undefined ? (Date.parse(last) - Date.parse(first)) / 86_400_000 : 0
}

/** Four years. In a longer range a week is thinner than a line, and a day even more so. */
const crowdedDays = 1464
export const crowded = (days: string[]) => spanOf(days) > crowdedDays

/** The month a week counts for, which is that of its Monday. */
export const monthOf = (week: string) => week.slice(0, 7)

/**
 * How a chart puts its rows together when there are too many: weeks into months, and days into weeks. Each group is its first
 * row and the one after its last. Null while every row has room.
 */
export function bunches(days: string[]): { unit: 'week' | 'month'; groups: [from: number, to: number][] } | null {
    const [first, second] = days
    if (first === undefined || second === undefined || !crowded(days)) return null
    const unit = shift(first, 1) === second ? 'week' : 'month',
        keys = days.map(unit === 'week' ? monday : monthOf)
    const starts = keys.flatMap((key, i) => (key === keys[i - 1] ? [] : [i]))
    return { unit, groups: starts.map((from, i) => [from, starts[i + 1] ?? days.length]) }
}

/** Ticks for a sorted list of days: days in a short range, otherwise where each month starts, or each year in a very long one. */
export function dateTicks(days: string[], max: number): { ticks: string[]; format: (day: string) => string } {
    const span = spanOf(days)
    if (span <= 62) {
        const step = Math.max(1, Math.ceil(days.length / max))
        return {
            // Counted back from the latest, which is the one that matters.
            ticks: days.filter((_, i) => (days.length - 1 - i) % step === 0),
            format: day => dateText(day, { month: 'short', day: 'numeric' }),
        }
    }
    const starts = pairs(days)
        .filter(([before, day]) => day.slice(0, 7) !== before.slice(0, 7))
        .map(([, day]) => day)
    if (crowded(days)) {
        const years = starts.filter(day => day.slice(5, 7) === '01')
        const each = (step: number) => years.filter(day => Number(day.slice(0, 4)) % step === 0)
        return { ticks: each([1, 2, 3, 4, 5, 10, 20].find(step => each(step).length <= max) ?? 50), format: day => day.slice(0, 4) }
    }
    const every = (months: number) => starts.filter(day => (Number(day.slice(5, 7)) - 1) % months === 0)
    const months = [1, 2, 3, 6].find(m => every(m).length <= max) ?? 12
    return {
        ticks: every(months),
        format: day => dateText(day, span > 380 ? { month: 'short', year: 'numeric' } : { month: 'short' }),
    }
}

const metersPerUnit = { km: 1000, mi: 1609.344 }

/** How a sport writes its speed: minutes per distance, or distance per hour. */
export function paceScale(profile: SportProfile, unit: Unit) {
    if (profile.paceUnit === 'speed') {
        const suffix = unit === 'km' ? 'km/h' : 'mph'
        return {
            noun: 'speed',
            better: 'higher' as const,
            reversed: false,
            words: ['faster', 'slower'] as const,
            from: (mps: number) => (mps * 3600) / metersPerUnit[unit],
            format: (value: number) => value.toFixed(1) + ' ' + suffix,
            delta: (value: number) => value.toFixed(1) + ' ' + suffix,
            tick: (value: number) => String(value),
        }
    }
    const meters = profile.paceUnit === 'per_100m' ? 100 : metersPerUnit[unit]
    const per = profile.paceUnit === 'per_100m' ? '100m' : unit
    return {
        noun: 'pace',
        better: 'lower' as const,
        reversed: true,
        words: ['faster', 'slower'] as const,
        from: (mps: number) => meters / mps,
        format: (value: number) => duration(value) + ' /' + per,
        delta: (value: number) => Math.round(value) + ' s/' + per,
        tick: (value: number) => duration(value),
    }
}

/** Seconds as minutes under an hour (45m), and hours and minutes from there (1h 05m). */
export function hoursMinutes(seconds: number): string {
    const minutes = Math.round(seconds / 60)
    if (minutes < 60) return minutes + 'm'
    return Math.floor(minutes / 60) + 'h ' + String(minutes % 60).padStart(2, '0') + 'm'
}

/** An axis label in hours. A light week's ticks are fractions of one, which read as minutes. */
export function hourTick(seconds: number): string {
    return seconds % 3600 ? hoursMinutes(seconds) : seconds ? seconds / 3600 + 'h' : '0'
}

/** How far back every "than … ago" comparison looks. */
export const since = 12

export const metersIn = { km: 1000, mi: 1609.344 }

export const weekPoints = (weeks: Week[], value: (week: Week) => number | null): TrendPoint[] =>
    weeks.map(week => ({ day: week.week, value: value(week) }))

// The markers compared over time, shared by the cards, the summary above them and the group.

export function predictionChange({ weeks }: Progress) {
    return {
        points: weekPoints(weeks, w => w.predictionSec),
        o: { name: 'Predicted time', weeks: since, better: 'lower' as const, format: duration, words: ['faster', 'slower'] as const },
    }
}

export function thresholdChange({ discipline, weeks }: Progress, unit: Unit) {
    const scale = paceScale(profiles[discipline], unit)
    return {
        points: weekPoints(weeks, w => (w.threshold === null ? null : scale.from(w.threshold))),
        o: { name: 'Threshold ' + scale.noun, weeks: since, better: scale.better, format: scale.delta, words: scale.words },
    }
}

export function vo2Change({ weeks }: Progress) {
    // A device reading and an estimate differ by method, not by fitness.
    const source = weeks.at(-1)?.vo2Source
    return {
        points: weekPoints(weeks, w => (w.vo2Source === source ? w.vo2max : null)),
        o: { name: 'VO2max', weeks: since, better: 'higher' as const, format: (d: number) => d.toFixed(1) },
    }
}

export function volumeChange({ weeks, today }: Progress, unit: Unit) {
    return {
        points: rollingAverage(weeks, w => w.distanceM, today),
        o: {
            name: 'Weekly distance',
            weeks: since,
            better: 'higher' as const,
            format: (d: number) => (d / metersIn[unit]).toFixed(1) + ' ' + unit,
            words: ['more', 'less'] as const,
        },
    }
}

export interface Moved {
    /** Such as "6 s/km faster". */
    text: string
    /** Unset when it did not move, or when neither direction is better. */
    improved: boolean | null
}

/** What a blank marker is waiting for. */
export interface Missing {
    missing: string
}

function moved(points: TrendPoint[], o: Parameters<typeof changeSentence>[1], missing: string, judged = true): Moved | Missing {
    const delta = change(points, o.weeks)
    if (delta === undefined) return { missing }
    const size = o.format(Math.abs(delta))
    if (size === o.format(0)) return { text: 'Unchanged', improved: null }
    const better = (o.better === 'lower') === delta < 0
    const [good, bad] = o.words ?? ['higher', 'lower']
    return { text: size + ' ' + (better ? good : bad), improved: judged ? better : null }
}

export const noHardRun = 'No hard run in the last 90 days'
const fewHardRuns = 'Not enough hard running in the last 90 days'

/** Without the max heart rate a viewer cannot tell a missing one from too little hard running. */
const unexplained = 'No estimate in the last 90 days'

/** Whether there is no max heart rate, rather than one the member does not share. */
export const lacksMax = ({ maxHr, hidden }: Progress) => maxHr === null && !hidden.includes('heartRate')

/** Why the latest week has no estimate from hard running, as far as the viewer may know. */
export const noEstimate = ({ hidden, discipline }: Progress) =>
    hidden.includes('heartRate') ? unexplained : discipline === 'swim' ? noHardRun.replace('run', 'swim') : noHardRun

/** As above for the threshold. A VO2max estimate shows that there was some hard running. */
export const noThreshold = (progress: Progress) =>
    progress.hidden.includes('heartRate')
        ? unexplained
        : progress.weeks.at(-1)?.vo2Source || progress.hidden.includes('vo2max')
          ? fewHardRuns
          : noHardRun

/** Why an estimate from hard running has no change to show. */
function blankEstimate(progress: Progress, estimated: boolean, now: number | null | undefined, blank = noEstimate(progress)) {
    return !estimated
        ? `Not estimated for ${profiles[progress.discipline].label.toLowerCase()}`
        : now != null
          ? `No estimate from ${since} weeks ago`
          : lacksMax(progress)
            ? 'No max heart rate'
            : blank
}

/** How one athlete moved against their own past, or what is missing to say so. */
export function groupChanges(progress: Progress, unit: Unit) {
    const profile = profiles[progress.discipline]
    const threshold = thresholdChange(progress, unit)
    const vo2 = vo2Change(progress)
    const volume = volumeChange(progress, unit)
    // Races differ, so a predicted time moves in percent of where it was.
    const { points } = predictionChange(progress)
    const last = points.at(-1)
    const before = last && points.find(point => point.day === shift(last.day, -7 * since))?.value
    const percent = before ? points.map(p => ({ day: p.day, value: p.value === null ? null : (100 * p.value) / before })) : []
    return {
        threshold: moved(
            threshold.points,
            threshold.o,
            blankEstimate(progress, !!profile.thresholdSpeed, progress.weeks.at(-1)?.threshold, noThreshold(progress)),
        ),
        vo2max: moved(
            vo2.points,
            vo2.o,
            progress.weeks.at(-1)?.vo2Source === 'DEVICE'
                ? `No device value from ${since} weeks ago`
                : blankEstimate(progress, !!profile.vo2max, progress.weeks.at(-1)?.vo2max),
        ),
        race: moved(
            percent,
            { name: 'Race time', weeks: since, better: 'lower', format: d => d.toFixed(1) + '%', words: ['faster', 'slower'] },
            // A race that is not shared may be the reason, and is not the viewer's to know.
            progress.hidden.includes('goal')
                ? blankEstimate(progress, !!profile.predictExponent, last?.value, unexplained)
                : !progress.goal?.event
                  ? 'No race goal'
                  : (progress.goal.sport ?? 'run') !== progress.discipline
                    ? 'The race is another sport'
                    : progress.goal.raceDistanceM === null
                      ? 'No race distance'
                      : blankEstimate(progress, !!profile.predictExponent, last?.value),
        ),
        // More distance is not by itself better.
        volume: moved(volume.points, volume.o, 'Not enough weeks with distance', false),
    }
}
