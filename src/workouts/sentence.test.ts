import { describe, expect, it } from 'vitest'
import type { Place } from './rows'
import { emptySearch, type Search } from './search'
import { endText, kindName, rangeText, sentence } from './sentence'

const places: Place[] = [{ name: 'Chicago', lat: 41.9, lng: -87.6 }]
const today = '2026-12-30'
const text = (extra: Partial<Search>, unit: 'mi' | 'km' = 'mi') =>
    sentence({ ...emptySearch(2026), ...extra }, places, unit, today)
        .map(part => part.text)
        .join('')

describe('the sentence', () => {
    it('reads as the page promises', () => {
        expect(text({})).toBe('Runs of any distance at any pace, anywhere in 2026')
        expect(text({ ranges: { distance: { least: 10, most: 14 }, pace: { least: null, most: 495 } }, place: 0 })).toBe(
            'Runs of 10 to 14 mi, faster than 8:15 /mi, in Chicago in 2026',
        )
        expect(text({ ranges: { time: { least: 5400, most: null } }, from: '2026-03-22', to: '2026-08-14' })).toBe(
            'Runs of any distance at any pace, lasting over 1:30, anywhere from Mar 22 to Aug 14',
        )
        expect(text({ kind: 'all', from: null, to: null })).toBe('Everything of any distance, anywhere, in all years')
    })
    it('says every other filter', () => {
        expect(
            text({
                kind: 'trail_run',
                ranges: {
                    pace: { least: 420, most: 495 },
                    time: { least: 2700, most: 5400 },
                    climb: { least: 1000, most: null },
                    heartRate: { least: 140, most: 150 },
                    hour: { least: 22, most: 5.5 },
                },
                place: 'none',
            }),
        ).toBe(
            'Trail runs of any distance at 7:00 to 8:15 /mi, lasting 45 min to 1:30, climbing over 1,000 ft, at 140 to 150 bpm, starting between 22:00 and 05:30, without a route in 2026',
        )
        expect(text({ ranges: { heartRate: { least: null, most: 140 }, hour: { least: null, most: 9 } }, ids: ['a'] })).toBe(
            'Runs of any distance at any pace, under 140 bpm, starting before 09:00 on one route in 2026',
        )
    })
    it('names a sport and leaves out what it does not have', () => {
        expect(text({ kind: 'strength', ranges: { distance: { least: 3, most: null } } })).toBe('Strength, anywhere in 2026')
        expect(text({ kind: 'ride', ranges: { pace: { least: 18.5, most: null } } })).toBe(
            'Rides of any distance, faster than 18.5 mph, anywhere in 2026',
        )
        expect(text({ kind: 'swim', ranges: { pace: { least: 120, most: null } } })).toBe(
            'Swims of any distance, slower than 2:00 /100 m, anywhere in 2026',
        )
        expect(text({ kind: 'all', ranges: { pace: { least: null, most: 400 } } })).toBe('Everything of any distance, anywhere in 2026')
        expect(['walking', 'yoga', 'unknown', 'cycling'].map(kind => kindName(kind as Search['kind']))).toEqual([
            'Walks',
            'Yoga',
            'Other workouts',
            'Rides',
        ])
    })
    it('says the year of dates outside this one', () => {
        const when = (from: string | null, to: string | null) => text({ kind: 'strength', from, to }).replace('Strength, anywhere', '')
        expect(when('2025-01-01', '2025-12-31')).toBe(' in 2025')
        expect(when('2025-03-22', '2025-08-14')).toBe(' from Mar 22 to Aug 14, 2025')
        expect(when('2025-12-20', '2026-01-05')).toBe(' from Dec 20, 2025 to Jan 5, 2026')
        expect(when('2026-05-17', '2026-05-17')).toBe(' on May 17, 2026')
        expect(when('2026-05-17', null)).toBe(' since May 17')
        expect(when(null, '2025-05-17')).toBe(' until May 17, 2025')
    })
    it('opens a window at each choice and marks what is chosen', () => {
        const parts = sentence({ ...emptySearch(2026), place: 0 }, places, 'mi', today).filter(part => part.opens)
        expect(parts.map(part => [part.opens, part.set])).toEqual([
            ['kind', true],
            ['distance', false],
            ['pace', false],
            ['place', true],
            ['dates', false],
        ])
    })
    it('still says a place that is gone', () => {
        expect(text({ kind: 'strength', place: 9 })).toBe('Strength, in an unnamed place in 2026')
    })
})

describe('a range', () => {
    it('is rounded as it is displayed after a change of unit', () => {
        expect(rangeText({ least: 16.0934, most: 22.5308 }, 'distance', 'km', 'run')).toBe('16.1 to 22.5 km')
        expect(endText(307.58, 'pace', 'km', 'run')).toBe('5:08')
    })
    it('of one value says it once, and an open one nothing', () => {
        expect(rangeText({ least: 5, most: 5 }, 'distance', 'km', 'run')).toBe('5 km')
        expect(rangeText({ least: null, most: null }, 'distance', 'km', 'run')).toBeNull()
        expect(endText(3725, 'time', 'km', 'run')).toBe('1:02:05')
    })
})

describe('climbs that look wrong', () => {
    it('are said, and can be given up', () => {
        expect(text({ check: true, from: null, to: null })).toBe(
            'Runs of any distance at any pace, with a climb that looks wrong, anywhere, in all years',
        )
        const part = sentence({ ...emptySearch(2026), check: true }, places, 'mi', today).find(part => part.opens === 'check')
        expect(part).toEqual({ text: 'a climb that looks wrong', opens: 'check', set: true })
    })
})

it('says around which place of the map it looks, and that is a filter to give up', () => {
    const placeOf = (around?: Parameters<typeof sentence>[4], extra: Partial<Search> = {}) =>
        sentence({ ...emptySearch(2026), ...extra }, places, 'mi', today, around).find(part => part.opens === 'place')
    expect(placeOf({ name: 'Poway', town: true })).toMatchObject({ text: 'around Poway', set: true })
    expect(placeOf({ name: 'Zoe’s area', town: false })?.text).toBe('in Zoe’s area')
    expect(placeOf({ name: '', town: false })?.text).toBe('around here')
    expect(placeOf()).toMatchObject({ text: 'anywhere', set: false })
})
