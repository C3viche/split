import { describe, expect, it } from 'vitest'
import type { PlannedDay, PlannedWeek, Session } from './plan'
import { dayDraft, logDraft, namePhase, newLogged, newSession, newStrides, readDay, readLog, readWeek, weekDraft } from './scheduleDraft'

const mile = 1609.344
const miles = (min: number, max = min) => ({ min: min * mile, max: max * mile })
const day = (plan: PlannedDay) => ({ ...plan, day: '2030-01-08', revision: 3, editor: 'mia' })
const week = (plan: PlannedWeek) => ({ ...plan, week: '2030-01-07', revision: 3, editor: 'mia' })
const long: Session = { sport: 'run', distanceM: miles(9, 13), durationSec: 5400, type: 'Long run', detail: 'Easy.\nThen steady.' }

describe('a day', () => {
    it('comes back as it was when nothing is typed, in either unit', () => {
        const stored = day({ sessions: [long, { sport: 'gym', type: 'Push' }, { sport: 'swim', distanceM: { min: 1500, max: 1500 } }] })
        for (const unit of ['mi', 'km'] as const)
            expect(readDay(dayDraft(unit)(stored), unit, stored)).toEqual({ value: { sessions: stored.sessions } })
        expect(readDay(dayDraft('mi')(undefined), 'mi', undefined)).toEqual({ value: null })
        expect(readDay(dayDraft('mi')(day({ sessions: [] })), 'mi', undefined)).toEqual({ value: { sessions: [] } })
    })
    it('keeps the metres of a session when the one above it goes', () => {
        const stored = day({
            sessions: [
                { sport: 'run', distanceM: miles(4) },
                { sport: 'run', distanceM: { min: 10_000, max: 10_000 } },
            ],
        })
        const draft = dayDraft('mi')(stored)
        expect(readDay({ ...draft, keep: false, sessions: draft.sessions.slice(1) }, 'mi', stored)).toEqual({
            value: { sessions: [stored.sessions[1]] },
        })
    })
    it('keeps a goal that is cut, the first one when it is cut twice, and none when told so', () => {
        const stored = day({ sessions: [long] })
        const cut = { ...dayDraft('mi')(stored), sessions: [{ ...newSession(), distance: '5' }] }
        const five: Session = { sport: 'run', distanceM: miles(5) }
        expect(readDay(cut, 'mi', stored)).toEqual({ value: { sessions: [five], was: [long] } })
        expect(readDay({ ...cut, keep: false }, 'mi', stored)).toEqual({ value: { sessions: [five] } })
        expect(readDay({ ...cut, rest: true }, 'mi', day({ sessions: [five], was: [long] }))).toEqual({
            value: { sessions: [], was: [long] },
        })
        // More than before is no cut, and going back to what it was needs no line through it.
        expect(readDay({ ...cut, sessions: [{ ...newSession(), distance: '15' }] }, 'mi', day({ sessions: [five] }))).toEqual({
            value: { sessions: [{ sport: 'run', distanceM: miles(15) }] },
        })
        expect(readDay(dayDraft('mi')(day({ sessions: [long] })), 'mi', day({ sessions: [five], was: [long] }))).toEqual({
            value: { sessions: [long] },
        })
    })
    it('says what it cannot read', () => {
        const typed = (change: object) => readDay({ rest: false, keep: true, sessions: [{ ...newSession(), ...change }] }, 'mi', undefined)
        expect(typed({ distance: 'far' })).toMatchObject({ problem: expect.stringContaining('distance') })
        expect(typed({ time: 'long' })).toMatchObject({ problem: expect.stringContaining('time') })
        expect(typed({ type: 'a\u202eb' })).toHaveProperty('problem')
        // A distance typed before the sport was changed to the gym does not count.
        expect(typed({ sport: 'gym', distance: 'far' })).toEqual({ value: { sessions: [{ sport: 'gym' }] } })
    })
})

