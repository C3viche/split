import { describe, expect, test } from 'vitest'
import { TargetSchema } from '../data'
import { shift } from '../metrics'
import { amountText, standing, targetTitle, type Run } from './targets'
import { must } from '../testing'

const mile = 1609.344
let made = 0
const run = (day: string, extra: Partial<Run> = {}): Run => ({
    id: 'r' + ++made,
    day,
    startedAt: Date.parse(day),
    durationSec: 3600,
    distanceM: 10_000,
    ...extra,
})
const target = (value: object) => TargetSchema.parse({ start: '2031-01-01', ...value })
const today = '2031-12-31'

describe('milestones', () => {
    const goal = target({ kind: 'milestone', measure: 'distance', amount: 25_000, end: '2031-06-30' })

    test('are reached by the run that crosses the amount', () => {
        const runs = [run('2031-01-01'), run('2031-02-01'), run('2031-03-01'), run('2031-04-01')]
        expect(standing(goal, runs, today)).toEqual({ current: 40_000, win: { day: '2031-03-01', value: null, run: must(runs[2]).id } })
    })

    test('count only from the first day to the last', () => {
        const runs = [run('2030-12-31'), run('2031-01-01'), run('2031-06-30'), run('2031-07-01')]
        expect(standing(goal, runs, today)).toEqual({ current: 20_000, win: null })
        expect(standing(goal, [], today)).toEqual({ current: 0, win: null })
    })

    test('count runs, time and climbing, and add nothing for what a run lacks', () => {
        const runs = [
            run('2031-01-01', { distanceM: undefined }),
            run('2031-01-02', { climbM: 120 }),
            run('2031-01-03', { climbM: 30, treadmill: true }),
        ]
        const total = (measure: string, amount: number) => standing(target({ kind: 'milestone', measure, amount }), runs, today)
        expect(total('distance', 50_000).current).toBe(20_000)
        expect(total('climb', 150)).toMatchObject({ current: 150, win: { day: '2031-01-03' } })
        expect(total('runs', 2)).toMatchObject({ current: 3, win: { day: '2031-01-02' } })
        expect(total('time', 10_801)).toEqual({ current: 10_800, win: null })
    })

    test('add miles without losing the last one to rounding', () => {
        const runs = Array.from({ length: 1000 }, () => run('2031-01-01', { distanceM: mile }))
        const goal = target({ kind: 'milestone', measure: 'distance', amount: 1000 * mile })
        expect(standing(goal, runs, today).win?.run).toBe(must(runs[999]).id)
        expect(standing(goal, runs.slice(1), today).win).toBeNull()
    })
})

describe('speed', () => {
    const goal = target({ kind: 'speed', distanceM: mile, seconds: 360 })
    const timed = (day: string, seconds: number, extra: Partial<Run> = {}) => run(day, { bestTimes: { [mile]: seconds }, ...extra })

    test('is reached by the first run at or under the time, and keeps the best', () => {
        const runs = [timed('2031-01-01', 360.1), timed('2031-01-02', 360), timed('2031-01-03', 351.2), run('2031-01-04')]
        expect(standing(goal, runs, today)).toEqual({ current: 351.2, win: { day: '2031-01-02', value: 360, run: must(runs[1]).id } })
    })

    test('never comes from a treadmill, and is blank without a time', () => {
        expect(standing(goal, [timed('2031-01-01', 300, { treadmill: true }), run('2031-01-02')], today)).toEqual({
            current: null,
            win: null,
        })
    })
})

test('one big run needs a single run to reach the amount', () => {
    const goal = target({ kind: 'single', measure: 'distance', amount: 21_097.5 })
    const runs = [run('2031-01-01', { distanceM: 20_900 }), run('2031-01-02', { distanceM: 21_100 })]
    expect(standing(goal, runs.slice(0, 1), today)).toEqual({ current: 20_900, win: null })
    expect(standing(goal, runs, today)).toEqual({ current: 21_100, win: { day: '2031-01-02', value: 21_100, run: must(runs[1]).id } })
})

