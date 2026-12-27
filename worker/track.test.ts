import { beforeEach, describe, expect, it } from 'vitest'
import { must } from '../src/testing'
import type { SavedWorkout, TrackPlan } from '../src/track/types'
import { createApp } from './app'
import { allow, bucket, database, metadata } from './fixture'

const origin = 'https://example.org'
const DB = await database(),
    STREAMS = await bucket()
const env = { ...metadata, DB, STREAMS, AUTH_LIMIT: allow, INGEST_LIMIT: allow, GARMIN_ENABLED: '1' }
const as = (who: string) => createApp(metadata, async () => who + '@example.org')
const path = '/api/track/workouts'
const post = async (rest: string, body: unknown, who = 'mia', headers: Record<string, string> = {}) =>
    as(who).request(
        origin + path + rest,
        {
            method: 'POST',
            headers: { origin, 'x-split-viewer': who, 'content-type': 'application/json', ...headers },
            body: JSON.stringify(body),
        },
        env,
    )
const status = async (rest: string, body: unknown, who = 'mia') => (await post(rest, body, who)).status

const plan: TrackPlan = {
    ...{ reps: 6, repM: 800, restBy: 'time', restM: 200, restSec: 90, stand: false },
    ...{ startM: 0, kind: null, lapSec: null, field: 'soccer' },
}
const list = async (who = 'mia') => {
    const res = await as(who).request(origin + path, { headers: { 'x-split-viewer': who } }, env)
    expect(res.status).toBe(200)
    return res.json<SavedWorkout[]>()
}
async function add(name: string, who = 'mia', given = plan) {
    const res = await post('', { name, plan: given }, who)
    expect(res.status).toBe(201)
    return res.json<{ id: string; changed: number }>()
}
const insert = (id: string, changed: number, { owner = 'mia', data = JSON.stringify(plan) } = {}) =>
    DB.prepare('INSERT INTO track_workouts(id,owner,name,data,changed) VALUES(?,?,?,?,?)').bind(id, owner, id, data, changed)
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

beforeEach(async () => {
    await DB.prepare('DELETE FROM track_workouts').run()
})

describe('saved workouts', () => {
    it('are none at first, and come back as they were saved', async () => {
        expect(await list()).toEqual([])
        const before = Date.now()
        const { id, changed } = await add('  Tuesday “800s” 🏃🏽‍♀️ ')
        expect(changed).toBeGreaterThanOrEqual(before)
        expect(changed).toBeLessThanOrEqual(Date.now())
        expect(await list()).toEqual([{ id, name: 'Tuesday “800s” 🏃🏽‍♀️', plan, changed }])
    })

    it('are listed by their newest change', async () => {
        await DB.batch([insert(uuid(1), 1000), insert(uuid(2), 3000), insert(uuid(3), 2000)])
        expect((await list()).map(x => x.id)).toEqual([uuid(2), uuid(3), uuid(1)])
        expect(await status('/' + uuid(1), { name: 'Later', plan, was: 1000 })).toBe(200)
        expect((await list()).map(x => x.id)).toEqual([uuid(1), uuid(2), uuid(3)])
    })

    it('take another name and plan', async () => {
        const { id, changed } = await add('One'),
            other = await add('Other')
        const next: TrackPlan = { ...plan, reps: 4, repM: 1609.344, stand: true, kind: 'vo2', lapSec: 88.5, field: 'football' }
        const res = await post('/' + id, { name: 'Two', plan: next, was: changed })
        expect(res.status).toBe(200)
        const answer = await res.json<{ ok: true; changed: number }>()
        expect(answer).toEqual({ ok: true, changed: expect.any(Number) as number })
        const saved = await list()
        expect(saved.find(x => x.id === id)).toEqual({ id, name: 'Two', plan: next, changed: answer.changed })
        expect(saved.find(x => x.id === other.id)).toMatchObject({ name: 'Other', plan })
    })

    it('are not overwritten by a page that read them before the last change', async () => {
        const { id, changed } = await add('One')
        const first = await post('/' + id, { name: 'Two', plan, was: changed })
        const now = (await first.json<{ changed: number }>()).changed
        // Also within the same millisecond.
        expect(now).toBeGreaterThan(changed)
        const stale = await post('/' + id, { name: 'Three', plan, was: changed })
        expect(stale.status).toBe(409)
        expect(await stale.json()).toEqual({ error: 'Workout changed' })
        expect(must((await list())[0]).name).toBe('Two')
        expect(await status('/' + id, { name: 'Three', plan, was: now })).toBe(200)
    })

    it('have a newer time after a change even when the clock went back', async () => {
        const ahead = Date.now() + 3_600_000
        await insert(uuid(1), ahead).run()
        expect(await status('/' + uuid(1), { name: 'Two', plan, was: ahead })).toBe(200)
        expect(must((await list())[0]).changed).toBe(ahead + 1)
    })

    it('can be deleted, once', async () => {
        const { id, changed } = await add('One')
        const other = await add('Other')
        expect(await status(`/${id}/delete`, { all: true })).toBe(400)
        expect(await status(`/${id}/delete`, {})).toBe(200)
        expect((await list()).map(x => x.id)).toEqual([other.id])
        expect(await status(`/${id}/delete`, {})).toBe(404)
        expect(await status('/' + id, { name: 'One', plan, was: changed })).toBe(404)
    })

    it('stop at 50 for each member', async () => {
        await DB.batch(Array.from({ length: 49 }, (_, i) => insert(uuid(i), i + 1)))
        // Two at once cannot both be the fiftieth.
        const both = await Promise.all([post('', { name: 'A', plan }), post('', { name: 'B', plan })])
        expect(both.map(x => x.status).sort()).toEqual([201, 400])
        const full = await post('', { name: 'C', plan })
        expect(full.status).toBe(400)
        expect(await full.json()).toEqual({ error: 'Too many workouts' })
        expect(await list()).toHaveLength(50)
        expect(await status('/' + uuid(0), { name: 'Still changes', plan, was: 1 })).toBe(200)
        await add('Theirs', 'eli')
        expect(await status(`/${uuid(1)}/delete`, {})).toBe(200)
        await add('Room again')
    })

    it('leave out one whose stored plan cannot be read, and keep it', async () => {
        await DB.batch([
            insert(uuid(1), 1),
            insert(uuid(2), 2, { data: '{' }),
            insert(uuid(3), 3, { data: JSON.stringify({ ...plan, laps: 4 }) }),
        ])
        expect((await list()).map(x => x.id)).toEqual([uuid(1)])
        expect(await DB.prepare('SELECT count(*) n FROM track_workouts').first('n')).toBe(3)
    })
})

