/** Route points keep the time they were recorded, from import to storage, and older recordings gain it. */
import { Encoder } from '@garmin/fitsdk'
import { gzipSync, strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { createApp } from './app'
import { allow, bucket, database, metadata } from './fixture'
import { decodeFit, parseFile } from './files'
import { syncGarmin } from './garmin'
import { segments, shareRoute, accessOf } from './privacy'
import { parseObject, readObject, save } from './store'
import { StoredRoute } from './stored-route'
import { firsts, must } from '../src/testing'

const DB = await database(),
    STREAMS = await bucket()
const env = { DB, STREAMS }
const semicircles = (degrees: number) => Math.round((degrees * 2 ** 31) / 180)
const begin = 1000000000

/** Heads north at 0.001 degrees, about 111 m, a sample. The third one lost its signal. */
function fit(sessions = 1) {
    const encoder = new Encoder()
    // The SDK types omit common fields such as timestamp.
    const write = (message: object) => encoder.writeMesg(message as Parameters<Encoder['writeMesg']>[0])
    for (let i = 0; i < 20 * sessions; i++)
        write({
            mesgNum: 20,
            timestamp: begin + i * 10,
            heartRate: 150,
            enhancedSpeed: 3,
            ...(i === 2 ? {} : { positionLat: semicircles(41 + i / 1000), positionLong: semicircles(-87) }),
        })
    for (let s = 0; s < sessions; s++)
        write({
            mesgNum: 18,
            timestamp: begin + s * 200 + 190,
            startTime: begin + s * 200,
            sport: 'running',
            totalTimerTime: 190,
            totalElapsedTime: 190,
            totalDistance: 2100,
        })
    return encoder.close()
}
const row = (id: string) =>
    DB.prepare('SELECT object_key,summary,quality FROM activities WHERE id=?')
        .bind(id)
        .first<{ object_key: string; summary: string; quality: number }>()
const recording = async (id: string) => readObject(STREAMS, (await row(id))!.object_key)
const timed = async (id: string) =>
    (await recording(id)).route
        .forServer()
        .flat()
        .every(p => p.t !== undefined)

describe('decoding', () => {
    it('gives each FIT position its seconds since the start, on the clock of the samples', () => {
        const [item] = firsts(decodeFit(fit(), 'w', 'UTC'), 1)
        expect(item.route!.map(p => p.t).slice(0, 4)).toEqual([0, 10, 30, 40])
        const seconds = item.streams!.map(s => s.elapsedSec)
        expect(item.route!.every(p => seconds.includes(p.t!))).toBe(true)
        expect(must(item.route![1]).lat).toBeCloseTo(41.001, 6)
    })
    it('counts each session of a FIT file from its own start', () => {
        expect(decodeFit(fit(2), 'w', 'UTC').map(item => must(item.route![0]).t)).toEqual([0, 0])
    })
    it('gives each GPX point its seconds since the first', async () => {
        const point = (lat: number, time: string) => `<trkpt lat="${lat}" lon="1"><time>2026-04-01T01:${time}Z</time></trkpt>`
        const xml = `<gpx><trk><type>running</type><trkseg>${point(10, '00:00')}${point(10.001, '01:00')}</trkseg></trk></gpx>`
        const [item] = firsts(await parseFile(new TextEncoder().encode(xml), 'run.gpx', 'UTC'), 1)
        expect(item.route).toEqual([
            { lat: 10, lng: 1, t: 0 },
            { lat: 10.001, lng: 1, t: 60 },
        ])
    })
    // Requests of the Garmin Worker have a size limit, which a longer point would reach on a shorter workout.
    it('takes no more room than a position without a time did', () => {
        const [item] = firsts(decodeFit(fit(), 'w', 'UTC'), 1)
        const before = (semicircles(41.001) * 180) / 2 ** 31
        expect(JSON.stringify(item.route![1]).length).toBeLessThanOrEqual(JSON.stringify({ lat: before, lng: before }).length)
    })
})

const summary = { sport: 'road_run', durationSec: 600, distanceM: 4000, tzOffsetMinutes: 0 }
const line = (times: boolean, from = 0) =>
    Array.from({ length: 40 }, (_, i) => ({ lat: from + i / 1000, lng: 0, ...(times ? { t: i * 15 } : {}) }))
const samples = (fields: object = { hr: 150, speedMps: 3 }) => Array.from({ length: 40 }, (_, i) => ({ elapsedSec: i * 15, ...fields }))
let hour = 0
const workout = (upstream: string, extra: object = {}) => ({
    ...summary,
    upstream,
    startTimeUtc: new Date(Date.UTC(2026, 2, 1, hour)).toISOString(),
    streams: samples(),
    route: line(false),
    ...extra,
})

describe('storing', () => {
    it('keeps every point with its time', async () => {
        hour += 2
        const [{ id }] = firsts(await save(env, 'mia', 'fit_upload', [workout('timed', { route: line(true) })]), 1)
        const { route, streams } = await recording(id!)
        expect(route.forServer()).toEqual([line(true)])
        expect(streams).toHaveLength(40)
    })
    it('still reads a recording stored without times, and one with', () => {
        const store = (value: object) => {
            const bytes = gzipSync(strToU8(JSON.stringify(value)))
            return parseObject(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length))
        }
        for (const point of [
            { lat: 1, lng: 2 },
            { lat: 1, lng: 2, t: 3 },
        ])
            expect(store({ segments: [[point, point]], streams: [] }).route.forServer()).toEqual([[point, point]])
    })
    it('splits at the hidden ends whether or not there are times', () => {
        const bare = segments(line(false), 300)
        expect(segments(line(true), 300).map(part => part.map(({ lat, lng }) => ({ lat, lng })))).toEqual(bare)
    })
})

