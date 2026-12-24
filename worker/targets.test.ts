import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TargetStatus } from '../src/analysis/targets'
import { categories, defaultCategories } from '../src/data'
import { shift } from '../src/metrics'
import { createApp } from './app'
import { allow, bucket, database, metadata } from './fixture'
import { resolveMatch, save } from './store'
import { recordTargets } from './targets'
import { must } from '../src/testing'

const origin = 'https://example.org'
const DB = await database()
const STREAMS = await bucket()
const env = { ...metadata, DB, STREAMS, AUTH_LIMIT: allow, INGEST_LIMIT: allow, GARMIN_ENABLED: '1' }
// Seeded: mia (admin) and eli share "club"; eli and zoe share "other"; dev is in no group.
const as = (who: string) => createApp(metadata, async () => who + '@example.org')
const get = (path: string, who = 'mia') => as(who).request(origin + '/api/' + path, { headers: { 'x-split-viewer': who } }, env)
const post = (path: string, body: unknown, who = 'mia') =>
    as(who).request(
        origin + '/api/' + path,
        { method: 'POST', headers: { origin, 'x-split-viewer': who, 'content-type': 'application/json' }, body: JSON.stringify(body) },
        env,
    )

const today = new Date().toISOString().slice(0, 10)
const ago = (days: number) => shift(today, -days)
const mile = 1609.344
/** 1,600 seconds of running at one speed. */
const recording = (speedMps: number) => Array.from({ length: 1601 }, (_, elapsedSec) => ({ elapsedSec, speedMps }))
const add = async (upstream: string, day: string, extra: object = {}, owner = 'mia', source = 'garmin') =>
    must(
        (
            await save({ DB, STREAMS }, owner, source, [
                {
                    upstream,
                    sport: 'road_run',
                    durationSec: 1600,
                    distanceM: 5000,
                    startTimeUtc: day + 'T12:00:00Z',
                    tzOffsetMinutes: 0,
                    ...extra,
                },
            ])
        )[0],
    ).id!

const total = { kind: 'milestone', measure: 'distance', amount: 10_000, start: ago(30) }
const speed = { kind: 'speed', distanceM: mile, seconds: 420, start: ago(30) }
async function create(target: object, who = 'mia') {
    const res = await post('targets', target, who)
    expect(res.status).toBe(201)
    return (await res.json<{ id: string }>()).id
}
async function list(query = '', who = 'mia') {
    const res = await get('targets' + query, who)
    expect(res.status).toBe(200)
    return res.json<{ targets: TargetStatus[]; standing: boolean }>()
}
const one = async (id: string) => (await list()).targets.find(x => x.id === id)!
/** Takes back the win as the page shows it. */
const undo = async (id: string, who = 'mia') => {
    const { reached } = (await list('', who)).targets.find(x => x.id === id)!
    return post(`targets/${id}/undo`, { day: reached?.day ?? today, value: reached?.value ?? null }, who)
}
const row = (id: string) => DB.prepare('SELECT reached,value,run,marked,seen,streak FROM targets WHERE id=?').bind(id).first()
const forget = (id: string) => DB.prepare('DELETE FROM activities WHERE id=?').bind(id).run()

beforeEach(async () => {
    await DB.batch([
        ...['targets', 'activities'].map(table => DB.prepare('DELETE FROM ' + table)),
        DB.prepare("UPDATE athlete_settings SET visibility='private',share_health_metrics=0,categories=NULL"),
        DB.prepare('UPDATE members SET shared=1'),
    ])
})
afterEach(async () => {
    await DB.prepare("DELETE FROM users WHERE athlete_id='gone'").run()
})

