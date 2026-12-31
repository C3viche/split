import { describe, expect, it } from 'vitest'
import type { Stretch } from './stretch'
import { laneM, together } from './together'

const middle = { lat: 41.9, lng: -87.63 }
const meters = 111_320 * Math.cos((41.9 * Math.PI) / 180)
/** A street 1 km long from west to east, drawn from `from` to `to` in meters. */
const street = (who: number, lat: number, from = 0, to = 1000, back = false): Stretch => {
    const xs = Array.from({ length: 51 }, (_, i) => from + ((to - from) * i) / 50)
    return {
        who,
        times: 3,
        discipline: 'run',
        points: (back ? xs.toReversed() : xs).map(x => ({ lat, lng: middle.lng + x / meters })),
    }
}
const north = (point: { lat: number }) => (point.lat - 41.9) * 111_320

describe('paths side by side', () => {
    it('leave a path of one person where it is, and count nothing in common', () => {
        const alone = together([[street(0, 41.9)], [street(1, 41.95)]], middle)
        expect(alone.commonM).toBe(0)
        for (const stretch of alone.stretches)
            for (const point of stretch.points) expect(Math.abs(north(point) - (stretch.who ? 5566 : 0))).toBeLessThan(1)
    })
    it('put two people on one street a lane apart, on opposite sides, and count it once', () => {
        const both = together([[street(0, 41.9)], [street(1, 41.9)]], middle)
        const mean = (who: number) => {
            const points = both.stretches.find(stretch => stretch.who === who)!.points
            return points.map(north).reduce((sum, value) => sum + value, 0) / points.length
        }
        const [offA, offB] = [mean(0), mean(1)]
        expect(Math.abs(offA - offB)).toBeCloseTo(laneM, 0)
        expect(Math.sign(offA)).not.toBe(Math.sign(offB))
        expect(both.commonM).toBeGreaterThan(900)
        expect(both.commonM).toBeLessThan(1100)
    })
    it('keep each on the same side whichever way they went', () => {
        const side = (back: boolean) => {
            const out = together([[street(0, 41.9, 0, 1000, back)], [street(1, 41.9, 0, 1000, !back)]], middle)
            return [0, 1].map(who => Math.sign(north(out.stretches.find(stretch => stretch.who === who)!.points[10]!)))
        }
        expect(side(false)).toEqual(side(true))
    })
    it('give three people three lanes', () => {
        const three = together([[street(0, 41.9)], [street(1, 41.9)], [street(2, 41.9)]], middle)
        const at = three.stretches.map(stretch => north(stretch.points[25]!)).sort((a, b) => a - b)
        expect(at[1]! - at[0]!).toBeCloseTo(laneM, 0)
        expect(at[2]! - at[1]!).toBeCloseTo(laneM, 0)
    })
    it('leave only what is shared, when asked', () => {
        const some = together([[street(0, 41.9, 0, 1000)], [street(1, 41.9, 500, 1500)]], middle, true)
        const xs = some.stretches.flatMap(stretch => stretch.points.map(point => (point.lng - middle.lng) * meters))
        expect(Math.min(...xs)).toBeGreaterThan(400)
        expect(Math.max(...xs)).toBeLessThan(1101)
        expect(some.commonM).toBeGreaterThan(400)
    })
})
