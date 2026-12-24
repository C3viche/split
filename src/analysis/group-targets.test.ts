import { describe, expect, test } from 'vitest'
import { GroupTargetSchema } from '../data'
import { shift } from '../metrics'
import { groupStanding, weeksToKeep, type Joined, type Kept } from './group-targets'
import type { Run } from './targets'
import { must } from '../testing'

const mile = 1609.344
/** A Monday. */
const first = '2026-11-02'
const week = (n: number, day = 0) => shift(first, 7 * n + day)
let made = 0
const run = (day: string, miles?: number, extra: Partial<Run> = {}): Run => ({
    id: 'r' + ++made,
    day,
    durationSec: 3600,
    startedAt: Date.parse(day + 'T12:00:00Z'),
    distanceM: miles === undefined ? undefined : miles * mile,
    ...extra,
})
const member = (id: string, runs: Run[], joined = first): Joined => ({ id, joined, runs })
const goal = (mode: string, target: object) => GroupTargetSchema.parse({ mode, target: { start: first, ...target } })
const none: Kept = { weeks: new Map(), leftAt: null }
const kept = (weeks: Record<string, boolean>): Kept => ({ weeks: new Map(Object.entries(weeks)), leftAt: null })

const habit = { kind: 'habit', measure: 'distance', amount: 20 * mile, weeks: 3 }
const together = goal('together', habit),
    everyone = goal('everyone', habit)
/** Meets each of these weeks on its Wednesday. */
const meets = (...weeks: number[]) => weeks.map(n => run(week(n, 2), 20))

describe('together', () => {
    test('a week is met by what they ran between them, on the day that crossed the amount', () => {
        const ada = member('ada', [run(week(0, 1), 12)]),
            ben = member('ben', [run(week(0, 3), 9)])
        const now = groupStanding(together, [ada, ben], none, week(0, 3))
        expect(now).toMatchObject({ current: 1, bestStreak: 1, week: 21 * mile, win: null })
        expect(now.members.map(({ id, amount, done }) => [id, amount, done])).toEqual([
            ['ada', 12 * mile, false],
            ['ben', 9 * mile, false],
        ])
        expect(groupStanding(together, [ada], none, week(0, 3))).toMatchObject({ current: 0 })
        const short = goal('together', { ...habit, weeks: 2 })
        const later = [member('ada', [...ada.runs, run(week(1, 2), 15)]), member('ben', [...ben.runs, run(week(1, 4), 5)])]
        expect(groupStanding(short, later, none, week(1, 5)).win).toMatchObject({ day: week(1, 4), run: must(must(later[1]).runs[1]).id })
    })

    test('a member who joined late counts from the first day of the goal', () => {
        const total = goal('together', { kind: 'milestone', measure: 'distance', amount: 30 * mile })
        const runs = [member('ada', [run(week(0), 10)]), member('ben', [run(shift(first, -1), 50), run(week(0, 1), 11)], week(5))]
        const now = groupStanding(total, runs, none, week(5))
        expect(now.current).toBeCloseTo(21 * mile)
        expect(now.members[1]).toMatchObject({ amount: 11 * mile, starts: null, day: null })
        expect(groupStanding(together, [member('ada', meets(0)), member('ben', meets(1), week(5))], none, week(1, 6)).current).toBe(2)
    })
})

