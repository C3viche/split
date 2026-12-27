import { expect, it } from 'vitest'
import { blockFor } from './model'
import { blockWords, clockText, fuelWords, lengthText, raceWords, type BlockFacts } from './words'

const facts: BlockFacts = {
    block: blockFor('2027-04-19', 'run', []),
    today: 9.2,
    shown: 9.2,
    place: 9.2 / 16,
    raceM: 42195,
    unit: 'mi',
    sport: 'run',
    finishSec: 3 * 3600 + 42 * 60,
    startSec: 3 * 3600 + 54 * 60,
    target: false,
    climbM: 157,
}

it('says where the block stands and what it has done', () => {
    expect(blockWords(facts)).toEqual({
        big: '3:42',
        when: 'Week 10 of 16',
        line: 'Predicted finish, 12 min faster than when the block began. You are at mile 15.1.',
    })
    expect(blockWords({ ...facts, unit: 'km', startSec: 3 * 3600 + 40 * 60 }).line).toBe(
        'Predicted finish, 2 min slower than when the block began. You are at km 24.3.',
    )
})
it('waits at the start before the block, and stays at the finish after the race', () => {
    const early = blockWords({ ...facts, today: -3, shown: 0, place: 0, startSec: null })
    expect(early.when).toBe('Starts Dec 28')
    expect(early.line).toContain('you wait at the start until then')
    expect(early.line).toContain('Your block starts 16 weeks before the race')
    const planned = blockFor('2027-05-02', 'run', [{ start: '2026-12-28', end: '2027-05-02' }])
    const plan = blockWords({ ...facts, block: planned, today: -0.3, shown: 0, place: 0 })
    expect(plan.when).toBe('Starts Dec 28')
    expect(plan.line).toContain('Your plan starts 18 weeks before the race')
    expect(blockWords({ ...facts, block: planned }).when).toBe('Week 10 of 18')
    const after = blockWords({ ...facts, today: 16, shown: 16, place: 1 })
    expect(after.when).toBe('Race day')
    expect(after.line).toContain('You made it to the finish.')
})
it('promises nothing about weeks still to come', () => {
    expect(blockWords({ ...facts, shown: 12, place: 0.75 }).line).toBe('Your predicted finish so far. Week 13 starts Mar 22.')
})
it('does without a prediction or a date, and is open about targets and climbing', () => {
    expect(blockWords({ ...facts, finishSec: null, startSec: null }).big).toBe('48 days')
    expect(blockWords({ ...facts, block: undefined, today: 0, shown: 0, place: 0, finishSec: null })).toMatchObject({
        big: 'No date yet',
        when: 'At the start',
    })
    expect(blockWords({ ...facts, target: true }).line).toContain('Your target.')
    expect(blockWords({ ...facts, climbM: 2005 }).line).toContain('It does not count the climbing.')
})
it('tells a short race to the second', () => {
    expect(clockText(1172, true)).toBe('19:32')
    expect(clockText(5400 + 9, true)).toBe('1:30:09')
    expect(clockText(3 * 3600 + 59.6 * 60)).toBe('4:00')
    const race = { clock: 600, place: 0.5, raceM: 5000, unit: 'km', sport: 'run', finishSec: 1200, target: false } as const
    expect(raceWords(race)).toMatchObject({ big: 'Km 2.5', when: '10:00' })
    expect(raceWords({ ...race, clock: 1200 }).big).toBe('20:00')
})
it('warns above what a gut takes without practice', () => {
    expect(fuelWords({ grams: 240, perHour: 65, gapMin: 40 })).toMatchObject({ many: true, rate: '65 g carbs an hour' })
    expect(fuelWords({ grams: 200, perHour: 50, gapMin: 40 })).toMatchObject({ many: false, advice: 'Longest gap: 40 min.' })
    expect(fuelWords({ grams: 40, perHour: null, gapMin: null }).rate).toBe('40 g carbs')
})
it('speaks of rides and swims as what they are', () => {
    const ride = { ...facts, sport: 'ride', target: true, climbM: 1124 } as const
    expect(blockWords(ride).line).toBe('Your target time. You are at mile 15.1.')
    expect(blockWords({ ...ride, target: false, finishSec: null, startSec: null }).line).toContain('Rides have no predicted time.')
    expect(blockWords({ ...facts, sport: 'swim', raceM: 2414, target: true }).line).toBe(
        'Your target. A predicted finish takes its place after a few hard swims. You are at mile 0.86.',
    )
    expect(raceWords({ clock: 9, place: 0, raceM: 2414, unit: 'km', sport: 'swim', finishSec: 3000, target: false }).line).toBe(
        'Everyone swims at their predicted pace',
    )
    expect(fuelWords({ grams: 240, perHour: 65, gapMin: 40 }, 'ride').advice).toContain('on long rides first')
})
it('says how long something plays', () => {
    expect([0.4, 38.2, 89, 100, 200].map(lengthText)).toEqual(['1 second', '38 seconds', '89 seconds', '2 minutes', '3 minutes'])
})
