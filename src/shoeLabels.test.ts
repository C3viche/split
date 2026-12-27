import { describe, expect, it } from 'vitest'
import { cleanLabels, labelsOfRuns } from './shoeLabels'

describe('labels', () => {
    it('are kept once, and the ready-made ones in their own spelling', () => {
        expect(cleanLabels(['racing', ' Trail ', 'TRAIL', 'Long Run'])).toEqual(['Racing', 'Trail', 'Long run'])
        expect(cleanLabels([' ', ''])).toEqual([])
    })
})

describe('what kind of run each one was', () => {
    const long = { type: 'Long run', distanceM: { min: 28_000, max: 32_000 } }

    it('is that of the planned run closest to it in length', () => {
        expect(labelsOfRuns([5000, 30_000], [long], false)).toEqual([[], ['long run']])
        expect(labelsOfRuns([30_000, 5000], [long], false)).toEqual([['long run'], []])
        const easy = { type: 'Recovery', distanceM: { min: 5000, max: 5000 } }
        // Both are closest to the long one, which has one run only.
        expect(labelsOfRuns([24_000, 26_000], [easy, long], false)).toEqual([['recovery'], ['long run']])
        expect(labelsOfRuns([], [long], false)).toEqual([])
    })

    it('counts the quality types as workouts, whatever their capitals', () => {
        expect(labelsOfRuns([12_000], [{ type: 'VO2max' }], false)).toEqual([['vo2max', 'workout']])
        for (const type of ['marathon pace', 'Lactate threshold', 'SPEED'])
            expect(labelsOfRuns([12_000], [{ type }], false)).toEqual([[type.toLowerCase(), 'workout']])
        expect(labelsOfRuns([12_000], [{ type: 'Workout' }], false)).toEqual([['workout']])
        expect(labelsOfRuns([12_000], [{ type: 'Training' }], false)).toEqual([[]])
    })

    it('is a race for every run of the day', () => {
        expect(labelsOfRuns([3000, 21_097], [{ type: 'Race', distanceM: { min: 21_097, max: 21_097 } }], false)).toEqual([
            ['racing'],
            ['racing', 'race'],
        ])
        expect(labelsOfRuns([10_000], [], true)).toEqual([['racing']])
        expect(labelsOfRuns([10_000], [{ type: 'Racing' }], true)).toEqual([['racing']])
    })

    it('goes by the order of the day where the plan has no length', () => {
        expect(labelsOfRuns([10_000], [{}], false)).toEqual([[]])
        expect(labelsOfRuns([5000, 30_000, 8000], [{ type: 'Trail' }, long, { type: 'Hills' }], false)).toEqual([
            ['trail'],
            ['long run'],
            ['hills'],
        ])
    })
})
