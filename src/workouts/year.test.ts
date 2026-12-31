import { describe, expect, it } from 'vitest'
import { must } from '../testing'
import type { Place, WorkoutRow } from './rows'
import { yearOf, yearsWith, yearToOpen, type Moment } from './year'

const places: Place[] = [
    { name: 'Chicago', lat: 41.88, lng: -87.63 },
    { name: 'Evanston', lat: 42.05, lng: -87.69 },
    { name: 'London', lat: 51.51, lng: -0.13 },
]
let made = 0
const row = (day: string, extra: Partial<WorkoutRow> = {}): WorkoutRow => ({
    id: 'y' + ++made,
    day,
    minute: 420,
    sport: 'road_run',
    durationSec: 3600,
    distanceM: 10_000,
    ...extra,
})
const sum = (
    rows: WorkoutRow[],
    extra: { year?: number; today?: string; races?: { activity: string; name: string }[]; until?: string } = {},
) => yearOf(rows, extra.year ?? 2026, extra.today ?? '2026-12-30', extra.races ?? [], places, extra.until)
const moment = (moments: Moment[], kind: Moment['kind']) => moments.find(moment => moment.kind === kind)

describe('the sums of a year', () => {
    it('are those of its workouts', () => {
        const rows = [
            row('2026-01-01', { route: true, place: 0, elevationGainM: 50 }),
            // Its town has no name yet.
            row('2026-01-01', { route: true, sport: 'trail_run', distanceM: 5000, durationSec: 1800, elevationGainM: 200 }),
            row('2026-02-03', { sport: 'cycling', distanceM: 40_000, durationSec: 5000 }),
            row('2026-02-04', { sport: 'strength', distanceM: undefined, durationSec: 2400 }),
            row('2026-02-05', { sport: 'yoga', distanceM: undefined, durationSec: 3000 }),
            row('2025-12-31'),
            row('2027-01-01'),
        ]
        const year = sum(rows)
        expect(year.durationSec).toBe(3600 + 1800 + 5000 + 2400 + 3000)
        expect([year.daysTrained, year.daysSoFar]).toEqual([4, 364])
        expect(year.kinds.map(({ kind, count, distanceM }) => [kind, count, distanceM])).toEqual([
            ['run', 2, 15_000],
            ['ride', 1, 40_000],
            ['yoga', 1, 0],
            ['strength', 1, 0],
        ])
        expect([year.climbM, year.withoutRoute]).toEqual([250, 3])
        expect(year.months).toHaveLength(12)
        expect(year.months[0]).toEqual({ month: '2026-01', runM: 15_000, durationSec: 5400 })
        expect(year.months[1]).toEqual({ month: '2026-02', runM: 0, durationSec: 10_400 })
        expect(must(year.days[0])).toEqual({
            day: '2026-01-01',
            kinds: [{ kind: 'run', durationSec: 5400 }],
            ids: rows.slice(0, 2).map(row => row.id),
        })
        expect(year.days.reduce((all, day) => all + day.ids.length, 0)).toBe(5)
    })
    it('count a missing distance and never guess it', () => {
        const [run] = sum([row('2026-03-01', { distanceM: undefined, treadmill: true }), row('2026-03-02')]).kinds
        expect(run).toMatchObject({ kind: 'run', count: 2, distanceM: 10_000, withoutDistance: 1 })
    })
    it('compare an unfinished year with the same days of the one before', () => {
        const rows = [row('2026-03-08'), row('2025-03-10', { durationSec: 100 }), row('2025-03-11', { durationSec: 1000 })]
        const year = sum(rows, { today: '2026-03-10' })
        expect(year.before).toEqual({ durationSec: 100 })
        expect(year.daysSoFar).toBe(69)
        expect(sum(rows, { year: 2025, today: '2026-03-10' })).toMatchObject({ before: null, daysSoFar: 365, durationSec: 1100 })
        expect(sum(rows, { today: '2026-03-09' }).before).toEqual({ durationSec: 0 })
    })
    it('compare a leap year with one that has no February 29', () => {
        const rows = [
            row('2024-02-29', { durationSec: 1 }),
            row('2023-02-28', { durationSec: 20 }),
            row('2023-03-01', { durationSec: 300 }),
            row('2025-02-28', { durationSec: 4000 }),
        ]
        expect(sum(rows, { year: 2024, today: '2024-02-29' })).toMatchObject({ daysSoFar: 60, durationSec: 1, before: { durationSec: 20 } })
        expect(sum(rows, { year: 2025, today: '2025-02-28' }).before).toEqual({ durationSec: 0 })
        expect(sum(rows, { year: 2025, today: '2025-03-01' }).before).toEqual({ durationSec: 1 })
        expect(sum(rows, { year: 2024, today: '2026-01-01' })).toMatchObject({ daysSoFar: 366, before: { durationSec: 320 } })
    })
    it('are zero for an empty year, and for one that has not begun', () => {
        expect(sum([])).toMatchObject({ durationSec: 0, daysTrained: 0, before: null, kinds: [], days: [], moments: [], climbM: 0 })
        expect(sum([], { year: 2027 }).daysSoFar).toBe(0)
    })
    it('stop at a day in the middle', () => {
        const rows = [row('2026-01-05'), row('2026-01-06', { distanceM: 30_000 }), row('2025-01-06', { durationSec: 7 })]
        const year = sum(rows, { until: '2026-01-05' })
        expect(year).toMatchObject({ durationSec: 3600, daysTrained: 1, daysSoFar: 5, before: { durationSec: 0 } })
        expect(moment(year.moments, 'longestRun')?.value).toBe(10_000)
    })
    it('hold a workout where it is already tomorrow', () => {
        const year = sum([row('2026-06-02')], { today: '2026-06-01' })
        expect(year).toMatchObject({ daysTrained: 1, daysSoFar: 153 })
    })
})

