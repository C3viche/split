import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate'
import { beforeEach, describe, expect, it } from 'vitest'
import { firsts, found, must } from '../src/testing'
import { bucket, database } from './fixture'
import { answerRefill, beginRefill, endRefill, failRefill, listRefills, refillsPerRun, type Run } from './refill'
import { segments } from './privacy'
import { save } from './store'
import { packLine } from '../src/workouts/line'

const DB = await database(),
    STREAMS = await bucket()
const env = { DB, STREAMS }
const run: Run = { id: 'g1', lease: '11111111-1111-4111-8111-111111111111', owner: 'mia', source: 'garmin' }
const whole = Array.from({ length: 400 }, (_, i) => ({ lat: 41.9 + i * 0.0001, lng: -87.63, t: i * 5 }))
const streams = Array.from({ length: 400 }, (_, i) => ({ elapsedSec: i * 5, hr: 140 + (i % 7) }))
const item = (upstream: string, extra: object = {}) => ({
    upstream,
    sport: 'road_run',
    durationSec: 2000,
    distanceM: 4000,
    startTimeUtc: '2026-05-01T12:00:00Z',
    tzOffsetMinutes: 0,
    route: whole,
    streams,
    ...extra,
})
const read = async (key: string) =>
    JSON.parse(strFromU8(gunzipSync(new Uint8Array(await found(await STREAMS.get(key)).arrayBuffer())))) as {
        segments: { lat: number; lng: number }[][]
        streams: unknown[]
    }
const keyOf = (id: string) => DB.prepare('SELECT object_key key FROM activities WHERE id=?').bind(id).first<string>('key')
/** Makes a recording look as an earlier version stored it: cut, with the distance it was cut by. */
async function legacy(id: string, radius = 300) {
    const key = found(await keyOf(id))
    const old = await read(key)
    const cut = segments(old.segments.flat(), radius)
    await STREAMS.put(key, gzipSync(strToU8(JSON.stringify({ ...old, segments: cut }))))
    await DB.batch([
        DB.prepare('UPDATE activities SET radius=? WHERE id=?').bind(radius, id),
        DB.prepare('UPDATE route_lines SET line=? WHERE activity=?').bind(packLine(cut), id),
    ])
    return cut
}
async function add(upstream: string, extra: object = {}) {
    const [{ id }] = firsts(await save(env, 'mia', 'garmin', [item(upstream, extra)]), 1)
    return id!
}
const row = (id: string) =>
    DB.prepare('SELECT radius,object_key key,summary FROM activities WHERE id=?')
        .bind(id)
        .first<{ radius: number; key: string; summary: string }>()
const refills = async () => (await DB.prepare('SELECT * FROM refills').all<{ tries: number; why: string; due: number }>()).results

beforeEach(async () => {
    await DB.batch([
        DB.prepare('DELETE FROM activities'),
        DB.prepare('DELETE FROM connections'),
        DB.prepare("INSERT INTO connections(id,owner,source,lease,expires) VALUES('g1','mia','garmin',?,?)").bind(
            run.lease,
            Date.now() + 240000,
        ),
    ])
})

describe('which recordings are asked for', () => {
    it('lists the cut ones of the source and owner asked about, and no whole one', async () => {
        const cut = await add('100'),
            kept = await add('101')
        await legacy(cut)
        expect(await listRefills(DB, run, 10)).toMatchObject([{ upstream: '100' }])
        expect(await listRefills(DB, { ...run, source: 'coros' }, 10)).toEqual([])
        expect(await listRefills(DB, { ...run, owner: 'eli' }, 10)).toEqual([])
        expect((await row(kept))?.radius).toBe(0)
    })
    it('leaves out treadmill workouts and those without a distance', async () => {
        await legacy(await add('1', { treadmill: true }))
        await legacy(await add('2', { distanceM: undefined, sport: 'strength' }))
        expect(await listRefills(DB, run, 10)).toEqual([])
    })
    it('gives the newest first, and never more than asked', async () => {
        await legacy(await add('1', { startTimeUtc: '2026-01-01T12:00:00Z' }))
        await legacy(await add('2', { startTimeUtc: '2026-03-01T12:00:00Z' }))
        await legacy(await add('3', { startTimeUtc: '2026-02-01T12:00:00Z' }))
        expect((await listRefills(DB, run, 2)).map(x => x.upstream)).toEqual(['2', '3'])
    })
})

