import { describe, expect, it } from 'vitest'
import type { Actual, Plan, PlannedDay, Session } from './plan'
import {
    copied,
    currentBlock,
    cutDay,
    cutWeek,
    dayState,
    monthBy,
    percentOf,
    phasesOf,
    planned,
    planWeeks,
    reread,
    same,
    sportsOf,
    startFor,
    weekCount,
    weeksOfMonth,
} from './scheduleWeeks'
import { firsts, must } from './testing'

const mile = 1609.344
const miles = (min: number, max = min) => ({ min: min * mile, max: max * mile })
const run = (min: number, max?: number): Session => ({ sport: 'run', distanceM: miles(min, max) })
const did = (day: string, sport: Actual['sport'], distance: number, extra: Partial<Actual> = {}): Actual => ({
    ...{ day, sport, strength: false, count: 1, distanceM: distance * mile, durationSec: 3000, avgHr: null, logged: false },
    ...extra,
})
const block = { id: 'b', name: 'Build', start: '2030-01-07', end: '2030-01-26' }
const stored = (day: string, sessions: Session[], was?: Session[]) => ({ day, sessions, ...(was && { was }), revision: 1, editor: 'mia' })
const make = (change: Partial<Plan>): Plan => ({
    ...{ athlete: { id: 'mia', name: 'Mia' }, own: true, canEdit: true, today: '2030-01-16', from: '2029-01-01', to: '2030-12-31' },
    ...{ blocks: [block], days: [], weeks: [], actual: [], logs: [] },
    ...change,
})

describe('a day', () => {
    const state = (plan: Session[] | undefined, done: Actual[], day = '2030-01-15', own = true, gym?: string) =>
        dayState(plan && ({ sessions: plan } satisfies PlannedDay), done, gym ? { gym } : undefined, { day, today: '2030-01-16', own })
    const ran = (distance: number) => [did('', 'run', distance)]

    it('is done from 90% of its lower end', () => {
        expect(state([run(10)], ran(9))).toBe('done')
        expect(state([run(10)], ran(8.9))).toBe('short')
        expect(state([run(9, 13)], ran(8.2))).toBe('done')
        // Nothing at all is enough for "0 to 5", and any run for one without a distance.
        expect([state([run(0, 5)], []), state([run(0, 5)], [], '2030-01-17'), state([{ sport: 'run' }], ran(1))]).toEqual([
            'done',
            'ahead',
            'done',
        ])
    })
    it('is missed once it is over, and today never is', () => {
        expect(state([run(10)], [])).toBe('missed')
        expect(state([run(10)], [], '2030-01-16')).toBe('ahead')
        expect(state([run(10)], ran(4), '2030-01-16')).toBe('ahead')
        expect(state([run(10)], ran(10), '2030-01-16')).toBe('done')
        expect(state([run(10)], [], '2030-01-17')).toBe('ahead')
    })
    it('adds up two runs, and wants each sport', () => {
        expect(state([run(6), run(4)], ran(10))).toBe('done')
        expect(state([run(6), run(4)], ran(6))).toBe('short')
        expect(state([run(6), { sport: 'swim' }], ran(6))).toBe('short')
        expect(state([run(6), { sport: 'swim' }], [...ran(6), did('', 'swim', 1)])).toBe('done')
        // A ride in place of the run.
        expect(state([run(6)], [did('', 'ride', 20)])).toBe('short')
    })
    it('goes by time when there is no distance', () => {
        expect(state([{ sport: 'ride', durationSec: 3300 }], [did('', 'ride', 20)])).toBe('done')
        expect(state([{ sport: 'ride', durationSec: 7200 }], [did('', 'ride', 20)])).toBe('short')
    })
    it('keeps rest apart from training nobody planned', () => {
        expect(state([], [])).toBe('rest')
        expect(state([], ran(3))).toBe('extra')
        expect(state(undefined, ran(3))).toBe('extra')
        expect(state(undefined, [])).toBeUndefined()
        // A walk does not end a rest day.
        expect(state([], [did('', 'other', 2)])).toBe('rest')
    })
    it('takes a recorded strength workout or a gym note for the gym', () => {
        const gym: Session[] = [{ sport: 'gym', type: 'Push' }]
        expect(state(gym, [did('', 'other', 0, { strength: true })])).toBe('done')
        expect(state(gym, [], undefined, true, 'Push')).toBe('done')
        expect(state(gym, [])).toBe('missed')
        expect(state(gym, [did('', 'other', 3)])).toBe('missed')
    })
    it('wants the gym beside a run too, and only from oneself', () => {
        const gym: Session[] = [{ sport: 'gym', type: 'Push' }]
        expect(state([run(5), ...gym], ran(5))).toBe('short')
        expect(state([run(5), ...gym], ran(5), '2030-01-16')).toBe('ahead')
        expect(state([run(5), ...gym], ran(5), undefined, true, 'Push')).toBe('done')
        expect(state([run(5), ...gym], [...ran(5), did('', 'other', 0, { strength: true })])).toBe('done')
        expect(state([run(5), ...gym], [], undefined, true, 'Push')).toBe('short')
        expect(state([run(5), ...gym], [])).toBe('missed')
        expect(state([run(0, 5), ...gym], [])).toBe('missed')
        // Someone else may have written it in their notes.
        expect(state([run(5), ...gym], ran(5), undefined, false)).toBe('done')
        expect(state([run(6), run(4)], ran(10))).toBe('done')
    })
    it('does not call someone else’s gym missed, because only they can read their notes', () => {
        expect(state([{ sport: 'gym' }], [], undefined, false)).toBeUndefined()
        expect(state([{ sport: 'gym' }], [did('', 'other', 0, { strength: true })], undefined, false)).toBe('done')
    })
})

