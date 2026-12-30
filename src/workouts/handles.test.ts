import { describe, expect, it } from 'vitest'
import { moved, quickPicks, readEnd, shareOf, valueAt } from './handles'

const bars = [
    { from: 0, to: 2 },
    { from: 2, to: 4 },
    { from: 4, to: 10 },
]
describe('a handle', () => {
    it('stands where its value is, on bars that are equally wide', () => {
        for (const value of [0, 1, 3, 7]) expect(valueAt(bars, shareOf(bars, value))).toBeCloseTo(value)
        expect(shareOf(bars, 4)).toBeCloseTo(2 / 3)
        expect(shareOf(bars, 99)).toBe(1)
        expect(valueAt(bars, 2)).toBe(10)
    })
    const at = { bars, step: 0.5, measure: 'distance' as const }
    it('moves by whole steps, is open at the outer end and never passes the other', () => {
        expect(moved(undefined, 'least', 3.2, at)).toEqual({ least: 3, most: null })
        expect(moved({ least: 3, most: null }, 'least', -5, at)).toBeNull()
        expect(moved({ least: 3, most: 5 }, 'least', 9, at)).toEqual({ least: 4.5, most: 5 })
        expect(moved({ least: 3, most: 5 }, 'most', 1, at)).toEqual({ least: 3, most: 3.5 })
        expect(moved({ least: 3, most: 5 }, 'most', 10, at)).toEqual({ least: 3, most: null })
    })
    it('may run past midnight', () => {
        const hours = { bars: [{ from: 0, to: 24 }], step: 0.5, measure: 'hour' as const }
        expect(moved({ least: 20, most: null }, 'most', 5, hours)).toEqual({ least: 20, most: 5 })
    })
})

describe('what is typed', () => {
    it('is read as the sentence writes it', () => {
        expect(readEnd('8:15', 'pace', 'run')).toBe(495)
        expect(readEnd('18,5', 'pace', 'ride')).toBe(18.5)
        expect(readEnd('90', 'time', null)).toBe(5400)
        expect(readEnd('1:30', 'time', null)).toBe(5400)
        expect(readEnd('45:30', 'time', null)).toBe(2730)
        expect(readEnd(' 10.5 ', 'distance', 'run')).toBe(10.5)
        expect(readEnd('1,200', 'climb', null)).toBe(1200)
        expect(readEnd('6:30', 'hour', null)).toBe(6.5)
        expect(readEnd('5 pm', 'hour', null)).toBe(17)
        expect(readEnd('12am', 'hour', null)).toBe(0)
    })
    it('is nothing when it cannot be meant', () => {
        for (const [text, measure] of [
            ['fast', 'pace'],
            ['8:75', 'pace'],
            ['', 'distance'],
            ['-3', 'distance'],
            ['13 pm', 'hour'],
            ['25', 'hour'],
            ['1:75', 'time'],
        ] as const)
            expect(readEnd(text, measure, 'run')).toBeNull()
    })
})

it('offers only the races that somebody has run near to', () => {
    const upTo = (to: number) => quickPicks([{ from: 2, to }], 'mi').map(({ name }) => name)
    expect(upTo(8)).toEqual(['5K', '10K'])
    expect(upTo(27)).toEqual(['5K', '10K', 'Half', 'Marathon'])
})
