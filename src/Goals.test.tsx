import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { TargetStatus } from './analysis/targets'
import { TargetSchema } from './data'
import { readTarget } from './GoalForm'
import { GoalList, MemberList, progressOf, winText } from './Goals'

const mile = 1609.344,
    today = '2031-06-11'
const status = (target: object, extra: Partial<TargetStatus> = {}): TargetStatus => ({
    id: 'g',
    current: 0,
    week: null,
    streak: null,
    reached: null,
    checking: false,
    seen: false,
    ...extra,
    target: TargetSchema.parse({ start: '2031-01-01', ...target }),
})
const habit = (extra: Partial<TargetStatus> = {}, change: object = {}) =>
    status(
        { kind: 'habit', measure: 'distance', amount: 20 * mile, weeks: 8, ...change },
        { current: 5, week: 12.4 * mile, streak: 5, ...extra },
    )
const speed = (extra: Partial<TargetStatus> = {}, change: object = {}) =>
    status({ kind: 'speed', distanceM: mile, seconds: 360, ...change }, { current: null, ...extra })
const text = (item: TargetStatus) => {
    const { main, notes } = progressOf(item, 'mi', today)
    return [main, ...notes.filter(Boolean)]
}

describe('reading the form', () => {
    const read = (fields: Record<string, string>, unit: 'mi' | 'km' = 'mi') =>
        readTarget({ start: '2031-01-01', end: '', name: '', ...fields }, unit)

    it('reads each kind in the unit it was typed in', () => {
        expect(read({ kind: 'habit', measure: 'distance', amount: '20', weeks: '8' })).toEqual({
            kind: 'habit',
            measure: 'distance',
            amount: 20 * mile,
            weeks: 8,
            start: '2031-01-01',
        })
        expect(read({ kind: 'habit', measure: 'time', amount: '2.5', weeks: '8' })).toMatchObject({ amount: 9000 })
        expect(read({ kind: 'milestone', measure: 'distance', amount: '1500', end: '2031-12-31', name: ' My year ' }, 'km')).toEqual({
            kind: 'milestone',
            measure: 'distance',
            amount: 1_500_000,
            start: '2031-01-01',
            end: '2031-12-31',
            name: 'My year',
        })
        expect(read({ kind: 'milestone', measure: 'climb', amount: '10000' })).toMatchObject({ amount: 3048 })
        expect(read({ kind: 'milestone', measure: 'climb', amount: '3000' }, 'km')).toMatchObject({ amount: 3000 })
        expect(read({ kind: 'speed', timed: String(mile), time: '6:00' })).toMatchObject({ distanceM: mile, seconds: 360 })
        expect(read({ kind: 'speed', timed: '21097.5', time: '1:45' })).toMatchObject({ seconds: 6300 })
        // Nobody runs ten miles in 105 seconds.
        expect(read({ kind: 'speed', timed: '16093.44', time: '1:45' })).toMatchObject({ seconds: 6300 })
        expect(read({ kind: 'speed', timed: '10000', time: '1:05' })).toMatchObject({ seconds: 3900 })
        expect(read({ kind: 'speed', timed: '10000', time: '45:00' })).toMatchObject({ seconds: 2700 })
        expect(read({ kind: 'speed', timed: '400', time: '1:05' })).toMatchObject({ seconds: 65 })
        expect(read({ kind: 'single', measure: 'distance', amount: '13.1' })).toMatchObject({ amount: 13.1 * mile })
    })

    it('gives nothing for a part that is missing or cannot be read', () => {
        for (const fields of [
            { kind: 'habit', measure: 'distance', amount: '', weeks: '8' },
            { kind: 'habit', measure: 'runs', amount: '2.5', weeks: '8' },
            { kind: 'habit', measure: 'runs', amount: '3', weeks: '1' },
            { kind: 'milestone', measure: 'distance', amount: '-5' },
            { kind: 'speed', timed: String(mile), time: 'fast' },
            { kind: 'single', measure: 'runs', amount: '3' },
            { kind: 'milestone', measure: 'runs', amount: '50', start: '' },
            { kind: 'milestone', measure: 'runs', amount: '50', end: '2030-12-31' },
        ])
            expect(read(fields as unknown as Record<string, string>), JSON.stringify(fields)).toBeUndefined()
    })
})

