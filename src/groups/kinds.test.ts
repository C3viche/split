import { describe, expect, it } from 'vitest'
import { defaultCategories, kinds, type Sharing } from '../data'
import { everything, kindText, named, ticked, usual, withTicks } from './kinds'

const nothing: Sharing = { visibility: 'private', categories: [], maps: [], plans: false }

describe('every kind that can be ticked', () => {
    it('has words, and a place in the lists', () => {
        expect(Object.keys(kindText).sort()).toEqual([...kinds].sort())
        expect([...everything].sort()).toEqual([...kinds].sort())
    })
    it('goes between a choice and its ticks without losing any', () => {
        const all = withTicks(nothing, everything)
        expect(ticked(all).sort()).toEqual([...everything].sort())
        expect(all.maps).toEqual(['heatmap', 'routes'])
        expect(all.plans).toBe(true)
        expect(withTicks(all, usual)).toMatchObject({ categories: defaultCategories, maps: [], plans: false })
    })
    it('names kinds in a sentence, keeping acronyms', () => {
        expect(named(['workouts', 'mileage', 'lt1'])).toBe('workouts, mileage, and LT1')
    })
})
