import { Encoder } from '@garmin/fitsdk'
import { gzipSync, strToU8 } from 'fflate'
import { afterEach, expect, it } from 'vitest'
import type { Bindings } from './app'
import { backfill } from './analyze'
import { scheduled } from './coros'
import { decodeFit, parseFile } from './files'
import { database, bucket } from './fixture'
import { syncGarmin } from './garmin'
import { readObject, save } from './store'
import { firsts, must } from '../src/testing'

const DB = await database(),
    STREAMS = await bucket()
const env = { DB, STREAMS }
// 600 s of running at 3 m/s.
const streams = Array.from({ length: 601 }, (_, i) => ({ elapsedSec: i, speedMps: 3, hr: 150, powerW: 200 }))
const run = {
    upstream: 'run',
    sport: 'road_run',
    durationSec: 600,
    distanceM: 1800,
    startTimeUtc: '2026-12-19T12:00:00Z',
    tzOffsetMinutes: 0,
}
type Stored = { best: Record<string, number>; bestPower: Record<string, number>; missing: string[] }
const rows = async () =>
    (await DB.prepare('SELECT activity,version,data FROM analysis').all<{ activity: string; version: number; data: string }>()).results.map(
        x => ({ ...x, data: JSON.parse(x.data) as Stored }),
    )
const forget = () => DB.prepare('DELETE FROM analysis').run()
const key = (id: string) =>
    DB.prepare('SELECT object_key FROM activities WHERE id=?')
        .bind(id)
        .first<string>('object_key')
        .then(x => x!)
afterEach(async () => {
    await DB.prepare('DELETE FROM activities').run()
})

it('analyses a recording when it is saved, once', async () => {
    const [{ id }] = firsts(await save(env, 'mia', 'garmin', [{ ...run, streams }]), 1)
    expect(await rows()).toMatchObject([{ activity: id, version: 2, data: { best: { 600: 3 }, missing: [] } }])
    expect(must((await save(env, 'mia', 'garmin', [{ ...run, streams }]))[0]).status).toBe('duplicate')
    await save(env, 'mia', 'coros', [{ ...run, streams: streams.slice(0, 100) }])
    await save(env, 'mia', 'garmin', [{ ...run, streams: streams.map(x => ({ ...x, speedMps: 4 })) }])
    expect(await rows()).toMatchObject([{ activity: id, data: { best: { 600: 4 } } }])
})

it('drops the analysis when the replacement has no recording', async () => {
    await save(env, 'mia', 'garmin', [{ ...run, streams }])
    await DB.prepare('UPDATE activities SET quality=0').run()
    expect(must((await save(env, 'mia', 'garmin', [run]))[0]).status).toBe('updated')
    expect(await rows()).toEqual([])
})

it('writes nothing for a summary without a recording', async () => {
    await save(env, 'mia', 'garmin', [run])
    expect(await rows()).toEqual([])
    expect(await backfill(env)).toBe(0)
})

it('removes analysis, blocks and history state with the athlete', async () => {
    await DB.prepare("INSERT INTO users(athlete_id,email,role) VALUES('gone','gone@example.org','member')").run()
    await DB.prepare("INSERT INTO athlete_settings(athlete_id) VALUES('gone')").run()
    await save(env, 'gone', 'garmin', [{ ...run, streams }])
    await DB.batch([
        DB.prepare("INSERT INTO connections(id,owner,source) VALUES('link','gone','coros')"),
        DB.prepare("INSERT INTO blocks(id,owner,name,start_day,end_day) VALUES('b','gone','Base','2026-01-01','2026-02-01')"),
        DB.prepare("INSERT INTO history(connection,target) VALUES('link','2023-12-24')"),
        DB.prepare("INSERT INTO waiting(connection,upstream,sport,since) VALUES('link','1',100,0)"),
    ])
    await DB.prepare("DELETE FROM users WHERE athlete_id='gone'").run()
    for (const table of ['analysis', 'blocks', 'history', 'waiting'])
        expect((await DB.prepare('SELECT * FROM ' + table).all()).results, table).toEqual([])
})

