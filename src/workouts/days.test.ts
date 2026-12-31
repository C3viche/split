import { describe, expect, it } from 'vitest'
import type { WorkoutRow } from './rows'
import { axisOf, barsOf, dayAt, daysPerBar, dayUnder, fullYear, nearestTo, numberOf, partsOf } from './days'

const row = (id: string, day: string, extra: Partial<WorkoutRow> = {}): WorkoutRow => ({
    ...{ id, day, minute: 420, sport: 'road_run', durationSec: 3600 },
    ...extra,
})
const year = { from: '2026-01-01', to: '2026-12-31' }

describe('the strip of days', () => {
    const rows = [row('b', '2026-05-02'), row('a', '2024-03-01')]
    it('covers the years of the dates, or all of them', () => {
        expect(axisOf({ from: '2025-11-03', to: '2026-02-01' }, false, rows, '2026-12-30')).toEqual({
            from: '2025-01-01',
            to: '2026-12-31',
        })
        expect(axisOf({ from: null, to: null }, false, rows, '2026-12-30')).toEqual({ from: '2024-01-01', to: '2026-12-31' })
        expect(axisOf({ from: '2026-01-01', to: '2026-12-31' }, true, rows, '2026-12-30').from).toBe('2024-01-01')
        expect(axisOf({ from: null, to: null }, true, [], '2026-12-30')).toEqual(year)
    })
    it('names months under one year and years under several', () => {
        expect(partsOf(year)).toHaveLength(12)
        expect(partsOf({ from: '2024-01-01', to: '2024-12-31' })[1]).toEqual({ name: 'February', from: '2024-02-01', to: '2024-02-29' })
        expect(partsOf({ from: '2025-01-01', to: '2026-12-31' }).map(part => part.year)).toEqual([2025, 2026])
    })
    it('knows a full year from other dates', () => {
        expect(fullYear(year)).toBe(2026)
        expect(fullYear({ from: '2026-01-01', to: '2026-12-30' })).toBeNull()
        expect(fullYear({ from: '2025-01-01', to: '2026-12-31' })).toBeNull()
        expect(fullYear({ from: null, to: null })).toBeNull()
    })
    it('puts days together where there is no room for each', () => {
        expect(daysPerBar(365, 1250)).toBe(1)
        expect(daysPerBar(365, 358)).toBe(7)
        expect(daysPerBar(3650, 358)).toBeGreaterThan(7)
    })
    it('finds the day under a point, and none after today', () => {
        expect(dayUnder(year, 0, '2026-12-30')).toBe('2026-01-01')
        expect(dayUnder(year, 0.5, '2026-12-30')).toBe('2026-07-02')
        expect(dayUnder(year, 1, '2026-08-05')).toBe('2026-08-05')
        expect(dayUnder(year, -1, '2026-08-05')).toBe('2026-01-01')
        expect(dayAt(numberOf('2024-02-29') + 1)).toBe('2024-03-01')
    })
    it('gives what fits the color of its sport and leaves the rest pale', () => {
        const all = [row('run', '2026-03-01'), row('ride', '2026-03-01', { sport: 'cycling' }), row('old', '2025-03-01')]
        const { paths, picked } = barsOf(all, new Set(['run', 'old']), year, { width: 1250, height: 56, picked: 'run' })
        expect(paths.run.split('M')).toHaveLength(2)
        expect(paths.idle).toContain('M59 ')
        expect(paths.ride).toBe('')
        expect(picked?.x).toBe(59)
        expect(barsOf(all, new Set(), year, { width: 1250, height: 56, picked: 'old' }).picked).toBeNull()
    })
})

describe('the workout under a bar', () => {
    const rows = [row('a', '2026-05-02'), row('b', '2026-05-06'), row('c', '2026-05-20')]
    const at = (from: string, to = from) => nearestTo(rows, { from, to })?.id
    it('is that of the day, or of a day close by', () => {
        expect(at('2026-05-06')).toBe('b')
        expect(at('2026-05-03')).toBe('a')
        expect(at('2026-05-09')).toBeUndefined()
    })
    it('is only looked for inside a bar of several days', () => {
        expect(at('2026-05-07', '2026-05-13')).toBeUndefined()
        expect(at('2026-05-05', '2026-05-11')).toBe('b')
    })
})
