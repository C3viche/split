import { z } from 'zod'
import { TargetModeSchema, TargetSchema, type GroupTarget } from '../data'
import { monday, shift } from '../metrics'
import { firstWeek, graceOver, inARow, measured, standing, weekly, within, type Outcome, type Run, type Win } from './targets'

/** Someone who joined, the day they did, and their runs, oldest first. */
export interface Joined {
    id: string
    joined: string
    runs: Run[]
}

/** What stays of people who left. It names nobody. */
export interface Kept {
    /** Whether a week that was settled when someone left was met. It never changes again. */
    weeks: ReadonlyMap<string, boolean>
    /** When somebody last left, in milliseconds. */
    leftAt: number | null
}

const MemberStandingSchema = z.object({
    id: z.string(),
    /** This week's amount of a habit, else their total, best time or largest run. Null when there is none yet. */
    amount: z.number().nullable(),
    /** When each does it for themselves: whether they met this week, or did it. */
    done: z.boolean(),
    /** The day they did it, of an Everyone goal that is not a habit. */
    day: z.iso.date().nullable(),
    /** The first Monday they are expected, while it is still ahead. */
    starts: z.iso.date().nullable(),
})
export type MemberStanding = z.infer<typeof MemberStandingSchema>

export interface GroupStanding {
    /** Weeks in a row, what they ran together, or how many of them have done it. */
    current: number | null
    /** What they ran together this week. */
    week: number | null
    bestStreak: number
    /** Whether this week of a habit was settled as missed when someone left. */
    lost: boolean
    win: Win | null
    members: MemberStanding[]
}

/** Where a stored goal of a group stands, as sent to a page. Once reached it is closed, and names nobody. */
export const GroupTargetStatusSchema = z.object({
    id: z.string(),
    mode: TargetModeSchema,
    target: TargetSchema,
    current: z.number().nullable(),
    week: z.number().nullable(),
    /** Whether this week of a habit can no longer be met, because someone left partway. */
    lost: z.boolean(),
    /** The most weeks in a row. */
    streak: z.number().nullable(),
    reached: z.object({ day: z.iso.date(), value: z.null() }).nullable(),
    /** Whether older runs of a member have yet to be read for their fastest times. */
    checking: z.boolean(),
    /** These three are about the viewer alone. */
    joined: z.boolean(),
    manage: z.boolean(),
    seen: z.boolean(),
    members: z.array(MemberStandingSchema.extend({ name: z.string(), photo: z.string().nullable(), you: z.boolean() })),
})
export type GroupTargetStatus = z.infer<typeof GroupTargetStatusSchema>

/** A goal that everyone does takes at least this many. */
export const fewest = 2

const byTime = (a: Run, b: Run) => a.day.localeCompare(b.day) || a.startedAt - b.startedAt
const pooled = (joined: Joined[]) => joined.flatMap(({ runs }) => runs).sort(byTime)
const winBy = (run: Run): Win => ({ day: run.day, value: null, run: run.id })

type Habit = GroupTarget & { target: { kind: 'habit' } }
const isHabit = (goal: GroupTarget): goal is Habit => goal.target.kind === 'habit'

/** How each week of a habit went for the people joined now, and what it asks of each of them. */
function weeksOf({ mode, target }: Habit, joined: Joined[], kept: Kept, today: string) {
    const first = firstWeek(target.start)
    const people = joined.map(({ id, joined, runs }) => {
        // Nobody is held to a week that was under way when they joined.
        const starts = firstWeek(joined)
        return { id, starts: starts > first ? starts : first, ...weekly(target, within(target, runs)) }
    })
    const all = weekly(target, within(target, pooled(joined)))
    function run(week: string): Run | undefined {
        if (mode === 'together') return all.metBy.get(week)
        const expected = people.filter(({ starts }) => starts <= week)
        const runs = expected.flatMap(({ metBy }) => metBy.get(week) ?? [])
        return expected.length >= fewest && runs.length === expected.length ? runs.sort(byTime).at(-1) : undefined
    }
    function outcome(week: string): Outcome {
        const met = run(week),
            written = kept.weeks.get(week)
        if (written === false) return 'missed'
        if (met) return winBy(met)
        // Whoever met it may have left since, so it falls on the last day of the week, or on today while that is ahead.
        const last = shift(week, 6)
        return written ? { day: last < today ? last : today, value: null, run: '' } : 'open'
    }
    return { people, outcome, first, total: (week: string) => all.totals.get(week) ?? 0 }
}

