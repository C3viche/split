import { describe, expect, it } from 'vitest'
import { ClimbInputSchema, looksTooHigh, mostClimbM, readClimb } from './climb'

const run = { sport: 'road_run', distanceM: 10_000, elevationGainM: 100 } as const

describe('looksTooHigh', () => {
    it('is true over 38 m a km and not at it', () => {
        expect(looksTooHigh({ ...run, elevationGainM: 380 })).toBe(false)
        expect(looksTooHigh({ ...run, elevationGainM: 380.5 })).toBe(true)
    })
    it('needs at least 3 km', () => {
        expect(looksTooHigh({ ...run, distanceM: 2999, elevationGainM: 900 })).toBe(false)
        expect(looksTooHigh({ ...run, distanceM: 3000, elevationGainM: 115 })).toBe(true)
        expect(looksTooHigh({ ...run, distanceM: 3000, elevationGainM: 114 })).toBe(false)
    })
    it('catches a marathon of 6,627 ft', () => {
        expect(looksTooHigh({ ...run, distanceM: 42_195, elevationGainM: 2020 })).toBe(true)
        expect(looksTooHigh({ ...run, distanceM: 42_195, elevationGainM: 43 })).toBe(false)
    })
    it('judges only road runs outdoors', () => {
        for (const sport of ['trail_run', 'track_run', 'hiking', 'walking', 'cycling'] as const)
            expect(looksTooHigh({ ...run, sport, elevationGainM: 900 })).toBe(false)
        expect(looksTooHigh({ ...run, treadmill: true, elevationGainM: 900 })).toBe(false)
    })
    it('leaves out a run without a distance or a climb', () => {
        expect(looksTooHigh({ sport: 'road_run' })).toBe(false)
        expect(looksTooHigh({ sport: 'road_run', distanceM: 10_000 })).toBe(false)
    })
    it('stops once the climb was typed or confirmed', () => {
        expect(looksTooHigh({ ...run, elevationGainM: 900, climbAdjusted: true })).toBe(false)
        expect(looksTooHigh({ ...run, elevationGainM: 900, climbChecked: true })).toBe(false)
    })
})

describe('readClimb', () => {
    it('reads feet and meters', () => {
        expect(readClimb(' 140 ', 'mi')).toEqual({ meters: 140 * 0.3048 })
        expect(readClimb('1,200', 'km')).toEqual({ meters: 1200 })
        expect(readClimb('12.5', 'km')).toEqual({ meters: 12.5 })
    })
    it('accepts 0', () => {
        expect(readClimb('0', 'mi')).toEqual({ meters: 0 })
    })
    it('refuses negative numbers, text and nothing', () => {
        for (const text of ['-5', 'abc', '', '1e3', '12 ft', '--'])
            expect(readClimb(text, 'mi')).toEqual({ problem: expect.stringContaining('Type the climb') })
    })
    it('allows 30,000 ft and 9,144 m and no more', () => {
        expect(readClimb('30000', 'mi')).toHaveProperty('meters')
        expect(readClimb('30001', 'mi')).toEqual({ problem: expect.stringContaining('30,000 ft') })
        expect(readClimb('9144', 'km')).toHaveProperty('meters')
        expect(readClimb('9145', 'km')).toEqual({ problem: expect.stringContaining('9,144 m') })
    })
})

describe('ClimbInputSchema', () => {
    it('takes a climb, nothing, or a confirmation', () => {
        for (const body of [{ climbM: 0 }, { climbM: mostClimbM }, { climbM: null }, { confirm: true }])
            expect(ClimbInputSchema.safeParse(body).success).toBe(true)
    })
    it('refuses anything else', () => {
        for (const body of [
            { climbM: -1 },
            { climbM: mostClimbM + 1 },
            { climbM: '5' },
            { climbM: Infinity },
            {},
            { confirm: false },
            { climbM: 3, confirm: true },
            { climbM: NaN },
        ])
            expect(ClimbInputSchema.safeParse(body).success).toBe(false)
    })
})
