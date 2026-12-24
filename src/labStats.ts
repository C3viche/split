/** Every statistic of the Lab: which section it is in, how it is written, and what it is on Progress. */
import type { Lab, LabSport, LabWeek } from './analysis/lab'
import { thresholdPower } from './analysis/lab'
import type { Day, Week } from './analysis/progress'
import { profiles } from './analysis/sports'
import { labNames, type LabCard, type ProgressCard } from './layout'
import { distance, duration, shift, type Unit } from './metrics'
import type { MethodId } from './methods'
import type { SoleCard } from './progressCards'
import { averagedWeeks, hoursMinutes, hourTick, metersIn, paceScale, since } from './trends'

/** A week with what each source says about it. `day` is its last day so far. */
export interface LabRow {
    week: string
    open: boolean
    run: Week
    lab: LabWeek
    day?: Day
}

export function labRows({ progress, weeks }: Lab): LabRow[] {
    const days = new Map(progress.days.map(day => [day.day, day])),
        { today } = progress
    // Both lists cover the same weeks, in order.
    return progress.weeks.flatMap((run, i) => {
        const last = shift(run.week, 6),
            lab = weeks[i]
        return lab ? [{ week: run.week, open: last > today, run, lab, day: days.get(last < today ? last : today) }] : []
    })
}

export type Section = 'all' | LabSport
type Common = {
    id: string
    name: string
    section: Section
    /** One value for each week, in the unit it is written in. */
    value: (row: LabRow, i: number, rows: LabRow[]) => number | null
    format: (value: number) => string
    /** The size of a change. As `format` when left out. */
    size?: (delta: number) => string
    /** A weekly total, read as the average or the longest of the last full weeks. */
    total?: 'mean' | 'longest'
    better?: 'higher' | 'lower'
    /** How a rise and a drop read. */
    words?: readonly [up: string, down: string]
    /** A faster pace is drawn higher. */
    reversed?: boolean
}
/** A statistic that Progress already has a card for. Several can share one. */
export type Known = Common & { card: SoleCard }
/** One that only the Lab works out, with all that its own card needs. */
export type Added = Common & {
    id: LabCard
    card: LabCard
    method: MethodId
    tick: (value: number) => string
    time?: boolean
    /** The least the axis covers. */
    span?: number
    caption: string
    /** What would give it a number. */
    needs: string
}
export type Stat = Known | Added
export const isAdded = (stat: Stat): stat is Added => 'needs' in stat

/** A whole number. Just below zero is still zero, without a sign. */
const count = (v: number) => (Math.round(v) || 0).toLocaleString('en-US').replace('-', '−')
const added = (id: LabCard, stat: Omit<Added, 'id' | 'card' | 'name'>): Added => ({ id, card: id, name: labNames[id], ...stat })

/** Distance over time in the weeks that end with this one. */
const speedOver = (sport: 'ride' | 'swim') => (_: LabRow, i: number, rows: LabRow[]) => {
    const weeks = rows.slice(Math.max(0, i + 1 - averagedWeeks), i + 1).map(row => row.lab[sport])
    // A week whose distance is not known would count its time for nothing.
    const known = weeks.filter(week => week.distanceM && week.durationSec)
    const time = known.reduce((sum, week) => sum + week.durationSec!, 0)
    return time ? known.reduce((sum, week) => sum + week.distanceM!, 0) / time : null
}
const easyShare = (_: LabRow, i: number, rows: LabRow[]) => {
    const splits = rows.slice(Math.max(0, i + 1 - averagedWeeks), i + 1).flatMap(row => (row.run.split ? [row.run.split] : []))
    const all = splits.flat().reduce((sum, v) => sum + v, 0)
    return all ? (100 * splits.reduce((sum, split) => sum + (split[0] ?? 0), 0)) / all : null
}
const converted =
    (of: (row: LabRow, i: number, rows: LabRow[]) => number | null, to: (value: number) => number): Common['value'] =>
    (row, i, rows) => {
        const found = of(row, i, rows)
        return found === null ? null : to(found)
    }