describe('adding a goal', () => {
    it('lists it with what the runs show', async () => {
        await add('a', ago(3))
        const id = await create({ ...total, name: 'Ten' })
        expect(await list()).toEqual({
            standing: true,
            targets: [
                {
                    id,
                    target: { ...total, name: 'Ten' },
                    current: 5000,
                    week: null,
                    streak: null,
                    reached: null,
                    checking: false,
                    seen: false,
                },
            ],
        })
    })

    it('keeps ten unreached goals at most, also when two arrive at once', async () => {
        for (let i = 0; i < 9; i++) await create(total)
        const both = await Promise.all([post('targets', total), post('targets', total)])
        expect(both.map(x => x.status).sort()).toEqual([201, 409])
        await DB.prepare("UPDATE targets SET reached='2026-01-01' WHERE id=(SELECT id FROM targets LIMIT 1)").run()
        await create(total)
        expect((await post('targets', total)).status).toBe(409)
        // All of them met, though the job that saves wins has not run.
        await add('a', ago(3))
        await add('b', ago(2))
        await create({ ...total, amount: 50_000 })
    })

    it('takes a start from three years back to a year ahead, and an end still to come', async () => {
        const status = async (change: object) => (await post('targets', { ...total, ...change })).status
        expect(await status({ start: ago(1095) })).toBe(201)
        expect(await status({ start: ago(1096) })).toBe(400)
        const next = Number(today.slice(0, 4)) + 1
        expect(await status({ start: next + '-01-01', end: next + '-12-31' })).toBe(201)
        expect(await status({ start: shift(today, 367) })).toBe(400)
        expect(await status({ end: ago(1) })).toBe(400)
        expect(await status({ end: today })).toBe(201)
        expect(await status({ start: shift(today, 5), end: shift(today, 4) })).toBe(400)
        expect(await status({ owner: 'eli' })).toBe(400)
    })

    it('says when it is already met, and stores nothing', async () => {
        await add('a', ago(9), { streams: recording(4) })
        const res = await post('targets', speed)
        expect(res.status).toBe(200)
        expect(await res.json()).toEqual({ met: { day: ago(9), value: 402.4 } })
        expect((await list()).targets).toEqual([])
    })
})

describe('wins', () => {
    it('ignore a run that waits for review, and other sports', async () => {
        const id = await create(total)
        await add('a', ago(5))
        const waiting = await add('b', ago(4))
        await add('ride', ago(3), { sport: 'cycling', distanceM: 40_000 })
        await DB.prepare('UPDATE activities SET pending=1 WHERE id=?').bind(waiting).run()
        expect(await one(id)).toMatchObject({ current: 5000, reached: null })
        expect(await resolveMatch(DB, 'mia', waiting, null)).toBe(true)
        expect(await one(id)).toMatchObject({ current: 10_000, reached: { day: ago(4), value: null, marked: false } })
    })

    it('are saved with the day of the run, and only ever move earlier', async () => {
        const id = await create(speed)
        const first = await add('a', ago(5), { streams: recording(4) })
        expect(await recordTargets(DB)).toBe(1)
        expect(await row(id)).toMatchObject({ reached: ago(5), value: 402.4, run: first })
        await add('b', ago(2), { streams: recording(4.2) })
        expect(await recordTargets(DB)).toBe(0)
        const older = await add('c', ago(20), { streams: recording(3.9) })
        expect(await one(id)).toMatchObject({ reached: { day: ago(20) } })
        expect(await recordTargets(DB)).toBe(1)
        expect(await row(id)).toMatchObject({ reached: ago(20), run: older })
    })

    it('stay when the run is deleted', async () => {
        const id = await create(speed),
            run = await add('a', ago(5), { streams: recording(4) })
        await recordTargets(DB)
        await forget(run)
        await recordTargets(DB)
        expect(await one(id)).toMatchObject({ current: null, reached: { day: ago(5), value: 402.4 } })
    })

    it('keep the best streak when a week is taken away', async () => {
        const id = await create({ kind: 'habit', measure: 'runs', amount: 1, weeks: 10, start: ago(35) })
        const runs = [await add('a', ago(21)), await add('b', ago(14))]
        await recordTargets(DB)
        expect(await row(id)).toMatchObject({ streak: 2 })
        await forget(must(runs[0]))
        await recordTargets(DB)
        expect(await one(id)).toMatchObject({ streak: 2, reached: null })
    })

    it('are told once', async () => {
        const id = await create(speed)
        await add('a', ago(5), { streams: recording(4) })
        expect(await one(id)).toMatchObject({ seen: false })
        expect((await post(`targets/${id}/seen`, {})).status).toBe(200)
        expect(await one(id)).toMatchObject({ seen: true, reached: { day: ago(5) } })
    })

    it('are saved once the athlete has been told, and never told when there are none', async () => {
        const id = await create(speed)
        expect((await post(`targets/${id}/seen`, {})).status).toBe(409)
        const run = await add('a', ago(5), { streams: recording(4) })
        expect((await post(`targets/${id}/seen`, {})).status).toBe(200)
        await forget(run)
        expect(await one(id)).toMatchObject({ seen: true, reached: { day: ago(5), value: 402.4 } })
    })

    it('say while older runs still have to be read for their times', async () => {
        const id = await create(speed),
            other = await create(total)
        await add('a', ago(5), { streams: recording(3) })
        expect(await one(id)).toMatchObject({ checking: false })
        await DB.prepare('UPDATE analysis SET version=1').run()
        expect(await one(id)).toMatchObject({ checking: true })
        expect(await one(other)).toMatchObject({ checking: false })
    })
})

