import { beforeEach, describe, expect, it } from 'vitest'
import type { SavedObstacles } from '../src/course/spartan/data'
import { createApp } from './app'
import { allow, bucket, database, metadata } from './fixture'

const origin = 'https://example.org'
const DB = await database(),
    STREAMS = await bucket()
const env = { ...metadata, DB, STREAMS, AUTH_LIMIT: allow, INGEST_LIMIT: allow, GARMIN_ENABLED: '1' }
const as = (who: string) => createApp(metadata, async () => who + '@example.org')
const get = (path: string, who = 'mia') =>
    Promise.resolve(as(who).request(origin + '/api/' + path, { headers: { 'x-split-viewer': who } }, env))
const post = (path: string, body: unknown, who = 'mia', headers: Record<string, string> = {}) =>
    as(who).request(
        origin + '/api/' + path,
        {
            method: 'POST',
            headers: { origin, 'x-split-viewer': who, 'content-type': 'application/json', ...headers },
            body: JSON.stringify(body),
        },
        env,
    )
const answer = async (obstacle: string, value: unknown, who = 'mia') =>
    (await post(`obstacles/${obstacle}/answer`, { answer: value }, who)).status
const pace = async (body: unknown, who = 'mia') => (await post('obstacles/pace', body, who)).status
const saved = async (who = 'mia') => {
    const res = await get('obstacles', who)
    expect(res.status).toBe(200)
    return res.json<SavedObstacles>()
}
const sql = (text: string, ...values: unknown[]) =>
    DB.prepare(text)
        .bind(...values)
        .run()

beforeEach(async () => {
    await sql('DELETE FROM obstacle_answers')
    await sql('DELETE FROM obstacle_pace')
    await sql("DELETE FROM members WHERE owner='mia' OR owner='eli'")
    await sql("INSERT INTO members(group_id,owner,shared) VALUES('club','mia',1),('club','eli',1)")
    await sql("UPDATE athlete_settings SET visibility='group',categories=NULL")
    await sql('UPDATE users SET joined=1')
})

describe('the answers a member saves', () => {
    it('are none at first: nothing is a clear or a miss until it is said', async () => {
        expect(await saved()).toEqual({ answers: {}, speedMps: null, loopM: null })
    })
    it('come back as they were saved, and are taken back with null', async () => {
        expect(await answer('spear', 'misses')).toBe(200)
        expect(await answer('helix', 'clears')).toBe(200)
        expect((await saved()).answers).toEqual({ helix: 'clears', spear: 'misses' })
        // Saying it again changes it and does not make a second row.
        expect(await answer('spear', 'clears')).toBe(200)
        expect(await answer('helix', null)).toBe(200)
        expect((await saved()).answers).toEqual({ spear: 'clears' })
        expect(await DB.prepare('SELECT count(*) n FROM obstacle_answers').first('n')).toBe(1)
    })
    it('refuse an obstacle there is none of, a third answer, and anything else in the request', async () => {
        for (const [obstacle, value] of [
            ['moat', 'clears'],
            ['spear', 'maybe'],
            ['spear', 1],
            ['spear', undefined],
            ['', 'clears'],
        ] as const)
            expect(await answer(obstacle, value), `${obstacle} ${String(value)}`).toBe(obstacle === '' ? 404 : 400)
        expect((await post('obstacles/spear/answer', { answer: 'clears', owner: 'eli' })).status).toBe(400)
        expect((await saved()).answers).toEqual({})
    })
    it('keep the pace and the penalty loop, each on its own', async () => {
        expect(await pace({ speedMps: 3.7 })).toBe(200)
        expect(await saved()).toMatchObject({ speedMps: 3.7, loopM: null })
        expect(await pace({ loopM: 100 })).toBe(200)
        expect(await saved()).toMatchObject({ speedMps: 3.7, loopM: 100 })
        // Null goes back to what Split works out.
        expect(await pace({ speedMps: null })).toBe(200)
        expect(await saved()).toMatchObject({ speedMps: null, loopM: 100 })
    })
    it('refuse a pace nobody runs, a loop there is none of, and a request that changes nothing', async () => {
        for (const body of [
            { speedMps: 0.5 },
            { speedMps: 12 },
            { speedMps: '4' },
            { loopM: 150 },
            { loopM: 0 },
            {},
            { speedMps: 4, extra: 1 },
            [],
        ])
            expect(await pace(body), JSON.stringify(body)).toBe(400)
        expect(await saved()).toEqual({ answers: {}, speedMps: null, loopM: null })
    })
    it('are changed only through the usual checks', async () => {
        for (const headers of [{ origin: 'https://evil.example' }, { 'x-split-viewer': 'eli' }, { 'content-type': 'text/plain' }] as Record<
            string,
            string
        >[])
            expect((await post('obstacles/spear/answer', { answer: 'clears' }, 'mia', headers)).status, JSON.stringify(headers)).toBe(403)
        expect((await saved()).answers).toEqual({})
    })
    it('are left out when this page does not know the obstacle', async () => {
        await sql(
            "INSERT INTO obstacle_answers(owner,obstacle,answer,changed) VALUES('mia','tyrolean','misses',1),('mia','spear','clears',1)",
        )
        expect((await saved()).answers).toEqual({ spear: 'clears' })
    })
})

