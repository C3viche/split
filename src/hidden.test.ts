import { describe, expect, it } from 'vitest'
import { hiddenInput, hiddenShown } from './hidden'

describe('the hidden distance', () => {
    it('is shown and read in the member’s unit, and stored in whole meters', () => {
        expect(hiddenShown(402, 'mi')).toBe(0.25)
        expect(hiddenShown(1500, 'km')).toBe(1.5)
        expect(hiddenInput('0.25', 'mi')).toBe(402)
        expect(hiddenInput('1.5', 'km')).toBe(1500)
    })
    it('refuses what is not a number', () => {
        for (const typed of ['', ' ', 'abc', null]) expect(hiddenInput(typed, 'km')).toBeNaN()
    })
})
