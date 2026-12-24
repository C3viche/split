import { z } from 'zod'
import { TargetSchema, type Measure, type Target } from '../data'
import { distance, duration, monday, shift, type Unit } from '../metrics'

/** What a goal needs to know of a run. Only runs that count at all are passed in, oldest first. */
export interface Run {
    id: string
    day: string
    /** In milliseconds. */
    startedAt: number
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

/** What a run gives a goal, or nothing when it does not count for it. */
export function measured(run: Run, target: Target): number | undefined {
    // Treadmill speed is a wrist estimate.
    if (target.kind === 'speed') return run.treadmill ? undefined : run.bestTimes?.[target.distanceM]
    return { distance: run.distanceM, time: run.durationSec, climb: run.climbM, runs: 1 }[target.measure]
}

/** The runs from the goal's first day to its last. */
export function within<T extends Run>(target: Target, runs: T[]): T[] {
    const end = target.kind === 'habit' ? undefined : target.end
    return runs.filter(({ day }) => day >= target.start && (!end || day <= end))
}

type Habit = Extract<Target, { kind: 'habit' }>

/** The habit starts with the first full week on or after its first day. */
export const firstWeek = (start: string) => (monday(start) === start ? start : shift(monday(start), 7))

/** What each week adds up to, and the run that met its amount. */
export function weekly(target: Habit, runs: Run[]) {
    const totals = new Map<string, number>()
    const metBy = new Map<string, Run>()
    for (const run of runs) {
        const week = monday(run.day),
            sum = (totals.get(week) ?? 0) + (measured(run, target) ?? 0)
        totals.set(week, sum)
        if (meets(sum, target.amount) && !metBy.has(week)) metBy.set(week, run)
    }
    return { totals, metBy }
}

/** A finished week has one more day, for a watch that syncs late. */
export const graceOver = (week: string, today: string) => today >= shift(week, 8)

/** How a week went: what met it, `missed` when that is settled, or `open` while nothing has met it. */
export type Outcome = Win | 'missed' | 'open'

/** Counts the weeks in a row up to today. */
export function inARow(target: Habit, today: string, outcome: (week: string) => Outcome) {
    let current = 0,
        bestStreak = 0,
        win: Win | null = null
    for (let week = firstWeek(target.start); week <= today; week = shift(week, 7)) {
        const found = outcome(week)
        if (typeof found === 'object') {
            bestStreak = Math.max(bestStreak, ++current)
            if (current === target.weeks) win ??= found
        } else if (found === 'missed' || graceOver(week, today)) current = 0
        // Nothing after an open week counts yet.
        else break
    }
    return { current, bestStreak, win }
}

function habit(target: Habit, runs: Run[], today: string): Standing {
    const { totals, metBy } = weekly(target, runs)
    return {
        ...inARow(target, today, week => {
            const run = metBy.get(week)
            return run ? { day: run.day, value: null, run: run.id } : 'open'
        }),
        week: firstWeek(target.start) <= today ? (totals.get(monday(today)) ?? 0) : null,
    }
}

/** Works out from the runs alone where a goal stands. `today` is the day it is for the viewer. */
export function standing(target: Target, all: Run[], today: string): Standing {
    const runs = within(target, all)
    if (target.kind === 'habit') return habit(target, runs, today)
    let current: number | null = target.kind === 'speed' ? null : 0
    let win: Win | null = null
    for (const run of runs) {
        const value = measured(run, target)
        if (target.kind === 'speed') {
            if (value === undefined) continue
            current = Math.min(current ?? Infinity, value)
            if (value <= target.seconds) win ??= { day: run.day, value, run: run.id }
            continue
        }
        const total = target.kind === 'milestone'
        current = total ? current! + (value ?? 0) : Math.max(current!, value ?? 0)
        if (meets(current, target.amount)) win ??= { day: run.day, value: total ? null : (value ?? 0), run: run.id }
    }
    return { current, win }
}

const names = new Map<number, string>([
    [400, '400 m'],
    [800, '800 m'],
    [1000, '1 km'],
    [1500, '1500 m'],
    [1609.344, 'Mile'],
    [3000, '3000 m'],
    [3218.688, '2 miles'],
    [5000, '5K'],
    [8046.72, '5 miles'],
    [10000, '10K'],
    [15000, '15K'],
    [16093.44, '10 miles'],
    [21097.5, 'Half marathon'],
    [42195, 'Marathon'],
    [50000, '50K'],
])
/** The name people use for a distance in meters, or the meters when it has none. */
export const timedName = (meters: number) => names.get(meters) ?? Math.round(meters) + ' m'

/** Rounded down until the goal is reached, so that a near miss never reads as if it were. */
export function amountText(measure: Measure, value: number, unit: Unit, reached: boolean, decimals = 1): string {
    const round = (n: number) => (reached ? Math.round(n) : Math.floor(n + 1e-6))
    const plain = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: decimals })
    switch (measure) {
        case 'distance':
            return plain(round(distance(value, unit) * 10 ** decimals) / 10 ** decimals) + ' ' + unit
        case 'climb':
            return unit === 'mi' ? plain(round(value / 0.3048)) + ' ft' : plain(round(value)) + ' m'
        case 'runs':
            return value + (value === 1 ? ' run' : ' runs')
        case 'time': {
            const minutes = round(value / 60),
                hours = Math.floor(minutes / 60)
            return [hours && plain(hours) + ' h', (minutes % 60 || !hours) && (minutes % 60) + ' min'].filter(Boolean).join(' ')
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
    reached: z.object({ day: z.iso.date(), value: z.number().nullable(), marked: z.boolean() }).nullable(),
    /** Whether older runs have yet to be read for their fastest times. */
    checking: z.boolean().nullable(),
    seen: z.boolean().nullable(),
})
export type TargetStatus = z.infer<typeof TargetStatusSchema>