describe('who can see them', () => {
    const secret = { speedMps: 4.321, loopM: 300 as const }
    beforeEach(async () => {
        await answer('spear', 'misses')
        await answer('olympus', 'clears')
        await pace(secret)
    })
    it('is the member alone: another member is asked for nothing of theirs, even when they ask for them', async () => {
        for (const path of ['obstacles', 'obstacles?athlete=mia', 'obstacles?owner=mia&athlete=mia&group=club'])
            expect(await (await get(path, 'eli')).json(), path).toEqual({ answers: {}, speedMps: null, loopM: null })
        expect(await saved()).toMatchObject({ answers: { spear: 'misses', olympus: 'clears' }, ...secret })
    })
    it('is nowhere in what a friend in the same group can read, with everything shared', async () => {
        await sql("UPDATE athlete_settings SET visibility='group',categories=?", JSON.stringify(['workouts', 'mileage', 'heartRate']))
        await sql('UPDATE members SET share_plan=1')
        const day = (shift: number) => new Date(Date.now() + shift * 86_400_000).toISOString().slice(0, 10),
            span = `from=${day(-3)}&to=${day(3)}`
        const paths = [
            'dashboard?group=club',
            'dashboard',
            'progress?athlete=mia&group=club',
            'progress?athlete=mia',
            'lab?athlete=mia',
            'targets?athlete=mia',
            'group-targets?group=club',
            `plans?group=club&${span}`,
            'plan/sharing',
            'workouts',
            'account',
        ]
        for (const path of paths) {
            const res = await get(path, 'eli')
            // A path that is not answered would prove nothing.
            expect(res.status, path).toBe(200)
            const text = await res.text()
            expect(text.length, path).toBeGreaterThan(10)
            expect(text, path).not.toMatch(/4\.321|olympus|"spear"|obstacle/i)
        }
    })
    it('stays with the member who wrote it: someone else saving changes only their own', async () => {
        await answer('spear', 'clears', 'eli')
        await pace({ speedMps: 2.5 }, 'eli')
        expect(await saved('eli')).toMatchObject({ answers: { spear: 'clears' }, speedMps: 2.5, loopM: null })
        expect(await saved()).toMatchObject({ answers: { spear: 'misses', olympus: 'clears' }, ...secret })
    })
    it('is only ever read with a viewer: nobody who is not signed in is given anything', async () => {
        const res = await createApp(metadata, () => Promise.reject(Error('Not signed in'))).request(origin + '/api/obstacles', {}, env)
        expect(res.status).toBeGreaterThanOrEqual(401)
        expect(await res.text()).not.toContain('4.321')
    })
})
