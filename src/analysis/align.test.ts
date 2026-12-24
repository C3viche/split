import { describe, expect, it } from 'vitest'
import type { StreamSample } from '../data'
import { align, axisAt, domain, nearest, paceScale, positions, ticks, timeAt } from './align'
import { must } from '../testing'

/** Samples a second apart, both ends included. */
const run = (seconds: number, sample: Omit<StreamSample, 'elapsedSec'>, from = 0): StreamSample[] =>
    Array.from({ length: seconds + 1 }, (_, i) => ({ elapsedSec: from + i, ...sample }))

describe('align', () => {
    it('integrates speed to meters when aligned by distance', () => {
        const points = align(run(100, { speedMps: 4, hr: 150, altitudeM: 12 }), 'distance')
        expect(must(points[0]).x).toBe(0)
        expect(points.at(-1)!.x).toBeCloseTo(400)
        expect(points.at(-1)).toMatchObject({ paceSecPerKm: 250, hr: 150, altitudeM: 12 })
    })

    it('runs from 0 to 100 when aligned by percent of duration', () => {
        const points = align(run(90, { speedMps: 3 }, 30), 'percent')
        expect(must(points[0]).x).toBe(0)
        expect(points.at(-1)!.x).toBe(100)
        expect(points.every((point, i) => i === 0 || point.x > must(points[i - 1]).x)).toBe(true)
    })

    it('gives no pace for a standstill', () => {
        const points = align(run(10, { speedMps: 0, hr: 100 }), 'percent')
        expect(points.every(point => point.paceSecPerKm === null)).toBe(true)
        expect(points.every(point => point.hr === 100)).toBe(true)
    })

    it('drops a speed above the sport maximum', () => {
        const streams = run(10, { speedMps: 3 })
        streams[5] = { elapsedSec: 5, speedMps: 40 }
        const points = align(streams, 'distance', 12)
        expect(points.at(-1)!.x).toBeCloseTo(27)
        expect(Math.min(...points.flatMap(point => point.paceSecPerKm ?? []))).toBeCloseTo(1000 / 3)
    })

    it.each(['distance', 'percent'] as const)('returns at most 600 points for 10 000 samples by %s', by => {
        const points = align(run(9999, { speedMps: 3, hr: 140, altitudeM: 5 }), by)
        expect(points.length).toBeLessThanOrEqual(600)
        expect(points.length).toBeGreaterThan(500)
        expect(must(points[0]).x).toBe(0)
        expect(points.at(-1)!.x).toBeCloseTo(by === 'percent' ? 100 : 29997)
    })

    it('stays within 600 points when the recording is full of gaps', () => {
        const streams = Array.from({ length: 4000 }, (_, i) => ({ elapsedSec: Math.floor(i / 10) * 100 + (i % 10), hr: 140 }))
        expect(align(streams, 'percent').length).toBeLessThanOrEqual(600)
    })

    it('leaves a missing stream null, never 0', () => {
        const points = align(run(10, { hr: 140 }), 'percent')
        expect(points.length).toBeGreaterThan(0)
        expect(points.every(point => point.paceSecPerKm === null && point.altitudeM === null)).toBe(true)
    })

    it('cannot align by distance without speed', () => {
        expect(align(run(10, { hr: 140 }), 'distance')).toEqual([])
        expect(align([], 'percent')).toEqual([])
    })

    it('breaks the trace across a recording gap', () => {
        const points = align([...run(100, { speedMps: 3, hr: 140 }), ...run(100, { speedMps: 3, hr: 150 }, 300)], 'percent')
        const blank = points.filter(point => point.hr === null)
        expect(blank).toEqual([{ x: 50, paceSecPerKm: null, hr: null, altitudeM: null }])
    })
})

describe('nearest', () => {
    const points = align([...run(100, { speedMps: 3, hr: 140 }), ...run(100, { speedMps: 3, hr: 150 }, 300)], 'percent')

    it('reads the closest point', () => {
        expect(nearest(points, 10)!.hr).toBe(140)
        expect(nearest(points, 90)!.hr).toBe(150)
    })

    it('reads nothing inside a gap or past the end of a shorter trace', () => {
        expect(nearest(points, 26)!.hr).toBeNull()
        expect(nearest(points, 74)!.hr).toBeNull()
        expect(nearest(align(run(10, { speedMps: 3 }), 'distance'), 500)).toBeUndefined()
        expect(nearest([], 0)).toBeUndefined()
    })
})

describe('paceScale', () => {
    it('shows a run as pace per unit, with faster higher', () => {
        const scale = paceScale('per_km', 'km')
        expect([scale.name, scale.suffix, scale.fasterIsLower]).toEqual(['Pace', '/km', true])
        expect(scale.format(scale.value(252))).toBe('4:12')
        expect(paceScale('per_km', 'mi').format(paceScale('per_km', 'mi').value(250))).toBe('6:42')
    })

    it('shows a swim as pace per 100 m in either unit', () => {
        const scale = paceScale('per_100m', 'mi')
        expect(scale.suffix).toBe('/100 m')
        expect(scale.format(scale.value(1000))).toBe('1:40')
    })

    it('shows a ride as speed', () => {
        const scale = paceScale('speed', 'km')
        expect([scale.name, scale.suffix, scale.fasterIsLower]).toEqual(['Speed', 'km/h', false])
        expect(scale.format(scale.value(120))).toBe('30.0')
        expect(paceScale('speed', 'mi').suffix).toBe('mph')
    })
})

describe('axes', () => {
    it('ignores a few outliers when asked to trim', () => {
        const values = [...Array.from({ length: 100 }, (_, i) => 300 + (i % 10)), 2000]
        const [low, high] = domain(values, { trim: 0.02, span: 30 })
        expect(low).toBeLessThanOrEqual(300)
        expect(high).toBeLessThan(400)
    })

    it('keeps a minimum span, so a flat course does not look hilly', () => {
        const [low, high] = domain([10, 11], { span: 40 })
        expect(high - low).toBeGreaterThanOrEqual(40)
        expect((low + high) / 2).toBeCloseTo(10.5)
    })

    it('picks a few round ticks inside the range', () => {
        expect(ticks(247, 353, [15, 30, 60])).toEqual([270, 300, 330])
        expect(ticks(0, 10400, [1000, 2000, 5000], 6)).toEqual([0, 2000, 4000, 6000, 8000, 10000])
    })
})

describe('matching the axis to the clock', () => {
    // Runs a minute at 2 m/s, pauses for two, and runs another minute.
    const streams = [0, 120].flatMap(from =>
        Array.from({ length: 61 }, (_, i) => ({ elapsedSec: from + (from ? 60 : 0) + i, speedMps: 2 })),
    )

    it('goes from a position on the axis to the time there and back', () => {
        for (const by of ['distance', 'percent'] as const) {
            const axis = positions(streams, by)
            for (const t of [0, 12.5, 60, 200, 240]) expect(timeAt(axis, axisAt(axis, t)), by + t).toBeCloseTo(t, 6)
        }
        expect(axisAt(positions(streams, 'distance'), 30)).toBe(60)
        expect(axisAt(positions(streams, 'percent'), 60)).toBe(25)
    })

    it('has no time beyond the end of a shorter workout, nor for one without speed by distance', () => {
        expect(timeAt(positions(streams, 'distance'), 500)).toBeUndefined()
        expect(timeAt(positions([], 'percent'), 50)).toBeUndefined()
        expect(positions([{ elapsedSec: 0, hr: 100 }], 'distance')).toEqual([])
    })
})
