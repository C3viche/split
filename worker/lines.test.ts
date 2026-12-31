import { gzipSync, strToU8 } from 'fflate'
import { afterEach, expect, it } from 'vitest'
import { unpackLine } from '../src/workouts/line'
import { firsts, must } from '../src/testing'
import { fillLines } from './analyze'
import type { Bindings } from './app'
import { scheduled } from './coros'
import { bucket, database } from './fixture'
import { readObject, replaceRecording, save } from './store'

const DB = await database(),
    STREAMS = await bucket()
const env = { DB, STREAMS }
const streams = [
    { elapsedSec: 0, hr: 150 },
    { elapsedSec: 600, hr: 150 },
]
/** North along a street for 3 km, a point every 11 m. */
const north = (lng = -87.63) => Array.from({ length: 270 }, (_, i) => ({ lat: 41.9 + i * 0.0001, lng }))
const run = {
    upstream: 'run',
    sport: 'road_run',
    durationSec: 900,
    distanceM: 3000,
    startTimeUtc: '2026-12-19T12:00:00Z',
    tzOffsetMinutes: 0,
    route: north(),
}
type Line = { activity: string; object_key: string; version: number; line: string | null; map: string | null; place: string | null }
const lines = async () => (await DB.prepare('SELECT * FROM route_lines').all<Line>()).results
const forget = () => DB.prepare('DELETE FROM route_lines').run()
const key = (id: string) =>
    DB.prepare('SELECT object_key FROM activities WHERE id=?')
        .bind(id)
        .first<string>('object_key')
        .then(x => x!)
async function add(item: object = {}, owner = 'mia', source = 'garmin') {
    const [result] = firsts(await save(env, owner, source, [{ ...run, ...item }]), 1)
    return result.id!
}
const later = { upstream: 'later', startTimeUtc: '2026-12-20T12:00:00Z' }
afterEach(async () => {
    await DB.prepare('DELETE FROM activities').run()
})

it('stores the line of a route along with the workout, without the hidden start and end', async () => {
    const id = await add()
    const [stored] = firsts(await lines(), 1)
    expect(stored).toMatchObject({ activity: id, object_key: await key(id), map: null, place: null })
    const [line] = firsts(unpackLine(stored.line!), 1)
    const [segment] = firsts((await readObject(STREAMS, await key(id))).segments, 1)
    expect(line).toHaveLength(2)
    expect(must(line[0]).lat).toBeCloseTo(must(segment[0]).lat, 4)
    // The first 200 m are hidden.
    expect(must(line[0]).lat).toBeGreaterThan(41.9015)
})

it('replaces the line with the recording, and asks for the town again', async () => {
    const id = await add()
    await DB.prepare("UPDATE route_lines SET map='map',place='Chicago',lat=41.9,lng=-87.6").run()
    await add({ route: north(-105.28) })
    const [stored, ...more] = await lines()
    expect(more).toEqual([])
    expect(stored).toMatchObject({ activity: id, object_key: await key(id), map: null, place: null, lat: null, lng: null })
    expect(must(must(unpackLine(must(stored).line!)[0])[0]).lng).toBe(-105.28)
})

it('removes the line when the replacement has no recording', async () => {
    await add()
    await DB.prepare('UPDATE activities SET quality=0').run()
    await add({ route: undefined })
    expect(await lines()).toEqual([])
    expect(await fillLines(env)).toBe(0)
})

it('removes lines with the athlete', async () => {
    await DB.prepare("INSERT INTO users(athlete_id,email,role) VALUES('gone','gone@example.org','member')").run()
    await DB.prepare("INSERT INTO athlete_settings(athlete_id) VALUES('gone')").run()
    await add({}, 'gone')
    expect(await lines()).toHaveLength(1)
    await DB.prepare("DELETE FROM users WHERE athlete_id='gone'").run()
    expect(await lines()).toEqual([])
})

it('writes the new key when a recording is corrected', async () => {
    const id = await add({ streams })
    const old = await key(id)
    await replaceRecording(env, { id, key: old, sport: 'road_run' }, {}, { segments: [north(-105.28)], streams })
    expect(await key(id)).not.toBe(old)
    const [stored] = firsts(await lines(), 1)
    expect(stored.object_key).toBe(await key(id))
    expect(must(must(unpackLine(stored.line!)[0])[0]).lng).toBe(-105.28)
})

it('makes a line again after an older Worker replaced the recording without it', async () => {
    const id = await add()
    const before = must((await lines())[0])
    await add({ route: north(-105.28) })
    await DB.prepare('UPDATE route_lines SET object_key=?,line=?').bind(before.object_key, before.line).run()
    expect(await fillLines(env)).toBe(1)
    const [stored] = firsts(await lines(), 1)
    expect(stored.object_key).toBe(await key(id))
    expect(must(must(unpackLine(stored.line!)[0])[0]).lng).toBe(-105.28)
    expect(await fillLines(env)).toBe(0)
})

it('makes lines again after the way they are made changes', async () => {
    await add()
    const now = await lines()
    await DB.prepare("UPDATE route_lines SET version=0,line='old'").run()
    expect(await fillLines(env)).toBe(1)
    expect(await lines()).toEqual(now)
})

