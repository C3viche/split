import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { shift, todayIn } from '../src/metrics'
import { fuelLimit, raceLimit } from '../src/data'
import type { Race } from '../src/races'
import { createApp } from './app'
import { allow, bucket, database, metadata } from './fixture'

const origin = 'https://example.org'
const DB = await database(),
    STREAMS = await bucket()
const env = { ...metadata, DB, STREAMS, AUTH_LIMIT: allow, INGEST_LIMIT: allow, GARMIN_ENABLED: '1' }
const as = (who: string) => createApp(metadata, async () => who + '@example.org')
const get = async (path: string, who = 'mia') =>
    (await as(who).request(origin + '/api/' + path, { headers: { 'x-split-viewer': who } }, env)).json()
const post = (path: string, body: unknown, who = 'mia', headers: Record<string, string> = {}) =>
    Promise.resolve(
        as(who).request(
            origin + '/api/' + path,
            {
                method: 'POST',
                headers: { origin, 'x-split-viewer': who, 'content-type': 'application/json', ...headers },
                body: JSON.stringify(body),
            },
            env,
        ),
    )
const ahead = (days: number) => shift(todayIn(undefined), days)
const mine = async (who = 'mia') => ((await get('account', who)) as { goal: { weeklyDistanceM?: number; races: Race[] } }).goal
const names = async () => (await mine()).races.map(race => race.event)
const shown = async (who = 'mia') =>
    (
        (await get('dashboard?group=club', who)) as {
            data: { goals: { athleteId: string; event?: string; others?: { event: string }[] }[] }
        }
    ).data.goals.find(goal => goal.athleteId === 'mia')
const add = async (event: string, date?: string, main = false) => {
    const res = await post('races', { race: { event, ...(date ? { date } : {}) }, main })
    expect(res.status).toBe(201)
    return (await res.json<{ id: string }>()).id
}
const store = (goal: object | null) =>
    DB.prepare("UPDATE users SET goal=? WHERE athlete_id='mia'")
        .bind(goal && JSON.stringify(goal))
        .run()

beforeEach(() => store(null))
afterEach(() => store(null))

