import { describe, expect, it } from 'vitest'
import { judgeClimb, type Evidence } from './climbCheck'

const marathon: Evidence = {
    sport: 'road_run',
    recordedM: 39,
    distanceM: 42_195,
    ground: { climbM: 48, lengthM: 42_000, missingM: 0, spreadM: 11 },
    bigBridges: 0,
}
const judge = (changes: Partial<Omit<Evidence, 'ground'>> & { ground?: Partial<Evidence['ground']> }) =>
    judgeClimb({ ...marathon, ...changes, ground: { ...marathon.ground, ...changes.ground } })

describe('judgeClimb', () => {
    it('corrects the impossible climb of a flat marathon to the ground', () => {
        expect(judge({ recordedM: 2020 })).toEqual({ verdict: 'fix', climbM: 48, why: 'high' })
    })
    it('believes a watch that is near the ground, or a little above it', () => {
        for (const recordedM of [0, 39, 48, 90, 140, 190]) expect(judge({ recordedM }).verdict).toBe('fine')
    })
    it('believes an honest hilly run', () => {
        const hilly = { ground: { climbM: 1934, lengthM: 40_200, spreadM: 88 } }
        for (const recordedM of [1500, 2005, 2600]) expect(judge({ ...hilly, recordedM }).verdict).toBe('fine')
    })
    it('believes a flat course that the grid reads too low', () => {
        // The SoCal course: 145 m recorded against 52 m of ground.
        expect(judge({ recordedM: 145, distanceM: 10_000, ground: { climbM: 52, lengthM: 9600, spreadM: 7 } }).verdict).toBe('fine')
    })
    it('only suggests between the two edges', () => {
        expect(judge({ recordedM: 190 }).verdict).toBe('fine')
        expect(judge({ recordedM: 260 })).toMatchObject({ verdict: 'suggest', why: 'high' })
        expect(judge({ recordedM: 320 })).toMatchObject({ verdict: 'suggest' })
        expect(judge({ recordedM: 330 })).toMatchObject({ verdict: 'fix' })
    })
    it('does not fix where the ground is unsure, or a big bridge may hide a climb', () => {
        expect(judge({ recordedM: 2020, ground: { spreadM: 40 } }).verdict).toBe('suggest')
        expect(judge({ recordedM: 2020, bigBridges: 1 }).verdict).toBe('suggest')
    })
    it('is careful with a route that is cut short, and says nothing about one that is mostly missing', () => {
        expect(judge({ recordedM: 2020, ground: { lengthM: 39_800 } }).verdict).toBe('suggest')
        expect(judge({ recordedM: 2020, ground: { lengthM: 30_000 } }).verdict).toBe('unknown')
        expect(judge({ recordedM: 2020, ground: { lengthM: 60_000 } }).verdict).toBe('unknown')
        expect(judge({ recordedM: 2020, ground: { missingM: 3000 } }).verdict).toBe('unknown')
    })
    it('never fixes a climb that is too low, it only suggests', () => {
        const hills = { ground: { climbM: 723, lengthM: 42_000, spreadM: 20 } }
        expect(judge({ ...hills, recordedM: 447 }).verdict).toBe('fine')
        expect(judge({ ...hills, recordedM: 100 })).toEqual({ verdict: 'suggest', climbM: 723, why: 'low' })
        expect(judge({ recordedM: 0, ground: { climbM: 100 } }).verdict).toBe('fine')
    })
    it('leaves out what it cannot judge', () => {
        expect(judge({ sport: 'swimming', recordedM: 2020 }).verdict).toBe('unknown')
        expect(judge({ treadmill: true, recordedM: 2020 }).verdict).toBe('unknown')
        expect(judge({ recordedM: undefined }).verdict).toBe('unknown')
        expect(judge({ recordedM: 2020, distanceM: 500 }).verdict).toBe('unknown')
    })
})