export function statsIn(unit: Unit): Stat[] {
    const run = paceScale(profiles.run, unit),
        ride = paceScale(profiles.ride, unit),
        swim = paceScale(profiles.swim, unit)
    const far = (v: number) => v.toFixed(1) + ' ' + unit,
        length = (meters: number) => distance(meters, unit)
    const high = (v: number) => count(v) + (unit === 'mi' ? ' ft' : ' m'),
        climb = (meters: number) => (unit === 'mi' ? meters / 0.3048 : meters)
    const bpm = (v: number) => count(v) + ' bpm',
        watts = (v: number) => count(v) + ' W'
    const more = ['more', 'less'] as const,
        slower = ['slower', 'faster'] as const
    const totals = { total: 'mean', words: more, method: 'totals' } as const
    const inTime = { ...totals, format: hoursMinutes, tick: hourTick, time: true, caption: 'Hours per week.' } as const
    const inMiles = { ...totals, format: far, tick: String, caption: `${unit} per week.` } as const
    const anyWorkout = 'Any workout gives it a number.',
        heart = 'Needs workouts with heart rate.'
    const rode = 'Needs a ride with a distance.',
        swam = 'Needs a swim with a distance.',
        meter = 'Needs rides with a power meter.'
    return [
        { id: 'fitness', name: 'Fitness', section: 'all', card: 'fitness', value: row => row.day?.fitness ?? null, format: count },
        { id: 'fatigue', name: 'Fatigue', section: 'all', card: 'fitness', value: row => row.day?.fatigue ?? null, format: count },
        { id: 'form', name: 'Form', section: 'all', card: 'fitness', value: row => row.day?.form ?? null, format: count },
        added('load', {
            ...totals,
            section: 'all',
            method: 'fitness',
            value: row => row.run.load,
            format: count,
            tick: count,
            caption: 'From heart rate, every sport.',
            needs: heart,
        }),
        added('time', { ...inTime, section: 'all', value: row => row.run.durationSec, needs: anyWorkout }),
        added('workouts', {
            ...totals,
            section: 'all',
            value: row => row.lab.workouts,
            format: v => String(Math.round(v * 10) / 10),
            tick: String,
            caption: 'Every sport.',
            needs: anyWorkout,
        }),
        {
            id: 'easy',
            name: 'Easy time',
            section: 'all',
            card: 'intensity',
            value: easyShare,
            format: v => Math.round(v) + '%',
            size: v => Math.round(v) + (Math.round(v) === 1 ? ' point' : ' points'),
            words: more,
        },
        {
            id: 'restingHr',
            name: 'Resting HR',
            section: 'all',
            card: 'restingHr',
            value: row => row.day?.restingHr7 ?? null,
            format: bpm,
            better: 'lower',
        },
        { id: 'hrv', name: 'HRV', section: 'all', card: 'hrv', value: row => row.day?.hrv7 ?? null, format: v => count(v) + ' ms' },

        {
            id: 'predicted',
            name: 'Predicted finish',
            section: 'run',
            card: 'predicted',
            value: row => row.run.predictionSec,
            format: duration,
            better: 'lower',
            words: slower,
            reversed: true,
        },
        {
            id: 'threshold',
            name: 'Threshold pace',
            section: 'run',
            card: 'threshold',
            value: converted(row => row.run.threshold, run.from),
            format: run.format,
            size: run.delta,
            better: 'lower',
            words: slower,
            reversed: true,
        },
        {
            id: 'vo2max',
            name: 'VO2max',
            section: 'run',
            card: 'vo2max',
            format: v => v.toFixed(1),
            better: 'higher',
            // A device reading and an estimate differ by method, not by fitness.
            value: (row, _, rows) => (row.run.vo2Source === rows.at(-1)!.run.vo2Source ? row.run.vo2max : null),
        },
        {
            id: 'beats',
            name: `Heartbeats per ${unit === 'mi' ? 'mile' : 'km'}`,
            section: 'run',
            card: 'efficiency',
            format: count,
            value: converted(
                row => row.run.cardiacCost,
                v => (v * metersIn[unit]) / 1000,
            ),
            better: 'lower',
            words: more,
        },
        {
            id: 'mileage',
            name: 'Run distance',
            section: 'run',
            card: 'mileage',
            value: converted(row => row.run.distanceM, length),
            format: far,
            total: 'mean',
            words: more,
        },
        added('longest', {
            ...inMiles,
            section: 'run',
            total: 'longest',
            words: ['longer', 'shorter'],
            value: converted(row => row.lab.run.longestM, length),
            caption: `${unit}, the longest run of each week.`,
            needs: 'Needs a run with a distance.',
        }),
        {
            id: 'climbing',
            name: 'Run climbing',
            section: 'run',
            card: 'climbing',
            value: converted(row => row.run.elevationM, climb),
            format: high,
            total: 'mean',
            words: more,
        },
        added('runTime', { ...inTime, section: 'run', value: row => row.lab.run.durationSec, needs: 'Needs a run.' }),

        added('ridePower', {
            section: 'ride',
            method: 'power',
            value: converted(
                row => row.lab.power20,
                v => v * thresholdPower.share,
            ),
            format: watts,
            tick: String,
            span: 40,
            better: 'higher',
            caption: `${thresholdPower.share * 100}% of the best 20 minutes in the 90 days before.`,
            needs: meter,
        }),
        added('rideBest', {
            section: 'ride',
            method: 'power',
            value: row => row.lab.power5,
            format: watts,
            tick: String,
            span: 40,
            better: 'higher',
            caption: 'Best 5 minutes in the 90 days before.',
            needs: meter,
        }),
        added('rideDistance', { ...inMiles, section: 'ride', value: converted(row => row.lab.ride.distanceM, length), needs: rode }),
        added('rideTime', { ...inTime, section: 'ride', value: row => row.lab.ride.durationSec, needs: 'Needs a ride.' }),
        added('rideSpeed', {
            section: 'ride',
            method: 'average',
            value: converted(speedOver('ride'), ride.from),
            format: ride.format,
            tick: String,
            span: 4,
            words: ['faster', 'slower'],
            caption: 'All distance over all time of the last four weeks.',
            needs: rode,
        }),
        added('rideClimbing', {
            ...totals,
            section: 'ride',
            value: converted(row => row.lab.ride.elevationM, climb),
            format: high,
            tick: count,
            caption: `${unit === 'mi' ? 'Feet' : 'Metres'} per week.`,
            needs: 'Needs a ride with elevation.',
        }),

        added('swimThreshold', {
            section: 'swim',
            method: 'swimThreshold',
            value: converted(row => row.lab.swimSpeed, swim.from),
            format: swim.format,
            size: swim.delta,
            tick: swim.tick,
            time: true,
            reversed: true,
            span: 10,
            better: 'lower',
            words: slower,
            caption: 'Faster is higher. Each week uses hard swims from the 90 days before it.',
            needs: 'Needs hard swims with heart rate, from 3 to 30 minutes long, on two days.',
        }),
        added('swimPace', {
            section: 'swim',
            method: 'average',
            value: converted(speedOver('swim'), swim.from),
            format: swim.format,
            size: swim.delta,
            tick: swim.tick,
            time: true,
            reversed: true,
            span: 10,
            words: slower,
            caption: 'Faster is higher. All time over all distance of the last four weeks.',
            needs: swam,
        }),
        added('swimDistance', { ...inMiles, section: 'swim', value: converted(row => row.lab.swim.distanceM, length), needs: swam }),
        added('swimTime', { ...inTime, section: 'swim', value: row => row.lab.swim.durationSec, needs: 'Needs a swim.' }),
    ]
}

