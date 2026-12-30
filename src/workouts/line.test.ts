import { expect, it } from 'vitest'
import type { Position } from '../analysis/route'
import { pairs } from '../pairs'
import { must } from '../testing'
import { packLine, unpackLine } from './line'

const metersPerDegree = 111_320
const wrap = (degrees: number) => degrees - 360 * Math.round(degrees / 360)
/** East and north of `from`, in meters. */
const away = (from: Position, to: Position) => ({
    x: wrap(to.lng - from.lng) * metersPerDegree * Math.cos((from.lat * Math.PI) / 180),
    y: (to.lat - from.lat) * metersPerDegree,
})
const apart = (a: Position, b: Position) => Math.hypot(away(a, b).x, away(a, b).y)
function fromLine(at: Position, line: Position[]) {
    return Math.min(
        ...pairs(line).map(([a, b]) => {
            const from = away(at, a),
                to = away(at, b),
                step = { x: to.x - from.x, y: to.y - from.y }
            const share = Math.max(0, Math.min(1, -(from.x * step.x + from.y * step.y) / (step.x ** 2 + step.y ** 2 || 1)))
            return Math.hypot(from.x + share * step.x, from.y + share * step.y)
        }),
    )
}
/** A winding path with a point about every 3 m, never the same twice. */
function winding(count: number, { lat, lng }: Position, scatterM = 0): Position[] {
    let heading = 0,
        x = 0,
        y = 0,
        seed = 7
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5
    return Array.from({ length: count }, () => {
        heading += random() * 0.3
        x += 3 * Math.cos(heading)
        y += 3 * Math.sin(heading)
        return {
            lat: lat + (y + random() * scatterM) / metersPerDegree,
            lng: wrap(lng + (x + random() * scatterM) / metersPerDegree / Math.cos((lat * Math.PI) / 180)),
        }
    })
}
const pack = (segments: Position[][]) => must(packLine(segments) ?? undefined, 'line')
const chicago = { lat: 41.9, lng: -87.63 }

it.each([
    ['Chicago', chicago],
    ['Sydney', { lat: -33.86, lng: 151.21 }],
    ['the date line', { lat: -16.8, lng: 179.9995 }],
    ['the other side of it', { lat: 52, lng: -179.9995 }],
    ['far south', { lat: -84.9, lng: 0.0001 }],
])('keeps the path around %s', (_name, start) => {
    const path = winding(3000, start, 3)
    const [line, ...more] = unpackLine(pack([path]))
    expect(more).toEqual([])
    const kept = must(line)
    expect(kept.length).toBeLessThan(path.length / 5)
    // Every kept point is a recorded one, and the first and last are among them.
    for (const point of kept) expect(Math.min(...path.map(x => apart(x, point)))).toBeLessThan(1.2)
    expect(apart(must(kept[0]), must(path[0]))).toBeLessThan(1.2)
    expect(apart(must(kept.at(-1)), must(path.at(-1)))).toBeLessThan(1.2)
    for (const point of path) expect(fromLine(point, kept)).toBeLessThan(6)
    for (const { lng } of kept) expect(Math.abs(lng)).toBeLessThanOrEqual(180)
})

it('writes the published polyline format', () => {
    // The example in the format's own documentation.
    expect(unpackLine('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual([
        [
            { lat: 38.5, lng: -120.2 },
            { lat: 40.7, lng: -120.95 },
            { lat: 43.252, lng: -126.453 },
        ],
    ])
    expect(
        pack([
            [
                { lat: 38.5, lng: -120.2 },
                { lat: 38.501, lng: -120.2 },
            ],
        ]),
    ).toBe('_p~iF~ps|UgE?')
})

it('keeps the turning point of a path there and back', () => {
    const out = Array.from({ length: 101 }, (_, i) => ({ lat: 41.9 + i * 0.0001, lng: -87.63 }))
    expect(unpackLine(pack([[...out, ...out.toReversed()]]))).toEqual([
        [out[0], out[100], out[0]].map(x => ({ ...x, lat: expect.closeTo(must(x).lat, 5) as number })),
    ])
})

it('never joins segments, nor what lies on either side of a lost signal', () => {
    const north = (from: number) => Array.from({ length: 20 }, (_, i) => ({ lat: from + i * 0.0001, lng: -87.63 }))
    const parts = [north(41.9), north(41.903), [...north(41.92), ...north(41.93)]]
    const lines = unpackLine(pack(parts))
    expect(lines.map(line => line.length)).toEqual([2, 2, 2, 2])
    expect(lines.map(line => must(line[0]).lat)).toEqual([41.9, 41.903, 41.92, 41.93].map(lat => expect.closeTo(lat, 5) as number))
})

it('has no line for anything without two points', () => {
    for (const segments of [[], [[]], [[chicago]], [[chicago], [chicago]]]) expect(packLine(segments)).toBeNull()
    expect(unpackLine('')).toEqual([])
    // One that has none beside one that has.
    expect(unpackLine(pack([[chicago], winding(50, chicago)]))).toHaveLength(1)
})

it.each([
    ['a long day', (count: number) => winding(count, chicago, 4)],
    // Every point is a corner, which is the most work there can be.
    ['a zigzag', (count: number) => Array.from({ length: count }, (_, i) => ({ lat: 41.9 + i * 1e-6, lng: -87.63 + (i % 2) * 0.001 }))],
    [
        'laps of a track',
        (count: number) =>
            Array.from({ length: count }, (_, i) => ({ lat: 41.9 + 0.0005 * Math.sin(i / 20), lng: -87.63 + 0.0007 * Math.cos(i / 20) })),
    ],
    ['standing still', (count: number) => Array.from({ length: count }, () => chicago)],
])('packs 60 000 points of %s', (_name, path) => {
    const points = path(60_000)
    const began = performance.now()
    const text = pack([points])
    // Far more than it takes, and far less than comparing every point with every other.
    expect(performance.now() - began).toBeLessThan(1500)
    const [line, ...more] = unpackLine(text)
    expect(more).toEqual([])
    expect(must(line).length).toBeGreaterThan(1)
})
