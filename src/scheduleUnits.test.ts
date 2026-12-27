import { expect, it } from 'vitest'
import { must } from './testing'
import { amount, minutesText, rangeAmount, rangeText, readRange, readTime, stridesText } from './scheduleUnits'

const mile = 1609.344

it('gives back the number that was typed, in either unit', () => {
    for (const unit of ['mi', 'km'] as const)
        for (const sport of ['run', 'ride', 'swim'] as const)
            for (const typed of ['1', '3', '7', '9', '13', '26', '45', '101'].concat(
                sport === 'swim' ? ['1,650'] : ['9.5', '13.1', '26.22'],
            )) {
                const stored = must(readRange(typed, sport, unit) ?? undefined)
                expect(rangeAmount(JSON.parse(JSON.stringify(stored)), sport, unit)).toBe(typed)
            }
})

it('reads ranges, units and both decimal marks', () => {
    const nineToThirteen = { min: 9 * mile, max: 13 * mile }
    for (const typed of ['9-13', '9–13', '9 to 13', ' 9 - 13 mi']) expect(readRange(typed, 'run', 'mi'), typed).toEqual(nineToThirteen)
    expect(readRange('15 km', 'run', 'mi')).toEqual({ min: 15_000, max: 15_000 })
    expect(readRange('9,5', 'run', 'km')).toEqual({ min: 9500, max: 9500 })
    expect(readRange('1,500', 'swim', 'km')).toEqual({ min: 1500, max: 1500 })
    expect(readRange('2000', 'swim', 'mi')).toEqual({ min: 1828.8, max: 1828.8 })
    expect(readRange('', 'run', 'mi')).toBeUndefined()
    for (const typed of ['13-9', 'nine', '0', '-4', '9 parsecs', '9-', '1.2.3']) expect(readRange(typed, 'run', 'mi'), typed).toBeNull()
})

it('keeps the stored metres of a distance that was only looked at in the other unit', () => {
    const stored = { min: 15_000, max: 15_000 }
    expect(rangeText(stored, 'run', 'mi')).toBe('9.32 mi')
    expect(readRange('9.32', 'run', 'mi', stored)).toBe(stored)
    expect(readRange('9.33', 'run', 'mi', stored)).not.toEqual(stored)
})

it('shows swims in metres or yards', () => {
    expect(rangeText({ min: 1500, max: 2000 }, 'swim', 'km')).toBe('1,500–2,000 m')
    expect(amount(1500, 'swim', 'mi')).toBe('1,640')
})

it('reads times', () => {
    expect([readTime('45'), readTime('48:30'), readTime('1:12:05'), readTime('1:30')]).toEqual([2700, 2910, 4325, 5400])
    expect(readTime(' ')).toBeUndefined()
    // A stored time that was not touched, and one that was run, are as short as they say.
    expect([readTime('4:00', { stored: [240] }), readTime('4:30', { done: true })]).toEqual([240, 270])
    for (const typed of ['0', 'x', '1:99', '1:2:3:4', '45:']) expect(readTime(typed), typed).toBeNull()
    expect([minutesText(2700), minutesText(5400), minutesText(7200)]).toEqual(['45 min', '1 h 30 min', '2 h'])
})

it('says strides, with their length when there is one', () => {
    expect(stridesText({ count: 6, when: 'after', distanceM: 100 })).toBe('6 × 100 m strides after')
    expect(stridesText({ count: 6, when: 'before', durationSec: 20 })).toBe('6 × 20 s strides before')
    expect(stridesText({ count: 6, when: 'after' })).toBe('6 strides after')
    expect(stridesText({ count: 1, when: 'before', distanceM: 100 })).toBe('1 × 100 m stride before')
})
