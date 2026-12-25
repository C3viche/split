import { describe, expect, it } from 'vitest'
import type { StreamSample } from '../data'
import {
    fit,
    layRoute,
    mercator,
    nearestOn,
    panBy,
    pointAt,
    ramp,
    smoothed,
    strokes,
    toLocal,
    unitsAcross,
    zoomBy,
    type Track,
} from './routeView'
import { median } from './progress'
import { must } from '../testing'

/** A line heading east from `lng`, a point every `step` degrees and second. */
const east = (lat: number, lng: number, count: number, step = 0.0001, from = 0, seconds = 1) =>
    Array.from({ length: count }, (_, i) => ({ lat, lng: lng + i * step, t: from + i * seconds }))
const bare = (part: { lat: number; lng: number }[]) => part.map(({ lat, lng }) => ({ lat, lng }))
const box = (track: Track): [number, number] => {
    const points = track.parts.flat()
    const span = (key: 'x' | 'y') => Math.max(...points.map(p => p[key])) - Math.min(...points.map(p => p[key]))
    return [span('x'), span('y')]
}

describe('projection', () => {
    it('is Web Mercator, as map tiles use', () => {
        expect(mercator(0, 0)).toEqual({ x: 0.5, y: 0.5 })
        expect(mercator(85.0511287798066, -180).y).toBeCloseTo(0, 9)
        expect(mercator(85.0511287798066, -180).x).toBe(0)
        // The tile that holds Greenwich at zoom 10 is 511/340.
        const { x, y } = mercator(51.4779, -0.0015)
        expect([Math.floor(x * 1024), Math.floor(y * 1024)]).toEqual([511, 340])
    })

    it('keeps the shape of a square at any latitude', () => {
        for (const lat of [0, 45, 65]) {
            const side = 0.004,
                wide = side / Math.cos(((lat + side / 2) * Math.PI) / 180)
            const track = layRoute([
                [
                    { lat, lng: 10 },
                    { lat, lng: 10 + wide },
                    { lat: lat + side, lng: 10 + wide },
                    { lat: lat + side, lng: 10 },
                ],
            ])!
            const [width, height] = box(track)
            expect(width / height, String(lat)).toBeCloseTo(1, 3)
        }
    })

    it('puts north up and the middle of the route at the origin', () => {
        const part = must(
            must(
                layRoute([
                    [
                        { lat: 10, lng: 20 },
                        { lat: 10.001, lng: 20.001 },
                    ],
                ]),
            ).parts[0],
        )
        const [a, b] = [must(part[0]), must(part[1])]
        expect(b.y).toBeLessThan(a.y)
        expect(b.x).toBeGreaterThan(a.x)
        expect([a.x + b.x, a.y + b.y].every(sum => Math.abs(sum) < 1e-6)).toBe(true)
    })
})