describe('an Everyone habit', () => {
    test('needs every one of them each week, and gives a finished week until Tuesday', () => {
        const all = [member('ada', meets(0, 1, 2)), member('ben', meets(0, 1, 2)), member('cy', meets(0, 1, 2))]
        expect(groupStanding(goal('everyone', { ...habit, weeks: 8 }), all, none, week(2, 6))).toMatchObject({
            current: 3,
            bestStreak: 3,
            week: null,
        })
        all[2] = member('cy', [...meets(0, 1), run(week(2), 19)])
        expect(groupStanding(everyone, all, none, week(3, 0))).toMatchObject({ current: 2, win: null })
        expect(groupStanding(everyone, all, none, week(3, 1))).toMatchObject({ current: 0, bestStreak: 2, win: null })
    })

    test('expects a member from the first Monday on or after they joined, and never before the goal starts', () => {
        const pair = [member('ada', meets(0, 1)), member('ben', meets(0, 1))]
        const wednesday = member('cy', [run(week(1, 2), 5)], week(1, 2)),
            monday = member('cy', [], week(1, 0))
        const now = groupStanding(everyone, [...pair, wednesday], none, week(1, 4))
        expect(now.current).toBe(2)
        // What they ran before they are expected is not part of the goal.
        expect(now.members[2]).toEqual({ id: 'cy', amount: null, done: false, day: null, starts: week(2) })
        expect(groupStanding(everyone, [...pair, monday], none, week(1, 4))).toMatchObject({
            current: 1,
            members: [{}, {}, { starts: null, amount: 0 }],
        })
        const early = goal('everyone', { ...habit, start: week(2, 1) })
        expect(groupStanding(early, pair, none, week(2, 1))).toMatchObject({
            current: 0,
            members: [{ starts: week(3) }, { starts: week(3) }],
        })
    })

    test('counts no week in which fewer than two were expected', () => {
        expect(groupStanding(everyone, [member('ada', meets(0, 1, 2))], none, week(3))).toMatchObject({
            current: 0,
            bestStreak: 0,
            win: null,
        })
        const late = [member('ada', meets(0, 1, 2)), member('ben', meets(2), week(2))]
        expect(groupStanding(everyone, late, none, week(2, 6))).toMatchObject({ current: 1, bestStreak: 1 })
    })

    test('is reached on the day the last of them met the last week', () => {
        const late = run(week(2, 5), 20)
        const all = [member('ada', meets(0, 1, 2)), member('ben', [...meets(0, 1), late]), member('cy', meets(0, 1, 2))]
        expect(groupStanding(everyone, all, none, week(2, 6)).win).toEqual({ day: week(2, 5), value: null, run: late.id })
    })

    test('is not reached because someone who had yet to meet the week left', () => {
        // Ada and Ben met the last week on its Wednesday. The third member left on Thursday.
        const pair = [member('ada', meets(0, 1, 2)), member('ben', meets(0, 1, 2))]
        const left: Kept = {
            weeks: new Map([
                [week(0), true],
                [week(1), true],
            ]),
            leftAt: Date.parse(week(2, 3) + 'T12:00:00Z'),
        }
        expect(groupStanding(everyone, pair, left, week(2, 4)).win).toBeNull()
        must(pair[1]).runs.push(run(week(2, 5), 3))
        expect(groupStanding(everyone, pair, left, week(2, 6)).win).toMatchObject({ day: week(2, 5) })
    })

    test('shows each member’s week', () => {
        const pair = [member('ada', [...meets(0), run(week(1), 7), run(week(1, 1), 4)]), member('ben', meets(0, 1))]
        expect(groupStanding(everyone, pair, none, week(1, 3)).members).toEqual([
            { id: 'ada', amount: 11 * mile, done: false, day: null, starts: null },
            { id: 'ben', amount: 20 * mile, done: true, day: null, starts: null },
        ])
    })
})

