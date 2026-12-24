import { describe, expect, test } from 'vitest'
import type { StreamSample } from '../data'
import { align, axisAt, domain, firstFrom, nearest, positions, timeAt } from './align'
import { atReserve, trimp, trimpWeights, zoneSeconds, type Row } from './estimates'
import { formChange } from './form'
import { layRoute, pointAt, ramp, smoothed } from './routeView'
import { profiles, vdot } from './sports'
import { analyzeWorkout } from './workout'

// A recording can be empty, a single sample, or cut short. None of these may throw,
// and what is not there must come out as unknown, never as zero.

const sample = (elapsedSec: number, fields: Omit<StreamSample, 'elapsedSec'> = {}): StreamSample => ({ elapsedSec, ...fields })

describe('heart-rate reserve', () => {
    const heart = { max: 190, rest: 50 }

    test('is rest plus the share of the range between rest and max', () => {
        expect(atReserve(heart, 0)).toBe(50)
        expect(atReserve(heart, 0.7)).toBeCloseTo(148, 9)
        expect(atReserve(heart, 1)).toBe(190)
    })

    test('puts a reading below rest in the first zone and ignores one that is not a number', () => {
        // The first zone starts at rest, so 30 bpm is still counted. NaN belongs to no zone.
        expect(
            zoneSeconds(
                [
                    [30, 10, 0],
                    [Number.NaN, 99, 0],
                ],
                heart,
            ),
        ).toEqual([10, 0, 0, 0, 0, 0])
        expect(zoneSeconds([], heart)).toEqual([0, 0, 0, 0, 0, 0])
    })

    test('training load for an hour at 70% of reserve, by hand', () => {
        // reserve 0.7: 60 min × 0.7 × 0.64 × e^(1.92 × 0.7) = 26.88 × 3.8342 = 103.07 for men, and for women
        // 60 × 0.7 × 0.86 × e^(1.67 × 0.7) = 36.12 × 3.2186 = 116.26.
        const hour: Row = { day: '2026-12-20', sport: 'road_run', durationSec: 3600, avgHr: 148 }
        expect(trimp(hour, 190, 50, trimpWeights.men)).toBeCloseTo(103.07, 1)
        expect(trimp(hour, 190, 50, trimpWeights.women)).toBeCloseTo(116.26, 1)
    })

    test('training load is unknown for a workout with neither bins nor an average heart rate', () => {
        const none: Row = {
            day: '2026-12-20',
            sport: 'road_run',
            durationSec: 3600,
            analysis: { version: 2, best: {}, bestHr: {}, bestPower: {}, hr: [], missing: ['hr'] },
        }
        expect(trimp(none, 190, 50)).toBeUndefined()
    })
})

describe('VO2max from a race', () => {
    test('matches the Daniels table: a 40 minute 10K is a VDOT of about 52', () => {
        expect(vdot(10_000 / 2400, 2400)).toBeCloseTo(51.9, 1)
    })

    test('holding the same speed for longer takes more capacity, since a smaller share of it can be held', () => {
        expect(vdot(4, 3600)).toBeGreaterThan(vdot(4, 1200))
    })
})

describe('an empty or one-sample recording', () => {
    test('has no positions, no trace and no place to read', () => {
        for (const streams of [[], [sample(0)], [sample(0, { hr: 150 })]]) {
            expect(positions(streams, 'distance')).toEqual([])
            expect(align(streams, 'distance')).toEqual([])
        }
        expect(align([], 'percent')).toEqual([])
        expect(nearest([], 5)).toBeUndefined()
        expect(timeAt([], 5)).toBeUndefined()
        expect(axisAt([], 5)).toBe(0)
        expect(firstFrom([], 1, (x: number) => x)).toBe(0)
    })

    test('one sample with speed is one point, with no pace invented for the heart rate it lacks', () => {
        expect(align([sample(7, { speedMps: 4 })], 'percent')).toEqual([{ x: 0, paceSecPerKm: 250, hr: null, altitudeM: null }])
    })

    test('a single value is still shown with room around it', () => {
        expect(domain([], { span: 10 })).toEqual([0, 10])
        expect(domain([5], { span: 10 })).toEqual([0, 10])
        expect(ramp([], { span: 10 })).toBeNull()
        expect(ramp([5], { span: 10 })?.ends).toEqual([0, 10])
    })

    test('has no smoothed reading anywhere', () => {
        expect(smoothed([], 12)(30)).toBeUndefined()
    })

    test('analyses to nothing, without a crash', () => {
        const one = analyzeWorkout({ sport: 'road_run', streams: [sample(0, { speedMps: 3, hr: 150 })] })
        expect(one.best).toEqual({})
        expect(one.efficiency).toBeUndefined()
        expect(one.decoupling).toBeUndefined()
        const two = analyzeWorkout({ sport: 'road_run', streams: [sample(0, { speedMps: 3 }), sample(1, { speedMps: 3 })] })
        expect(two.best).toEqual({})
    })

    test('gives no form change', () => {
        expect(formChange([], profiles.run)).toBeUndefined()
        expect(formChange([sample(0, { cadence: 170 }), sample(1, { cadence: 170 })], profiles.run)).toBeUndefined()
    })
})

describe('a route with too little in it', () => {
    test('is not laid out', () => {
        expect(layRoute(undefined)).toBeUndefined()
        expect(layRoute([])).toBeUndefined()
        expect(layRoute([[]])).toBeUndefined()
        expect(layRoute([[{ lat: 40, lng: -105 }]])).toBeUndefined()
    })

    test('has no place at a time before it starts or after it ends', () => {
        const track = layRoute([
            [
                { lat: 40, lng: -105, t: 0 },
                { lat: 40.001, lng: -105, t: 10 },
                { lat: 40.002, lng: -105, t: 20 },
            ],
        ])
        expect(track?.timed).toBe(true)
        expect(pointAt(track!, -5)).toBeUndefined()
        expect(pointAt(track!, 21)).toBeUndefined()
        expect(pointAt(track!, 10)?.t).toBe(10)
    })
})