describe('taking a win back', () => {
    it('leaves that run out for good, for that goal alone', async () => {
        const id = await create(speed),
            other = await create({ ...speed, seconds: 410 })
        await add('a', ago(5), { streams: recording(4) })
        await recordTargets(DB)
        await post(`targets/${id}/seen`, {})
        expect(await (await undo(id)).json()).toEqual({ reached: false })
        await recordTargets(DB)
        expect(await one(id)).toMatchObject({ current: null, reached: null, seen: false })
        expect(await one(other)).toMatchObject({ reached: { day: ago(5) } })
        await add('b', ago(2), { streams: recording(4) })
        expect(await one(id)).toMatchObject({ reached: { day: ago(2) } })
    })

    it('holds when the runs were read just before', async () => {
        const id = await create(speed)
        await add('a', ago(5), { streams: recording(4) })
        // Take it back between the reading and the saving.
        let undone = false
        const slow = new Proxy(DB, {
            get(db, key) {
                if (key === 'batch')
                    return async (statements: D1PreparedStatement[]) => {
                        if (!undone) {
                            undone = true
                            await undo(id)
                        }
                        return db.batch(statements)
                    }
                const value = Reflect.get(db, key) as unknown
                return typeof value === 'function' ? (value.bind(db) as unknown) : value
            },
        })
        await recordTargets(slow)
        expect(undone).toBe(true)
        expect(await row(id)).toMatchObject({ reached: null })
    })

    it('takes back only the win that was shown', async () => {
        const id = await create(speed)
        await add('a', ago(5), { streams: recording(4) })
        const shown = { day: ago(5), value: 402.4 }
        // An older run arrives while the page is open.
        await add('b', ago(9), { streams: recording(3.9) })
        expect((await post(`targets/${id}/undo`, shown)).status).toBe(409)
        expect(await DB.prepare('SELECT count(*) n FROM target_exclusions').first('n')).toBe(0)
        expect((await undo(id)).status).toBe(200)
        expect(await one(id)).toMatchObject({ reached: { day: ago(5) } })
        expect((await undo(id)).status).toBe(200)
        expect((await post(`targets/${id}/undo`, shown)).status).toBe(409)
    })

    it('counts a total again, and clears the streak', async () => {
        const id = await create(total)
        await add('a', ago(5))
        const second = await add('b', ago(4))
        await recordTargets(DB)
        expect(await (await undo(id)).json()).toEqual({ reached: true })
        await recordTargets(DB)
        await forget(second)
        expect(await (await undo(id)).json()).toEqual({ reached: false })
        const habit = await create({ kind: 'habit', measure: 'runs', amount: 1, weeks: 10, start: ago(35) })
        await DB.prepare('UPDATE targets SET streak=10,reached=? WHERE id=?').bind(ago(3), habit).run()
        expect(await (await undo(habit)).json()).toEqual({ reached: false })
        expect(await row(habit)).toMatchObject({ streak: 0 })
    })
})