it('fills in the newest first, within the limit, and says how many it wrote', async () => {
    const old = await add(),
        recent = await add(later)
    await add({
        ...later,
        upstream: 'gym',
        sport: 'strength',
        startTimeUtc: '2026-12-21T12:00:00Z',
        distanceM: undefined,
        route: undefined,
    })
    const now = await lines()
    await forget()
    expect(await fillLines(env, 1)).toBe(1)
    expect((await lines()).map(x => x.activity)).toEqual([recent])
    expect(await fillLines(env)).toBe(1)
    expect((await lines()).map(x => x.activity)).toEqual([recent, old])
    expect(await lines()).toEqual(expect.arrayContaining(now))
    expect(await fillLines(env)).toBe(0)
})

it('remembers that a recording has no route', async () => {
    const id = await add({ route: undefined, streams })
    expect(await lines()).toMatchObject([{ activity: id, line: null }])
    await forget()
    expect(await fillLines(env)).toBe(1)
    expect(await lines()).toMatchObject([{ activity: id, object_key: await key(id), line: null }])
    expect(await fillLines(env)).toBe(0)
})

it.each([
    ['missing', (object: string) => STREAMS.delete(object)],
    ['unreadable', (object: string) => STREAMS.put(object, new Uint8Array([1, 2, 3]))],
    ['misshapen', (object: string) => STREAMS.put(object, gzipSync(strToU8('{"segments":1}')))],
])('does not retry a %s recording, nor write over it', async (_name, damage) => {
    const id = await add()
    const object = await key(id)
    await forget()
    await damage(object)
    const bytes = async () => (await STREAMS.get(object))?.arrayBuffer()
    const before = await bytes()
    await DB.prepare('DELETE FROM cleanup').run()
    expect(await fillLines(env)).toBe(1)
    expect(await lines()).toMatchObject([{ activity: id, line: null }])
    expect(await fillLines(env)).toBe(0)
    expect(await key(id)).toBe(object)
    expect(await bytes()).toEqual(before)
    expect((await DB.prepare('SELECT * FROM cleanup').all()).results).toEqual([])
})

it('changes nothing without storage, and tries again what storage could not serve', async () => {
    const bad = await add(),
        good = await add(later)
    await forget()
    expect(await fillLines({ DB })).toBe(0)
    expect(await lines()).toEqual([])
    const broken = await key(bad)
    const flaky = {
        put: STREAMS.put.bind(STREAMS),
        delete: STREAMS.delete.bind(STREAMS),
        get: (object: string) => {
            if (object === broken) throw Error('Unavailable')
            return STREAMS.get(object)
        },
    }
    expect(await fillLines({ DB, STREAMS: flaky })).toBe(1)
    expect((await lines()).map(x => x.activity)).toEqual([good])
    expect(await fillLines(env)).toBe(1)
})

it('does not write the line of a recording replaced meanwhile', async () => {
    const id = await add()
    await forget()
    const replacing = {
        put: STREAMS.put.bind(STREAMS),
        delete: STREAMS.delete.bind(STREAMS),
        get: async (object: string) => {
            const file = await STREAMS.get(object)
            await add({ route: north(-105.28) })
            return file
        },
    }
    expect(await fillLines({ DB, STREAMS: replacing })).toBe(0)
    const [stored] = firsts(await lines(), 1)
    expect(stored.object_key).toBe(await key(id))
    expect(must(must(unpackLine(stored.line!)[0])[0]).lng).toBe(-105.28)
})

it('fills in from the schedule, and a failure does not stop it', async () => {
    await add()
    await forget()
    const bindings = { DB, STREAMS } as unknown as Bindings
    const failing = {
        batch: DB.batch.bind(DB),
        prepare: (query: string) => {
            if (query.includes('route_lines')) throw Error('no such table')
            return DB.prepare(query)
        },
    } as unknown as D1Database
    await expect(scheduled({ ...bindings, DB: failing })).resolves.toBeUndefined()
    await scheduled(bindings)
    expect(await lines()).toHaveLength(1)
})

it('reads at most ten recordings in one run, whatever they are read for', async () => {
    for (let day = 1; day <= 12; day++)
        await add({ upstream: 'day' + day, startTimeUtc: `2026-11-${String(day).padStart(2, '0')}T12:00:00Z` })
    await DB.batch([
        DB.prepare('DELETE FROM route_lines'),
        DB.prepare('DELETE FROM analysis WHERE activity IN (SELECT id FROM activities LIMIT 4)'),
    ])
    await scheduled({ DB, STREAMS } as unknown as Bindings)
    expect(await lines()).toHaveLength(6)
    await scheduled({ DB, STREAMS } as unknown as Bindings)
    expect(await lines()).toHaveLength(12)
})

const days = async (count: number) => {
    for (let day = 0; day < count; day++)
        await add({ upstream: 'day' + day, startTimeUtc: new Date(Date.UTC(2026, 9, 1 + day, 12)).toISOString() })
}

it('keeps what a run made before it was cut short, and goes on from there', async () => {
    await days(40)
    await forget()
    let saves = 0
    const cut = {
        prepare: DB.prepare.bind(DB),
        batch: (statements: D1PreparedStatement[]) => {
            if (++saves > 1) throw Error('Out of time')
            return DB.batch(statements)
        },
    } as unknown as D1Database
    await expect(fillLines({ DB: cut, STREAMS }, 100)).rejects.toThrow('Out of time')
    expect(await lines()).toHaveLength(25)
    expect(await fillLines(env, 100)).toBe(15)
})