describe('strides', () => {
    const having = (strides: Session['strides']): Session => ({ sport: 'run', distanceM: miles(6), type: 'General aerobic', strides })
    it('come back as they were, whatever their length is given in', () => {
        for (const strides of [
            { count: 6, when: 'after', distanceM: 100 },
            { count: 1, when: 'before', durationSec: 20 },
            { count: 20, when: 'after' },
            { count: 4, when: 'before', distanceM: 91.44 },
        ] as const) {
            const stored = day({ sessions: [having(strides), { sport: 'gym' }] })
            for (const unit of ['mi', 'km'] as const)
                expect(readDay(dayDraft(unit)(stored), unit, stored)).toEqual({ value: { sessions: stored.sessions } })
        }
        expect(dayDraft('mi')(day({ sessions: [having({ count: 6, when: 'before', durationSec: 20 })] })).sessions[0]?.strides).toEqual({
            count: '6',
            when: 'before',
            length: '20',
            by: 's',
        })
    })
    const read = (change: object, sport: Session['sport'] = 'run') =>
        readDay({ rest: false, keep: true, sessions: [{ ...newSession(sport), strides: { ...newStrides, ...change } }] }, 'mi', undefined)
    it('begin as six of 100 m after the run', () => {
        expect(read({})).toEqual({ value: { sessions: [{ sport: 'run', strides: { count: 6, when: 'after', distanceM: 100 } }] } })
        expect(read({ length: ' ', when: 'before' })).toEqual({
            value: { sessions: [{ sport: 'run', strides: { count: 6, when: 'before' } }] },
        })
        expect(read({ length: '20', by: 's' })).toMatchObject({ value: { sessions: [{ strides: { durationSec: 20 } }] } })
    })
    it('say what cannot be read', () => {
        const problem = 'Enter strides such as 6, each 100 m or 20 s.'
        for (const wrong of [
            { count: '0' },
            { count: '21' },
            { count: 'six' },
            { count: '' },
            { count: '2.5' },
            { length: '401' },
            { length: '0' },
            { length: 'far' },
            { length: '121', by: 's' },
        ])
            expect(read(wrong), JSON.stringify(wrong)).toEqual({ problem })
    })
    it('go when the run becomes something else, also when they could not be read', () => {
        expect(read({}, 'ride')).toEqual({ value: { sessions: [{ sport: 'ride' }] } })
        expect(read({ count: 'six' }, 'gym')).toEqual({ value: { sessions: [{ sport: 'gym' }] } })
    })
})

describe('a week', () => {
    const stored = week({ goals: { run: miles(45, 50), swim: { min: 2000, max: 2000 } }, phase: 'Endurance', down: true, note: 'Easy.' })
    it('comes back as it was, and is gone when nothing is left', () => {
        const { goals, phase, down, note } = stored
        for (const unit of ['mi', 'km'] as const)
            expect(readWeek(weekDraft(unit)(stored), unit, stored)).toEqual({ value: { goals, phase, down, note } })
        expect(readWeek(weekDraft('mi')(undefined), 'mi', undefined)).toEqual({ value: null })
    })
    it('keeps the goal from before a cut', () => {
        const draft = weekDraft('mi')(stored)
        expect(readWeek({ ...draft, goals: { ...draft.goals, run: '38' } }, 'mi', stored)).toMatchObject({
            value: { goals: { run: miles(38) }, was: { run: miles(45, 50) } },
        })
        // Cut again, and the swim with it: each keeps what it was first.
        const twice = week({ goals: { run: miles(38), swim: { min: 2000, max: 2000 } }, was: { run: miles(45, 50) } })
        expect(readWeek({ ...draft, goals: { run: '30', ride: '', swim: '' } }, 'mi', twice)).toMatchObject({
            value: { goals: { run: miles(30) }, was: { run: miles(45, 50), swim: { min: 2000, max: 2000 } } },
        })
        expect(readWeek({ ...draft, goals: { ...draft.goals, run: '55' } }, 'mi', stored)).not.toHaveProperty('value.was')
        expect(readWeek({ ...draft, goals: { ...draft.goals, run: '?' } }, 'mi', stored)).toHaveProperty('problem')
    })
    it('names a phase through to the next one', () => {
        const rows = ['', '', '', 'Taper', ''].map((phase, i) => ({
            key: String(i),
            base: undefined,
            draft: { ...weekDraft('mi')(undefined), phase },
        }))
        const phases = (at: number, name: string, from = rows) => namePhase(from, at, name).map(row => row.draft.phase)
        expect(phases(0, 'Base')).toEqual(['Base', 'Base', 'Base', 'Taper', ''])
        expect(phases(1, 'Build', namePhase(rows, 0, 'Base'))).toEqual(['Base', 'Build', 'Build', 'Taper', ''])
        expect(phases(4, 'Rest')).toEqual(['', '', '', 'Taper', 'Rest'])
    })
})

it('reads what the athlete wrote, and leaves their shoes alone', () => {
    const shoe = '8d1f6d2e-6a55-4b8e-9d5c-0a4f4b0f2b11'
    const log = {
        note: 'Good.\nWarm.',
        gym: 'Push',
        chestStrap: true,
        restingHr: 47,
        logged: [{ sport: 'run' as const, distanceM: 10_000, durationSec: 2700, avgHr: 150, shoe }],
    }
    for (const unit of ['mi', 'km'] as const) expect(readLog(logDraft(log, unit), unit)).toEqual({ value: log })
    const empty = logDraft(undefined, 'mi')
    expect(readLog(empty, 'mi')).toEqual({ value: null })
    const typed = (change: object) => readLog({ ...empty, logged: [{ ...newLogged(), ...change }] }, 'mi')
    expect(typed({ distance: '9', time: '1:12:00' })).toEqual({
        value: { logged: [{ sport: 'run', distanceM: 9 * mile, durationSec: 4320 }] },
    })
    for (const change of [{}, { distance: '9-13' }, { distance: '9', time: 'x' }, { distance: '9', avgHr: 'x' }])
        expect(typed(change)).toHaveProperty('problem')
    expect(readLog({ ...empty, restingHr: '300' }, 'mi')).toMatchObject({ problem: expect.stringContaining('heart rate') })
})