it('backfills stored recordings, and again after the analysis changes', async () => {
    await save(env, 'mia', 'garmin', [{ ...run, streams }])
    await forget()
    expect(await backfill(env)).toBe(1)
    expect(await rows()).toMatchObject([{ version: 2, data: { best: { 600: 3 } } }])
    expect(await backfill(env)).toBe(0)
    await DB.prepare("UPDATE analysis SET version=0,data='{}'").run()
    expect(await backfill(env)).toBe(1)
    expect(await rows()).toMatchObject([{ version: 2, data: { best: { 600: 3 } } }])
})

it('reads version 1 results again and keeps cadence as it is', async () => {
    const low = streams.map(x => ({ ...x, cadence: 100 }))
    const [{ id }] = firsts(await save(env, 'mia', 'garmin', [{ ...run, avgCadence: 100, streams: low }]), 1)
    await DB.prepare("UPDATE analysis SET version=1,data=json_remove(data,'$.bestTimes')").run()
    expect(await backfill(env)).toBe(1)
    expect(await rows()).toMatchObject([{ version: 2, data: { bestTimes: { 400: 133.4 } } }])
    const summary = await DB.prepare('SELECT summary FROM activities WHERE id=?').bind(id).first<string>('summary')
    expect(JSON.parse(summary!)).toMatchObject({ avgCadence: 100 })
    expect(must((await readObject(STREAMS, await key(id!))).streams[5]).cadence).toBe(100)
})

it('keeps an older result when its recording can no longer be read', async () => {
    const [{ id }] = firsts(await save(env, 'mia', 'garmin', [{ ...run, streams }]), 1)
    await DB.prepare('UPDATE analysis SET version=1').run()
    await STREAMS.delete(await key(id!))
    expect(await backfill(env)).toBe(1)
    expect(await rows()).toMatchObject([{ version: 2, data: { best: { 600: 3 }, missing: [] } }])
    expect(await backfill(env)).toBe(0)
})

it('reads runs again before other sports, and new recordings before either', async () => {
    const [old] = firsts(await save(env, 'mia', 'garmin', [{ ...run, streams }]), 1)
    await save(env, 'mia', 'garmin', [{ ...run, upstream: 'ride', sport: 'cycling', startTimeUtc: '2026-12-20T12:00:00Z', streams }])
    await DB.prepare('UPDATE analysis SET version=1').run()
    const [fresh] = firsts(
        await save(env, 'mia', 'garmin', [{ ...run, upstream: 'new', startTimeUtc: '2026-12-01T12:00:00Z', streams }]),
        1,
    )
    await DB.prepare('DELETE FROM analysis WHERE activity=?').bind(fresh.id).run()
    const current = async () => (await rows()).filter(x => x.version === 2).map(x => x.activity)
    await backfill(env, 1)
    expect(await current()).toEqual([fresh.id])
    await backfill(env, 1)
    expect((await current()).sort()).toEqual([fresh.id, old.id].sort())
})

it('backfills the newest recordings first, within the limit', async () => {
    const [old] = firsts(await save(env, 'mia', 'garmin', [{ ...run, streams }]), 1)
    const [recent] = firsts(
        await save(env, 'mia', 'garmin', [{ ...run, upstream: 'later', startTimeUtc: '2026-12-20T12:00:00Z', streams }]),
        1,
    )
    await forget()
    expect(await backfill(env, 1)).toBe(1)
    expect((await rows()).map(x => x.activity)).toEqual([recent.id])
    expect(await backfill(env, 1)).toBe(1)
    expect((await rows()).map(x => x.activity).sort()).toEqual([old.id, recent.id].sort())
})

