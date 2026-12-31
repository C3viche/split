import { describe, expect, it } from 'vitest'
import { packLine, unpackLine } from '../src/workouts/line'
import { heatOf } from './heat'

/** A street along a line of latitude, 1.2 km, with a little GPS drift that differs for each workout. */
const street = (lat: number, drift = 0, from = 0, to = 480) =>
    Array.from({ length: to - from + 1 }, (_, i) => ({ lat: lat + drift * 1e-5, lng: (from + i) / 40_000 }))
const line = (points: { lat: number; lng: number }[]) => packLine([points])!
const pieces = (levels: string[]) => levels.map(text => (text ? unpackLine(text).length : 0))

describe('a heatmap', () => {
    it('tells only how often a street was done, in four classes', () => {
        const times = (n: number) => heatOf(Array.from({ length: n }, (_, i) => line(street(10, (i % 3) - 1))))
        const where = (n: number) => pieces(times(n).levels).findIndex(count => count > 0)
        expect([1, 2, 3, 4, 9, 10, 40].map(where)).toEqual([0, 1, 1, 2, 2, 3, 3])
        expect(pieces(times(40).levels)).toEqual([0, 0, 0, 1])
    })
    it('is the same whatever order the workouts came in, and whichever way they went', () => {
        const raw = [street(10), street(10, 1, 0, 240), street(11, 0, 100, 400), street(10, -1, 240, 480)]
        const a = raw.map(line),
            reversed = raw.map(points => line(points.toReversed()))
        const heat = heatOf(a)
        expect(heatOf(a.toReversed())).toEqual(heat)
        expect(heatOf([a[2]!, a[0]!, a[3]!, a[1]!])).toEqual(heat)
        // Done the other way, the same pieces, to within a few meters.
        const way = heatOf(reversed)
        expect(pieces(way.levels)).toEqual(pieces(heat.levels))
        const ends = (h: typeof heat) => h.levels.flatMap(text => (text ? unpackLine(text).flatMap(part => [part[0]!, part.at(-1)!]) : []))
        const [there, back] = [ends(heat), ends(way)]
        expect(back).toHaveLength(there.length)
        for (const [i, point] of there.entries()) expect(Math.abs(back[i]!.lng - point.lng) * 85_000).toBeLessThan(5)
    })
    it('runs from one end to the same end, so the way somebody went cannot be told', () => {
        const [there, back] = [line(street(10)), packLine([street(10).toReversed()])!]
        for (const text of [there, back]) {
            const [part] = unpackLine(heatOf([text]).levels[0])
            expect(part![0]!.lng).toBeLessThan(part!.at(-1)!.lng)
        }
    })
    it('is nothing for no workouts, and has no digit in it', () => {
        expect(heatOf([]).levels).toEqual(['', '', '', ''])
        expect(JSON.stringify(heatOf([line(street(10))]))).toMatch(/^\{"levels":\["[?-~ ]+","","",""\]\}$/)
    })
})