describe('how a goal stands', () => {
    it('says it in plain words', () => {
        expect(text(habit())).toEqual(['5 of 8 weeks', 'This week 12.4 of 20 mi'])
        expect(text(habit({ current: 1 }))).toContain('Best 5 in a row')
        expect(text(habit({ current: 0, week: null, streak: 0 }, { start: '2031-06-12' }))).toEqual(['0 of 8 weeks', 'Starts Jun 16'])
        expect(
            text(status({ kind: 'milestone', measure: 'distance', amount: 1000 * mile, end: '2031-12-31' }, { current: 999.96 * mile })),
        ).toEqual(['999.9 of 1,000 mi', 'By Dec 31'])
        expect(text(status({ kind: 'milestone', measure: 'time', amount: 360_000 }, { current: 7199 }))).toEqual([
            '1 h 59 min of 100 h',
            'Since Jan 1',
        ])
        expect(text(status({ kind: 'milestone', measure: 'runs', amount: 100, end: '2031-05-31' }, { current: 40 }))).toEqual([
            '40 of 100 runs',
            'Ended May 31',
        ])
        expect(text(status({ kind: 'single', measure: 'distance', amount: 26.2 * mile, start: '2032-01-01' }))).toEqual([
            'No runs yet',
            'Starts Jan 1, 2032',
        ])
        expect(text(speed({ current: 360.1, checking: true }))).toEqual(['Best 6:01', 'Since Jan 1', 'Older runs are still being checked.'])
        expect(text(speed())[0]).toBe('No time yet')
    })

    it('tells a near miss from the real thing', () => {
        const single = (amount: number, current: number) => text(status({ kind: 'single', measure: 'distance', amount }, { current }))[0]
        expect(single(26.22 * mile, 26.21 * mile)).toBe('Longest 26.21 of 26.22 mi')
        expect(single(5000, 4995)).toBe('Longest 3.1 of 3.11 mi')
        expect(single(20 * mile, 19.9999 * mile)).toBe('Longest 19.9 of 20 mi')
    })

    it('tells of a win with what did it', () => {
        expect(winText(speed({ reached: { day: today, value: 357.2, marked: false } }), 'mi', today)).toBe('Reached today with 5:57')
        expect(winText(speed({ reached: { day: '2030-03-04', value: null, marked: true } }), 'mi', today)).toBe('Reached Mar 4, 2030')
        expect(winText(habit({ reached: { day: '2031-03-04', value: null, marked: false } }), 'mi', today)).toBe('Reached Mar 4')
    })
})

describe('the list of goals', () => {
    const view = (targets: TargetStatus[]) =>
        renderToStaticMarkup(<GoalList targets={targets} unit="mi" today={today} act={() => {}} add={() => {}} />)

    it('invites a first goal', () => {
        expect(view([])).toContain('Chase something besides a race')
        expect(view([])).toContain('Add a goal')
    })

    it('celebrates a new win, and then keeps it in a closed list', () => {
        const won = speed({ reached: { day: today, value: 357.2, marked: false } })
        expect(view([won])).toContain('<b>Mile in 6:00.</b> Reached today with 5:57.')
        const later = view([{ ...won, seen: true }])
        expect(later).not.toContain('goal-won')
        expect(later).toContain('Reached goals (1)')
        expect(view([{ ...won, seen: true, reached: { day: today, value: null, marked: true } }])).toContain('Marked by you')
    })

    it('offers to mark a speed goal, and only that', () => {
        expect(view([speed()])).toContain('I ran this')
        expect(view([habit()])).not.toContain('I ran this')
    })

    it('stops at ten unfinished goals', () => {
        const ten = Array.from({ length: 10 }, (_, i) => ({ ...habit(), id: String(i) }))
        expect(view(ten)).toContain('You have 10 unfinished goals')
        expect(view(ten)).not.toContain('Add a goal')
        expect(view([...ten.slice(1), speed({ reached: { day: today, value: 350, marked: false } })])).toContain('Add a goal')
    })
})

describe('another athlete’s goals', () => {
    const view = (targets: TargetStatus[], standing = true) =>
        renderToStaticMarkup(<MemberList data={{ targets, standing }} name="Eli" unit="mi" today={today} />)
    const reached = speed({ reached: { day: '2031-03-04', value: 357.2, marked: true }, seen: null, checking: null })

    it('are never called yours, and cannot be changed', () => {
        const html = view([habit({ seen: null, checking: null }), reached])
        expect(html).toContain('5 of 8 weeks')
        expect(html).toContain('Reached Mar 4 with 5:57')
        expect(html).not.toMatch(/\byours?\b/i)
        expect(html).not.toMatch(/<button|<form/)
    })

    it('show no standing when the workouts are not shared', () => {
        const html = view([habit({ current: null, week: null, streak: null }), speed({ current: null })], false)
        expect(html).toContain('20 mi a week, 8 weeks')
        expect(html).toContain('Eli does not share the workouts')
        expect(html).not.toMatch(/0 of|No time yet|Since|This week/)
        expect(view([])).toBe('')
    })
})
