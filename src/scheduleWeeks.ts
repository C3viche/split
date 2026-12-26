/** A plan by week, set against what was done. No text and no units here. */
import { monday, shift } from './metrics'
import { planSports, type Actual, type DayLog, type Plan, type PlannedDay, type PlannedWeek, type PlanSport, type Range } from './plan'

export type Block = Plan['blocks'][number]
export type StoredDay = Plan['days'][number]
export type StoredWeek = Plan['weeks'][number]
export type Log = DayLog & { day: string }

/** Done from this much of what was planned, as a watch never says exactly 9. */
const enough = 0.9

/**
 * How a day went, with the same meaning as in the group's view. `short` is less than planned once the day is over, `extra`
 * is training where none was planned, and `ahead` is still to come, which today is until it is done. Undefined is a day
 * with nothing to say about it: neither plan nor training, or one that only its athlete could know about.
 */
export type DayState = 'done' | 'short' | 'missed' | 'rest' | 'extra' | 'ahead' | undefined

export interface Day {
    day: string
    /** Undefined when nothing is planned. No sessions is a rest day. */
    plan?: StoredDay
    done: Actual[]
    log?: Log
    state: DayState
    /** In the first or last week, but not in the plan. */
    outside: boolean
}
export interface Sport {
    sport: PlanSport
    /** The week's own goal, or what its days add up to. */
    goal?: Range
    /** False when the goal is the sum of the days. */
    set: boolean
    /** Null when the athlete does not share it. */
    doneM: number | null
    /** Of the lower end of the goal. */
    percent: number | null
}
export interface Week {
    week: string
    end: string
    /** Counted from 1. */
    number: number
    plan?: StoredWeek
    days: Day[]
    /** The sports with a goal or with training, in the usual order. */
    sports: Sport[]
    gym: { planned: number; done: number | null }
    /** Whether any day has a plan yet. */
    detailed: boolean
    when: 'past' | 'now' | 'ahead'
}

/** Of the lower end of a goal. "0 to 5" has none to measure against. */
export const percentOf = (doneM: number, { min }: Range) => (min ? Math.round((100 * doneM) / min) : null)

/** Distances of one sport added up, or undefined when none of the sessions has one. */
export function planned(sessions: PlannedDay['sessions'], sport: PlanSport): Range | undefined {
    const ranges = sessions.flatMap(s => (s.sport === sport && s.distanceM ? [s.distanceM] : []))
    if (!ranges.length) return undefined
    return ranges.reduce((sum, { min, max }) => ({ min: sum.min + min, max: sum.max + max }))
}

/** A gym session counts by itself only on a day without a run, ride or swim. `own` is whether the notes were sent too. */
export function dayState(
    plan: PlannedDay | undefined,
    done: Actual[],
    log: DayLog | undefined,
    on: { day: string; today: string; own: boolean },
): DayState {
    const sports = done.filter(({ sport }) => sport !== 'other'),
        gym = !!log?.gym || done.some(({ strength }) => strength)
    if (!plan?.sessions.length) return sports.length || gym ? 'extra' : plan && 'rest'
    const over = on.day < on.today
    const wanted = planSports.filter(sport => plan.sessions.some(session => session.sport === sport))
    const met = wanted.filter(sport => {
        const sum = sports.find(item => item.sport === sport),
            range = planned(plan.sessions, sport)
        if (!sum) return range?.min === 0 && over
        const seconds = plan.sessions.reduce((total, s) => total + (s.sport === sport ? (s.durationSec ?? 0) : 0), 0)
        return range ? sum.distanceM >= enough * range.min : sum.durationSec >= enough * seconds
    })
    const lifting = plan.sessions.some(({ sport }) => sport === 'gym')
    if (wanted.length ? met.length === wanted.length : lifting && gym) return 'done'
    if (!over) return 'ahead'
    if (wanted.length) return sports.length ? 'short' : 'missed'
    // Someone else may have written their gym in their notes, which nobody but them is told.
    return lifting && on.own ? 'missed' : undefined
}

export const weekOf = (block: Block, today: string) =>
    today < block.start ? monday(block.start) : today > block.end ? monday(block.end) : monday(today)

/** The weeks a block touches, Monday to Sunday. */
export function planWeeks(plan: Plan, block: Block): Week[] {
    const { today, own } = plan
    const days = new Map(plan.days.map(item => [item.day, item])),
        weeks = new Map(plan.weeks.map(item => [item.week, item])),
        logs = new Map(plan.logs?.map(item => [item.day, item]))
    const actual = new Map<string, Actual[]>()
    for (const item of plan.actual ?? []) actual.set(item.day, [...(actual.get(item.day) ?? []), item])
    const result: Week[] = []
    for (let week = monday(block.start); week <= block.end; week = shift(week, 7)) {
        const row = Array.from({ length: 7 }, (_, i): Day => {
            const day = shift(week, i),
                found = days.get(day),
                done = actual.get(day) ?? [],
                log = logs.get(day)
            const state = plan.actual ? dayState(found, done, log, { day, today, own }) : undefined
            return { day, plan: found, done, log, state, outside: day < block.start || day > block.end }
        })
        const goals = weeks.get(week)
        const sessions = row.flatMap(day => day.plan?.sessions ?? [])
        const sports = planSports.flatMap((sport): Sport[] => {
            const goal = goals?.goals[sport] ?? planned(sessions, sport)
            const done = row.flatMap(day => day.done).filter(item => item.sport === sport)
            if (!goal && !done.length) return []
            const doneM = plan.actual && done.reduce((sum, item) => sum + item.distanceM, 0)
            return [{ sport, goal, set: !!goals?.goals[sport], doneM, percent: goal && doneM !== null ? percentOf(doneM, goal) : null }]
        })
        const lifted = row.filter(day => day.log?.gym || day.done.some(item => item.strength)).length
        result.push({
            week,
            end: shift(week, 6),
            number: result.length + 1,
            plan: goals,
            days: row,
            sports,
            gym: {
                planned: row.filter(day => day.plan?.sessions.some(({ sport }) => sport === 'gym')).length,
                done: own || lifted ? lifted : null,
            },
            detailed: row.some(day => day.plan),
            when: week > today ? 'ahead' : shift(week, 6) < today ? 'past' : 'now',
        })
    }
    return result
}

