import { describe, expect, it } from 'vitest'
import { firstPlan } from './model'
import { mileM } from './types'
import {
    clockText,
    distanceText,
    lengthText,
    paceText,
    paceUnits,
    raceText,
    readLength,
    readRace,
    readRest,
    readTime,
    spanText,
    weekText,
} from './words'

describe('what is said', () => {
    it('of times', () => {
        expect([87, 59.6, 3600, 5495].map(clockText)).toEqual(['1:27', '1:00', '1:00:00', '1:31:35'])
        expect([45, 89, 90, 600, 3569, 3570, 3900].map(spanText)).toEqual([
            '45 s',
            '89 s',
            '2 min',
            '10 min',
            '59 min',
            '1 h 0 min',
            '1 h 5 min',
        ])
    })
    it('of lengths, in miles where that is what was meant', () => {
        const of = [mileM, 800, 1200, 1609, 5000, 3 * mileM, 2.25 * mileM, 16900]
        expect(of.map(m => lengthText(m, 'mi'))).toEqual([
            '1 mile',
            '800 m',
            '1200 m',
            '1 mile',
            '5 km',
            '3 miles',
            '2.25 miles',
            '16900 m',
        ])
        // A mile is a race on every track, so it keeps its name.
        expect(of.map(m => lengthText(m, 'km'))).toEqual(['1 mile', '800 m', '1200 m', '1 mile', '5 km', '4828 m', '3621 m', '16900 m'])
    })
    it('of distances and races', () => {
        expect([distanceText(8000, 'mi'), distanceText(8000, 'km')]).toEqual(['5.0 mi', '8.0 km'])
        expect([weekText(40 * mileM, 'mi'), weekText(64374, 'km'), weekText(mileM, 'mi')]).toEqual(['40 miles', '64 km', '1 mile'])
        expect([21097.5, 21100, 5000].map(m => raceText(m, 'km'))).toEqual(['half marathon', 'half marathon', '5 km'])
    })
    it('of paces, by the lap, the mile and the km', () => {
        expect(Object.values(paceUnits).map(({ label }) => label)).toEqual(['a lap', 'a mile', 'a km'])
        expect([paceText(4, 'lap'), paceText(4, 'mile'), paceText(4, 'km')]).toEqual(['1:40', '6:42', '4:10'])
    })
})

describe('a typed length', () => {
    it.each([
        ['800', 800],
        ['800 m', 800],
        ['800 meters', 800],
        ['800 metres', 800],
        ['1k', 1000],
        ['1.5 km', 1500],
        ['1,5 km', 1500],
        ['1,500', 1500],
        ['1,500 m', 1500],
        ['1 mile', mileM],
        ['1.5 miles', 1.5 * mileM],
        ['.5 mi', mileM / 2],
        ['2 laps', 800],
        [' 2 Laps ', 800],
        ['x', undefined],
        ['', undefined],
        ['-5', undefined],
        ['5 feet', undefined],
        ['1.2.3', undefined],
    ])('%s is the same in both units', (text, meters) => {
        for (const unit of ['mi', 'km'] as const) expect(readLength(text, unit)).toEqual(meters)
    })
    it('is in the unit of the member when it is a small number alone', () => {
        expect([readLength('5', 'km'), readLength('1.5', 'km')]).toEqual([5000, 1500])
        expect([readLength('5', 'mi'), readLength('1.5', 'mi')]).toEqual([5 * mileM, 1.5 * mileM])
    })
    it('can be the name of a race', () => {
        expect(['half', 'Half marathon', '10 km', 'y'].map(text => readRace(text, 'mi'))).toEqual([21097.5, 21097.5, 10000, undefined])
    })
    it('reads back what Split wrote', () => {
        for (const unit of ['mi', 'km'] as const)
            for (const m of [100, 400, mileM, 3000, 5000, 2 * mileM])
                expect(Math.abs(readLength(lengthText(m, unit), unit)! - m)).toBeLessThan(1)
    })
})

describe('a typed time', () => {
    it.each([
        ['1:27', 87],
        ['127', 87],
        ['90 s', 90],
        ['90s', 90],
        ['90 sec', 90],
        ['2 min', 120],
        ['1.5 min', 90],
        ['1,5 minutes', 90],
        ['45', 45],
        ['0:45', 45],
        ['1930', 1170],
        ['1:31:35', 5495],
        ['13135', 5495],
        ['1:7', undefined],
        ['7', undefined],
        ['160', undefined],
        ['1:75', undefined],
        ['', undefined],
        ['soon', undefined],
    ])('%s', (text, seconds) => {
        expect(readTime(text)).toBe(seconds)
    })
})

describe('a typed rest', () => {
    const jog = firstPlan,
        timed = { ...firstPlan, restBy: 'time' as const },
        stopped = { ...firstPlan, stand: true }
    it('is a distance or a time by how it is written', () => {
        for (const plan of [jog, timed, stopped]) {
            expect(readRest('400 m', plan, 'mi')).toEqual({ stand: false, restBy: 'distance', restM: 400 })
            // The last letter of these is not a second.
            expect(readRest('2 laps', plan, 'mi')).toEqual({ stand: false, restBy: 'distance', restM: 800 })
            expect(readRest('200 meters', plan, 'km')).toEqual({ stand: false, restBy: 'distance', restM: 200 })
        }
        expect(readRest('1:30', jog, 'mi')).toEqual({ restBy: 'time', restSec: 90 })
        expect(readRest('90 s', timed, 'mi')).toEqual({ restBy: 'time', restSec: 90 })
        expect(readRest('2 min', stopped, 'mi')).toEqual({ restSec: 120 })
    })
    it('is what the plan goes by when it is a number alone', () => {
        expect(readRest('200', jog, 'km')).toEqual({ stand: false, restBy: 'distance', restM: 200 })
        expect(readRest('200', timed, 'km')).toEqual({ restBy: 'time', restSec: 120 })
        expect(readRest('200', stopped, 'km')).toEqual({ restSec: 120 })
    })
    it('has an end', () => {
        expect(readRest('3 km', jog, 'km')).toBeUndefined()
        expect(readRest('16:00', jog, 'km')).toBeUndefined()
        expect(readRest('a while', jog, 'km')).toBeUndefined()
    })
})
