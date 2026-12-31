import { describe, expect, it } from 'vitest'
import { alongLine, decodeLine, encodeLine, lengthOf, marksAlong, metersBetween, mileM, nearestOnLine, simplify } from './geo'

const north = (km: number) => ({ lat: 40 + km / 111.195, lng: -100 })

describe('distances', () => {
    it('measure meters over the ground', () => {
        expect(metersBetween({ lat: 0, lng: 0 }, { lat: 0, lng: 1 })).toBeCloseTo(111_195, -2)
        expect(lengthOf([north(0), north(1), north(3)])).toBeCloseTo(3000, -1)
    })
    it('mark every mile along a line', () => {
        const marks = marksAlong([north(0), north(5)], mileM)
        expect(marks.map(m => m.n)).toEqual([1, 2, 3])
        expect(metersBetween(north(0), marks[2]!)).toBeCloseTo(3 * mileM, -1)
        expect(marks[0]!.heading).toBeCloseTo(0, 0)
        expect(alongLine([north(0), north(1)], 5000)).toBeUndefined()
    })
    it('find the nearest point on a line', () => {
        const found = nearestOnLine([north(0), north(2)], { lat: north(1).lat, lng: -100 + 0.001 })
        expect(found?.meters).toBeCloseTo(85, -1)
        expect(found?.index).toBe(0)
    })
})

describe('lines', () => {
    it('keep their shape through the text form, to about a meter', () => {
        const line = [north(0), north(0.5), { lat: 40.0123, lng: -99.9 }]
        const back = decodeLine(encodeLine(line))!
        expect(back).toHaveLength(3)
        back.forEach((p, i) => expect(metersBetween(p, line[i]!)).toBeLessThan(1.5))
    })
    it('are not read from text that is not one', () => {
        expect(decodeLine('hello world!')).toBeUndefined()
        expect(decodeLine('_')).toBeUndefined()
        expect(decodeLine('')).toEqual([])
    })
    it('lose the points that add nothing', () => {
        expect(simplify([north(0), north(1), north(2)], 1)).toHaveLength(2)
        expect(simplify([north(0), { lat: 40.01, lng: -99.99 }, north(2)], 1)).toHaveLength(3)
    })
})
