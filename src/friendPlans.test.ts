import { describe, expect, it } from 'vitest'
import { buildOf, dayState, initials, pairText, rangeText, weekOf, type FriendDay, type FriendPlan } from './friendPlans'
import type { PlanSport, Range } from './plan'

/** A Thursday. */
const today = '2030-03-14'
const mile = 1609.344
const miles = (min: number, max = min): Range => ({ min: min * mile, max: max * mile })
const plan = (...sports: [PlanSport, Range | null, number?][]): FriendDay['planned'] => ({
    sports: sports.map(([sport, distanceM, durationSec = null]) => ({ sport, distanceM, durationSec })),
    gym: false,
    other: false,
})
const entry = (day: string, planned: FriendDay['planned'], ...done: [PlanSport, number, number?][]): FriendDay => ({
    day,
    planned,
    done: done.map(([sport, distance, durationSec = 1800]) => ({ sport, distanceM: distance * mile, durationSec })),
    gym: false,
})
const person = (days: FriendDay[], extra: Partial<FriendPlan> = {}): FriendPlan => ({
    ...{ id: 'mia', name: 'Mia Chen', photo: null, you: false, canEdit: false, trained: true, block: null, weeks: [] },
    days,
    ...extra,
})
const state = (item: FriendDay | undefined, extra: Partial<FriendPlan> = {}) => dayState(person([], extra), item, today)
const past = '2030-03-12'

describe('how a day went', () => {
    it('is done from 90% of the lower end', () => {
        expect(state(entry(past, plan(['run', miles(10, 13)]), ['run', 9]))).toBe('done')
        expect(state(entry(past, plan(['run', miles(10, 13)]), ['run', 8.9]))).toBe('short')
        expect(state(entry(past, plan(['run', miles(10)])))).toBe('missed')
        expect(state(entry(past, plan(['ride', null, 3600]), ['ride', 5, 3300]))).toBe('done')
        expect(state(entry(past, plan(['ride', null, 3600]), ['ride', 5, 3000]))).toBe('short')
        // An easy run of any length.
        expect(state(entry(past, plan(['run', null]), ['run', 1]))).toBe('done')
        expect(state(entry(past, plan(['run', miles(0, 5)])))).toBe('done')
    })
    it('needs every sport that was planned', () => {
        const both = plan(['run', miles(5)], ['swim', miles(1)])
        expect(state(entry(past, both, ['run', 5]))).toBe('short')
        expect(state(entry(past, both, ['run', 5], ['swim', 1]))).toBe('done')
        // Another sport than the one planned.
        expect(state(entry(past, plan(['run', miles(5)]), ['ride', 20]))).toBe('short')
    })
    it('never misses today', () => {
        expect(state(entry(today, plan(['run', miles(5)])))).toBe('ahead')
        expect(state(entry(today, plan(['run', miles(5)]), ['run', 2]))).toBe('ahead')
        expect(state(entry(today, plan(['run', miles(5)]), ['run', 5]))).toBe('done')
        expect(state(entry('2030-03-15', plan(['run', miles(0, 5)])))).toBe('ahead')
    })
    it('tells rest and what was not planned', () => {
        expect(state(entry(past, plan()))).toBe('rest')
        expect(state(entry(past, plan(), ['run', 3]))).toBe('extra')
        expect(state(entry(past, null, ['run', 3]))).toBe('extra')
        expect(state(undefined)).toBeNull()
    })
    it('does not call a gym day of someone else missed, because their notes may say otherwise', () => {
        const gym: FriendDay = { ...entry(past, plan()), planned: { sports: [], gym: true, other: false } }
        expect(state(gym)).toBeNull()
        expect(state(gym, { you: true })).toBe('missed')
        expect(state({ ...gym, gym: true })).toBe('done')
    })
    it('counts the gym beside a run on one’s own plan only', () => {
        const both = (...done: [PlanSport, number][]): FriendDay => ({
            ...entry(past, { ...plan(['run', miles(5)])!, gym: true }, ...done),
        })
        expect(state(both(['run', 5]))).toBe('done')
        expect(state(both(['run', 5]), { you: true })).toBe('short')
        expect(state({ ...both(['run', 5]), gym: true }, { you: true })).toBe('done')
        expect(state({ ...both(['run', 5]), day: today }, { you: true })).toBe('ahead')
        // Lifting without the run is a start.
        expect(state({ ...both(), gym: true }, { you: true })).toBe('short')
        expect(state(both(), { you: true })).toBe('missed')
    })
    it('is unknown when training is not shared', () => {
        expect(state(entry(past, plan(['run', miles(5)])), { trained: false })).toBeNull()
        expect(state(entry(past, plan()), { trained: false })).toBeNull()
    })
})

