import { averaged, median, type Progress } from './analysis/progress'
import type { DailyMetrics, NormalizedActivity } from './data'
import { localDay, shift } from './metrics'
import { since } from './trends'
import { formatDay } from './ui'

export interface TodayReading {
    label: string
    value: string
    comparison?: string
    /** How many there are, while they are too few to compare: "3 nights recorded". */
    recorded?: string
    date: string
}

export const usualReadingCount = 7

const measures = ['sleepSec', 'restingHr', 'hrvMs'] as const
type Measure = (typeof measures)[number]
type DatedValue = { date: string; value: number }

const sleepTime = (seconds: number) => {
    const minutes = Math.round(seconds / 60)
    return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}
const bpm = (value: number) => `${Math.round(value)} bpm`
const ms = (value: number) => `${Math.round(value)} ms`
/** Kept on one line, so that "Dec" never ends one. */
const dayName = (day: string) => formatDay(day).replace(' ', '\u00a0')
const nights = (count: number) => `${count} ${count === 1 ? 'night' : 'nights'} recorded`
const days = (count: number) => `${count} ${count === 1 ? 'day' : 'days'} of resting HR recorded`

function withUsual(
    readings: DatedValue[],
    today: string,
    [freshLabel, staleLabel]: [string, string],
    format: (value: number) => string,
    recorded: (count: number) => string,
): TodayReading[] {
    const [latest, ...earlier] = readings
    if (!latest) return []
    const { date, value } = latest
    const usual = earlier.length >= usualReadingCount ? median(earlier.map(reading => reading.value)) : null
    return [
        {
            date,
            label: date === today ? freshLabel : `${staleLabel}, ${dayName(date)}`,
            value: format(value),
            ...(usual === null ? { recorded: recorded(readings.length) } : { comparison: `Usual ${format(usual)}` }),
        },
    ]
}

/** The average and range that Progress shows for the day of the latest reading, or else the reading itself. */
function hrv(latest: DatedValue | undefined, today: string, progress: Progress | undefined): TodayReading[] {
    if (!latest) return []
    const { date, value } = latest
    const day = progress?.days.find(item => item.day === date)
    if (day && day.hrv7 !== null && day.hrvLow !== null && day.hrvHigh !== null) {
        const label = `HRV · ${averaged.days}d avg`
        return [
            {
                date,
                label: date === today ? label : `${label}, ${dayName(date)}`,
                value: ms(day.hrv7),
                comparison: `Usual ${Math.round(day.hrvLow)}–${ms(day.hrvHigh)}`,
            },
        ]
    }
    return [{ date, label: date === today ? 'Overnight HRV' : `Latest overnight HRV, ${dayName(date)}`, value: ms(value) }]
}

/** Today's fitness and how far it has moved. It is made from workouts, so it needs no reading of a watch. */
function fitness(today: string, progress: Progress | undefined): TodayReading[] {
    // The first weeks read low, and their rise is the average filling up.
    if (progress?.building !== false) return []
    const on = (day: string) => progress.days.find(item => item.day === day)?.fitness ?? null
    const now = on(today),
        before = on(shift(today, -7 * since))
    if (now === null) return []
    const reading = { date: today, label: 'Fitness', value: String(Math.round(now)) }
    if (before === null) return [reading]
    const size = Math.round(Math.abs(now - before))
    return [
        {
            ...reading,
            comparison: size ? `${now > before ? 'Up' : 'Down'} ${size} in ${since} weeks` : `Steady over ${since} weeks`,
        },
    ]
}

/** The place of a fitness reading that is not there: still to come, or left empty so that the page does not move. */
export type Room = 'loading' | 'empty'
/**
 * Whether to keep that place. Only for someone with a workout with heart rate from four weeks ago or more: the overview
 * has the workouts of five weeks, and without an older one the history is most likely too short for fitness to be shown.
 */
export function roomForFitness(
    workouts: NormalizedActivity[],
    viewer: string,
    today: string,
    { progress, failed }: { progress?: Progress; failed: boolean },
): Room | undefined {
    const trained = workouts.some(item => item.athleteId === viewer && item.avgHr && localDay(item) <= shift(today, -28))
    if (!trained || fitness(today, progress).length) return undefined
    return progress || failed ? 'empty' : 'loading'
}

/** The viewer’s newest reading of each measure in the dashboard window through today, and their fitness. */
export function todayReadings(metrics: DailyMetrics[], viewer: string, today: string, progress?: Progress): TodayReading[] {
    const byDay = new Map<string, Partial<Record<Measure, number>>>()
    for (const reading of metrics) {
        if (reading.athleteId !== viewer || reading.date > today) continue
        const merged = byDay.get(reading.date) ?? {}
        for (const measure of measures) {
            const value = reading[measure]
            if (value !== undefined) merged[measure] = value
        }
        byDay.set(reading.date, merged)
    }

    const newestFirst = [...byDay].sort(([a], [b]) => b.localeCompare(a))
    const forMeasure = (measure: Measure) =>
        newestFirst.flatMap(([date, reading]) => {
            const value = reading[measure]
            return value === undefined ? [] : [{ date, value }]
        })

    const own = progress?.athleteId === viewer ? progress : undefined
    return [
        ...withUsual(forMeasure('sleepSec'), today, ['Sleep last night', 'Latest sleep'], sleepTime, nights),
        ...hrv(forMeasure('hrvMs')[0], today, own),
        ...withUsual(forMeasure('restingHr'), today, ['Resting HR', 'Latest resting HR'], bpm, days),
        ...fitness(today, own),
    ]
}