it.each([
    ['missing', (object: string) => STREAMS.delete(object)],
    ['unreadable', (object: string) => STREAMS.put(object, new Uint8Array([1, 2, 3]))],
    ['misshapen', (object: string) => STREAMS.put(object, gzipSync(strToU8('{"streams":1}')))],
])('records a %s recording and does not retry it', async (_name, damage) => {
    const [{ id }] = firsts(await save(env, 'mia', 'garmin', [{ ...run, streams }]), 1)
    await forget()
    await damage(await key(id!))
    expect(await backfill(env)).toBe(1)
    expect(await rows()).toMatchObject([{ data: { missing: ['recording'], best: {} } }])
    expect(await backfill(env)).toBe(0)
})

it('retries a recording that storage could not serve, without holding up the rest', async () => {
    const [bad] = firsts(await save(env, 'mia', 'garmin', [{ ...run, streams }]), 1)
    const [good] = firsts(
        await save(env, 'mia', 'garmin', [{ ...run, upstream: 'later', startTimeUtc: '2026-12-20T12:00:00Z', streams }]),
        1,
    )
    await forget()
    const broken = await key(bad.id!)
    const flaky = {
        put: STREAMS.put.bind(STREAMS),
        delete: STREAMS.delete.bind(STREAMS),
        get: (object: string) => {
            if (object === broken) throw Error('Unavailable')
            return STREAMS.get(object)
        },
    }
    expect(await backfill({ DB, STREAMS: flaky })).toBe(1)
    expect((await rows()).map(x => x.activity)).toEqual([good.id])
    expect(await backfill(env)).toBe(1)
})

it('does not write the analysis of a recording replaced meanwhile', async () => {
    await save(env, 'mia', 'garmin', [{ ...run, streams }])
    await forget()
    const replacing = {
        put: STREAMS.put.bind(STREAMS),
        delete: STREAMS.delete.bind(STREAMS),
        get: async (object: string) => {
            const file = await STREAMS.get(object)
            await save(env, 'mia', 'garmin', [{ ...run, streams: streams.map(x => ({ ...x, speedMps: 4 })) }])
            return file
        },
    }
    expect(await backfill({ DB, STREAMS: replacing })).toBe(0)
    expect(await rows()).toMatchObject([{ data: { best: { 600: 4 } } }])
})

it('backfills from the schedule even with COROS off, and a failure does not stop it', async () => {
    await save(env, 'mia', 'garmin', [{ ...run, streams }])
    await forget()
    const bindings = { DB, STREAMS } as unknown as Bindings
    await scheduled(bindings)
    expect(await rows()).toHaveLength(1)
    const failing = {
        batch: DB.batch.bind(DB),
        prepare: (query: string) => {
            if (query.includes('analysis')) throw Error('no such table')
            return DB.prepare(query)
        },
    } as unknown as D1Database
    await expect(scheduled({ ...bindings, DB: failing })).resolves.toBeUndefined()
})

function fit(sport: string, subSport: string) {
    const encoder = new Encoder(),
        startTime = 1000000000
    // The SDK types omit common fields such as timestamp.
    const write = (message: object) => encoder.writeMesg(message as Parameters<Encoder['writeMesg']>[0])
    for (let i = 0; i <= 90; i++) write({ mesgNum: 20, timestamp: startTime + i, enhancedSpeed: 3, power: 210, heartRate: 150 })
    write({ mesgNum: 18, timestamp: startTime + 90, startTime, totalTimerTime: 90, totalDistance: 270, sport, subSport })
    return encoder.close()
}

it.each(['treadmill', 'indoorRunning', 'virtualActivity'])('marks a run recorded as %s as treadmill', async subSport => {
    const [item] = decodeFit(fit('running', subSport), 't', 'UTC')
    expect(item).toMatchObject({ sport: 'road_run', treadmill: true })
    const [{ id }] = firsts(await save(env, 'mia', 'fit_upload', [item]), 1)
    const summary = await DB.prepare('SELECT summary FROM activities WHERE id=?').bind(id).first<string>('summary')
    expect(JSON.parse(summary!)).toMatchObject({ treadmill: true })
    expect(await rows()).toMatchObject([{ data: { best: {}, bestPower: {} } }])
})

