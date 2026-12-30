import { describe, expect, it } from 'vitest'
import type { Place, WorkoutRow } from './rows'
import { againstText, daysText, hoursText, kindText, lackingText, momentText, yearSpoken } from './yearWords'
import { yearOf, type Moment, type YearSum } from './year'

const places: Place[] = [
    { name: 'Chicago', lat: 41.88, lng: -87.63 },
    { name: 'London', lat: 51.51, lng: -0.13 },
]
const row: WorkoutRow = {
    ...{ id: 'a', day: '2026-07-19', minute: 420, sport: 'road_run', durationSec: 5659, distanceM: 21_097 },
    ...{ route: true, place: 0 },
}
const sum = (extra: Partial<YearSum>): YearSum => ({ ...yearOf([row], 2026, '2026-12-30', [], places), ...extra })

describe('the words of a year', () => {
    it('count hours and days, also when there is one', () => {
        expect([287.4, 9.52, 1, 0].map(hours => hoursText(hours * 3600))).toEqual(['287 hours', '9.5 hours', '1 hour', '0 hours'])
        expect(daysText({ daysTrained: 266, daysSoFar: 364 })).toBe('on 266 of 364 days')
        expect(daysText({ daysTrained: 1, daysSoFar: 1 })).toBe('on 1 of 1 day')
    })
    it('say "ahead of" and "behind" while a year is not over, because the years are then compared up to the same date', () => {
        const more = sum({ durationSec: 287 * 3600, before: { durationSec: 258 * 3600 } }),
            less = sum({ durationSec: 97 * 3600, before: { durationSec: 98 * 3600 } })
        expect(againstText(more, 2026, true)).toBe('29 h more than 2025')
        expect(againstText(more, 2026, false)).toBe('29 h ahead of 2025')
        expect(againstText(less, 2026, true)).toBe('1 h less than 2025')
        expect(againstText(less, 2026, false)).toBe('1 h behind 2025')
        expect(againstText(sum({ durationSec: 3600, before: { durationSec: 3650 } }), 2026, true)).toBe('level with 2025')
        expect(againstText(sum({ before: null }), 2026, true)).toBeNull()
    })
    it('are spelled out for a screen reader', () => {
        const year = sum({ durationSec: 287 * 3600, daysTrained: 266, daysSoFar: 364, before: { durationSec: 258 * 3600 } })
        expect(yearSpoken(year, 2026, false)).toBe('287 hours on 266 of 364 days, 29 hours more than by the same date in 2025')
        expect(yearSpoken(year, 2026, true)).toBe('287 hours on 266 of 364 days, 29 hours more than 2025')
    })
    it('give each sport its distance, or how often it was done', () => {
        const of = (kind: YearSum['kinds'][number]['kind'], distanceM: number, count = 25) =>
            kindText({ kind, count, distanceM, withoutDistance: 0, durationSec: 3600 }, 'mi')
        expect(of('run', 2_710_135)).toEqual(['Run', '1,684 mi'])
        expect(of('swim', 46_832)).toEqual(['Swim', '29.1 mi'])
        expect(of('strength', 0)).toEqual(['Strength', '25 sessions'])
        expect(of('yoga', 0, 1)).toEqual(['Yoga', '1 session'])
    })
})

it('says what the distances leave out', () => {
    const kinds = (withoutDistance: number, distanceM = 5000): YearSum['kinds'] => [
        { kind: 'run', count: 9, distanceM, withoutDistance, durationSec: 1 },
        { kind: 'strength', count: 4, distanceM: 0, withoutDistance: 4, durationSec: 1 },
    ]
    expect(lackingText(sum({ kinds: kinds(3) }))).toBe('Without a distance: 3 runs')
    expect(lackingText(sum({ kinds: kinds(0) }))).toBeNull()
    expect(lackingText(sum({ kinds: kinds(9, 0) }))).toBeNull()
})

describe('the words of a moment', () => {
    const say = (moment: Partial<Moment> & Pick<Moment, 'kind' | 'value'>, unit: 'mi' | 'km' = 'mi') =>
        momentText({ ids: ['a'], from: row.day, to: row.day, ...moment }, row, places, unit)
    it('name a race and its time', () => {
        expect(say({ kind: 'race', name: 'Lakeside Half', value: 5659 })).toEqual(['Lakeside Half', '1:34:19', 'Sun, Jul 19, Chicago'])
    })
    it('say that the longest and the fastest are training runs, because races are left out', () => {
        expect(say({ kind: 'longestRun', value: 31_865 })).toEqual(['Longest training run', '19.8 mi', 'Sun, Jul 19, Chicago'])
        expect(say({ kind: 'fastestRun', value: 250 })).toEqual(['Fastest training run', '6:42 /mi', '13.1 mi on Sun, Jul 19, Chicago'])
        expect(say({ kind: 'fastestRun', value: 250 }, 'km')[1]).toBe('4:10 /km')
    })
    it('give a week and a trip their days', () => {
        expect(say({ kind: 'week', value: 88_031, from: '2026-10-05', to: '2026-10-11' })).toEqual([
            'Biggest running week',
            '54.7 mi',
            'Oct 5 to Oct 11',
        ])
        const far = { kind: 'farthest', name: 'London', value: 6_360_000, from: '2026-09-18' } as const
        expect(say({ ...far, to: '2026-09-25' })).toEqual(['Farthest from home', '3,952 mi away', 'London, Sep 18 to Sep 25'])
        expect(say({ ...far, to: '2026-09-18' })[2]).toBe('London, Sep 18')
    })
    it('read a climb in feet or meters', () => {
        expect(say({ kind: 'mostClimb', value: 578 })).toEqual(['Most climbing', '1,896 ft', 'Sun, Jul 19, Chicago'])
        expect(say({ kind: 'mostClimb', value: 1578 }, 'km')[1]).toBe('1,578 m')
    })
})
