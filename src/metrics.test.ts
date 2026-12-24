import { describe, expect, it } from 'vitest'
import type { NormalizedActivity } from './data'
import { distance, duration, localDay, monday, pace, series, shift, summarize, todayIn } from './metrics'
import { must } from './testing'

function workout(overrides: Partial<NormalizedActivity> = {}): NormalizedActivity {
    return {
        id: 'activity',
        athleteId: 'athlete',
        source: 'mock',
        sport: 'road_run',
        startTimeUtc: '2026-01-01T12:00:00Z',
        tzOffsetMinutes: 0,
        durationSec: 300,
        distanceM: 1000,
        ...overrides,
    }
}

describe('display conversions', () => {
    it('converts meters without rounding intermediate values', () => {
        expect(distance(1609.344, 'mi')).toBe(1)
        expect(distance(1609.344, 'km')).toBeCloseTo(1.609344, 6)
    })

    it('rounds before splitting minutes and seconds', () => {
        expect(pace(300, 'mi')).toBe('8:03')
        expect(pace(299.7, 'km')).toBe('5:00')
        expect(pace(3660, 'km')).toBe('61:00')
        expect(duration(0)).toBe('0:00')
        expect(duration(59.6)).toBe('1:00')
        expect(duration(3723)).toBe('1:02:03')
    })
})

describe('training summaries', () => {
    it('weights running pace by distance and counts every sport toward time', () => {
        const items = [
            workout({ elevationGainM: 12 }),
            workout({ sport: 'trail_run', distanceM: 3000, durationSec: 1200, elevationGainM: 48 }),
            workout({ sport: 'ocr', distanceM: 1000, durationSec: 600, elevationGainM: 15 }),
            workout({ sport: 'track_run', distanceM: 1000, durationSec: 240, elevationGainM: 0 }),
            workout({ sport: 'cycling', distanceM: 8000, durationSec: 900 }),
            workout({ sport: 'swimming', durationSec: 1200 }),
            workout({ sport: 'hiking', durationSec: 1500 }),
            workout({ sport: 'strength', distanceM: undefined, durationSec: 1800 }),
        ]
        expect(summarize(items)).toEqual({
            distanceM: 6000,
            durationSec: 7740,
            paceSecPerKm: 390,
            count: 8,
            elevationM: 75,
            partialElevation: false,
        })
    })

    it('distinguishes a rest day, unmeasured elevation, and zero measured gain', () => {
        expect(summarize([])).toMatchObject({
            count: 0,
            distanceM: 0,
            durationSec: 0,
            paceSecPerKm: null,
            elevationM: null,
        })
        expect(summarize([workout()])).toMatchObject({ elevationM: null, partialElevation: false })
        expect(summarize([workout({ elevationGainM: 0 }), workout()])).toMatchObject({
            elevationM: 0,
            partialElevation: true,
        })
        expect(summarize([workout({ distanceM: 0 })]).paceSecPerKm).toBeNull()
    })

    it('keeps a distance gap until the next weekly reset', () => {
        const gap = workout({ distanceM: undefined })
        const points = series([gap], '2026-01-05', 5, true)
        expect(points.map(p => p.total.distanceM)).toEqual([null, null, null, null, 0])
        expect(must(points[0]).daily.durationSec).toBe(300)
        expect(must(points[0]).daily.paceSecPerKm).toBeNull()
    })
})

describe('local calendar and chart totals', () => {
    it('honors the recorded offset across date boundaries', () => {
        expect(localDay(workout({ startTimeUtc: '2026-01-01T01:00:00Z', tzOffsetMinutes: -300 }))).toBe('2025-12-31')
        expect(localDay(workout({ startTimeUtc: '2026-01-01T18:30:00Z', tzOffsetMinutes: 330 }))).toBe('2026-01-02')
        expect(shift('2024-03-01', -1)).toBe('2024-02-29')
        expect(monday('2026-01-04')).toBe('2025-12-29')
    })

    it('loads the unseen week prefix, resets Monday, and excludes future local workouts', () => {
        const items = [
            workout({ startTimeUtc: '2025-12-28T08:30:00Z' }),
            workout({ startTimeUtc: '2025-12-29T12:00:00Z' }),
            workout({ startTimeUtc: '2026-01-05T01:30:00Z', tzOffsetMinutes: -300 }),
            workout({ startTimeUtc: '2026-01-05T08:00:00Z', sport: 'track_run' }),
            workout({ startTimeUtc: '2026-01-05T09:00:00Z', sport: 'strength', distanceM: undefined }),
            workout({ startTimeUtc: '2026-01-07T23:00:00Z', tzOffsetMinutes: 60 }),
        ]
        const points = series(items, '2026-01-07', 7, true)
        expect(points.map(p => p.total.distanceM)).toEqual([1000, 1000, 1000, 2000, 1000, 1000, 1000])
        expect(must(points[0]).day).toBe('2026-01-01')
        expect(must(points[0]).daily.count).toBe(0)
        expect(must(points[4]).sports).toEqual(['track_run', 'strength'])
        expect(must(points[6]).total.durationSec).toBe(600)
        const daily = series(items, '2026-01-07', 7, false)
        expect(daily.map(p => p.total)).toEqual(points.map(p => p.daily))
    })
})

describe('today', () => {
    const evening = new Date('2026-12-24T01:30:00Z')
    it('is the date where the viewer is', () => {
        expect(todayIn('America/New_York', evening)).toBe('2026-12-23')
        expect(todayIn('Europe/Berlin', evening)).toBe('2026-12-24')
        expect(todayIn('Pacific/Auckland', new Date('2026-12-31T12:00:00Z'))).toBe('2027-01-01')
    })
    it('falls back to UTC for a missing or unknown zone', () => {
        for (const zone of [undefined, '', 'Mars/Olympus', 'x'.repeat(5000)]) expect(todayIn(zone, evening)).toBe('2026-12-24')
    })
})
