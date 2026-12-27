import { describe, expect, it } from 'vitest'
import { RaceSchema } from './data'
import {
    ahead,
    fitting,
    goalOn,
    isAhead,
    linkedOnly,
    mainRace,
    OwnRaceSchema,
    raceOf,
    readPlan,
    withoutRace,
    withoutWorkout,
    writePlan,
    type Race,
} from './races'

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

describe('a race named from its workout afterwards', () => {
    const named = (id: string, date: string, more = {}) => race(id, date, { activity: 'w-' + id, afterwards: true, ...more })

    it('is stored with its workout, wherever it stands in the list', () => {
        const plan = { races: [named('park', '2027-02-01'), race('city', '2027-04-11', { activity: 'w' })] }
        expect(readPlan(writePlan(plan))).toEqual(plan)
        expect(readPlan(writePlan({ races: plan.races.toReversed() }))).toEqual({ races: plan.races.toReversed() })
    })
    it('is still a race to a Split that does not know of the workout', () => {
        // The stored shape as the version before this one reads it.
        const before = RaceSchema.partial().extend({
            id: OwnRaceSchema.shape.id,
            others: OwnRaceSchema.omit({ activity: true, afterwards: true }).array().optional(),
        })
        const stored = writePlan({ races: [race('city', '2027-04-11'), named('park', '2027-02-01')] })!
        expect(before.parse(JSON.parse(stored))).toEqual({
            ...{ id: 'city', event: 'city', date: '2027-04-11' },
            others: [{ id: 'park', event: 'park', date: '2027-02-01' }],
        })
    })
    it('changes nothing about the main race, the countdown or what others are told', () => {
        const lists = [
            [],
            [race('main', '2027-04-11'), race('next', '2027-03-20'), race('old', '2027-01-01')],
            [race('passed', '2027-02-27'), race('next', '2027-03-20')],
            [race('passed', '2027-02-27'), race('old', '2027-01-01')],
            [race('lake', '2027-05-01', { sport: 'swim' })],
        ]
        for (const races of lists)
            // Also one of this very day, which is not over by the calendar.
            for (const date of ['2027-02-20', today])
                for (const all of [
                    [...races, named('park', date)],
                    [named('park', date), ...races],
                ]) {
                    expect(mainRace(all, today)).toEqual(mainRace(races, today))
                    expect(ahead(all, today)).toEqual(ahead(races, today))
                    for (const sport of ['run', 'ride', 'swim'] as const)
                        expect(raceOf(all, today, sport)).toEqual(raceOf(races, today, sport))
                    for (const sport of [undefined, 'run', 'swim'])
                        expect(goalOn({ races: all }, today, sport)).toEqual(goalOn({ races }, today, sport))
                }
        expect(isAhead(named('park', today), today)).toBe(false)
    })
    it('never tells others which workout a race was', () => {
        const goal = goalOn({ races: [race('city', today, { activity: 'w', afterwards: undefined })] }, today)
        expect(goal).toEqual({ event: 'city', date: today })
    })
    it('goes when it is undone, and a race that was planned stays', () => {
        const races = [
            race('city', '2027-02-27', { activity: 'w', course: 'london' }),
            named('park', '2027-02-01'),
            race('b', '2027-05-01'),
        ]
        expect(withoutWorkout(races, 'w')).toEqual([race('city', '2027-02-27', { course: 'london' }), races[1], races[2]])
        expect(withoutWorkout(races, 'w-park')).toEqual([races[0], races[2]])
        expect(withoutWorkout(races, 'other')).toEqual(races)
    })
})

it('offers the races of that day and sport that have no workout yet', () => {
    const races = [
        race('city', today),
        race('swim', today, { sport: 'swim' }),
        race('taken', today, { activity: 'x' }),
        race('later', '2027-04-11'),
        race('someday'),
    ]
    expect(fitting(races, today, 'run').map(r => r.id)).toEqual(['city'])
    expect(fitting(races, today, 'swim').map(r => r.id)).toEqual(['swim'])
    expect(fitting(races, today, 'other')).toEqual([])
})

it('lets go of a workout that is no longer there', () => {
    const races = [race('city', today, { activity: 'gone' }), race('park', today, { activity: 'here', afterwards: true }), race('b')]
    expect(linkedOnly(races, new Set(['here']))).toEqual([race('city', today), races[1], races[2]])
})