/**
 * Someone who leaves can be the only one who had not done it. So it is reached with the next run that counts,
 * and not by their leaving.
 */
function sinceLeaving({ mode, target }: GroupTarget, joined: Joined[], win: Win | null, { leftAt }: Kept): Win | null {
    if (!win || mode === 'together' || leftAt === null) return win
    const next = within(target, pooled(joined)).find(run => run.startedAt > leftAt && measured(run, target) !== undefined)
    return next ? { ...win, day: next.day > win.day ? next.day : win.day } : null
}

/** Works out where a group stands from the runs of those who joined and what was kept of those who left. */
export function groupStanding(goal: GroupTarget, joined: Joined[], kept: Kept, today: string): GroupStanding {
    const { mode, target } = goal,
        everyone = mode === 'everyone'
    if (isHabit(goal)) {
        const { people, outcome, first, total } = weeksOf(goal, joined, kept, today),
            week = monday(today)
        const { current, bestStreak, win } = inARow(goal.target, today, outcome)
        return {
            current,
            bestStreak,
            win: sinceLeaving(goal, joined, win, kept),
            week: everyone || first > today ? null : total(week),
            lost: kept.weeks.get(week) === false,
            members: people.map(({ id, starts, totals, metBy }) => {
                const begins = everyone ? starts : first
                return {
                    id,
                    amount: begins > today ? null : (totals.get(week) ?? 0),
                    day: null,
                    done: everyone && begins <= today && metBy.has(week),
                    starts: everyone && begins > today ? begins : null,
                }
            }),
        }
    }
    const each = joined.map(({ id, runs }) => ({ id, ...standing(target, runs, today) }))
    const members = each.map(({ id, current, win }) => ({
        id,
        amount: current,
        done: everyone && !!win,
        day: everyone && win ? win.day : null,
        starts: null,
    }))
    const whole = { week: null, lost: false, bestStreak: 0, members }
    if (!everyone) return { ...whole, ...standing(target, pooled(joined), today) }
    const wins = each.flatMap(({ win }) => win ?? [])
    const runs = new Map(joined.flatMap(({ runs }) => runs.map(run => [run.id, run])))
    const last = wins.sort((a, b) => byTime(runs.get(a.run)!, runs.get(b.run)!)).at(-1)
    return {
        ...whole,
        current: wins.length,
        win: last && wins.length === joined.length && joined.length >= fewest ? sinceLeaving(goal, joined, last, kept) : null,
    }
}

/**
 * The weeks of a habit to settle before `leaver` goes, so that nobody can get out of one by leaving. A week that has
 * begun is owed: it is missed if the leaver was expected and has not met it. One that only others have not met is left
 * open until its day of grace is over. They are still there to be counted.
 * `today` is the earlier of the days it is for the leaver and in UTC, so nobody owes a week that has not begun for them.
 */
export function weeksToKeep(goal: GroupTarget, joined: Joined[], kept: Kept, leaver: string, today: string): Map<string, boolean> {
    const written = new Map<string, boolean>()
    if (!isHabit(goal)) return written
    const { people, outcome, first } = weeksOf(goal, joined, kept, today)
    const own = people.find(({ id }) => id === leaver)
    for (let week = first; week <= today; week = shift(week, 7)) {
        if (kept.weeks.has(week)) continue
        const missed = goal.mode === 'everyone' && !!own && own.starts <= week && !own.metBy.has(week)
        if (outcome(week) !== 'open') written.set(week, true)
        else if (missed || graceOver(week, today)) written.set(week, false)
    }
    return written
}