it('leaves an outdoor run and an indoor or virtual ride unmarked', async () => {
    expect(must(decodeFit(fit('running', 'street'), 'r', 'UTC')[0]).treadmill).toBeUndefined()
    for (const subSport of ['virtualActivity', 'indoorCycling'])
        expect(must(decodeFit(fit('cycling', subSport), 'c', 'UTC')[0]).treadmill).toBeUndefined()
    await save(env, 'mia', 'fit_upload', decodeFit(fit('cycling', 'virtualActivity'), 'c', 'UTC'))
    expect(await rows()).toMatchObject([{ data: { bestPower: { 60: 210 } } }])
})

it('marks Garmin treadmill summaries', async () => {
    const sent: Record<string, unknown>[] = []
    const row = { startTimeGMT: '2026-12-19 11:00:00', startTimeLocal: '2026-12-19 06:00:00', duration: 200, distance: 1000 }
    const types = ['treadmill_running', 'indoor_running', 'running', 'indoor_cycling']
    await syncGarmin(
        {
            GARMIN_PERSONAL_API_KEY: 'synthetic',
            SPLIT_TOKEN: 'synthetic',
            SPLIT: {
                fetch: async (req: Request) => {
                    const path = new URL(req.url).pathname.split('/').at(-1)!
                    const body = await req.json<{ items?: Record<string, unknown>[] }>()
                    if (path === 'activities') sent.push(...body.items!)
                    const history = { target: '2023-12-24', cursor: null, done: true }
                    return Response.json(
                        path === 'start'
                            ? { lease: crypto.randomUUID(), health: false, checked: null, cursor: null, history }
                            : { results: [{ status: 'created' }] },
                    )
                },
            },
        },
        async url => {
            if (url.endsWith('/token')) return new Response('temporary')
            if (url.includes('/download')) return new Response('', { status: 404 })
            return Response.json(types.map((typeKey, i) => ({ ...row, activityId: String(i + 1), activityType: { typeKey } })))
        },
    )
    expect(sent.map(x => x.treadmill)).toEqual([true, true, undefined, undefined])
})

const point = (lon: number, second: number, ele = '') =>
    `<trkpt lat="10" lon="${lon}">${ele}<time>2026-04-01T01:00:${String(second).padStart(2, '0')}Z</time></trkpt>`

it('derives GPX speed from the track, except across segment breaks', async () => {
    // 0.001 degrees of longitude at latitude 10 is 109.5 m.
    const xml =
        '<gpx><trk><type>running</type><trkseg>' +
        point(1, 0, '<ele>5</ele>') +
        point(1.001, 30) +
        '</trkseg><trkseg>' +
        point(1.002, 40) +
        point(1.003, 50) +
        '</trkseg></trk></gpx>'
    const [item] = firsts(await parseFile(new TextEncoder().encode(xml), 'run.gpx', 'UTC'), 1)
    expect(item.streams).toEqual([
        { elapsedSec: 0, altitudeM: 5 },
        { elapsedSec: 30, speedMps: 3.65 },
        { elapsedSec: 40 },
        { elapsedSec: 50, speedMps: 10.95 },
    ])
    expect(item.distanceM).toBeCloseTo(219, 0)
    const [{ id }] = firsts(await save(env, 'mia', 'gpx_upload', [item]), 1)
    expect((await readObject(STREAMS, await key(id!))).streams).toEqual(item.streams)
})

