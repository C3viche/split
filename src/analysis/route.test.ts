import { describe, expect, it } from 'vitest'
import { routeCells, sameRoute } from './route'
import { must } from '../testing'

// The south edge of a row of grid cells near 40° north, so streets can be laid right along it.
const south = (Math.ceil((40 * 111_320) / 150) * 150) / 111_320
type Corner = [eastM: number, northM: number]
const point = ([east, north]: Corner) => ({
    lat: south + north / 111_320,
    lng: -105 + east / (111_320 * Math.cos((south * Math.PI) / 180)),
})

/** Points every `every` meters along straight legs between the corners, `driftM` north of them. */
function path(corners: Corner[], { every = 5, driftM = 0 } = {}) {
    return corners.slice(1).flatMap(([east, north], i) => {
        const [fromEast, fromNorth] = must(corners[i])
        const steps = Math.ceil(Math.hypot(east - fromEast, north - fromNorth) / every)
        return Array.from({ length: steps + 1 }, (_, step) =>
            point([fromEast + ((east - fromEast) * step) / steps, fromNorth + ((north - fromNorth) * step) / steps + driftM]),
        )
    })
}
const loop: Corner[] = [
    [0, 40],
    [1000, 40],
    [1000, 1040],
    [0, 1040],
    [0, 40],
]
const cells = (...segments: ReturnType<typeof path>[]) => routeCells(segments)!
const moved = (east: number, north: number) => loop.map(([e, n]): Corner => [e + east, n + north])

describe('route fingerprint', () => {
    it('matches the same loop run again, in either direction', () => {
        const first = cells(path(loop))
        expect(sameRoute(first, cells(path(loop, { every: 7, driftM: 9 })))).toBe(true)
        expect(sameRoute(first, cells(path([...loop].reverse())))).toBe(true)
    })

    it('matches a street along a grid line, whichever side the GPS drifts to', () => {
        const street: Corner[] = [
            [0, 0],
            [2000, 0],
        ]
        expect(sameRoute(cells(path(street, { driftM: 8 })), cells(path(street, { driftM: -8 })))).toBe(true)
    })

    it('tells a street a few blocks away, or a route half shared, apart', () => {
        const first = cells(path(loop))
        expect(sameRoute(first, cells(path(moved(0, 450))))).toBe(false)
        expect(sameRoute(first, cells(path(moved(500, 0))))).toBe(false)
    })

    it('does not depend on how often the position was recorded', () => {
        expect(cells(path(loop, { every: 200 })).sort()).toEqual(cells(path(loop, { every: 2 })).sort())
    })

    it('fills nothing across a break between segments, or a jump from a lost signal', () => {
        const a = path([
                [0, 40],
                [900, 40],
            ]),
            b = path([
                [4000, 40],
                [4900, 40],
            ])
        const apart = cells(a, b).length
        expect(apart).toBe(cells(a).length + cells(b).length)
        expect(cells([...a, ...b]).length).toBe(apart)
    })

    it('has no fingerprint for no route or one too short to tell apart', () => {
        expect(routeCells([])).toBeUndefined()
        expect(
            routeCells([
                path([
                    [0, 40],
                    [300, 40],
                ]),
            ]),
        ).toBeUndefined()
    })
})