describe('a workout of someone else', () => {
    // mia and eli share a group.
    it('is not there, and cannot be changed or deleted', async () => {
        const { id, changed } = await add('Theirs', 'eli')
        expect(await list()).toEqual([])
        for (const target of [id, uuid(9)]) {
            const change = await post('/' + target, { name: 'Mine', plan, was: changed })
            expect(change.status).toBe(404)
            expect(await change.json()).toEqual({ error: 'Not found' })
            expect(await status('/' + target, { name: 'Mine', plan, was: changed - 1 })).toBe(404)
            expect(await status(`/${target}/delete`, {})).toBe(404)
        }
        expect(await list('eli')).toEqual([{ id, name: 'Theirs', plan, changed }])
    })
})

describe('what is refused', () => {
    it('is anything but a name and a plan', async () => {
        const { id, changed } = await add('One')
        const short = { ...plan, field: undefined }
        for (const [name, given] of [
            [' ', plan],
            ['x'.repeat(61), plan],
            ['a\u202eb', plan],
            [undefined, plan],
            ['One', undefined],
            ['One', JSON.stringify(plan)],
            ['One', short],
            ['One', { ...plan, laps: 4 }],
            ['One', { ...plan, reps: 51 }],
        ]) {
            expect(await status('', { name, plan: given }), JSON.stringify([name, given])).toBe(400)
            expect(await status('/' + id, { name, plan: given, was: changed }), JSON.stringify([name, given])).toBe(400)
        }
        expect(await status('', { name: 'One', plan, owner: 'eli' })).toBe(400)
        // A change has to say what it was read with.
        for (const was of [undefined, null, '1', 1.5]) expect(await status('/' + id, { name: 'Two', plan, was })).toBe(400)
        expect(await list()).toEqual([{ id, name: 'One', plan, changed }])
    })

    it('is a change from anywhere but the signed-in page', async () => {
        const { id, changed } = await add('One')
        for (const headers of [{ origin: 'https://evil.org' }, { 'x-split-viewer': 'eli' }, { 'content-type': 'text/plain' }] as Record<
            string,
            string
        >[]) {
            expect((await post('', { name: 'Two', plan }, 'mia', headers)).status).toBe(403)
            expect((await post('/' + id, { name: 'Two', plan, was: changed }, 'mia', headers)).status).toBe(403)
            expect((await post(`/${id}/delete`, {}, 'mia', headers)).status).toBe(403)
        }
        expect(await list()).toEqual([{ id, name: 'One', plan, changed }])
    })
})

it('goes with the account, and only that one’s', async () => {
    await add('Going', 'dev')
    const { id } = await add('Staying')
    const res = await as('dev').request(
        origin + '/api/delete',
        {
            method: 'POST',
            headers: { origin, 'x-split-viewer': 'dev', 'content-type': 'application/json' },
            body: JSON.stringify({ confirm: 'DELETE' }),
        },
        env,
    )
    expect(res.status).toBe(200)
    expect((await DB.prepare('SELECT id FROM track_workouts').all()).results).toEqual([{ id }])
})
