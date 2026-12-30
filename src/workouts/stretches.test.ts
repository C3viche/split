import { describe, expect, it } from 'vitest'
import type { Position } from '../analysis/route'
import type { Discipline } from '../analysis/sports'
import { pairs } from '../pairs'
import { must } from '../testing'
import type { Stretch } from './stretch'
import { shadeOf, stretchesOf } from './stretches'

type XY = [east: number, north: number]
const metersPerDegree = 111_195
const chicago: Position = { lat: 41.9, lng: -87.64 }
const cosine = (at: Position) => Math.cos((at.lat * Math.PI) / 180)
const onEarth = (path: XY[], at = chicago): Position[] =>
    path.map(([x, y]) => {
        const lng = at.lng + x / metersPerDegree / cosine(at)
        return { lat: at.lat + y / metersPerDegree, lng: ((lng + 540) % 360) - 180 }
    })
const inMeters = (points: Position[], at = chicago): XY[] =>
    points
        .map(({ lat, lng }) => [((lng - at.lng + 540) % 360) - 180, lat - at.lat])
        .map(([x, y]) => [x! * metersPerDegree * cosine(at), y! * metersPerDegree])

const lengthOf = (path: XY[]) => pairs(path).reduce((sum, [a, b]) => sum + Math.hypot(b[0] - a[0], b[1] - a[1]), 0)
const drawn = (stretches: Stretch[], at = chicago) => stretches.reduce((sum, stretch) => sum + lengthOf(inMeters(stretch.points, at)), 0)
/** Meters drawn for each count. */
const byTimes = (stretches: Stretch[]) => {
    const meters: Record<number, number> = {}
    for (const { points, times } of stretches) meters[times] = (meters[times] ?? 0) + lengthOf(inMeters(points))
    return meters
}

/** The same numbers every time. */
function random(seed: number) {
    let state = seed
    return () => (state = (state * 16_807) % 2_147_483_647) / 2_147_483_647
}
/** The path as a watch records it: a position every 5 m, off by up to `off` meters, to a side that changes slowly. */
function recorded(path: XY[], seed: number, off = 6): XY[] {
    const next = random(seed * 7919 + 1)
    for (let i = 0; i < 9; i++) next()
    const waves = [0, 1].map(() => [0, 1, 2].map(() => [120 + next() * 400, next() * 7] as const))
    const out: XY[] = []
    let done = 0
    for (const [a, b] of pairs(path)) {
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]),
            count = Math.ceil(length / 5)
        for (let i = 0; i < count; i++) {
            const far = done + (length * i) / count
            const [east, north] = waves.map(
                set => (set.reduce((sum, [wave, start]) => sum + Math.sin((far / wave) * 6.28 + start), 0) / 3) * off,
            )
            out.push([a[0] + ((b[0] - a[0]) * i) / count + east!, a[1] + ((b[1] - a[1]) * i) / count + north!])
        }
        done += length
    }
    return out
}
let made = 0
const line = (path: XY[], discipline: Discipline = 'run') => ({ id: 'l' + ++made, discipline, segments: [onEarth(path)] })

const bend: XY[] = [
    [0, 0],
    [900, 0],
    [1500, 700],
    [1500, 1700],
]
const back = (path: XY[]) => [...path, ...path.toReversed().slice(1)]

