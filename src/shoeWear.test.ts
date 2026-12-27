import { describe, expect, it } from 'vitest'
import { limitText, readShoe, typedLength, wearOf } from './shoeWear'

const mile = 1609.344
const worn = (miles: number, limit: number | null = 400) => ({ distanceM: miles * mile, limitM: limit && limit * mile })

const said = (shoe: Parameters<typeof limitText>[0], unit: 'mi' | 'km') => limitText(shoe, unit)?.replaceAll('\u00a0', ' ') ?? null

describe('how worn a pair is', () => {
    it('is said from 85% of its limit', () => {
        expect(wearOf(worn(339))).toMatchObject({ state: 'fine' })
        expect(wearOf(worn(340))).toMatchObject({ state: 'near' })
        expect(wearOf(worn(400))).toMatchObject({ state: 'past', share: 1 })
        expect(wearOf(worn(900, null))).toEqual({ state: 'fine', share: null })
    })

    it('reads as words', () => {
        expect(said(worn(100), 'mi')).toBeNull()
        expect(said(worn(362), 'mi')).toBe('Near its limit: 38 mi left')
        // Never "0 left" before it is there.
        expect(said(worn(399.8), 'mi')).toBe('Near its limit: under 1 mi left')
        expect(said(worn(400), 'mi')).toBe('At its limit')
        expect(said(worn(412), 'mi')).toBe('12 mi past its limit')
        expect(said(worn(900, null), 'mi')).toBeNull()
        expect(said({ distanceM: 550_000, limitM: 600_000 }, 'km')).toBe('Near its limit: 50 km left')
    })
})

describe('reading the form', () => {
    it('takes lengths in the unit they were typed in', () => {
        const read = readShoe({ name: ' Peg 41 👟 ', start: '12.5', limit: '400' }, 'mi')
        expect(read).toEqual({ name: 'Peg 41 👟', startM: 12.5 * mile, limitM: 400 * mile })
        expect(readShoe({ name: 'One', start: '', limit: ' ' }, 'km')).toEqual({ name: 'One', startM: 0, limitM: null })
        expect(readShoe({ name: 'One', start: '3', limit: '600' }, 'km')).toMatchObject({ startM: 3000, limitM: 600_000 })
    })

    it('takes labels, and leaves them out where none are given', () => {
        const fields = { name: 'One', start: '', limit: '' }
        expect(readShoe({ ...fields, labels: ['racing', 'Trail', 'trail '] }, 'mi')?.labels).toEqual(['Racing', 'Trail'])
        expect(readShoe({ ...fields, labels: [] }, 'mi')?.labels).toEqual([])
        expect(readShoe(fields, 'mi')).not.toHaveProperty('labels')
        expect(readShoe({ ...fields, labels: ['x'.repeat(25)] }, 'mi')).toBeUndefined()
    })

    it('gives nothing for what is not a pair', () => {
        for (const fields of [{ name: ' ' }, { name: 'One', start: '-1' }, { name: 'One', limit: '0' }, { name: 'One', limit: 'lots' }])
            expect(readShoe(fields, 'mi'), JSON.stringify(fields)).toBeUndefined()
    })

    it('keeps a length nobody touched, also when it is read in the other unit', () => {
        const before = { startM: 12_345.678, limitM: 600_000 }
        const shown = { start: typedLength(before.startM, 'mi'), limit: typedLength(before.limitM, 'mi') }
        expect(shown).toEqual({ start: '7.7', limit: '372.8' })
        expect(readShoe({ name: 'One', ...shown }, 'mi', before)).toEqual({ name: 'One', ...before })
        expect(readShoe({ name: 'One', ...shown, limit: '400' }, 'mi', before)).toEqual({ name: 'One', ...before, limitM: 400 * mile })
        expect(typedLength(400 * mile, 'mi')).toBe('400')
        expect(typedLength(null, 'mi')).toBe('')
    })
})