export const valuesOf = (stat: Stat, rows: LabRow[]) => rows.map((row, i) => stat.value(row, i, rows))

/** The average or the longest of the full weeks that end with row `end`. Weeks before the first known one are left out. */
function together({ total }: Stat, values: (number | null)[], end: number): number | null {
    const known = values.slice(Math.max(0, end + 1 - averagedWeeks), Math.max(0, end + 1)).filter(v => v !== null)
    return !known.length ? null : total === 'longest' ? Math.max(...known) : known.reduce((sum, v) => sum + v, 0) / known.length
}

export interface Reading {
    text: string
    /** What the number covers, when it is not now. */
    note?: string
    /** Such as "6 s/km faster", against 12 weeks before. */
    change?: string
    /** Set when one direction is better. */
    improved?: boolean
}

/** What a statistic says now, or in the week pointed at. Null when it has no number. */
export function readingOf(stat: Stat, rows: LabRow[], values: (number | null)[], at: number | null): Reading | null {
    if (at !== null) return values[at] === null ? null : { text: stat.format(values[at]!) }
    const full = rows.findLastIndex(row => !row.open)
    let now: number | null,
        before: number | null = null,
        note: string | undefined
    if (stat.total) {
        now = together(stat, values, full)
        const then = values.slice(Math.max(0, full - since + 1 - averagedWeeks), Math.max(0, full - since + 1))
        if (then.length === averagedWeeks && !then.includes(null)) before = together(stat, values, full - since)
        // Someone's first week is still worth a number.
        if (now === null && (now = values.at(-1) ?? null) !== null) note = 'this week so far'
    } else {
        const last = values.findLastIndex(v => v !== null)
        now = values[last] ?? null
        if (last === rows.length - 1) before = values[last - since] ?? null
        else if (now !== null) note = rows[last]?.week
    }
    if (now === null) return null
    if (before === null || note) return { text: stat.format(now), note }
    const delta = now - before,
        size = (stat.size ?? stat.format)(Math.abs(delta))
    if (size === (stat.size ?? stat.format)(0)) return { text: stat.format(now), change: 'No change' }
    const [up, down] = stat.words ?? ['higher', 'lower']
    return {
        text: stat.format(now),
        change: `${size} ${delta > 0 ? up : down}`,
        ...(stat.better && { improved: (stat.better === 'higher') === delta > 0 }),
    }
}

/** Whole numbers that add up to the whole number of their sum. */
export function wholeParts(parts: number[]): number[] {
    const floors = parts.map(Math.floor),
        missing = Math.round(parts.reduce((sum, v) => sum + v, 0)) - floors.reduce((sum, v) => sum + v, 0)
    const next = parts
        .map((v, i) => ({ i, rest: v - Math.floor(v) }))
        .sort((a, b) => b.rest - a.rest)
        .slice(0, missing)
        .map(({ i }) => i)
    return floors.map((v, i) => (next.includes(i) ? v + 1 : v))
}

/** How many cells stand side by side on a laptop, so that the last row is never a single one. */
export const cellsAcross = (n: number) => (n <= 4 ? n : ([4, 3].find(c => n % c === 0) ?? [4, 3].find(c => n % c > 1) ?? 3))
/** The card a statistic is on Progress. */
export const cardOf = (stat: Stat): ProgressCard => stat.card