describe('stretches', () => {
    it('draw ten recordings of one path once, and count ten for most of it', () => {
        const lines = Array.from({ length: 10 }, (_, i) => line(recorded(i % 2 ? bend.toReversed() : bend, i)))
        const stretches = stretchesOf(lines),
            length = lengthOf(bend)
        expect(drawn(stretches)).toBeGreaterThan(length * 0.95)
        expect(drawn(stretches)).toBeLessThan(length * 1.05)
        expect(must(byTimes(stretches)[10])).toBeGreaterThan(length * 0.9)
    })
    it('lie in the middle of the recordings', () => {
        const straight: XY[] = [
            [0, 0],
            [2000, 0],
        ]
        const stretches = stretchesOf(Array.from({ length: 40 }, (_, i) => line(recorded(straight, i, 10))))
        const off = stretches.flatMap(stretch => inMeters(stretch.points)).map(([, north]) => Math.abs(north))
        expect(off.reduce((sum, meters) => sum + meters, 0) / off.length).toBeLessThan(1.5)
        expect(Math.max(...off)).toBeLessThan(5)
    })
    it('count a workout there and back once', () => {
        const stretches = stretchesOf([line(recorded(back(bend), 3))])
        expect(stretches.map(stretch => stretch.times)).toEqual([1])
        expect(drawn(stretches)).toBeLessThan(lengthOf(bend) * 1.04)
    })
    it('count laps once', () => {
        const oval = Array.from({ length: 25 * 40 }, (_, i): XY => [Math.cos((i / 40) * 6.2832) * 64, Math.sin((i / 40) * 6.2832) * 64])
        const stretches = stretchesOf([line(oval)])
        expect(new Set(stretches.map(stretch => stretch.times))).toEqual(new Set([1]))
        expect(drawn(stretches)).toBeLessThan(500)
    })
    it('keep two streets 60 m apart as two', () => {
        const street = (north: number): XY[] => [
            [0, north],
            [1000, north],
        ]
        const stretches = stretchesOf([1, 2, 3, 4].map(i => line(recorded(street(i % 2 ? 0 : 60), i))))
        expect(drawn(stretches)).toBeGreaterThan(1950)
        expect(Object.keys(byTimes(stretches))).toEqual(['2'])
    })
    it('leave crossing paths whole', () => {
        const stretches = stretchesOf([
            line([
                [-500, 0],
                [500, 0],
            ]),
            line([
                [0, -400],
                [0, 400],
            ]),
        ])
        expect(stretches.map(({ points, times }) => [Math.round(lengthOf(inMeters(points))), times])).toEqual([
            [1000, 1],
            [800, 1],
        ])
    })
    it('leave no gap where two turned the corner of a crossing and others went straight on', () => {
        const corner = (...path: XY[]) => path
        const stretches = stretchesOf([
            line(corner([-600, 0], [0, 0], [0, 600])),
            line(corner([590, 0], [0, 0], [0, -590])),
            ...[1, 2, 3].flatMap(i => [line(recorded(corner([-500, 0], [500, 0]), i)), line(recorded(corner([0, -500], [0, 500]), i + 9))]),
        ])
        const meeting = stretches.filter(({ points }) => inMeters(points).some(([x, y]) => Math.hypot(x, y) < 20))
        const shared = must(meeting[0]).points.filter(point =>
            meeting.slice(1).some(({ points }) => points.some(other => other.lat === point.lat && other.lng === point.lng)),
        )
        expect(shared.length).toBeGreaterThan(0)
        expect(drawn(stretches)).toBeLessThan(2500)
    })
    it('touch where the count changes, and where a path branches off', () => {
        const trunk: XY[] = [
            [0, 0],
            [2000, 0],
        ]
        const branch: XY[] = [
            [0, 0],
            [1000, 0],
            [1000, 800],
        ]
        const stretches = stretchesOf([...[1, 2, 3].map(i => line(recorded(trunk, i))), line(recorded(branch, 8))])
        const counts = byTimes(stretches)
        expect(must(counts[4]) / 1000).toBeCloseTo(1, 0)
        expect(must(counts[1]) / 800).toBeCloseTo(1, 0)
        const points = stretches.map(stretch => new Set(stretch.points.map(point => point.lat + ' ' + point.lng)))
        // Each has a point that is also in another.
        for (const own of points) expect(points.some(other => other !== own && [...own].some(point => other.has(point)))).toBe(true)
    })
    it('leave a break a break', () => {
        const west: XY[] = [
            [0, 0],
            [500, 0],
        ]
        const east: XY[] = [
            [800, 0],
            [1300, 0],
        ]
        const broken = { id: 'broken', discipline: 'run' as const, segments: [onEarth(west), onEarth(east)] }
        const stretches = stretchesOf([broken])
        expect(stretches).toHaveLength(2)
        for (const stretch of stretches)
            for (const [a, b] of pairs(inMeters(stretch.points))) expect(Math.hypot(b[0] - a[0], b[1] - a[1])).toBeLessThan(30)
        expect(drawn(stretches)).toBeCloseTo(1000, -1)
        for (const gap of [12, 25, 40]) {
            const pause = { ...broken, segments: [onEarth(west), onEarth(east.map(([x, y]) => [x - 300 + gap, y]))] }
            const [first, second] = stretchesOf([pause]).map(({ points }) => inMeters(points).map(([x]) => x))
            const between =
                Math.max(Math.min(...must(first)), Math.min(...must(second))) -
                Math.min(Math.max(...must(first)), Math.max(...must(second)))
            expect(between).toBeCloseTo(gap, 0)
        }
    })
    it.each([
        ['at the date line', { lat: -17, lng: 179.998 }],
        ['far north', { lat: 89, lng: 20 }],
        ['far south', { lat: -77.8, lng: 166.7 }],
    ])('stay where they are %s', (_, at) => {
        const lines = [1, 2, 3].map(i => ({ id: 'd' + i, discipline: 'run' as const, segments: [onEarth(recorded(bend, i), at)] }))
        const stretches = stretchesOf(lines)
        expect(drawn(stretches, at) / lengthOf(bend)).toBeCloseTo(1, 1)
        for (const { lat, lng } of stretches.flatMap(stretch => stretch.points)) {
            expect(Math.abs(lng)).toBeLessThanOrEqual(180)
            expect(Math.abs(lat - at.lat)).toBeLessThan(0.02)
        }
        expect(new Set(stretches.map(stretch => stretch.times))).toContain(3)
    })
    it('are the same in any order of the lines', () => {
        const lines = Array.from({ length: 12 }, (_, i) => line(recorded(i % 3 ? bend.slice(0, 3) : back(bend), i)))
        expect(stretchesOf(lines.toReversed())).toEqual(stretchesOf(lines))
    })
    it('take the discipline that passed most', () => {
        const rides = [1, 2].map(i => line(recorded(bend, i), 'ride'))
        const [stretch] = stretchesOf([...rides, line(recorded(bend, 5))]).toSorted((a, b) => b.points.length - a.points.length)
        expect(stretch).toMatchObject({ discipline: 'ride', times: 3 })
    })
    it('are none without a line, and never fail on a tiny one', () => {
        expect(stretchesOf([])).toEqual([])
        expect(stretchesOf([{ id: 'x', discipline: 'run', segments: [[], [chicago], [chicago, chicago]] }])).toEqual([])
        expect(
            stretchesOf([
                line([
                    [0, 0],
                    [12, 0],
                ]),
            ]),
        ).toHaveLength(1)
    })
    it('take little more than four times as long for four times as many runs', () => {
        const paths = Array.from({ length: 12 }, (_, i): XY[] => {
            const turn = (i / 12) * 6.28
            return [
                [0, 0],
                [Math.cos(turn) * 2700, Math.sin(turn) * 2700],
                [Math.cos(turn + 0.6) * 4300, Math.sin(turn + 0.6) * 4300],
                [Math.cos(turn + 1) * 1700, Math.sin(turn + 1) * 1700],
                [0, 0],
            ]
        })
        const lines = Array.from({ length: 600 }, (_, i) => line(recorded(paths[i % 12]!, i).filter((_, k) => k % 6 === 0)))
        expect(lines.reduce((sum, { segments }) => sum + lengthOf(inMeters(segments[0]!)), 0) / 600).toBeGreaterThan(9500)
        // Side by side and the quickest of each, so that a slow or busy computer does not fail it.
        const few = lines.slice(0, 150),
            quickest = { few: Infinity, all: Infinity }
        const timed = (some: typeof lines) => {
            const start = performance.now()
            stretchesOf(some)
            return performance.now() - start
        }
        for (let i = 0; i < 4; i++) {
            quickest.few = Math.min(quickest.few, timed(few))
            quickest.all = Math.min(quickest.all, timed(lines))
        }
        // Comparing every run with every other would take sixteen times as long.
        expect(quickest.all / quickest.few).toBeLessThan(9)
    }, 30_000)
})

describe('the shade', () => {
    it('is darkest for the most and lightest for once', () => {
        expect([1, 2, 5, 12, 60, 100].map(times => shadeOf(times, 100))).toEqual([0, 0, 1, 2, 3, 3])
        expect([1, 2, 3, 4].map(times => shadeOf(times, 4))).toEqual([0, 1, 2, 2])
        // One run in a town is not much, though nothing there was run more often.
        expect(shadeOf(1, 1)).toBe(0)
        expect(shadeOf(0, 5)).toBe(0)
    })
})
