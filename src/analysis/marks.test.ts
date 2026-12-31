import { describe, expect, it } from 'vitest'
import type { StreamSample } from '../data'
import { positions } from './align'
import { legible, marksOf } from './marks'
import { layRoute, pointAt } from './routeView'

/** North along a meridian at 4 m/s for 1,000 seconds, with a stop of 100 seconds after 500. */
const walked = (t: number) => 4 * (t <= 500 ? t : Math.max(500, t - 100))
const seconds = Array.from({ length: 1101 }, (_, t) => t)
const points = seconds.map(t => ({ lat: walked(t) / 111_194.9, lng: 10, t }))
const streams: StreamSample[] = seconds.map(t => ({ elapsedSec: t, speedMps: t > 500 && t <= 600 ? 0 : 4 }))
const axis = positions(streams, 'distance')
const track = layRoute([points])!
const km = { kind: 'distance', everyM: 1000 } as const
const still = layRoute([points.map(({ lat, lng }) => ({ lat, lng }))])!

describe('marks along a route', () => {
    it('are where the recording passed each kilometer, whatever pauses there were', () => {
        const marks = marksOf(track, axis, true, km)
        expect(marks.map(({ n }) => n)).toEqual([1, 2, 3, 4])
        expect(marks[0]!.y).toBeCloseTo(pointAt(track, 250)!.y, 5)
        expect(marks[2]!.y).toBeCloseTo(pointAt(track, 850)!.y, 5)
    })

    it('are measured along a line without times, and left out when its start is hidden', () => {
        const marks = marksOf(still, axis, true, km)
        expect(marks.map(({ n }) => n).slice(0, 3)).toEqual([1, 2, 3])
        expect(marks[0]!.y).toBeCloseTo(pointAt(track, 250)!.y, 0)
        expect(marksOf(still, axis, false, km)).toEqual([])
    })

    it('are at the end of each lap but the last, by the clock of the watch', () => {
        const laps = [
            { distanceM: 1200, durationSec: 300, offsetSec: 0 },
            { distanceM: 800, durationSec: 200, offsetSec: 300 },
            { distanceM: 2000, durationSec: 500, offsetSec: 600 },
        ]
        const marks = marksOf(track, axis, true, { kind: 'laps', laps })
        expect(marks.map(({ n }) => n)).toEqual([1, 2])
        expect(marks[0]!.y).toBeCloseTo(pointAt(track, 300)!.y, 5)
        // Without the clock, by the distance of the laps before.
        const plain = laps.map(({ distanceM, durationSec }) => ({ distanceM, durationSec }))
        expect(marksOf(track, axis, true, { kind: 'laps', laps: plain })[0]!.y).toBeCloseTo(marks[0]!.y, 3)
        expect(marksOf(still, axis, false, { kind: 'laps', laps })).toEqual([])
    })

    it('skip what is in a break of the line, and need a recording', () => {
        const broken = layRoute([points.filter(({ t }) => t < 200), points.filter(({ t }) => t > 300)])!
        expect(marksOf(broken, axis, true, km).map(({ n }) => n)).toEqual([2, 3, 4])
        expect(marksOf(track, [], true, km)).toEqual([])
    })

    it('are counted in steps when there is no room for each one', () => {
        const marks = marksOf(track, axis, true, { kind: 'distance', everyM: 100 })
        const numbers = (scale: number) => legible(track, marks, scale, 20, 100).map(({ n }) => n)
        // The whole route is 1,000 units and 4 km, so 100 m are 25 units.
        expect(numbers(1).slice(0, 3)).toEqual([1, 2, 3])
        expect(numbers(0.5).slice(0, 3)).toEqual([2, 4, 6])
        expect(numbers(0.1).slice(0, 2)).toEqual([10, 20])
    })

    it('keep the first number where the route comes back to a place', () => {
        const there = [
            { n: 1, x: 0, y: 0 },
            { n: 2, x: 100, y: 0 },
            { n: 3, x: 5, y: 0 },
        ]
        expect(legible(track, there, 1, 20).map(({ n }) => n)).toEqual([1, 2])
        expect(legible(track, there, 5, 20).map(({ n }) => n)).toEqual([1, 2, 3])
    })
})