describe('putting the whole route in', () => {
    it('keeps the readings, the laps and the summary, and makes the line and the analysis again', async () => {
        const id = await add('100', { laps: [{ index: 1, durationSec: 2000, distanceM: 4000 }] })
        const cut = await legacy(id)
        const before = await row(id)
        const oldLine = await DB.prepare('SELECT line FROM route_lines WHERE activity=?').bind(id).first<string>('line')
        await beginRefill(DB, run, '100')
        await endRefill(env, run, '100', [{ session: 0, route: whole }])
        const after = found(await row(id))
        expect(after.radius).toBe(0)
        expect(after.key).not.toBe(before?.key)
        expect(after.summary).toBe(before?.summary)
        const stored = await read(after.key)
        expect(stored.segments.flat()).toHaveLength(400)
        expect(cut.flat().length).toBeLessThan(400)
        expect(stored.streams).toEqual(streams)
        // The old object is deleted by the sweep, once nothing points to it.
        expect(await DB.prepare('SELECT 1 x FROM cleanup WHERE key=?').bind(found(before).key).first()).not.toBeNull()
        expect((await DB.prepare('SELECT count(*) n FROM laps WHERE activity=?').bind(id).first<number>('n')) ?? 0).toBe(1)
        const line = await DB.prepare('SELECT line,object_key key FROM route_lines WHERE activity=?')
            .bind(id)
            .first<{ line: string; key: string }>()
        expect(line?.key).toBe(after.key)
        expect(line?.line).not.toBe(oldLine)
        expect(await DB.prepare('SELECT 1 x FROM analysis WHERE activity=?').bind(id).first()).not.toBeNull()
        expect(await refills()).toEqual([])
        expect(await listRefills(DB, run, 10)).toEqual([])
    })
    it('never replaces a recording by a route that is missing, shorter or from another one', async () => {
        const id = await add('100')
        await legacy(id)
        const key = found(await keyOf(id))
        for (const route of [[], whole.slice(0, 250), whole.map(p => ({ ...p, lng: p.lng + 1 }))]) {
            await beginRefill(DB, run, '100')
            await endRefill(env, run, '100', [{ session: 0, route }])
            expect(await row(id)).toMatchObject({ radius: 300, key })
        }
        // It will not be asked again, because the source would only send the same recording.
        expect(await refills()).toMatchObject([{ tries: 4, why: 'different' }])
        expect(await listRefills(DB, run, 10)).toEqual([])
    })
    it('leaves a recording that cannot be read as it is', async () => {
        const id = await add('100')
        await legacy(id)
        const key = found(await keyOf(id))
        await STREAMS.put(key, strToU8('damaged'))
        await beginRefill(DB, run, '100')
        await endRefill(env, run, '100', [{ session: 0, route: whole }])
        expect(await row(id)).toMatchObject({ radius: 300, key })
        expect(await refills()).toMatchObject([{ why: 'unreadable' }])
    })
    it('changes nothing once the run has lost its lease', async () => {
        const id = await add('100')
        await legacy(id)
        const key = found(await keyOf(id))
        await DB.prepare('UPDATE connections SET lease=NULL').run()
        await expect(endRefill(env, run, '100', [{ session: 0, route: whole }])).rejects.toThrow()
        await expect(beginRefill(DB, run, '100')).rejects.toThrow()
        expect(await row(id)).toMatchObject({ radius: 300, key })
        expect(await refills()).toEqual([])
    })
    it('does not mark a workout as whole when the source sends no route', async () => {
        const id = await add('100')
        await DB.prepare('UPDATE activities SET radius=300 WHERE id=?').bind(id).run()
        await endRefill(env, run, '100', [{ session: 0, route: [] }])
        // Its stored route is not in what the source sent, so it is neither replaced nor marked.
        expect((await row(id))?.radius).toBe(300)
    })
})

describe('trying again', () => {
    it('counts a try before it is made, and stops after the fourth', async () => {
        await legacy(await add('100'))
        for (let n = 1; n <= 4; n++) {
            await DB.prepare('UPDATE refills SET due=0').run()
            expect(await listRefills(DB, run, 10)).toHaveLength(1)
            await beginRefill(DB, run, '100')
            expect(await refills()).toMatchObject([{ tries: n, why: 'interrupted' }])
        }
        await DB.prepare('UPDATE refills SET due=0').run()
        expect(await listRefills(DB, run, 10)).toEqual([])
    })
    it('waits a day after an attempt that was cut off', async () => {
        await legacy(await add('100'))
        await beginRefill(DB, run, '100')
        expect(await listRefills(DB, run, 10)).toEqual([])
    })
    it('holds back the whole account after a limit, for six hours at least, without counting the try', async () => {
        await legacy(await add('100'))
        await legacy(await add('101', { startTimeUtc: '2026-04-01T12:00:00Z' }))
        await beginRefill(DB, run, '100')
        await failRefill(DB, run, '100', 'limit', 60000)
        const [limited] = await refills()
        expect(limited).toMatchObject({ tries: 0, why: 'limit' })
        expect(must(limited).due - Date.now()).toBeGreaterThan(5.9 * 3600000)
        expect(await listRefills(DB, run, 10)).toEqual([])
        await DB.prepare('UPDATE refills SET due=?')
            .bind(Date.now() - 1)
            .run()
        expect(await listRefills(DB, run, 10)).toHaveLength(2)
    })
    it('follows a longer wish of the source', async () => {
        await legacy(await add('100'))
        await beginRefill(DB, run, '100')
        await failRefill(DB, run, '100', 'limit', 24 * 3600000)
        expect(must((await refills())[0]).due - Date.now()).toBeGreaterThan(23.9 * 3600000)
    })
})

describe('what Split answers the importer', () => {
    it('names at most the agreed number, and counts a try for the first', async () => {
        for (let i = 0; i < refillsPerRun + 5; i++)
            await legacy(await add(String(200 + i), { startTimeUtc: new Date(Date.UTC(2026, 0, 1 + i, 12)).toISOString() }))
        const answer = await answerRefill(env, run, { lease: run.lease })
        expect((answer as { upstreams: string[] }).upstreams).toHaveLength(refillsPerRun)
        expect(await refills()).toHaveLength(1)
    })
    it('refuses a request with anything unknown in it', async () => {
        expect(await answerRefill(env, run, { lease: run.lease, owner: 'eli' })).toBeUndefined()
        expect(await answerRefill(env, run, { lease: run.lease, done: { upstream: '1', routes: [] } })).toBeUndefined()
    })
})