it('doubles the single-leg cadence of runs saved before analysis existed, once', async () => {
    const old = streams.map(x => ({ ...x, cadence: 86 }))
    const [saved] = firsts(
        await save(env, 'mia', 'coros', [
            {
                ...run,
                avgCadence: 86,
                streams: old,
                laps: [
                    { distanceM: 900, durationSec: 300, avgCadence: 85 },
                    { distanceM: 900, durationSec: 300 },
                ],
            },
        ]),
        1,
    )
    const id = saved.id!
    const [ride] = firsts(
        await save(env, 'mia', 'coros', [{ ...run, upstream: 'ride', sport: 'cycling', avgCadence: 86, streams: old }]),
        1,
    )
    const stored = async (activity: string) => ({
        summary: JSON.parse((await DB.prepare('SELECT summary FROM activities WHERE id=?').bind(activity).first<string>('summary'))!) as {
            avgCadence: number
        },
        laps: (
            await DB.prepare('SELECT data FROM laps WHERE activity=? ORDER BY position').bind(activity).all<{ data: string }>()
        ).results.map(x => (JSON.parse(x.data) as { avgCadence?: number }).avgCadence),
        cadence: must((await readObject(STREAMS, await key(activity))).streams[0]).cadence,
    })
    const before = await key(id)
    await forget()
    expect(await backfill(env)).toBe(2)
    expect(await stored(id)).toEqual({ summary: expect.objectContaining({ avgCadence: 172 }), laps: [170, undefined], cadence: 172 })
    expect(await stored(ride.id!)).toMatchObject({ summary: { avgCadence: 86 }, cadence: 86 })
    expect(
        await DB.prepare('SELECT key FROM cleanup WHERE key IN (?,?)')
            .bind(before, await key(id))
            .all(),
    ).toMatchObject({ results: [{ key: before }] })
    // A later analysis version must not double it again, even below the threshold.
    await DB.prepare("UPDATE activities SET summary=json_set(summary,'$.avgCadence',100) WHERE id=?").bind(id).run()
    await DB.prepare('UPDATE analysis SET version=0').run()
    await backfill(env)
    expect((await stored(id)).summary.avgCadence).toBe(100)
})

it('leaves cadence that is already in steps per minute', async () => {
    const [saved] = firsts(
        await save(env, 'mia', 'garmin', [{ ...run, avgCadence: 172, streams: streams.map(x => ({ ...x, cadence: 172 })) }]),
        1,
    )
    const id = saved.id!
    const before = await key(id)
    await forget()
    await backfill(env)
    expect(await key(id)).toBe(before)
})

it('never rewrites a recording it could not read, so the original is kept', async () => {
    const [{ id }] = firsts(await save(env, 'mia', 'coros', [{ ...run, avgCadence: 86, streams }]), 1)
    const before = await key(id!)
    await STREAMS.put(before, strToU8('not a recording'))
    await forget()
    await DB.prepare('DELETE FROM cleanup').run()
    expect(await backfill(env)).toBe(1)
    expect(await key(id!)).toBe(before)
    expect((await DB.prepare('SELECT key FROM cleanup').all()).results).toEqual([])
    expect(await rows()).toMatchObject([{ data: { missing: ['recording'] } }])
})

it('leaves no recording behind when a save lands during the cadence repair', async () => {
    const [{ id }] = firsts(
        await save(env, 'mia', 'coros', [{ ...run, avgCadence: 86, streams: streams.map(x => ({ ...x, cadence: 86 })) }]),
        1,
    )
    await forget()
    const original = await key(id!)
    const before = new Set((await STREAMS.list()).objects.map(x => x.key))
    // The repair runs after the second save has read the row and before it writes.
    let repaired = false
    const racing = {
        DB,
        STREAMS: {
            get: (name: string) => STREAMS.get(name),
            delete: (name: string) => STREAMS.delete(name),
            put: async (name: string, data: Uint8Array) => {
                if (!repaired) {
                    repaired = true
                    await backfill(env)
                }
                return STREAMS.put(name, data)
            },
        },
    }
    await save(racing, 'mia', 'coros', [{ ...run, avgCadence: 172, streams: streams.map(x => ({ ...x, cadence: 172 })) }])
    const kept = new Set(
        (await DB.prepare('SELECT object_key key FROM activities UNION SELECT key FROM cleanup').all<{ key: string }>()).results.map(
            x => x.key,
        ),
    )
    const written = (await STREAMS.list()).objects.map(x => x.key).filter(x => !before.has(x))
    expect([original, ...written].filter(x => !kept.has(x))).toEqual([])
    expect(must((await readObject(STREAMS, await key(id!))).streams[0]).cadence).toBe(172)
})
