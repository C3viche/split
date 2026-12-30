import { describe, expect, it } from 'vitest'
import { dayAfter, monthAfter } from './play'

describe('a year that plays', () => {
    it('goes on by days, and stops at the last one', () => {
        expect(dayAfter('2026-01-01', 0, '2026-12-30')).toBe('2026-01-01')
        expect(dayAfter('2026-01-01', 380, '2026-12-30')).toBe('2026-01-11')
        expect(dayAfter('2024-02-28', 76, '2024-12-31')).toBe('2024-03-01')
        expect(dayAfter('2026-12-29', 60_000, '2026-12-30')).toBe('2026-12-30')
    })
    it('goes by whole months where nothing is to move', () => {
        const last = '2024-12-15',
            shown: string[] = []
        for (let day: string | null = null; day !== last; shown.push(day)) day = monthAfter(day, 2024, last)
        expect(shown).toHaveLength(12)
        expect(shown.slice(0, 3)).toEqual(['2024-01-31', '2024-02-29', '2024-03-31'])
        expect(shown.slice(-2)).toEqual(['2024-11-30', '2024-12-15'])
        // It goes on from a day in the middle, where it was stopped.
        expect(monthAfter('2024-05-13', 2024, last)).toBe('2024-05-31')
    })
})
