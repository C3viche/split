import { describe, expect, it } from 'vitest'
import { spansAlong, bigSpans, type Crossing } from './bridges'
import { groundClimb, risesOf, sampleRoute, stepM } from './groundClimb'
import { heightPx, heightTileOf, metersPerPixel, worldPixel, type HeightLookup } from './heights'

/** A world whose height is a function of the pixel, in meters above the sea, with its own tiles made on the way. */
function world(heightAtPixel: (x: number, y: number) => number): HeightLookup {
    const tiles = new Map<string, Float32Array>()
    return (z, tx, ty) => {
        const key = `${z} ${tx} ${ty}`
        let tile = tiles.get(key)
        if (!tile) {
            tile = new Float32Array(heightPx * heightPx)
            for (let row = 0; row < heightPx; row++)
                for (let column = 0; column < heightPx; column++)
                    tile[row * heightPx + column] = heightAtPixel(tx * heightPx + column, ty * heightPx + row)
            tiles.set(key, tile)
        }
        return tile
    }
}
const start = { lat: 41.9, lng: -87.7 }
/** A straight route north from the start, as points 100 m apart. */
const north = (km: number, lng = start.lng) =>
    Array.from({ length: km * 10 + 1 }, (_, i) => ({ lat: start.lat + (i * 100) / 111_320, lng }))
const { y: startY } = worldPixel(start.lat, start.lng, 11)
/** Pixels are about 30 m: a slope of 5 % rises 1.5 m a pixel. */
const slope = (perPixel: number) => world((_, y) => 100 + (startY - y) * perPixel)

describe('risesOf', () => {
    it('counts each climb once, and not the noise between', () => {
        expect(risesOf([0, 10, 0, 10, 0], 5)).toBe(20)
        expect(risesOf([0, 2, 0, 2, 0, 2, 0], 5)).toBe(0)
        expect(risesOf([0, 20, 18, 20, 17, 30], 5)).toBe(30)
    })
    it('does not add up the wobble of a long flat run', () => {
        const flat = Array.from({ length: 1400 }, (_, i) => 10 + (i % 2 ? 2.4 : -2.4))
        expect(risesOf(flat, 5)).toBe(0)
    })
    it('counts a first climb and a last one', () => {
        expect(risesOf([0, 8], 5)).toBe(8)
        expect(risesOf([8, 0, 3], 5)).toBe(0)
        expect(risesOf([], 5)).toBe(0)
    })
})

describe('sampleRoute', () => {
    it('steps evenly along the route and gives its length', () => {
        const { samples, lengthM } = sampleRoute([north(1)])
        expect(lengthM).toBeCloseTo(1000, -1)
        expect(samples.length).toBe(Math.floor(lengthM / stepM) + 1)
        expect(samples[1]!.at).toBe(stepM)
    })
    it('crosses a gap of the recording without samples in it, and counts its length', () => {
        const a = north(1),
            b = north(1).map(p => ({ ...p, lat: p.lat + 2000 / 111_320 }))
        const { samples, lengthM } = sampleRoute([a, b])
        expect(lengthM).toBeCloseTo(3000, -1)
        expect(samples.some(s => s.at > 1000 && s.at < 2000 - 1)).toBe(false)
        expect(samples.at(-1)!.at).toBeGreaterThan(2900)
    })
})

