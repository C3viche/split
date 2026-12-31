import { describe, expect, it } from 'vitest'
import { flatPaceOf, nearText, speedFrom, targetText, timeText } from './words'

describe('what the page says about time and pace', () => {
    it('tells a time to the second, with hours from an hour', () => {
        expect(timeText(38 * 60 + 5)).toBe('38:05')
        expect(timeText(3600 + 42 * 60 + 10)).toBe('1:42:10')
        expect(timeText(3599.6)).toBe('1:00:00')
    })
    it('says a short time roughly', () => {
        expect(nearText(1)).toBe('1 second')
        expect(nearText(40)).toBe('40 seconds')
        expect(nearText(200)).toBe('3 minutes 20 seconds')
        expect(nearText(120)).toBe('2 minutes')
    })
    it('reads a pace for a mile or a kilometer, and refuses what cannot be run', () => {
        expect(speedFrom('9:00', 'mi')).toBeCloseTo(1609.344 / 540)
        expect(speedFrom('5:30', 'km')).toBeCloseTo(1000 / 330)
        expect(flatPaceOf(speedFrom('5:00', 'km')!)).toBeCloseTo(300)
        for (const bad of ['', 'fast', '9', '9:75', '2:00', '40:00', '-5:00', '9:00 per mile']) expect(speedFrom(bad, 'mi')).toBeUndefined()
        expect(speedFrom(' 9 : 05 ', 'mi')).toBeDefined()
    })
    it('says where a target lies while some answers are not sure', () => {
        // Best case 1:00:00, worst 1:10:00
        expect(targetText(3600, 4200, 3700)).toBe('It lies between the best and worst case, near the best.')
        expect(targetText(3600, 4200, 3900)).toBe('It lies between the best and worst case, about halfway.')
        expect(targetText(3600, 4200, 4100)).toBe('It lies between the best and worst case, near the worst.')
        expect(targetText(3600, 4200, 3000)).toBe('It is 10 minutes faster than the best case.')
        expect(targetText(3600, 4200, 4800)).toBe('It is 10 minutes slower than the worst case.')
    })
    it('compares a target with one time when every answer is given', () => {
        expect(targetText(3600, 3600, 3610)).toBe('This comes to about the same.')
        expect(targetText(3600, 3600, 3900)).toBe('This is 5 minutes faster than that.')
        expect(targetText(3600, 3600, 3300)).toBe('This is 5 minutes slower than that.')
    })
})