describe('a week', () => {
    it('is set against its own goal, and without one against the lower ends of its days', () => {
        const [first, second, third] = firsts(
            planWeeks(
                make({
                    weeks: [{ week: '2030-01-07', goals: { run: miles(40, 45), swim: miles(1) }, revision: 1, editor: null }],
                    days: [stored('2030-01-08', [run(5)]), stored('2030-01-15', [run(9, 13)]), stored('2030-01-16', [run(6), run(4)])],
                    actual: [did('2030-01-08', 'run', 20), did('2030-01-10', 'ride', 30), did('2030-01-15', 'run', 9.5)],
                }),
                block,
            ),
            3,
        )
        expect(first.sports).toEqual([
            { sport: 'run', goal: miles(40, 45), set: true, doneM: 20 * mile, percent: 50 },
            { sport: 'ride', goal: undefined, set: false, doneM: 30 * mile, percent: null },
            { sport: 'swim', goal: miles(1), set: true, doneM: 0, percent: 0 },
        ])
        expect(second.sports).toMatchObject([{ set: false, percent: 50 }])
        expect(second.sports[0]?.goal?.min).toBeCloseTo(19 * mile)
        expect(second.sports[0]?.goal?.max).toBeCloseTo(23 * mile)
        expect([first.when, second.when, third.when]).toEqual(['past', 'now', 'ahead'])
        expect([first.detailed, third.detailed]).toEqual([true, false])
        expect(third.sports).toEqual([])
        // The plan ends on the Saturday.
        expect(third.days.map(day => day.outside)).toEqual([false, false, false, false, false, false, true])
    })
    it('takes percent from the lower end', () => {
        const goal = (min: number, max: number) => percentOf(45, { min, max })
        expect([goal(90, 120), goal(40, 40), goal(0, 5)]).toEqual([50, 113, null])
    })
    it('judges nothing when the athlete does not share their mileage', () => {
        const [, week] = firsts(
            planWeeks(
                make({ own: false, actual: null, logs: null, days: [stored('2030-01-14', [run(5)]), stored('2030-01-15', [])] }),
                block,
            ),
            2,
        )
        expect(week.days.map(day => day.state)).toEqual(Array(7).fill(undefined))
        expect(week.sports).toMatchObject([{ goal: miles(5), doneM: null, percent: null }])
        expect(week.gym.done).toBeNull()
    })
})

it('joins weeks in a row into phases', () => {
    const week = (day: string, phase?: string) => ({ week: day, goals: {}, ...(phase && { phase }), revision: 1, editor: null })
    const phases = phasesOf(
        planWeeks(make({ weeks: [week('2030-01-07', 'Endurance'), week('2030-01-14', 'Endurance'), week('2030-01-21', 'Taper')] }), block),
    )
    expect(phases.map(({ name, weeks, at }) => [name, weeks.length, at])).toEqual([
        ['Endurance', 2, 0.25],
        ['Taper', 1, 1],
    ])
    expect(phasesOf(planWeeks(make({}), block))).toHaveLength(1)
})

it('opens the plan of today, else the next, else the last', () => {
    const blocks = [
        { id: 'old', name: '', start: '2029-01-01', end: '2029-03-01' },
        { id: 'next', name: '', start: '2030-03-01', end: '2030-06-01' },
        { id: 'now', name: '', start: '2030-01-01', end: '2030-02-01' },
    ]
    const on = (today: string) => currentBlock(blocks, today)?.id
    expect([on('2030-01-15'), on('2030-02-15'), on('2031-01-01'), currentBlock([], '2030-01-01')]).toEqual([
        'now',
        'next',
        'next',
        undefined,
    ])
})

it('counts weeks back from the last day', () => {
    expect(startFor('2030-04-06', 16)).toBe('2029-12-17')
    expect(weekCount({ start: '2029-12-17', end: '2030-04-06' })).toBe(16)
    expect(startFor('2030-04-06', 1)).toBe('2030-04-01')
})