describe('habits', () => {
    // 2031-06-02 is a Monday.
    const first = '2031-06-02'
    const goal = target({ kind: 'habit', measure: 'distance', amount: 20_000, weeks: 3, start: first })
    const week = (n: number, day = 0) => shift(first, 7 * n + day)
    const met = (n: number) => [run(week(n, 1)), run(week(n, 3))]

    test('are reached on the day the last week meets its amount', () => {
        const runs = [...met(0), ...met(1), ...met(2)]
        expect(standing(goal, runs, week(2, 3))).toEqual({
            current: 3,
            week: 20_000,
            bestStreak: 3,
            win: { day: week(2, 3), value: null, run: must(runs[5]).id },
        })
    })

    test('start with the first full week', () => {
        const midweek = { ...goal, start: shift(first, 2) }
        expect(standing(midweek, met(0), week(0, 6))).toEqual({ current: 0, week: null, bestStreak: 0, win: null })
        expect(standing(midweek, [...met(0), ...met(1)], week(1, 6))).toMatchObject({ current: 1 })
    })

    test('restart after a missed week and keep the best streak', () => {
        const runs = [...met(0), ...met(1), run(week(2)), ...met(3)]
        expect(standing(goal, runs, week(3, 6))).toMatchObject({ current: 1, bestStreak: 2, win: null })
    })

    test('are not broken by the unfinished week', () => {
        expect(standing(goal, [...met(0), run(week(1))], week(1, 6))).toMatchObject({ current: 1, week: 10_000 })
    })

    test('give a finished week until Tuesday', () => {
        const runs = [...met(0), run(week(1)), run(week(2)), run(week(2))]
        expect(standing(goal, runs, week(2, 0))).toMatchObject({ current: 1, week: 20_000, bestStreak: 1 })
        expect(standing(goal, runs, week(2, 1))).toMatchObject({ current: 1, week: 20_000, bestStreak: 1 })
        expect(standing(goal, runs.slice(0, 3), week(2, 0))).toMatchObject({ current: 1 })
        expect(standing(goal, runs.slice(0, 3), week(2, 1))).toMatchObject({ current: 0 })
    })

    test('are repaired when a late run arrives', () => {
        const late = run(week(1, 6))
        expect(standing(goal, [...met(0), run(week(1)), late, ...met(2)], week(4))).toMatchObject({ win: { day: week(2, 3) } })
    })
})

test('goals are named by what they ask for', () => {
    const title = (value: object, unit: 'mi' | 'km' = 'mi') => targetTitle(target(value), unit)
    expect(title({ kind: 'habit', measure: 'distance', amount: 20 * mile, weeks: 8 })).toBe('20 mi a week, 8 weeks')
    expect(title({ kind: 'habit', measure: 'runs', amount: 3, weeks: 4 })).toBe('3 runs a week, 4 weeks')
    expect(title({ kind: 'habit', measure: 'runs', amount: 1, weeks: 4 })).toBe('1 run a week, 4 weeks')
    expect(title({ kind: 'milestone', measure: 'distance', amount: 1000 * mile, end: '2031-12-31' })).toBe('1,000 mi in 2031')
    expect(title({ kind: 'milestone', measure: 'distance', amount: 100 * mile })).toBe('100 mi')
    expect(title({ kind: 'milestone', measure: 'distance', amount: 1000 * mile }, 'km')).toBe('1,609.3 km')
    expect(title({ kind: 'milestone', measure: 'climb', amount: 3048 })).toBe('10,000 ft of climbing')
    expect(title({ kind: 'speed', distanceM: mile, seconds: 360 })).toBe('Mile in 6:00')
    expect(title({ kind: 'single', measure: 'distance', amount: 13.1 * mile })).toBe('13.1 mi in one run')
    expect(title({ kind: 'single', measure: 'time', amount: 7200 })).toBe('2 h in one run')
    expect(title({ kind: 'single', measure: 'time', amount: 5400 })).toBe('1 h 30 min in one run')
    expect(title({ kind: 'speed', distanceM: mile, seconds: 360, name: 'Sub six' })).toBe('Sub six')
})

test('a near miss is never shown as reached', () => {
    expect(amountText('distance', 999.96 * mile, 'mi', false)).toBe('999.9 mi')
    expect(amountText('distance', 1000 * mile, 'mi', true)).toBe('1,000 mi')
    expect(amountText('time', 7199, 'mi', false)).toBe('1 h 59 min')
})

test('a goal has only what its kind needs', () => {
    const refused = (value: object) => expect(TargetSchema.safeParse({ start: '2031-01-01', ...value }).success).toBe(false)
    refused({ kind: 'habit', measure: 'distance', amount: 1000, weeks: 1 })
    refused({ kind: 'habit', measure: 'distance', amount: 1000, weeks: 8, end: '2031-02-01' })
    refused({ kind: 'single', measure: 'runs', amount: 1 })
    refused({ kind: 'milestone', measure: 'runs', amount: 2.5 })
    refused({ kind: 'speed', distanceM: 1234, seconds: 300 })
    // Ten miles in 1:45 is meant in hours.
    refused({ kind: 'speed', distanceM: 16093.44, seconds: 105 })
    refused({ kind: 'milestone', measure: 'distance', amount: 0 })
})
