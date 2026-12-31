import { describe, expect, it } from 'vitest'
import { categories, type Category } from '../src/data'
import { accessAcross, accessOf, narrowest, seenKinds, type Policy } from './privacy'

const policy = (over: Partial<Policy> = {}): Policy => ({
    ...{ athleteId: 'mia', visibility: 'group', shareRoutes: false, shareHealthMetrics: false, privacyZoneRadiusM: 300, hideEnds: true },
    ...{ categories: [], sharePlans: false },
    ...over,
})
const lists: (Category[] | null)[] = [
    ...[null, [], ['workouts'], ['mileage'], ['workouts', 'mileage', 'goal'], ['mileage', 'heartRate', 'fitness']],
    ...[['workouts', 'heartRate'], ['vo2max', 'restingHr', 'hrvSleep'], [...categories]],
] as (Category[] | null)[]
const choices: Policy[] = (['private', 'summary_only', 'group'] as const).flatMap(visibility =>
    lists.flatMap(ticked =>
        [false, true].flatMap(shareRoutes =>
            [false, true].map(shareHealthMetrics => policy({ visibility, categories: ticked, shareRoutes, shareHealthMetrics })),
        ),
    ),
)
/** Every fact a choice lets someone know, in words that can be compared between the levels. */
function facts(choice: Pick<Policy, 'visibility' | 'shareRoutes' | 'shareHealthMetrics' | 'categories'>): Set<string> {
    if (choice.visibility === 'private') return new Set()
    if (choice.visibility === 'summary_only') return new Set(['totals'])
    const access = accessOf(policy(choice), 'eli')
    const totals = (['workouts', 'mileage', 'goal'] as const).every(c => access.shown.has(c))
    return new Set([
        ...['open', ...access.shown],
        ...[...access.trends].map(c => 'trend of ' + c),
        ...(access.routes ? ['routes'] : []),
        ...(totals ? ['totals'] : []),
    ])
}

describe('what an older version may show', () => {
    it('is never more than any one group was given', () => {
        for (const one of choices)
            for (const two of choices) {
                const all = facts(narrowest([one, two]))
                // A group with nothing is switched off there, and so sees nothing anyway.
                for (const choice of [one, two].filter(({ visibility }) => visibility !== 'private'))
                    for (const fact of all) expect(facts(choice).has(fact), JSON.stringify([one, two, fact])).toBe(true)
            }
    })
    it('is the choice itself when every group has the same', () => {
        for (const choice of choices) expect(facts(narrowest([choice, choice, policy({ visibility: 'private' })]))).toEqual(facts(choice))
        expect(narrowest([])).toMatchObject({ visibility: 'private', categories: [] })
    })
})

describe('what someone may see where no group is named', () => {
    it('hides the start and finish when the member says so or when there is doubt, and shows them whole only when told to', () => {
        const hiding = policy({ hideEnds: true, shareRoutes: true, categories: ['workouts'] })
        const showing = { ...hiding, hideEnds: false }
        const athlete = { athleteId: 'mia', privacyZoneRadiusM: 300, hideEnds: false }
        expect(accessAcross(athlete, [showing], 'eli').hiddenM).toBe(0)
        expect(accessAcross(athlete, [hiding], 'eli').hiddenM).toBe(300)
        expect(accessAcross(athlete, [showing, hiding], 'eli').hiddenM).toBe(300)
        expect(accessAcross(athlete, [], 'eli').hiddenM).toBe(300)
        expect(accessAcross(athlete, [], 'mia').hiddenM).toBe(0)
    })
    const across = (...given: Policy[]) => accessAcross({ athleteId: 'mia', privacyZoneRadiusM: 300, hideEnds: true }, given, 'eli')

    it('is nothing without a group that shares, and everything of one’s own', () => {
        expect(across()).toMatchObject({ own: false, full: false, routes: false, plans: false, shown: new Set(), trends: new Set() })
        expect(across(policy({ athleteId: 'zoe', categories: [...categories] })).shown.size).toBe(0)
        expect(accessAcross({ athleteId: 'mia', privacyZoneRadiusM: 300, hideEnds: true }, [], 'mia')).toMatchObject({
            own: true,
            routes: true,
            plans: true,
        })
    })
    it('is the same as one group’s when there is one', () => {
        for (const choice of choices) expect(across(choice)).toEqual(accessOf(choice, 'eli'))
    })
    it('adds up what the groups allow, in any order', () => {
        const one = policy({ categories: ['workouts'], shareRoutes: true }),
            two = policy({ categories: ['mileage', 'vo2max'], sharePlans: true })
        expect(across(one, two)).toMatchObject({ shown: new Set(['workouts', 'mileage', 'vo2max']), routes: true, plans: true })
        for (const a of choices) for (const b of choices) expect(across(a, b)).toMatchObject({ ...across(b, a) })
    })
    it('never puts one group’s heart rates into another’s workouts', () => {
        const workouts = policy({ categories: ['workouts'] }),
            days = policy({ categories: ['mileage', 'heartRate', 'fitness'] })
        expect(across(workouts, days).shown).toEqual(new Set(['workouts', 'mileage']))
        // Given together by one of them, they stay.
        expect(across(workouts, policy({ categories: ['workouts', 'heartRate'] })).shown).toEqual(new Set(['workouts', 'heartRate']))
    })
    it('opens routes only where one group has both the workouts and the maps', () => {
        expect(across(policy({ categories: ['workouts'] }), policy({ categories: ['mileage'], shareRoutes: true })).routes).toBe(false)
    })
})

it('says what a group sees by what it can really read', () => {
    expect(seenKinds(policy({ visibility: 'private', categories: [...categories], shareRoutes: true, sharePlans: true }))).toEqual([])
    expect(seenKinds(policy({ visibility: 'summary_only', categories: [...categories], shareRoutes: true, sharePlans: true }))).toEqual([
        'mileage',
        'goal',
    ])
    expect(seenKinds(policy({ categories: ['mileage'], shareRoutes: true, sharePlans: true }))).toEqual(['mileage', 'plan'])
    expect(seenKinds(policy({ categories: null, shareRoutes: true }))).toEqual([
        ...['workouts', 'mileage', 'goal', 'fitness', 'heartRate', 'routes'],
    ])
})