describe('importing again', () => {
    const again = async (first: object, second: object, sources = ['garmin', 'garmin']) => {
        hour += 2
        const name = 'again' + hour
        const [{ id }] = firsts(await save(env, 'mia', must(sources[0]), [workout(name, first)]), 1)
        const before = await row(id!)
        const [result] = firsts(await save(env, 'mia', must(sources[1]), [workout(name, second)]), 1)
        expect(result.id).toBe(id)
        return { id: id!, before: before!, after: (await row(id!))!, status: result.status }
    }

    it('gives a stored recording its times', async () => {
        const { id, status } = await again({}, { route: line(true) })
        expect(status).toBe('updated')
        expect(await timed(id)).toBe(true)
    })
    it('does so when the stored one scored higher, and keeps what only its summary knew', async () => {
        const { id, status, after } = await again({ trainingLoad: 88, maxHr: 180 }, { route: line(true) })
        expect(status).toBe('updated')
        expect(await timed(id)).toBe(true)
        expect(JSON.parse(after.summary)).toMatchObject({ trainingLoad: 88, maxHr: 180 })
    })
    it('does so for a recording that came from another provider, if nothing is lost', async () => {
        const { id } = await again({ trainingLoad: 88 }, { route: line(true) }, ['coros', 'garmin'])
        expect(await timed(id)).toBe(true)
    })
    it.each([
        ['has fewer kinds of samples', { streams: samples({ speedMps: 3 }), route: line(true) }],
        ['has a kind of sample in name only', { streams: samples({ speedMps: 3, hr: undefined }), route: line(true) }],
        ['is cut short', { streams: samples().slice(0, 20), route: line(true) }],
        ['has no samples', { streams: [], route: line(true) }],
        ['has less of the route', { route: line(true).slice(0, 20) }],
        ['has no times either', {}],
        ['is only a summary', { streams: [], route: [] }],
    ])('leaves the stored recording when the new one %s', async (_, second) => {
        const { before, after, status } = await again({ trainingLoad: 88 }, second)
        expect(status).toBe('duplicate')
        expect(after.object_key).toBe(before.object_key)
    })
    it('replaces one that has times only by the usual rules', async () => {
        const { before, after } = await again({ trainingLoad: 88, route: line(true) }, { route: line(true) })
        expect(after.object_key).toBe(before.object_key)
    })
    // AGENTS.md: only a stored recording that was actually read may be rewritten.
    it.each(['missing', 'damaged'])('never replaces a %s recording for its times', async state => {
        hour += 2
        const [{ id }] = firsts(await save(env, 'mia', 'garmin', [workout('lost' + state, { trainingLoad: 88 })]), 1)
        const { object_key } = (await row(id!))!
        if (state === 'missing') await STREAMS.delete(object_key)
        else await STREAMS.put(object_key, strToU8('not a recording'))
        const [result] = firsts(await save(env, 'mia', 'garmin', [workout('lost' + state, { route: line(true) })]), 1)
        expect(result.status).toBe('duplicate')
        expect((await row(id!))!.object_key).toBe(object_key)
    })
    it('fails, to be tried again, when storage cannot be read', async () => {
        hour += 2
        const [{ id }] = firsts(await save(env, 'mia', 'garmin', [workout('outage', { trainingLoad: 88 })]), 1)
        const down = {
            DB,
            STREAMS: {
                put: STREAMS.put.bind(STREAMS),
                delete: STREAMS.delete.bind(STREAMS),
                get: async () => {
                    throw Error('Storage down')
                },
            },
        } as unknown as typeof env
        await expect(save(down, 'mia', 'garmin', [workout('outage', { route: line(true) })])).rejects.toThrow('Storage down')
        await save(env, 'mia', 'garmin', [workout('outage', { route: line(true) })])
        expect(await timed(id!)).toBe(true)
    })
})