describe('groundClimb', () => {
    it('is flat on flat ground', () => {
        const ground = groundClimb(
            [north(5)],
            world(() => 120),
        )
        expect(ground).toMatchObject({ climbM: 0, missingM: 0, spreadM: 0 })
        expect(ground.lengthM).toBeCloseTo(5000, -1)
    })
    it('follows a slope up', () => {
        // 4 km at a slope of 0.9 m a pixel, about 3 %.
        const { climbM } = groundClimb([north(4)], slope(0.9))
        expect(climbM).toBeGreaterThan(100)
        expect(climbM).toBeLessThan(140)
    })
    it('counts nothing for noise below the threshold', () => {
        const rough = world((x, y) => 100 + (((x * 7 + y * 13) % 5) - 2))
        expect(groundClimb([north(10)], rough).climbM).toBe(0)
    })
    it('counts places without a height as missing and leaves them out', () => {
        const half: HeightLookup = (z, x, y) => (heightTileOf(start.lat + 0.02, start.lng, z).y === y ? undefined : slope(0)(z, x, y))
        const ground = groundClimb([north(5)], half)
        expect(ground.missingM).toBeGreaterThan(0)
        expect(ground.missingM).toBeLessThan(ground.lengthM)
    })
    it('is unsure beside a steep bank that a small error would change', () => {
        // A step of 40 m in the ground that the route runs along: 20 m to the side is up on it, or down.
        const { x } = worldPixel(start.lat, start.lng, 11)
        const bank = world((px, y) => (px < x ? 100 : 140) + (startY - y) * 0.2 * (px < x ? 1 : 0))
        const sure = groundClimb([north(5)], slope(0.2)).spreadM
        expect(groundClimb([north(5)], bank).spreadM).toBeGreaterThan(sure + 10)
    })
    it('crosses a span in a straight line', () => {
        // A valley of 60 m deep that a bridge of 500 m goes over: 1 km up to 100 m, down to 40, up again.
        const valley = world((_, y) => {
            const along = (startY - y) * metersPerPixel(start.lat, 11)
            return along < 1000 ? 100 : along < 1500 ? 40 : 100
        })
        const ways: Crossing[] = [{ tunnel: false, line: north(5).slice(10, 16) }]
        const route = [north(3)]
        const { samples } = sampleRoute(route)
        const { bridges } = spansAlong(samples, ways, stepM)
        expect(groundClimb(route, valley).climbM).toBeGreaterThan(50)
        expect(groundClimb(route, valley, bridges).climbM).toBeLessThan(10)
    })
})

describe('spansAlong', () => {
    const { samples } = sampleRoute([north(5)])
    const bridge = (from: number, to: number, tunnel = false, lng = start.lng): Crossing => ({
        tunnel,
        line: north(5, lng).slice(from, to),
    })
    it('finds the stretch of a bridge that the route runs along, with a step to either side', () => {
        const { bridges, tunnels } = spansAlong(samples, [bridge(20, 26)], stepM)
        expect(tunnels).toEqual([])
        expect(bridges).toHaveLength(1)
        expect(bridges[0]!.fromM).toBeGreaterThan(1900 - 2 * stepM)
        expect(bridges[0]!.toM).toBeLessThan(2500 + 2 * stepM)
        expect(bridges[0]!.toM - bridges[0]!.fromM).toBeGreaterThan(500)
    })
    it('joins the pieces of one bridge into a span, and keeps two bridges apart', () => {
        const pieces = [bridge(20, 23), bridge(23, 26)]
        expect(spansAlong(samples, pieces, stepM).bridges).toHaveLength(1)
        expect(spansAlong(samples, [bridge(10, 13), bridge(30, 33)], stepM).bridges).toHaveLength(2)
    })
    it('keeps tunnels apart from bridges', () => {
        const found = spansAlong(samples, [bridge(20, 26, true)], stepM)
        expect(found.bridges).toEqual([])
        expect(found.tunnels).toHaveLength(1)
    })
    it('ignores a bridge that the route only crosses, and one that lies to the side', () => {
        const across: Crossing = {
            tunnel: false,
            line: [
                { lat: start.lat + 0.01, lng: start.lng - 0.002 },
                { lat: start.lat + 0.01, lng: start.lng + 0.002 },
            ],
        }
        expect(spansAlong(samples, [across], stepM).bridges).toEqual([])
        expect(spansAlong(samples, [bridge(20, 26, false, start.lng + 0.001)], stepM).bridges).toEqual([])
    })
    it('counts a bridge as big only from 1 km with its approaches', () => {
        expect(bigSpans(spansAlong(samples, [bridge(20, 26)], stepM).bridges)).toEqual([])
        expect(bigSpans(spansAlong(samples, [bridge(10, 26)], stepM).bridges)).toHaveLength(1)
    })
})