describe('an Everyone goal that is done once', () => {
    const speed = goal('everyone', { kind: 'speed', distanceM: mile, seconds: 360 })
    const timed = (day: string, seconds: number, extra: Partial<Run> = {}) => run(day, 3, { bestTimes: { [mile]: seconds }, ...extra })
    const ada = member('ada', [timed(week(0), 350)]),
        ben = member('ben', [timed(week(0, 1), 370), timed(week(1), 359)])

    test('is reached when the last member does it, by the run of that member', () => {
        const cy = member('cy', [timed(week(1, 1), 361)])
        const two = groupStanding(speed, [ada, ben, cy], none, week(3))
        expect(two).toMatchObject({ current: 2, week: null, win: null })
        expect(two.members).toEqual([
            { id: 'ada', amount: 350, done: true, day: week(0), starts: null },
            { id: 'ben', amount: 359, done: true, day: week(1), starts: null },
            { id: 'cy', amount: 361, done: false, day: null, starts: null },
        ])
        cy.runs.push(timed(week(2), 340))
        expect(groupStanding(speed, [cy, ada, ben], none, week(3)).win).toEqual({ day: week(2), value: 340, run: must(cy.runs[1]).id })
    })

    test('has no win with one member, however far they are', () => {
        for (const one of [
            speed,
            goal('everyone', { kind: 'milestone', measure: 'runs', amount: 1 }),
            goal('everyone', { kind: 'single', measure: 'distance', amount: mile }),
        ])
            expect(groupStanding(one, [ada], none, week(3))).toMatchObject({ current: 1, win: null, members: [{ done: true }] })
    })

    test('waits for the next run that counts when somebody has left', () => {
        const left = { weeks: new Map(), leftAt: Date.parse(week(2) + 'T12:00:00Z') }
        const now = (...extra: Run[]) => groupStanding(speed, [ada, member('ben', [...ben.runs, ...extra])], left, week(4))
        expect(now()).toMatchObject({ current: 2, win: null })
        // Neither of these can count for a time.
        expect(now(timed(week(2, 1), 400, { treadmill: true }), run(week(2, 1), 0.2)).win).toBeNull()
        // The run that did it last is still the one that is taken back.
        expect(now(timed(week(2, 2), 500), timed(week(3), 500)).win).toEqual({ day: week(2, 2), value: 359, run: must(ben.runs[1]).id })
        expect(now(timed(week(2, 2), 500, { startedAt: left.leftAt })).win).toBeNull()
    })
})

describe('weeks that were written down', () => {
    test('stand whatever the runs say now', () => {
        const pair = [member('ada', meets(0, 1, 2)), member('ben', meets(0, 1, 2))]
        expect(groupStanding(everyone, pair, kept({ [week(1)]: false }), week(2, 6))).toMatchObject({
            current: 1,
            bestStreak: 1,
            win: null,
        })
        // Also on the Monday of grace.
        expect(groupStanding(everyone, pair, kept({ [week(2)]: false }), week(3))).toMatchObject({ current: 0 })
        const empty = [member('ada', []), member('ben', [])]
        expect(groupStanding(everyone, empty, kept({ [week(0)]: true, [week(1)]: true }), week(2))).toMatchObject({ current: 2, win: null })
        expect(groupStanding(everyone, empty, kept({ [week(0)]: true, [week(1)]: true, [week(2)]: true }), week(3)).win).toMatchObject({
            day: week(2, 6),
            value: null,
        })
        expect(groupStanding(together, empty, kept({ [week(0)]: true }), week(1))).toMatchObject({ current: 1 })
    })

    const missed = (id: string) => member(id, meets(0)),
        met = (id: string) => member(id, meets(0, 1))
    /** Ada leaves on this day. Week 1 is under way until its Sunday. */
    const keep = (joined: Joined[], today = week(1, 3), before = none, how = everyone) =>
        Object.fromEntries(weeksToKeep(how, joined, before, 'ada', today))

    test('are missed from the day they begin if the leaver has not met them, met if all have, and else left open', () => {
        for (const day of [0, 3, 6])
            expect(keep([missed('ada'), met('ben'), met('cy')], week(1, day))).toEqual({ [week(0)]: true, [week(1)]: false })
        expect(keep([met('ada'), met('ben'), met('cy')])).toEqual({ [week(0)]: true, [week(1)]: true })
        expect(keep([met('ada'), missed('ben'), met('cy')])).toEqual({ [week(0)]: true })
        // The next week has not begun, and one written before does not change.
        expect(keep([missed('ada'), met('ben')], week(0, 6))).toEqual({ [week(0)]: true })
        expect(keep([missed('ada'), met('ben')], week(1, 3), kept({ [week(1)]: true }))).toEqual({ [week(0)]: true })
        // Somebody who was not expected did not miss it.
        expect(keep([member('ada', [], week(1, 1)), met('ben'), met('cy')])).toEqual({ [week(0)]: true, [week(1)]: true })
        expect(keep([member('ada', [], week(1, 1)), missed('ben'), met('cy')])).toEqual({ [week(0)]: true })
        // Together, nobody misses a week alone.
        expect(keep([missed('ada'), met('ben')], week(1, 3), none, together)).toEqual({ [week(0)]: true, [week(1)]: true })
        expect(keep([missed('ada'), missed('ben')], week(1, 3), none, together)).toEqual({ [week(0)]: true })
        expect(
            keep([met('ada'), met('ben')], week(1, 3), none, goal('everyone', { kind: 'milestone', measure: 'runs', amount: 9 })),
        ).toEqual({})
    })

    test('stay open in the day of grace while only others have not met them', () => {
        // On that Monday the next week has begun, and Ada owes it as well.
        expect(keep([missed('ada'), met('ben'), met('cy')], week(2))).toEqual({ [week(0)]: true, [week(1)]: false, [week(2)]: false })
        expect(keep([met('ada'), missed('ben'), met('cy')], week(2))).toEqual({ [week(0)]: true, [week(2)]: false })
        expect(keep([met('ada'), missed('ben'), met('cy')], week(2, 1))).toEqual({ [week(0)]: true, [week(1)]: false, [week(2)]: false })
        expect(keep([missed('ada'), missed('ben')], week(2), none, together)).toEqual({ [week(0)]: true })
        expect(keep([missed('ada'), missed('ben')], week(2, 1), none, together)).toEqual({ [week(0)]: true, [week(1)]: false })
    })

    test('end the streak at once when missed, and reach nothing on a day that is still to come when met', () => {
        const pair = [member('ben', meets(0, 1)), member('cy', meets(0, 1))]
        expect(groupStanding(everyone, pair, kept({ [week(0)]: true, [week(1)]: false }), week(1, 3))).toMatchObject({
            current: 0,
            bestStreak: 1,
        })
        const two = goal('together', { ...habit, weeks: 2 })
        expect(groupStanding(two, [member('ben', [])], kept({ [week(0)]: true, [week(1)]: true }), week(1, 3)).win).toMatchObject({
            day: week(1, 3),
        })
    })
})

