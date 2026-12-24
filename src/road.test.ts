import { describe, expect, it } from 'vitest'
import { accessOf, shareProgress } from '../worker/privacy'
import type { Progress } from './analysis/progress'
import type { Category } from './data'
import { monday, shift } from './metrics'
import { mockProgress } from './mock'
import { facts, headingOf, raceAhead, roadOf, weekSentence } from './road'
import { must } from './testing'

// A Thursday. The sample athlete is fictional and has a marathon, a weekly goal and every series.
const today = '2026-12-24'
const sample = mockProgress(today, 'mia')
const thisWeek = monday(today)

type RaceGoal = Partial<NonNullable<Progress['goal']>>
const withRace = (goal: RaceGoal): Progress => ({ ...sample, goal: { ...sample.goal!, event: 'City marathon', ...goal } })
const inDays = (days: number) => withRace({ date: shift(today, days) })
const noRace: Progress = { ...sample, goal: null }
/** What a member of the group receives when only these are ticked, made by the server's own filter. */
function seen(progress: Progress, ...ticked: Category[]) {
    return shareProgress(
        progress,
        accessOf(
            {
                athleteId: 'mia',
                visibility: 'group',
                shareRoutes: false,
                shareHealthMetrics: false,
                privacyZoneRadiusM: 200,
                categories: ticked,
            },
            'eli',
        ),
    )
}
const heading = (progress: Progress) => headingOf(progress, 'mi', 'My progress')
const now = (progress: Progress) => weekSentence(progress, 'mi', thisWeek)

describe('heading', () => {
    it('counts the days to the main race', () => {
        expect(heading(inDays(100))).toEqual({ big: '100 days', under: 'to the City marathon, Apr 3' })
        expect(heading(inDays(1))).toEqual({ big: '1 day', under: 'to the City marathon, Dec 25' })
        expect(heading(inDays(0))).toEqual({ big: 'Race day', under: 'City marathon, Dec 24' })
    })

    it('names the year of a race more than a year away, and an article only once', () => {
        expect(heading(inDays(400)).under).toBe('to the City marathon, Jan 28, 2028')
        expect(heading(withRace({ event: 'The big one', date: shift(today, 10) })).under).toBe('to the big one, Jan 3')
    })

    it('shows the name of a race without a date', () => {
        expect(heading(withRace({ date: undefined }))).toEqual({ big: 'City marathon', under: 'No date yet', name: true })
    })

    it('leads with fitness when there is no race ahead', () => {
        const fitness = Math.round(sample.days.at(-1)!.fitness!)
        for (const progress of [noRace, inDays(-1), withRace({ event: undefined, date: undefined })]) {
            expect(raceAhead(progress)).toBeUndefined()
            expect(heading(progress).big).toBe(fitness + ' fitness')
            expect(heading(progress).under).toMatch(/^(Up|Down) \d+ in 12 weeks$/)
        }
    })

    it('says when fitness has no past to compare with', () => {
        const days = sample.days.slice(-30)
        expect(heading({ ...noRace, days, building: true }).under).toBe('Still building, under 42 days of history')
        expect(heading({ ...noRace, days, building: false }).under).toBe('Training load over 42 days')
    })

    it('falls back to the last four weeks, and then to the title', () => {
        const mileage = heading(seen(noRace, 'mileage'))
        expect(mileage.big).toMatch(/^\d+ mi$/)
        expect(mileage.under).toBe('in the last 4 full weeks')
        expect(heading(seen(noRace, 'vo2max'))).toEqual({ big: 'My progress', under: '', name: true })
        expect(heading({ ...noRace, weeks: [], days: [] }).big).toBe('My progress')
    })

    it('leads with training time for someone who does not run', () => {
        const weeks = sample.weeks.map(week => ({ ...week, distanceM: null }))
        const days = sample.days.map(day => ({ ...day, fitness: null }))
        expect(heading({ ...noRace, weeks, days })).toEqual({
            big: expect.stringMatching(/^\d+h \d\dm$/),
            under: 'of training in the last 4 full weeks',
        })
    })
})

describe('facts', () => {
    it('gives the predicted finish and the target, each only when known', () => {
        expect(facts(inDays(100), 'mi').map(fact => fact.label)).toEqual(['On course for', 'Target'])
        expect(facts(withRace({ date: shift(today, 9), target: undefined }), 'mi').map(fact => fact.label)).toEqual(['On course for'])
        expect(facts(seen(inDays(100), 'goal'), 'mi').map(fact => fact.label)).toEqual(['Target'])
    })

    it('does not call an old estimate the course', () => {
        const weeks = sample.weeks.map((week, i) => (i < sample.weeks.length - 3 ? week : { ...week, predictionSec: null }))
        expect(must(facts({ ...inDays(100), weeks }, 'mi')[0]).label).toBe('Last predicted')
    })

    it('gives the last full week without a race, when it is shared', () => {
        expect(facts(noRace, 'mi')).toEqual([{ label: 'Last full week', value: expect.stringMatching(/^\d+\.\d mi$/) }])
        expect(facts(seen(inDays(100), 'fitness', 'predictions'), 'mi')).toEqual([])
    })
})

