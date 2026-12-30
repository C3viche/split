import { describe, expect, it } from 'vitest'
import { must } from '../testing'
import type { WorkoutRow } from './rows'
import { yearOf, yearsWith, yearToOpen } from './year'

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
const sum = (rows: WorkoutRow[], extra: { year?: number; today?: string; until?: string } = {}) =>
    yearOf(rows, extra.year ?? 2026, extra.today ?? '2026-12-30', extra.until)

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
        expect(sum([])).toMatchObject({ durationSec: 0, daysTrained: 0, before: null, kinds: [], days: [], climbM: 0 })
        expect(sum([], { year: 2027 }).daysSoFar).toBe(0)
    })
    it('stop at a day in the middle', () => {
        const rows = [row('2026-01-05'), row('2026-01-06', { distanceM: 30_000 }), row('2025-01-06', { durationSec: 7 })]
        const year = sum(rows, { until: '2026-01-05' })
        expect(year).toMatchObject({ durationSec: 3600, daysTrained: 1, daysSoFar: 5, before: { durationSec: 0 } })
    })
    it('hold a workout where it is already tomorrow', () => {
        const year = sum([row('2026-06-02')], { today: '2026-06-01' })
        expect(year).toMatchObject({ daysTrained: 1, daysSoFar: 153 })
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
