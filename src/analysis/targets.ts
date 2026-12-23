import { z } from 'zod'
import { TargetSchema, type Measure, type Target } from '../data'
import { distance, duration, monday, shift, type Unit } from '../metrics'

/** What a goal needs to know of a run. Only runs that count at all are passed in, oldest first. */
export interface Run {
    id: string
    day: string
    durationSec: number
    distanceM?: number
    climbM?: number
    treadmill?: boolean
    /** Metres to the fewest seconds they took. */
    bestTimes?: Partial<Record<number, number>>
}

export interface Win {
    day: string
    /** What the run that did it measured, for a goal that one run reaches. */
    value: number | null
    run: string
}

export interface Standing {
    /** The total so far, the best time, the largest run or the weeks in a row. Null when nothing has a time yet. */
    current: number | null
    /** Of a habit: the amount this week, or null before its first week, and the most weeks in a row. */
    week?: number | null
    bestStreak?: number
    win: Win | null
}

/** Adding many distances can fall short by a rounding error. */
const meets = (value: number, amount: number) => value >= amount * (1 - 1e-9)

const measured = (run: Run, measure: Measure) =>
    ({distance: run.distanceM ?? 0, time: run.durationSec, climb: run.climbM ?? 0, runs: 1})[measure]

/** The habit starts with the first full week on or after its first day. */
export const firstWeek = (start: string) => monday(start) === start ? start : shift(monday(start), 7)

function habit(target: Extract<Target, {kind: 'habit'}>, runs: Run[], today: string): Standing {
    const totals = new Map<string, number>()
    const metBy = new Map<string, Run>()
    for (const run of runs) {
        const week = monday(run.day), sum = (totals.get(week) ?? 0) + measured(run, target.measure)
        totals.set(week, sum)
        if (meets(sum, target.amount) && !metBy.has(week)) metBy.set(week, run)
    }
    const first = firstWeek(target.start), last = monday(today)
    let streak = 0, bestStreak = 0, win: Win | null = null
    for (let week = first; week <= last; week = shift(week, 7)) {
        const run = metBy.get(week)
        if (run) {
            bestStreak = Math.max(bestStreak, ++streak)
            if (streak === target.weeks) win ??= {day: run.day, value: null, run: run.id}
        }
        // A finished week has one more day, for a watch that syncs late. Nothing after an open week counts yet.
        else if (today >= shift(week, 8)) streak = 0
        else break
    }
    return {current: streak, week: first <= last ? totals.get(last) ?? 0 : null, bestStreak, win}
}

/** Works out from the runs alone where a goal stands. `today` is the day it is for the viewer. */
export function standing(target: Target, all: Run[], today: string): Standing {
    const end = target.kind === 'habit' ? undefined : target.end
    const runs = all.filter(({day}) => day >= target.start && (!end || day <= end))
    if (target.kind === 'habit') return habit(target, runs, today)
    let current: number | null = target.kind === 'speed' ? null : 0
    let win: Win | null = null
    for (const run of runs) {
        if (target.kind === 'speed') {
            // Treadmill speed is a wrist estimate.
            const seconds = run.treadmill ? undefined : run.bestTimes?.[target.distanceM]
            if (seconds === undefined) continue
            current = Math.min(current ?? Infinity, seconds)
            if (seconds <= target.seconds) win ??= {day: run.day, value: seconds, run: run.id}
            continue
        }
        const value = measured(run, target.measure)
        const total = target.kind === 'milestone'
        current = total ? current! + value : Math.max(current!, value)
        if (meets(current, target.amount)) win ??= {day: run.day, value: total ? null : value, run: run.id}
    }
    return {current, win}
}

const names = new Map<number, string>([[400, '400 m'], [800, '800 m'], [1000, '1 km'], [1500, '1500 m'], [1609.344, 'Mile'],
    [3000, '3000 m'], [3218.688, '2 miles'], [5000, '5K'], [8046.72, '5 miles'], [10000, '10K'], [15000, '15K'],
    [16093.44, '10 miles'], [21097.5, 'Half marathon'], [42195, 'Marathon'], [50000, '50K']])
export const timedName = (meters: number) => names.get(meters) ?? Math.round(meters) + ' m'

/** Rounded down until the goal is reached, so that a near miss never reads as if it were. */
export function amountText(measure: Measure, value: number, unit: Unit, reached: boolean, decimals = 1): string {
    const round = (n: number) => (reached ? Math.round(n) : Math.floor(n + 1e-6))
    const plain = (n: number) => n.toLocaleString('en-US', {maximumFractionDigits: decimals})
    switch (measure) {
        case 'distance': return plain(round(distance(value, unit) * 10 ** decimals) / 10 ** decimals) + ' ' + unit
        case 'climb': return unit === 'mi' ? plain(round(value / 0.3048)) + ' ft' : plain(round(value)) + ' m'
        case 'runs': return value + (value === 1 ? ' run' : ' runs')
        case 'time': {
            const minutes = round(value / 60), hours = Math.floor(minutes / 60)
            return [hours && plain(hours) + ' h', (minutes % 60 || !hours) && minutes % 60 + ' min'].filter(Boolean).join(' ')
        }
    }
}

export function targetTitle(target: Target, unit: Unit): string {
    if (target.name) return target.name
    if (target.kind === 'speed') return `${timedName(target.distanceM)} in ${duration(target.seconds)}`
    const amount = amountText(target.measure, target.amount, unit, true)
    if (target.kind === 'habit') return `${amount} a week, ${target.weeks} weeks`
    const what = target.measure === 'climb' ? amount + ' of climbing' : amount
    if (target.kind === 'single') return what + ' in one run'
    const year = target.start.slice(0, 4)
    return target.start === year + '-01-01' && target.end === year + '-12-31' ? `${what} in ${year}` : what
}

/** Where a stored goal stands, as sent to a page. */
export const TargetStatusSchema = z.object({
    id: z.string(),
    target: TargetSchema,
    current: z.number().nullable(),
    week: z.number().nullable(),
    /** The most weeks in a row. */
    streak: z.number().nullable(),
    reached: z.object({day: z.iso.date(), value: z.number().nullable(), marked: z.boolean()}).nullable(),
    /** Whether older runs have yet to be read for their fastest times. */
    checking: z.boolean().nullable(),
    seen: z.boolean().nullable(),
})
export type TargetStatus = z.infer<typeof TargetStatusSchema>