describe('laying out a route', () => {
    it('draws nothing without two points in a row', () => {
        for (const segments of [undefined, [], [[]], [[{ lat: 1, lng: 1 }]]]) expect(layRoute(segments)).toBeUndefined()
    })

    it('crosses the 180 degree meridian without going round the world', () => {
        const crossing = [179.998, 179.999, -180, -179.999, -179.998].map((lng, t) => ({ lat: 0, lng, t }))
        const track = layRoute([crossing.slice(0, 2), crossing.slice(2)])!
        const xs = track.parts.flat().map(p => p.x)
        expect(xs).toEqual([...xs].sort((a, b) => a - b))
        expect(track.extentM).toBeCloseTo(0.004 * 111319.5, 0)
        // Back and forth over it is still one short line.
        const wander = layRoute([[179.9995, -179.9995, 179.9995, -179.9995].map(lng => ({ lat: 0, lng }))])!
        expect(wander.extentM).toBeLessThan(200)
        expect(wander.parts).toHaveLength(1)
    })

    it('lifts the pen where the recording paused or the signal was lost', () => {
        const track = layRoute([[...east(0, 0, 10), ...east(0, 0.002, 10, 0.0001, 60)]])!
        expect(track.parts.map(part => part.length)).toEqual([10, 10])
        // Without times only a long jump tells.
        expect(layRoute([[...bare(east(0, 0, 10)), ...bare(east(0, 0.02, 10))]])!.parts).toHaveLength(2)
        expect(layRoute([[...bare(east(0, 0, 10)), ...bare(east(0, 0.002, 10))]])!.parts).toHaveLength(1)
        // A position far off for a moment is an error of the signal.
        expect(layRoute([[...east(0, 0, 10), { lat: 1, lng: 0, t: 10 }, ...east(0, 0.001, 10, 0.0001, 11)]])!.parts).toHaveLength(2)
    })

    it('keeps a watch that saves a position only once a minute in one line', () => {
        expect(layRoute([east(0, 0, 30, 0.002, 0, 60)])!.parts).toHaveLength(1)
    })

    it('does not blow up a route no larger than its GPS error', () => {
        const [width] = box(layRoute([east(0, 0, 3, 0.00001)])!)
        expect(width).toBeLessThan(50)
    })

    it('is timed only when every point has a time', () => {
        expect(layRoute([east(0, 0, 5)])!.timed).toBe(true)
        expect(layRoute([bare(east(0, 0, 5))])!.timed).toBe(false)
        expect(layRoute([east(0, 0, 5), bare(east(0, 0.001, 5))])!.timed).toBe(false)
    })
})

describe('finding a place', () => {
    const track = layRoute([[...east(0, 0, 11), ...east(0, 0.002, 11, 0.0001, 100)]])!
    const [first, second] = [must(track.parts[0]), must(track.parts[1])]

    it('gives the place at a time, between points too, and none in a gap or a hidden part', () => {
        expect(pointAt(track, 3)).toMatchObject({ x: must(first[3]).x })
        expect(pointAt(track, 3.5)!.x).toBeCloseTo((must(first[3]).x + must(first[4]).x) / 2, 6)
        expect(pointAt(track, 105)).toMatchObject({ x: must(second[5]).x })
        for (const t of [-1, 10.5, 60, 99, 111]) expect(pointAt(track, t), String(t)).toBeUndefined()
        expect(pointAt(layRoute([bare(east(0, 0, 5))])!, 2)).toBeUndefined()
    })

    it('gives the time at a place near the line, and none away from it', () => {
        const { x, y } = pointAt(track, 7.25)!
        expect(nearestOn(track, x, y + 5, 10)).toBeCloseTo(7.25, 6)
        expect(nearestOn(track, x, y + 11, 10)).toBeUndefined()
    })

    it('stays on the same leg of an out-and-back', () => {
        const out = east(0, 0, 101),
            back = east(0, 0.01, 101, -0.0001, 101)
        const there = layRoute([[...out, ...back]])!
        const { x, y } = pointAt(there, 30)!
        expect(nearestOn(there, x, y, 10)).toBeCloseTo(30, 6)
        expect(nearestOn(there, x, y, 10, 40)).toBeCloseTo(30, 6)
        expect(nearestOn(there, x, y, 10, 160)).toBeCloseTo(171, 6)
    })
})

