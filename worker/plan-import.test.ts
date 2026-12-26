import { beforeEach, describe, expect, it } from 'vitest'
import type { Plan } from '../src/plan'
import { createApp } from './app'
import { allow, bucket, database, metadata } from './fixture'

const origin = 'https://example.org'
const DB = await database(),
    STREAMS = await bucket()
const env = { ...metadata, DB, STREAMS, AUTH_LIMIT: allow, INGEST_LIMIT: allow, GARMIN_ENABLED: '1' }
const send = (path: string, init: RequestInit = {}, who = 'mia') =>
    Promise.resolve(
        createApp(metadata, async () => who + '@example.org').request(
            origin + '/api/' + path,
            { ...init, headers: { 'x-split-viewer': who, ...init.headers } },
            env,
        ),
    )
const post = (body: unknown, headers: Record<string, string> = { origin }) =>
    send('plan/logs', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
const logs = async (who = 'mia') => (await (await send('plan?from=2030-01-07&to=2030-01-20', {}, who)).json<Plan>()).logs

beforeEach(async () => {
    await DB.prepare('DELETE FROM day_logs').run()
})

describe('notes of many days', () => {
    const days = [
        { day: '2030-01-08', log: { note: '=1+1', logged: [{ sport: 'run', distanceM: 14484.096, durationSec: 4500, avgHr: 141 }] } },
        { day: '2030-01-09', log: { gym: 'Pull', restingHr: 47, chestStrap: false } },
    ]

    it('are written together, to the viewer alone', async () => {
        const answer = await post({ days })
        expect([answer.status, await answer.json()]).toEqual([200, { written: 2 }])
        expect(await logs()).toEqual(days.map(({ day, log }) => ({ day, ...log })))
        expect(await logs('eli')).toEqual([])
    })

    it('leave what is there alone unless asked, so that a second run changes nothing', async () => {
        await post({ days: days.slice(0, 1) })
        const other = [{ day: '2030-01-08', log: { note: 'Something else' } }, ...days.slice(1)]
        expect(await (await post({ days: other })).json()).toEqual({ written: 1 })
        expect((await logs())?.[0]?.note).toBe('=1+1')
        expect(await (await post({ days: other, replace: true })).json()).toEqual({ written: 2 })
        expect((await logs())?.[0]).toEqual({ day: '2030-01-08', note: 'Something else' })
    })

    it('write nothing when any of them is not right', async () => {
        const [first] = days
        for (const wrong of [
            { days: [] },
            { days: [first, first] },
            { days: [first, { day: '2030-01-09', log: {} }] },
            { days: [first, { day: '2030-13-09', log: { note: 'x' } }] },
            { days: [first, { day: '2030-01-09', log: { restingHr: 5 } }] },
            { days: [first], athlete: 'eli' },
        ])
            expect((await post(wrong)).status).toBe(400)
        expect((await post({ days }, { origin: 'https://elsewhere.example' })).status).toBe(403)
        expect(await logs()).toEqual([])
    })

    it('take two years at once', async () => {
        const many = Array.from({ length: 730 }, (_, i) => ({
            day: new Date(Date.UTC(2030, 0, 7 + i)).toISOString().slice(0, 10),
            log: { note: 'x'.repeat(400) },
        }))
        expect(await (await post({ days: many })).json()).toEqual({ written: 730 })
    })
})
