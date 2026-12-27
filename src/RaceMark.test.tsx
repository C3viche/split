import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Activities, Workout } from './Activities'
import { raceLimit, type NormalizedActivity } from './data'
import { kindOf, OwnRaces } from './ownRaces'
import { guessed, RaceQuestion } from './RaceMark'
import type { Race } from './races'

const run: NormalizedActivity = {
    id: 'w',
    athleteId: 'a',
    source: 'fit_upload',
    sport: 'road_run',
    startTimeUtc: '2026-12-20T23:30:00Z',
    tzOffsetMinutes: 60,
    durationSec: 1800,
    distanceM: 10_110,
}
const ana = { id: 'a', name: 'Ana', colorIndex: 0 }
const named: Race = { id: 'r', event: 'Harbor 10K', date: '2026-12-21', raceDistanceM: 10_000, activity: 'w', afterwards: true }
// Local time is an hour ahead, so the run is of the 21st.
const planned: Race = { id: 'p', event: 'City 10K', date: '2026-12-21' }
const beside = (races: Race[], page: ReactNode) => renderToStaticMarkup(<OwnRaces value={races}>{page}</OwnRaces>)
const text = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')
const workout = (races: Race[], more: { item?: NormalizedActivity; own?: boolean } = {}) =>
    text(beside(races, <Workout person={ana} unit="km" load={null} close={() => {}} item={run} own {...more} />))

describe('a workout', () => {
    it('can be marked as a race, or joined to the one planned for its day', () => {
        expect(workout([])).toContain('This was a race')
        const offered = workout([planned, { ...planned, id: 'q', event: 'Next day', date: '2026-12-22' }])
        expect(offered).toContain('This was City 10K')
        expect(offered).toContain('Another race')
        expect(offered).not.toMatch(/Next day|This was a race/)
        // Of another sport, or taken by another workout of the day.
        for (const other of [
            { ...planned, sport: 'swim' as const },
            { ...planned, activity: 'other' },
        ])
            expect(workout([other])).toContain('This was a race')
    })
    it('says so once it is one, and offers the way back', () => {
        const html = workout([named])
        expect(html).toContain('Race · Harbor 10K')
        expect(html).toContain('Road run')
        expect(html).toContain('Undo')
        expect(html).toContain('10 km')
        expect(html).not.toContain('This was')
    })
    it('has none of it when it is someone else’s, or no run, ride or swim', () => {
        expect(workout([], { own: false })).not.toMatch(/\brace\b/i)
        expect(workout([], { item: { ...run, sport: 'strength', distanceM: undefined } })).not.toMatch(/\brace\b/i)
        for (const sport of ['trail_run', 'cycling', 'swimming'] as const)
            expect(workout([], { item: { ...run, sport } })).toContain('This was a race')
    })
    it('is a race in the list of workouts too', () => {
        const html = beside([named], <Activities viewer="a" athletes={[ana]} items={[run, { ...run, id: 'v' }]} unit="km" />)
        expect(text(html).match(/Race · Harbor 10K/g)).toHaveLength(1)
        expect(html).toContain('aria-label="Race · Harbor 10K · Ana · Dec 21"')
        expect(html).toContain('aria-label="Road run · Ana · Dec 21"')
        expect(kindOf(run, [])).toBe('Road run')
    })
})

describe('the short form', () => {
    it('starts from the workout', () => {
        expect(guessed(run, 'run', 'mi')).toEqual({ event: '10K', sport: 'run', length: '6.21', unit: 'mi', meters: 10_000 })
        expect(guessed({ ...run, distanceM: 1510 }, 'run', 'mi')).toMatchObject({ event: '1500 m', length: '1500', unit: 'm' })
        expect(guessed({ ...run, distanceM: 7321 }, 'run', 'km')).toMatchObject({ event: '', length: '7.321', meters: 7321 })
        expect(guessed({ ...run, distanceM: undefined }, 'run', 'km')).toEqual({ event: '', sport: 'run', length: '', unit: 'km' })
    })
    it('says plainly when there is no room for another race', () => {
        const full = Array.from({ length: raceLimit }, (_, i) => ({ id: String(i), event: 'R' + i, date: '2026-01-01' }))
        const html = beside(full, <RaceQuestion viewer="a" item={run} sport="run" unit="km" asked />)
        expect(text(html)).toContain('You have 20 races, the most Split keeps.')
        expect(html).toContain('href="#settings/goals"')
        expect(html).not.toContain('<form')
        expect(beside(full.slice(1), <RaceQuestion viewer="a" item={run} sport="run" unit="km" asked />)).toContain('<form')
    })
})