describe('marking a goal', () => {
    it('is for speed goals, on a day the goal covers', async () => {
        const id = await create({ ...speed, end: shift(today, 5) }),
            other = await create(total)
        const mark = async (id: string, day: string) => (await post(`targets/${id}/mark`, { day })).status
        expect(await mark(other, ago(1))).toBe(400)
        expect(await mark(id, ago(31))).toBe(400)
        expect(await mark(id, shift(today, 2))).toBe(400)
        expect(await mark(id, ago(3))).toBe(200)
        expect(await mark(id, ago(2))).toBe(400)
        // A recorded win does not take its place.
        await add('a', ago(5), { streams: recording(4) })
        await recordTargets(DB)
        expect(await one(id)).toMatchObject({ reached: { day: ago(3), value: null, marked: true } })
        expect(await (await undo(id)).json()).toEqual({ reached: true })
        expect(await one(id)).toMatchObject({ reached: { day: ago(5), marked: false } })
    })
})

describe('who sees a goal', () => {
    const share = (visibility: string, chosen: string[] | null) =>
        DB.prepare(
            `UPDATE athlete_settings SET visibility=?,categories=?
        WHERE athlete_id='eli'`,
        )
            .bind(visibility, chosen && JSON.stringify(chosen))
            .run()
    const peer = (who = 'mia') => get('targets?athlete=eli', who)

    it('is only its owner until they share it', async () => {
        await create(total, 'eli')
        await add('a', ago(3), {}, 'eli')
        for (const [visibility, chosen] of [
            ['private', defaultCategories],
            ['summary_only', defaultCategories],
        ] as const) {
            await share(visibility, [...chosen])
            expect((await peer()).status, visibility).toBe(404)
        }
        await share('group', null)
        expect(await (await peer()).json()).toEqual({ targets: [], standing: false })
        await share(
            'group',
            categories.filter(x => x !== 'goal'),
        )
        expect(await (await peer()).json()).toEqual({ targets: [], standing: true })
        await share('group', [...categories])
        expect((await peer('dev')).status).toBe(404)
        await DB.prepare("UPDATE members SET shared=0 WHERE owner='eli'").run()
        expect((await peer()).status).toBe(404)
    })

    it('shows how far along it is only with the workouts', async () => {
        const id = await create(total, 'eli')
        await add('a', ago(3), {}, 'eli')
        await add('b', ago(2), {}, 'eli')
        const blank = { id, target: total, current: null, week: null, streak: null, reached: null, checking: null, seen: null }
        await share('group', ['goal'])
        expect(await (await peer()).json()).toEqual({ targets: [blank], standing: false })
        await share('group', ['goal', 'workouts'])
        expect(await (await peer()).json()).toEqual({
            standing: true,
            targets: [{ ...blank, current: 10_000, reached: { day: ago(2), value: null, marked: false } }],
        })
    })

    it('does not let anyone else change it', async () => {
        await share('group', [...categories])
        const id = await create(speed, 'eli')
        expect((await post(`targets/${id}/mark`, { day: today })).status).toBe(400)
        for (const [action, body] of [
            ['undo', { day: today, value: null }],
            ['seen', {}],
            ['delete', {}],
        ] as const)
            expect((await post(`targets/${id}/${action}`, body)).status, action).toBe(404)
        expect(await row(id)).toMatchObject({ reached: null, seen: 0 })
        expect((await post(`targets/${id}/delete`, {}, 'eli')).status).toBe(200)
        expect(await row(id)).toBeNull()
    })

    it('goes with the account', async () => {
        await DB.prepare("INSERT INTO users(athlete_id,email,role) VALUES('gone','gone@example.org','member')").run()
        await DB.prepare("INSERT INTO athlete_settings(athlete_id) VALUES('gone')").run()
        const id = await create(speed, 'gone')
        await add('a', ago(3), { streams: recording(4) }, 'gone')
        await undo(id, 'gone')
        expect(await DB.prepare('SELECT count(*) n FROM target_exclusions').first('n')).toBe(1)
        await DB.prepare("DELETE FROM users WHERE athlete_id='gone'").run()
        for (const table of ['targets', 'target_exclusions'])
            expect(await DB.prepare('SELECT count(*) n FROM ' + table).first('n'), table).toBe(0)
    })
})