describe('the moments', () => {
    it('are the best of each kind, with races first', () => {
        const race = row('2026-10-11', { distanceM: 42_195, durationSec: 12_000, place: 0 }),
            early = row('2026-03-02', { distanceM: 18_000, durationSec: 5400, elevationGainM: 120, place: 0 }),
            later = row('2026-05-04', { distanceM: 18_000, elevationGainM: 120, durationSec: 4500, place: 1 }),
            short = row('2026-05-05', { distanceM: 4900, durationSec: 900 }),
            ride = row('2026-06-01', { sport: 'cycling', distanceM: 80_000 }),
            swim = row('2026-06-02', { sport: 'swimming', distanceM: 3000 }),
            away = [row('2026-09-18', { place: 2 }), row('2026-09-20', { place: 2 })]
        const { moments } = sum([...away, swim, ride, short, later, early, race, row('2026-01-01', { place: 0 })], {
            races: [
                { activity: race.id, name: 'City Marathon' },
                { activity: 'elsewhere', name: 'Another' },
            ],
        })
        expect(moments.map(moment => moment.kind)).toEqual([
            'race',
            'week',
            'longestRun',
            'mostClimb',
            'fastestRun',
            'longestRide',
            'longestSwim',
            'farthest',
        ])
        expect(moments[0]).toEqual({
            kind: 'race',
            ids: [race.id],
            name: 'City Marathon',
            value: 12_000,
            from: '2026-10-11',
            to: '2026-10-11',
        })
        // Equal ones go to the earlier day.
        expect(moment(moments, 'longestRun')?.ids).toEqual([early.id])
        expect(moment(moments, 'mostClimb')?.ids).toEqual([early.id])
        expect(moment(moments, 'fastestRun')).toMatchObject({ ids: [later.id], value: 250 })
        expect(moment(moments, 'longestRide')?.value).toBe(80_000)
        const far = must(moment(moments, 'farthest'))
        expect(far).toMatchObject({ name: 'London', ids: away.map(row => row.id), from: '2026-09-18', to: '2026-09-20' })
        expect(far.value / 1000).toBeCloseTo(6360, -2)
    })
    it('count a week from Monday, and across New Year only its days in this year', () => {
        const rows = [
            row('2024-12-31', { distanceM: 50_000 }),
            row('2025-01-01'),
            row('2025-01-05'),
            row('2025-01-06', { distanceM: 19_000 }),
        ]
        expect(moment(sum(rows, { year: 2025 }).moments, 'week')).toEqual({
            kind: 'week',
            ids: rows.slice(1, 3).map(row => row.id),
            value: 20_000,
            from: '2025-01-01',
            to: '2025-01-05',
        })
        expect(moment(sum(rows, { year: 2024 }).moments, 'week')).toMatchObject({ value: 50_000, from: '2024-12-30', to: '2024-12-31' })
    })
    it('take a measured 5 km that reads 5.0', () => {
        expect(moment(sum([row('2026-01-01', { distanceM: 4980 })]).moments, 'fastestRun')).toBeDefined()
        expect(moment(sum([row('2026-01-01', { distanceM: 4940 })]).moments, 'fastestRun')).toBeUndefined()
    })
    it('leave out what one flat workout nearby, or one without a distance, does not have', () => {
        expect(sum([row('2026-01-01', { place: 0 })]).moments.map(moment => moment.kind)).toEqual(['week', 'longestRun', 'fastestRun'])
        expect(sum([row('2026-01-01', { distanceM: undefined })]).moments).toEqual([])
        const near = [row('2026-01-01', { place: 0 }), row('2026-01-02', { place: 0 }), row('2026-01-03', { place: 1 })]
        expect(moment(sum(near).moments, 'farthest')).toBeUndefined()
    })
    it('keep the same home while the year plays', () => {
        const rows = [row('2026-01-01', { place: 2 }), row('2026-02-01', { place: 0 }), row('2026-02-02', { place: 0 })]
        expect(moment(sum(rows, { until: '2026-01-01' }).moments, 'farthest')?.name).toBe('London')
    })
})

describe('the year to look at', () => {
    it('is each one with workouts, latest first', () => {
        expect(yearsWith([row('2024-02-29'), row('2026-01-01'), row('2024-01-01')])).toEqual([2026, 2024])
        expect(yearsWith([])).toEqual([])
    })
    it('is the year before in January and February, if it has workouts', () => {
        expect(yearToOpen('2026-02-28', [2026, 2025])).toBe(2025)
        expect(yearToOpen('2026-03-01', [2026, 2025])).toBe(2026)
        expect(yearToOpen('2026-01-01', [2024])).toBe(2026)
    })
})