const origin = 'https://example.org'
const bindings = {
    DB,
    STREAMS,
    ...metadata,
    AUTH_LIMIT: allow,
    INGEST_LIMIT: allow,
    ACCESS_AUD: 'test',
    ACCESS_ISSUER: origin,
    ASSETS: { fetch: async () => new Response() },
    GARMIN_ENABLED: '1',
}
const app = createApp(metadata, async () => 'zoe@example.org')

describe('the Garmin Worker', () => {
    const provider = async (url: string) => {
        if (url.endsWith('/token')) return new Response('temporary')
        if (url.includes('/download')) return new Response(zipSync({ 'w.fit': fit() }))
        if (!url.includes('/activitylist')) return Response.json([])
        return Response.json([
            {
                activityId: '42',
                activityType: { typeKey: 'running' },
                duration: 190,
                distance: 2100,
                startTimeGMT: new Date((begin + 631065600) * 1000).toISOString().slice(0, 19).replace('T', ' '),
                startTimeLocal: new Date((begin + 631065600) * 1000).toISOString().slice(0, 19).replace('T', ' '),
                activityTrainingLoad: 88,
            },
        ])
    }

    // AGENTS.md: a new field waits until the dashboard says it understands it.
    it('sends point times only to a dashboard that asks for them, so either Worker can deploy first', async () => {
        const run = async (offer: object) => {
            const routes: object[][] = []
            await syncGarmin(
                {
                    GARMIN_PERSONAL_API_KEY: 'synthetic',
                    SPLIT_TOKEN: 'synthetic',
                    SPLIT: {
                        fetch: async (req: Request) => {
                            const body = await req.json<{ items?: { route?: object[] }[] }>()
                            for (const item of body.items ?? []) if (item.route) routes.push(item.route)
                            return Response.json(
                                req.url.endsWith('/start')
                                    ? { lease: crypto.randomUUID(), health: false, checked: null, cursor: null, ...offer }
                                    : { results: [{ status: 'created' }] },
                            )
                        },
                    },
                },
                provider,
            )
            return must(routes[0])[0]
        }
        expect(await run({})).not.toHaveProperty('t')
        expect(await run({ history: { target: '2020-01-01', cursor: null, done: true } })).not.toHaveProperty('t')
        expect(await run({ pointTimes: true })).toMatchObject({ t: 0 })
    })

    it('gives an older workout its times when history downloads it again', async () => {
        const { id, token } = await (
            await app.request(
                origin + '/api/tokens',
                {
                    method: 'POST',
                    headers: {
                        origin,
                        'content-type': 'application/json',
                        'x-split-viewer': 'zoe',
                    },
                    body: JSON.stringify({ label: 'Watch', source: 'garmin', health: false }),
                },
                bindings,
            )
        ).json<{ id: string; token: string }>()
        const sync = async (offered: boolean) => {
            await DB.prepare('UPDATE connections SET retry=0,cursor=NULL,checked=NULL WHERE id=?').bind(id).run()
            await syncGarmin(
                {
                    GARMIN_PERSONAL_API_KEY: 'synthetic',
                    SPLIT_TOKEN: token,
                    SPLIT: {
                        fetch: async (req: Request) => {
                            const res = await app.request(req, {}, bindings)
                            if (offered || !req.url.endsWith('/start')) return res
                            const body = await res.json<Record<string, unknown>>()
                            delete body.pointTimes
                            return Response.json(body)
                        },
                    },
                },
                provider,
            )
            const stored = await DB.prepare("SELECT id FROM activities WHERE owner='zoe'").all<{ id: string }>()
            expect(stored.results).toHaveLength(1)
            return must(stored.results[0]).id
        }
        const first = await sync(false)
        expect(await timed(first)).toBe(false)
        expect(await sync(true)).toBe(first)
        const { route, streams } = await recording(first)
        expect(
            route
                .forServer()
                .flat()
                .every(p => p.t !== undefined),
        ).toBe(true)
        expect(streams).toHaveLength(20)
    })
})

describe('sharing', () => {
    const policy = {
        athleteId: 'mia',
        visibility: 'group' as const,
        shareRoutes: true,
        shareHealthMetrics: false,
        privacyZoneRadiusM: 300,
        hideEnds: true,
        categories: ['workouts' as const],
    }
    const parts = [line(true)],
        route = new StoredRoute(parts)
    it('gives the times to their owner only', () => {
        expect(shareRoute(route, accessOf(policy, 'mia'), 300)).toEqual(parts)
        expect(shareRoute(route, accessOf(policy, 'eli'), 300)).toEqual([line(false)])
    })
    it('gives a group nothing without both switches, or when more is hidden than was cut from an older one', () => {
        for (const change of [
            { shareRoutes: false },
            { categories: [] },
            { visibility: 'summary_only' as const },
            { privacyZoneRadiusM: 400 },
        ])
            expect(shareRoute(route, accessOf({ ...policy, ...change }, 'eli'), 300), JSON.stringify(change)).toBeUndefined()
    })
})
