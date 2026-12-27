import { describe, expect, it } from 'vitest'
import { goalOn, mainRace, raceOf, readPlan, withoutRace, writePlan, type Race } from './races'

const today = '2027-03-01'
const race = (id: string, date?: string, more = {}): Race => ({ id, event: id, ...(date ? { date } : {}), ...more })

describe('stored races', () => {
    it('read the single race stored before there were several', () => {
        expect(readPlan(null)).toEqual({ races: [] })
        expect(readPlan('{"weeklyDistanceM":64000}')).toEqual({ weeklyDistanceM: 64000, races: [] })
        expect(readPlan('{"weeklyDistanceM":64000,"event":"City","date":"2027-04-11","target":"3:05"}')).toEqual({
            weeklyDistanceM: 64000,
            races: [{ id: 'first', event: 'City', date: '2027-04-11', target: '3:05' }],
        })
    })
    it('keep the main race where an older Split looks for it', () => {
        const plan = { weeklyDistanceM: 64000, races: [race('main', '2027-04-11'), race('tune-up', '2027-03-20')] }
        const stored = writePlan(plan)!
        expect(JSON.parse(stored)).toMatchObject({ weeklyDistanceM: 64000, event: 'main', date: '2027-04-11' })
        expect(readPlan(stored)).toEqual(plan)
        expect(writePlan({ races: [] })).toBeNull()
    })
})

describe('the main race', () => {
    it('stays the main one through its day, whatever comes sooner', () => {
        const races = [race('main', today), race('later', '2027-05-01'), race('soon', '2027-03-02')]
        expect(mainRace(races, today)?.id).toBe('main')
        expect(mainRace([race('someday'), ...races], today)?.id).toBe('someday')
    })
    it('gives way to the next on the calendar once it has passed', () => {
        const passed = race('main', '2027-02-28')
        expect(mainRace([passed, race('b', '2027-05-01'), race('a', '2027-04-01'), race('old', '2027-01-01')], today)?.id).toBe('a')
        expect(mainRace([passed, race('old', '2027-01-01'), race('someday')], today)?.id).toBe('someday')
        // With nothing ahead it is still shown, as completed.
        expect(mainRace([passed, race('old', '2027-01-01')], today)?.id).toBe('main')
        expect(mainRace([], today)).toBeUndefined()
    })
    it('passes on when it is removed', () => {
        const races = [race('main', '2027-04-11'), race('b', '2027-06-01'), race('a', '2027-05-01')]
        expect(withoutRace(races, 'main', today).map(r => r.id)).toEqual(['a', 'b'])
        expect(withoutRace(races, 'b', today).map(r => r.id)).toEqual(['main', 'a'])
    })
})

it('finds the race that training for a sport is for', () => {
    const races = [
        race('marathon', '2027-04-11'),
        race('old swim', '2027-02-01', { sport: 'swim' }),
        race('lake', '2027-06-01', { sport: 'swim' }),
    ]
    expect(raceOf(races, today, 'run')?.id).toBe('marathon')
    expect(raceOf(races, today, 'swim')?.id).toBe('lake')
    // Without one of the sport it is the main race, which then has no prediction.
    expect(raceOf(races, today, 'ride')?.id).toBe('marathon')
    expect(goalOn({ races }, today, 'swim')).toMatchObject({ event: 'lake', sport: 'swim', others: [{ event: 'marathon' }] })
    expect(goalOn({ races }, today, 'other')).toMatchObject({ event: 'marathon' })
})

it('gives others the coming races only, soonest first and without ids', () => {
    const plan = {
        weeklyDistanceM: 50_000,
        races: [
            race('main', '2027-04-11', { target: '3:05' }),
            race('someday'),
            race('old', '2027-01-01'),
            race('b', '2027-05-01'),
            race('a', '2027-03-20'),
        ],
    }
    expect(goalOn(plan, today)).toEqual({
        weeklyDistanceM: 50_000,
        event: 'main',
        date: '2027-04-11',
        target: '3:05',
        others: [{ event: 'a', date: '2027-03-20' }, { event: 'b', date: '2027-05-01' }, { event: 'someday' }],
    })
    expect(goalOn({ weeklyDistanceM: 50_000, races: [] }, today)).toEqual({ weeklyDistanceM: 50_000 })
    expect(goalOn({ races: [] }, today)).toBeNull()
})