describe('coloring', () => {
    const streams = (count: number, sample: (i: number) => Partial<StreamSample>) =>
        Array.from({ length: count }, (_, i) => ({ elapsedSec: i, ...sample(i) }))

    it('smooths second-to-second noise, and leaves out standstills and dropouts', () => {
        const even = smoothed(
            streams(100, i => ({ speedMps: i % 2 ? 4 : 2, hr: 150 })),
            12,
        )
        expect(even(50)!.paceSecPerKm).toBeCloseTo(1000 / 3, -1)
        expect(even(50)!.hr).toBe(150)
        expect(even(50)!.altitudeM).toBeNull()
        const mixed = smoothed(
            streams(100, i => ({ speedMps: i % 3 ? 4 : i % 2 ? 0 : 50 })),
            12,
        )
        expect(mixed(50)!.paceSecPerKm).toBeCloseTo(250, 6)
        expect(even(130)).toBeUndefined()
    })

    it('divides what is recorded into five steps, leaving outliers to the ends', () => {
        const values = [...Array.from({ length: 101 }, (_, i) => 100 + i), 9999]
        const scale = ramp(values, { span: 30 })!
        expect(scale.ends.map(Math.round)).toEqual([105, 196])
        expect([0, 120, 150, 9999].map(scale.step)).toEqual([0, 0, 2, 4])
        // For pace the lower number is the faster one.
        const pace = ramp(values, { span: 30, inverted: true })!
        expect(pace.ends.map(Math.round)).toEqual([196, 105])
        expect([0, 9999].map(pace.step)).toEqual([4, 0])
        expect(ramp([], { span: 30 })).toBeNull()
    })

    it('does not color small wobbles as if they were changes', () => {
        const { step } = ramp([150, 151, 150, 152], { span: 30 })!
        expect(new Set([150, 151, 152].map(step)).size).toBe(1)
    })

    it('draws each step as one path, never across a gap', () => {
        const track = layRoute([[...east(0, 0, 6), ...east(0, 0.002, 6, 0.0001, 60)]])!
        const paths = strokes(track, t => (t < 3 ? 0 : t < 60 ? 1 : null))
        expect([...paths.keys()]).toEqual([0, 1, null])
        expect([...paths.values()].join('').match(/M/g)).toHaveLength(3)
        expect(paths.get(0)!.match(/L/g)).toHaveLength(3)
        const plain = strokes(track)
        expect([...plain.keys()]).toEqual([null])
        expect(plain.get(null)!.match(/M/g)).toHaveLength(2)
    })

    it('handles sixteen hours of points in a moment', () => {
        const long = Array.from({ length: 57600 }, (_, i) => ({ lat: 40 + i * 2e-5, lng: Math.sin(i / 900) / 50, t: i }))
        const began = performance.now()
        const track = layRoute([long])!
        const read = smoothed(
            streams(57600, i => ({ speedMps: 3, hr: 140 + (i % 9) })),
            12,
        )
        strokes(track, t => Math.round(read(t)!.hr! % 5))
        expect(performance.now() - began).toBeLessThan(1000)
        const searches = Array.from({ length: 21 }, (_, i) => {
            const search = performance.now()
            nearestOn(track, i, i, 1000)
            return performance.now() - search
        })
        // One frame. The median, because a busy machine can hold up any one search.
        expect(median(searches)).toBeLessThan(16)
    })
})

describe('camera', () => {
    const track = layRoute([Array.from({ length: 101 }, (_, i) => ({ lat: i * 0.0005, lng: i * 0.001 }))])!

    it('keeps the place under the pointer while zooming', () => {
        const near = zoomBy(fit, 4, track, 100, 20)
        expect(near.zoom).toBe(4)
        expect(toLocal(near, 100, 20)).toEqual(toLocal(fit, 100, 20))
    })

    it('stops at the whole route, centered, and at a street', () => {
        const near = zoomBy(fit, 4, track, 300, 100)
        expect(zoomBy(near, 0.01, track)).toEqual(fit)
        const closest = zoomBy(fit, 1e6, track)
        expect(track.extentM / closest.zoom).toBeGreaterThan(100)
        expect(zoomBy(closest, 2, track).zoom).toBe(closest.zoom)
        // A track still zooms a little.
        expect(zoomBy(fit, 1e6, layRoute([east(0, 0, 10)])!).zoom).toBe(4)
    })

    it('pans no further than the route, and not at all when all of it shows', () => {
        expect(panBy(fit, 200, 50, track)).toEqual(fit)
        const near = zoomBy(fit, 4, track)
        expect(panBy(near, 40, -20, track)).toEqual({ zoom: 4, x: -10, y: 5 })
        const edge = panBy(near, -1e6, 0, track)
        expect(edge.x + unitsAcross / 2 / 4).toBeCloseTo(unitsAcross / 2, 6)
    })
})
