import { describe, expect, it } from 'vitest'
import { around, bendR, inner, isBend, laneM, nearest, outer, spot, straightM, turned, wrap } from './oval'

describe('the track', () => {
    it('is 400 m round where lane 1 is measured, and 8 lanes wide', () => {
        expect(2 * straightM + 2 * Math.PI * bendR).toBeCloseTo(400, 1)
        expect(outer - inner).toBeCloseTo(8 * laneM)
    })
    it('has no gaps, and every meter along it is one', () => {
        for (let at = 0; at < 400; at += 1) {
            const a = spot(at),
                b = spot(at + 1)
            expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeCloseTo(1, 1)
        }
    })
    it('finds the place that is nearest to a point', () => {
        for (let at = 0.5; at < 400; at += 7.3)
            for (const out of [0, 4, 8]) {
                const { x, z } = spot(at, out),
                    found = nearest(x, z)
                expect(Math.abs(around(found.at, at))).toBeLessThan(0.1)
                expect(found.out).toBeCloseTo(out)
            }
    })
    it('goes the short way round, and turns once in a lap', () => {
        expect(around(390, 10)).toBe(20)
        expect(around(10, 390)).toBe(-20)
        expect(wrap(-1)).toBe(399)
        expect(turned(800) - turned(400)).toBeCloseTo(2 * Math.PI)
        expect([50, 150, 250, 350].map(isBend)).toEqual([true, false, true, false])
    })
})