describe('a week', () => {
    const days = [
        entry('2030-03-10', null, ['run', 20]),
        entry('2030-03-11', plan(['run', miles(8)]), ['run', 8.1]),
        entry('2030-03-17', plan(['run', miles(12, 14)])),
    ]
    it('is held against its own goal, or its days when it has none', () => {
        expect(weekOf(person(days), '2030-03-11')).toEqual([{ sport: 'run', goal: miles(20, 22), doneM: 8.1 * mile, percent: 41 }])
        const weeks = [{ week: '2030-03-11', goals: { run: miles(40), swim: miles(1) }, down: false }]
        expect(weekOf(person(days, { weeks }), '2030-03-11').map(({ sport, percent }) => [sport, percent])).toEqual([
            ['run', 20],
            ['swim', 0],
        ])
    })
    it('has no percent without a goal or without training to see', () => {
        expect(weekOf(person(days), '2030-03-04')).toEqual([{ sport: 'run', goal: null, doneM: 20 * mile, percent: null }])
        expect(weekOf(person(days, { trained: false }), '2030-03-11')).toEqual([
            { sport: 'run', goal: miles(20, 22), doneM: null, percent: null },
        ])
    })
})

describe('a build', () => {
    const block = { name: 'Spring', start: '2030-03-06', end: '2030-03-19' }
    it('adds up from its first day, and spreads the goal of a week over its days', () => {
        const weeks = [
            // Begun on a Wednesday: only its share of the week counts.
            { week: '2030-03-04', goals: { run: { min: 7000, max: 7000 } }, down: false },
            { week: '2030-03-11', goals: { run: { min: 30000, max: 40000 } }, down: false },
        ]
        const metres = (value: number) => ({ min: value, max: value })
        const days = [
            { ...entry('2030-03-05', null), done: [{ sport: 'run' as const, distanceM: 9999, durationSec: 1 }] },
            { ...entry('2030-03-07', null), done: [{ sport: 'run' as const, distanceM: 4000, durationSec: 1 }] },
            { ...entry('2030-03-11', plan(['run', metres(5000)])), done: [{ sport: 'run' as const, distanceM: 6000, durationSec: 1 }] },
            entry('2030-03-16', plan(['run', metres(10000)])),
            entry('2030-03-18', plan(['run', metres(2000)])),
        ]
        const build = buildOf(person(days, { block, weeks }), 'run', today)
        expect(build).toMatchObject({
            length: 14,
            dayNumber: 9,
            done: [0, 4000, 4000, 4000, 4000, 10000, 10000, 10000, 10000],
            percent: 63,
        })
        expect(build?.planned.map(Math.round)).toEqual([
            ...[1000, 2000, 3000, 4000, 5000],
            // 5 and 10 km are written. The other five days share the 15 that are left of 30.
            ...[10000, 13000, 16000, 19000, 22000, 32000, 35000, 37000, 37000],
        ])
    })
    it('is on plan when all of the days written so far were run', () => {
        const goals = [{ week: '2030-03-11', goals: { run: miles(45) }, down: false }]
        const days = [entry('2030-03-11', plan(['run', miles(5)]), ['run', 5]), entry('2030-03-12', plan(['run', miles(8)]), ['run', 8])]
        const from = { ...block, start: '2030-03-11' }
        expect(buildOf(person(days, { block: from, weeks: goals }), 'run', '2030-03-13')?.percent).toBe(100)
        // With every day written, the week's goal still decides.
        const all = Array.from({ length: 7 }, (_, i) => entry(`2030-03-${11 + i}`, plan(['run', miles(5)])))
        const build = buildOf(person(all, { block: from, weeks: [{ ...goals[0]!, goals: { run: miles(70) } }] }), 'run', '2030-03-13')
        expect(build?.planned.slice(0, 7).map(metres => Math.round(metres / mile))).toEqual([10, 20, 30, 40, 50, 60, 70])
    })
    it('counts today only once something is done', () => {
        const days = [entry('2030-03-13', plan(['run', miles(5)]), ['run', 5]), entry(today, plan(['run', miles(5)]))]
        expect(buildOf(person(days, { block }), 'run', today)?.percent).toBe(100)
        const begun = [days[0]!, entry(today, plan(['run', miles(5)]), ['run', 2.5])]
        expect(buildOf(person(begun, { block }), 'run', today)?.percent).toBe(75)
    })
    it('is only the plan when training is not shared, and nothing without a plan or a distance', () => {
        const days = [entry('2030-03-13', plan(['run', miles(5)]))]
        expect(buildOf(person(days, { block, trained: false }), 'run', today)).toMatchObject({ done: null, percent: null })
        expect(buildOf(person(days), 'run', today)).toBeNull()
        expect(buildOf(person(days, { block }), 'swim', today)).toBeNull()
    })
})

it('writes amounts in the viewer’s unit, and swims in yards or metres', () => {
    expect(pairText(8.1 * mile, miles(8), 'run', 'mi')).toBe('8.1 / 8.0\u00a0mi')
    expect(pairText(null, miles(9, 13), 'run', 'mi')).toBe('9\u2060–\u206013\u00a0mi')
    expect(pairText(10000, null, 'ride', 'km')).toBe('10.0\u00a0km')
    expect(pairText(1500, { min: 2000, max: 2000 }, 'swim', 'km')).toBe('1,500 / 2,000\u00a0m')
    expect(rangeText({ min: 914.4, max: 1828.8 }, 'swim', 'mi')).toBe('1,000\u2060–\u20602,000')
})

it('tells people apart by their initials', () => {
    expect(initials(['Mia Chen', 'Eli', 'Ana de la Cruz', 'Max Cole'])).toEqual(['MC1', 'E', 'AC', 'MC2'])
})