test('a member with no distance, climbing or recording adds nothing', () => {
    const bare = [member('ada', [run(week(0))]), member('ben', [])]
    const amounts = (mode: string, target: object) => {
        const now = groupStanding(goal(mode, target), bare, none, week(0, 3))
        return [now.current, now.week, ...now.members.map(x => x.amount)]
    }
    expect(amounts('together', habit)).toEqual([0, 0, 0, 0])
    expect(amounts('everyone', habit)).toEqual([0, null, 0, 0])
    expect(amounts('together', { kind: 'milestone', measure: 'climb', amount: 100 })).toEqual([0, null, 0, 0])
    expect(amounts('everyone', { kind: 'single', measure: 'climb', amount: 100 })).toEqual([0, null, 0, 0])
    expect(amounts('everyone', { kind: 'speed', distanceM: mile, seconds: 360 })).toEqual([0, null, null, null])
    expect(groupStanding(together, [], none, week(0, 3))).toMatchObject({ current: 0, members: [] })
})

test('a time and one big run are not offered together, and a name cannot disguise itself', () => {
    const takes = (mode: string, target: object) => GroupTargetSchema.safeParse({ mode, target: { start: first, ...target } }).success
    const speed = { kind: 'speed', distanceM: mile, seconds: 360 },
        single = { kind: 'single', measure: 'distance', amount: 20 * mile }
    expect([takes('together', speed), takes('together', single)]).toEqual([false, false])
    expect([takes('everyone', speed), takes('everyone', single), takes('together', habit), takes('everyone', habit)]).toEqual([
        true,
        true,
        true,
        true,
    ])
    expect(takes('alone', habit)).toBe(false)
    expect(takes('together', { ...habit, name: 'Winter\u202emiles' })).toBe(false)
})