it('moves a plan by whole weeks and leaves the rest behind', () => {
    const source = {
        days: [stored('2030-01-08', [run(5)]), stored('2030-01-20', [run(9)], [run(12)]), stored('2030-02-20', [run(1)])],
        weeks: [
            { week: '2030-01-07', goals: { run: miles(30) }, revision: 4, editor: 'mia' },
            {
                week: '2030-01-14',
                goals: { run: miles(35) },
                was: { run: miles(40) },
                phase: 'Endurance',
                down: true as const,
                revision: 2,
                editor: null,
            },
        ],
    }
    // Two weeks shorter, ending on a Sunday and not a Saturday.
    expect(copied(source, block, { start: '2030-06-10', end: '2030-06-23' })).toEqual({
        days: [{ day: '2030-06-16', plan: { sessions: [run(9)] } }],
        weeks: [{ week: '2030-06-10', plan: { goals: { run: miles(35) }, phase: 'Endurance', down: true } }],
    })
})

it('counts strides as part of the run', () => {
    const quick: Session = { ...run(6), strides: { count: 6, when: 'after', distanceM: 100 } }
    expect(planned([quick, run(4)], 'run')).toEqual(planned([run(6), run(4)], 'run'))
    expect(cutDay([run(6)], [quick])).toBe(false)
})

it('sees what is cut', () => {
    expect(cutDay([run(5)], [run(6)])).toBe(true)
    expect(cutDay([run(6)], [run(6, 9)])).toBe(true)
    expect(cutDay([], [run(6)])).toBe(true)
    expect(cutDay([run(8)], [run(6)])).toBe(false)
    expect(cutWeek({ run: miles(40) }, { run: miles(50) })).toBe(true)
    expect(cutWeek({ run: miles(50), swim: miles(1) }, { run: miles(50) })).toBe(false)
})

describe('after someone else changed the plan', () => {
    const draftOf = (row: { text: string } | undefined) => ({ text: row?.text ?? '' })
    const row = (key: string, base: string | undefined, draft = base ?? '') => ({
        key,
        base: base === undefined ? undefined : { text: base, revision: 1 },
        draft: { text: draft },
    })
    it('keeps what was typed, says what it is over, and takes in the rest', () => {
        const rows = [
            row('a', 'five', 'six'),
            row('b', 'five'),
            row('c', 'five', 'nine'),
            row('d', undefined, 'new'),
            row('e', 'gone', 'mine'),
        ]
        const latest = new Map([
            ['a', { text: 'four', revision: 2 }],
            ['b', { text: 'four', revision: 2 }],
            ['c', { text: 'five', revision: 1 }],
            ['d', { text: 'theirs', revision: 1 }],
        ])
        expect(reread(rows, latest, draftOf)).toEqual([
            { key: 'a', base: { text: 'four', revision: 2 }, draft: { text: 'six' }, theirs: { text: 'four', revision: 2 } },
            { key: 'b', base: { text: 'four', revision: 2 }, draft: { text: 'four' } },
            row('c', 'five', 'nine'),
            { key: 'd', base: { text: 'theirs', revision: 1 }, draft: { text: 'new' }, theirs: { text: 'theirs', revision: 1 } },
            { key: 'e', base: undefined, draft: { text: 'mine' }, theirs: null },
        ])
    })
    it('compares by value', () => {
        expect(same({ a: 1, b: { c: [1] } }, { b: { c: [1] }, a: 1, d: undefined })).toBe(true)
        expect(same({ a: [1, 2] }, { a: [2, 1] })).toBe(false)
        expect(must([same(undefined, null)][0])).toBe(false)
    })
})

it('puts a week that runs over into both of its months', () => {
    const weeks = planWeeks(make({}), { ...block, start: '2030-01-28', end: '2030-03-10' })
    expect(weeksOfMonth(weeks, '2030-01').map(({ week }) => week)).toEqual(['2030-01-28'])
    expect(weeksOfMonth(weeks, '2030-02').map(({ week }) => week)).toEqual([
        '2030-01-28',
        '2030-02-04',
        '2030-02-11',
        '2030-02-18',
        '2030-02-25',
    ])
    expect([monthBy('2030-12', 1), monthBy('2030-01', -1)]).toEqual(['2031-01', '2029-12'])
})

describe('the sports of a plan', () => {
    const goals = (...weeks: Plan['weeks'][number]['goals'][]) =>
        planWeeks(
            make({ weeks: weeks.map((goals, i) => ({ week: ['2030-01-07', '2030-01-14'][i]!, goals, revision: 1, editor: null })) }),
            block,
        )
    const some = { min: 1000, max: 1000 }

    it('begin with what it is for, also before it has a goal', () => {
        expect(sportsOf(goals(), { sport: 'swim' })).toEqual(['swim'])
        expect(sportsOf(goals({ run: some }, { run: some, ride: some }), { sport: 'swim' })).toEqual(['swim', 'run', 'ride'])
    })
    it('go by the goals when nobody has said', () => {
        expect(sportsOf(goals({ ride: some }, { run: some, ride: some }), {})).toEqual(['ride', 'run'])
        expect(sportsOf(goals(), {})).toEqual(['run'])
    })
})