describe('races', () => {
    it('are added, changed, made main and removed', async () => {
        const city = await add('City marathon', ahead(100)),
            tuneUp = await add('Harbor 10K', ahead(20))
        expect(await names()).toEqual(['City marathon', 'Harbor 10K'])
        expect(await shown()).toEqual({
            athleteId: 'mia',
            event: 'City marathon',
            date: ahead(100),
            others: [{ event: 'Harbor 10K', date: ahead(20) }],
        })
        const race = { event: 'Harbor 10K', date: ahead(21), target: '42:00', raceDistanceM: 10000 }
        expect((await post(`races/${tuneUp}`, { race })).status).toBe(200)
        expect((await mine()).races[1]).toEqual({ ...race, id: tuneUp })
        expect((await post(`races/${tuneUp}/main`, {})).status).toBe(200)
        expect(await names()).toEqual(['Harbor 10K', 'City marathon'])
        expect(((await get('progress')) as { goal: unknown }).goal).toEqual({ ...race, targetSec: 2520 })
        expect((await post(`races/${tuneUp}/delete`, {})).status).toBe(200)
        expect((await mine()).races).toEqual([{ id: city, event: 'City marathon', date: ahead(100) }])
        await add('Trail 50K', ahead(300), true)
        expect(await names()).toEqual(['Trail 50K', 'City marathon'])
    })
    it('keep the one race and weekly distance from before', async () => {
        await store({ weeklyDistanceM: 64000, event: 'City marathon', date: ahead(50), target: '3:05' })
        await add('Harbor 10K', ahead(20))
        expect(await mine()).toEqual({
            weeklyDistanceM: 64000,
            races: [
                { id: 'first', event: 'City marathon', date: ahead(50), target: '3:05' },
                { id: expect.any(String), event: 'Harbor 10K', date: ahead(20) },
            ],
        })
        expect((await post('races/first', { race: { event: 'City marathon' } })).status).toBe(200)
        expect((await post('goal', { weeklyDistanceM: null })).status).toBe(200)
        expect(await mine()).toMatchObject({ races: [{ id: 'first', event: 'City marathon' }, { event: 'Harbor 10K' }] })
        expect(await mine()).not.toHaveProperty('weeklyDistanceM')
        // Where the Worker deployed before this one looks for the race.
        expect(JSON.parse((await DB.prepare("SELECT goal FROM users WHERE athlete_id='mia'").first<string>('goal'))!).event).toBe(
            'City marathon',
        )
    })
    it('move on once the main one has passed, and keep past ones to their owner', async () => {
        await store({
            event: 'Old marathon',
            date: ahead(-3),
            id: 'old',
            others: [
                { id: 'a', event: 'Hill 10K', date: ahead(30) },
                { id: 'b', event: 'Older 5K', date: ahead(-40) },
            ],
        })
        expect(await shown()).toEqual({ athleteId: 'mia', event: 'Hill 10K', date: ahead(30) })
        expect(((await get('progress')) as { goal: { event: string } }).goal.event).toBe('Hill 10K')
        expect(await names()).toEqual(['Old marathon', 'Hill 10K', 'Older 5K'])
        await store({ event: 'Old marathon', date: ahead(-3), id: 'old' })
        await add('Spring half', ahead(60))
        expect(await names()).toEqual(['Spring half', 'Old marathon'])
    })
    it('are not lost when two arrive at once', async () => {
        const all = await Promise.all(['A', 'B', 'C'].map(event => post('races', { race: { event }, main: false })))
        expect(all.map(res => res.status)).toEqual([201, 201, 201])
        expect((await names()).sort()).toEqual(['A', 'B', 'C'])
    })
    it('stop at the limit', async () => {
        await store({
            event: 'R',
            id: '0',
            others: Array.from({ length: raceLimit - 1 }, (_, i) => ({ id: String(i + 1), event: 'R' + i })),
        })
        expect((await post('races', { race: { event: 'One more' }, main: true })).status).toBe(409)
        expect((await mine()).races).toHaveLength(raceLimit)
    })
    it('keep a course and a runner that friends see, and a fuel plan that only their owner does', async () => {
        await DB.prepare("UPDATE athlete_settings SET visibility='group' WHERE athlete_id='mia'").run()
        await add('Town 10K', ahead(20))
        const id = await add('City marathon', ahead(50), true)
        const fuel = [
            { kind: 'drink', at: 0.6 },
            { kind: 'gel', at: 0.2 },
        ]
        expect((await post(`races/${id}/course`, { course: 'london' })).status).toBe(200)
        expect((await post(`races/${id}/fuel`, { fuel })).status).toBe(200)
        expect((await post('runner', { runner: 3 })).status).toBe(200)
        expect((await post('figure', { figure: 2 })).status).toBe(200)
        const race = { event: 'City marathon', date: ahead(50), course: 'london' }
        expect((await mine()).races[0]).toEqual({ ...race, id, fuel: fuel.toReversed() })
        expect(await mine()).toMatchObject({ runner: 3, figure: 2 })
        for (const who of ['mia', 'eli'])
            expect(await shown(who)).toEqual({
                athleteId: 'mia',
                ...race,
                runner: 3,
                figure: 2,
                others: [{ event: 'Town 10K', date: ahead(20) }],
            })
        const theirs = JSON.stringify([await get('dashboard?group=club', 'eli'), await get('progress?athlete=mia&group=club', 'eli')])
        expect(theirs).toContain('london')
        expect(theirs).not.toContain('fuel')

        // Changing the race or the weekly distance leaves them alone, and so does removing every race for the runner.
        await post(`races/${id}`, { race: { event: 'City marathon', date: ahead(51) } })
        await post('goal', { weeklyDistanceM: 5000 })
        expect((await mine()).races[0]).toMatchObject({ course: 'london', fuel: fuel.toReversed() })
        expect(await mine()).toMatchObject({ runner: 3, weeklyDistanceM: 5000 })
        expect((await post(`races/${id}/course`, { course: null })).status).toBe(200)
        expect((await post(`races/${id}/fuel`, { fuel: [] })).status).toBe(200)
        expect((await mine()).races[0]).toEqual({ id, event: 'City marathon', date: ahead(51) })
        await store({ runner: 4 })
        expect(await mine()).toEqual({ runner: 4, races: [] })
    })
    it('keep the sport of a race, and show it to friends', async () => {
        await DB.prepare("UPDATE athlete_settings SET visibility='group' WHERE athlete_id='mia'").run()
        const race = { event: 'Harbor swim', date: ahead(40), sport: 'swim', raceDistanceM: 3000 }
        const { id } = await (await post('races', { race, main: true })).json<{ id: string }>()
        expect((await mine()).races[0]).toEqual({ ...race, id })
        expect(await shown('eli')).toMatchObject(race)
    })
    it('refuse a course, a runner or a fuel plan that is not one', async () => {
        const id = await add('City marathon', ahead(50))
        for (const [path, body] of [
            [`races/${id}/course`, { course: 'atlantis' }],
            [`races/${id}/course`, {}],
            [`races/${id}/fuel`, { fuel: [{ kind: 'gel', at: 1.1 }] }],
            [`races/${id}/fuel`, { fuel: [{ kind: 'cake', at: 0.5 }] }],
            [`races/${id}/fuel`, { fuel: Array.from({ length: fuelLimit + 1 }, () => ({ kind: 'gel', at: 0.5 })) }],
            ['runner', { runner: 0 }],
            ['runner', { runner: 9 }],
            ['figure', { figure: 3 }],
            ['races', { race: { event: 'Chess', sport: 'chess' }, main: false }],
        ] as const)
            expect((await post(path, body)).status).toBe(400)
        expect((await post(`races/${id}/course`, { course: 'london' }, 'eli')).status).toBe(404)
        expect((await post(`races/${id}/fuel`, { fuel: [] }, 'eli')).status).toBe(404)
        // A course that is no longer offered counts as none.
        await store({ event: 'City marathon', date: ahead(50), course: 'atlantis', runner: 2 })
        expect(await shown()).toEqual({ athleteId: 'mia', event: 'City marathon', date: ahead(50), runner: 2 })
    })
    it('belong to their owner, and refuse what is not a race', async () => {
        const id = await add('City marathon', ahead(100))
        for (const [action, body] of [
            ['', { race: { event: 'Taken' } }],
            ['/main', {}],
            ['/delete', {}],
        ] as const) {
            expect((await post(`races/${id}${action}`, body, 'eli')).status).toBe(404)
            expect((await post(`races/${id}${action}`, { ...body, extra: 1 })).status).toBe(400)
            expect((await post(`races/${id}${action}`, body, 'mia', { origin: 'https://evil.org' })).status).toBe(403)
        }
        for (const race of [
            {},
            { date: ahead(1) },
            { event: '' },
            { event: 'x'.repeat(61) },
            { event: 'R', date: 'soon' },
            { event: 'R', raceDistanceM: 0 },
            { event: 'R', raceDistanceM: 500_001 },
            { event: 'R', id: 'x' },
        ])
            expect((await post('races', { race, main: false })).status).toBe(400)
        for (const weeklyDistanceM of [0, 2e6, '5', undefined]) expect((await post('goal', { weeklyDistanceM })).status).toBe(400)
        expect(await names()).toEqual(['City marathon'])
    })
})