export interface Phase {
    name?: string
    weeks: Week[]
    /** Where its middle is in the plan, from 0 to 1. */
    at: number
}
/** Weeks in a row with the same name are one phase. */
export function phasesOf(weeks: Week[]): Phase[] {
    const phases: Phase[] = []
    for (const week of weeks) {
        const last = phases.at(-1),
            name = week.plan?.phase
        if (last && last.name === name) last.weeks.push(week)
        else phases.push({ name, weeks: [week], at: 0 })
    }
    const last = Math.max(1, weeks.length - 1)
    return phases.map(phase => ({ ...phase, at: (phase.weeks[0]!.number + phase.weeks.at(-1)!.number - 2) / 2 / last }))
}

/** A month as "2026-12", so many months on. */
export function monthBy(month: string, by: number): string {
    const [year, number] = month.split('-').map(Number) as [number, number]
    return new Date(Date.UTC(year, number - 1 + by)).toISOString().slice(0, 7)
}
/** The weeks with a day in that month. */
export const weeksOfMonth = (weeks: Week[], month: string) =>
    weeks.filter(({ week, end }) => week.slice(0, 7) <= month && end.slice(0, 7) >= month)

/** The plan of today, else the next one, else the last. */
export function currentBlock(blocks: Block[], today: string): Block | undefined {
    const sorted = [...blocks].sort((a, b) => a.start.localeCompare(b.start))
    return sorted.find(block => block.end >= today) ?? sorted.at(-1)
}

/** The first day of a plan of so many weeks that ends on a day. */
export const startFor = (end: string, weeks: number) => shift(monday(end), -7 * (weeks - 1))
export const weekCount = ({ start, end }: Pick<Block, 'start' | 'end'>) =>
    Math.round((Date.parse(monday(end)) - Date.parse(monday(start))) / 604_800_000) + 1

export interface Copied {
    days: { day: string; plan: PlannedDay }[]
    weeks: { week: string; plan: PlannedWeek }[]
}
/**
 * An earlier plan moved to end in the week of `to.end`. It moves by whole weeks, so a long run on a Sunday stays on one,
 * and what falls outside the new dates is left behind, as is what a goal was before it was cut.
 */
export function copied({ days, weeks }: Pick<Plan, 'days' | 'weeks'>, from: Block, to: { start: string; end: string }): Copied {
    const by = Math.round((Date.parse(monday(to.end)) - Date.parse(monday(from.end))) / 86_400_000)
    return {
        days: days
            .filter(({ day }) => day >= from.start && day <= from.end)
            .map(({ day, sessions }) => ({ day: shift(day, by), plan: { sessions } }))
            .filter(({ day }) => day >= to.start && day <= to.end),
        weeks: weeks
            .filter(({ week }) => week >= monday(from.start) && week <= from.end)
            .map(({ week, goals, phase, down, note }) => ({
                week: shift(week, by),
                plan: { goals, ...(phase && { phase }), ...(down && { down }), ...(note && { note }) },
            }))
            .filter(({ week }) => week >= monday(to.start) && week <= to.end),
    }
}

/** The same goal or day, whatever order its fields came in. */
export function same(a: unknown, b: unknown): boolean {
    if (a === b) return true
    if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false
    const [x, y] = [a, b].map(value => Object.entries(value).filter(([, part]) => part !== undefined)) as [
        [string, unknown][],
        [string, unknown][],
    ]
    return x.length === y.length && x.every(([key, part]) => same(part, (b as Record<string, unknown>)[key]))
}

const lower = (now: Range | undefined, before: Range | undefined) => !!before && (!now || now.min < before.min || now.max < before.max)
export const cutWeek = (now: PlannedWeek['goals'], before: PlannedWeek['goals']) =>
    planSports.some(sport => lower(now[sport], before[sport]))
/** Fewer sessions, or less of one. */
export const cutDay = (now: PlannedDay['sessions'], before: PlannedDay['sessions']) =>
    now.length < before.length || planSports.some(sport => lower(planned(now, sport), planned(before, sport)))

/** One row of a form: what was stored when it was read, and what is in the fields now. */
export interface Row<Stored, Draft> {
    key: string
    base: Stored | undefined
    draft: Draft
    /** What someone else wrote meanwhile, when it is not what is typed here. */
    theirs?: Stored | null
}
/**
 * The rows after a save was refused because something in them had changed. What was typed stays, over what is stored now.
 * Rows nobody typed in follow what is stored.
 */
export function reread<Stored extends { revision: number }, Draft>(
    rows: Row<Stored, Draft>[],
    latest: Map<string, Stored>,
    draftOf: (stored: Stored | undefined) => Draft,
): Row<Stored, Draft>[] {
    return rows.map(row => {
        const now = latest.get(row.key)
        if (now?.revision === row.base?.revision) return row
        const typed = !same(row.draft, draftOf(row.base))
        return { key: row.key, base: now, draft: typed ? row.draft : draftOf(now), ...(typed && { theirs: now ?? null }) }
    })
}