describe('road', () => {
    it('runs from the chosen range to the week of the race', () => {
        const road = roadOf(inDays(100), '6M')!
        expect(road.slots.findLastIndex(slot => !slot.ahead)).toBe(road.now)
        expect(must(road.slots[road.now]).week).toBe(thisWeek)
        expect(road.slots.at(-1)).toEqual({ week: '2027-03-29', value: null, ahead: true })
        expect(road.slots.filter(slot => slot.ahead)).toHaveLength(14)
        expect(road).toMatchObject({ measure: 'distance', goal: 80_000, flag: { label: 'Apr 3', broken: false } })
    })

    it('gives a race far away at most 40% of the width, and breaks the road before it', () => {
        for (const range of ['1M', '6M', '1Y', '3Y'] as const)
            for (const days of [20, 100, 287, 900]) {
                const { slots, flag } = roadOf(inDays(days), range)!
                expect(slots.filter(slot => slot.ahead).length / slots.length, range + days).toBeLessThanOrEqual(0.4)
                expect(slots.at(-1)!.week).toBe(monday(shift(today, days)))
                // Broken exactly when weeks were left out.
                expect(flag!.broken).toBe(slots.at(-2)!.week !== shift(slots.at(-1)!.week, -7))
            }
        expect(roadOf(inDays(287), '6M')!.flag).toEqual({ label: 'Oct 7', broken: true })
    })

    it('puts the flag on this week when the race is in it', () => {
        for (const days of [0, 1]) {
            const road = roadOf(inDays(days), '6M')!
            expect(road.now).toBe(road.slots.length - 1)
            expect(road.flag).toMatchObject({ broken: false })
        }
    })

    it('ends today without a race ahead, or one without a date', () => {
        for (const progress of [noRace, inDays(-1), withRace({ date: undefined })]) {
            const road = roadOf(progress, '6M')!
            expect(road.now).toBe(road.slots.length - 1)
            expect(road.flag).toBeNull()
        }
        expect(roadOf(noRace, '6M')!.goal).toBeNull()
        // A weekly goal does not need a race.
        expect(roadOf(inDays(-1), '6M')!.goal).toBe(80_000)
    })

    it('leaves room before someone’s first weeks', () => {
        const road = roadOf({ ...inDays(100), weeks: sample.weeks.slice(-1) }, '6M')!
        expect(road.now).toBe(4)
        expect(must(road.slots[0]).value).toBeNull()
    })

    it('shows training time, without a weekly goal, for someone who does not run', () => {
        const weeks = sample.weeks.map(week => ({ ...week, distanceM: 0 }))
        const road = roadOf({ ...sample, weeks }, '6M')!
        expect(road).toMatchObject({ measure: 'time', goal: null })
        expect(must(road.slots[road.now]).value).toBe(weeks.at(-1)!.durationSec)
    })

    it('is not there without workouts, or when mileage is not shared', () => {
        expect(roadOf({ ...sample, weeks: [] }, '6M')).toBeNull()
        expect(roadOf(seen(sample, 'goal', 'fitness', 'predictions'), '6M')).toBeNull()
    })
})

describe('the chosen week in words', () => {
    it('says the week, its distance, fitness and predicted finish', () => {
        expect(now(inDays(100))).toMatch(/^This week so far\. \d+\.\d mi, fitness \d+, on course for \d:\d\d:\d\d\.$/)
        expect(weekSentence(inDays(100), 'mi', '2026-11-09')).toMatch(/^Week of Nov 9\. \d+\.\d mi, fitness \d+, on course for/)
        expect(weekSentence(inDays(100), 'mi', '2025-12-22')).toMatch(/^Week of Dec 22, 2025\./)
    })

    it('takes the fitness of the last day of that week', () => {
        const fitness = sample.days.find(day => day.day === '2026-11-15')!.fitness!
        expect(weekSentence(sample, 'mi', '2026-11-09')).toContain('fitness ' + Math.round(fitness))
    })

    it('counts the weeks left on the way to the race', () => {
        expect(weekSentence(inDays(100), 'mi', '2027-02-01')).toBe('Week of Feb 1. 8 weeks to go.')
        expect(weekSentence(inDays(100), 'mi', '2027-03-22')).toBe('Week of Mar 22. 1 week to go.')
        expect(weekSentence(inDays(100), 'mi', '2027-03-29')).toBe('Race week. City marathon, Apr 3.')
    })

    it('names the training block of that week', () => {
        expect(weekSentence(sample, 'mi', '2026-11-09', true)).toMatch(/^Week of Nov 9, Marathon build\. /)
        expect(weekSentence(sample, 'mi', '2026-09-07', true)).toMatch(/^Week of Sep 7\. /)
    })

    it('says nothing of what is not shared', () => {
        expect(now(seen(inDays(100), 'mileage', 'goal'))).toMatch(/^This week so far\. \d+\.\d mi\.$/)
        // A prediction without its race is on the card, which says that the race is not shared.
        expect(now(seen(inDays(100), 'mileage', 'predictions'))).not.toContain('course')
        expect(now(seen(inDays(100), 'mileage', 'goal', 'fitness'))).toMatch(/mi, fitness \d+\.$/)
    })

    it('tells a week of rest from one that is not known', () => {
        const last = (change: object) => ({
            ...noRace,
            days: [],
            weeks: [...sample.weeks.slice(0, -1), { ...sample.weeks.at(-1)!, ...change }],
        })
        expect(now(last({ distanceM: 0 }))).toBe('This week so far. No running yet.')
        expect(now(last({ distanceM: null }))).toBe('This week so far. No distance recorded.')
        const idle = { ...noRace, days: [], weeks: sample.weeks.map(week => ({ ...week, distanceM: 0, durationSec: 5400 })) }
        expect(now(idle)).toBe('This week so far. 1h 30m of training.')
    })
})
