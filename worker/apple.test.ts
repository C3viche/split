import { beforeEach, expect, it } from 'vitest'
import { appleTime, readWorkout } from './apple'
import { createApp } from './app'
import { readObject } from './store'
import { allow, bucket, database, metadata } from './fixture'
import { analyzeWorkout } from '../src/analysis/workout'
import { must } from '../src/testing'

const DB = await database(),
    STREAMS = await bucket()
const origin = 'https://example.org'
const env = { ...metadata, DB, STREAMS, AUTH_LIMIT: allow, INGEST_LIMIT: allow, APPLE_ENABLED: '1', GARMIN_ENABLED: '1' }
const as = (who: string) => createApp(metadata, async () => who + '@example.org')

async function member(path: string, body: unknown = {}, who = 'zoe', bindings: object = env) {
    return as(who).request(
        origin + '/api/' + path,
        { method: 'POST', headers: { origin, 'x-split-viewer': who, 'content-type': 'application/json' }, body: JSON.stringify(body) },
        bindings,
    )
}
const connect = async (who = 'zoe') => (await (await member('apple/connect', {}, who)).json<{ token: string }>()).token
/** As the phone sends it: no cookie, no Origin, and nobody signed in. */
const phone = (token: string, body: unknown, options: { path?: string; type?: string; bindings?: object } = {}) =>
    createApp(metadata, async () => Promise.reject(new Error('Not signed in'))).request(
        origin + '/api/ingest/' + (options.path ?? 'apple'),
        {
            method: 'POST',
            headers: { authorization: 'Bearer ' + token, 'content-type': options.type ?? 'application/json' },
            body: typeof body === 'string' ? body : JSON.stringify(body),
        },
        options.bindings ?? env,
    )
const send = (workouts: unknown[]) => ({ data: { workouts, metrics: [] } })
const stored = async (who = 'zoe') =>
    (await DB.prepare('SELECT * FROM activities WHERE owner=? ORDER BY start').bind(who).all<{ summary: string; object_key: string }>())
        .results
const mine = async (who = 'zoe') => (await stored(who)).map(row => JSON.parse(row.summary) as Record<string, unknown>)

// The documented Version 2 format. The clock runs five hours behind UTC.
const clock = (seconds: number) =>
    new Date(Date.UTC(2026, 11, 20, 7) + seconds * 1000).toISOString().slice(0, 19).replace('T', ' ') + ' -0500'
const every = <T>(seconds: number, step: number, make: (at: number) => T) =>
    Array.from({ length: Math.floor(seconds / step) + 1 }, (_, i) => make(i * step))
const run = (seconds = 1800, more: object = {}) => ({
    id: '6F1B0C9E-0D0F-4B52-9C53-3C0A6C9E1A01',
    name: 'Outdoor Run',
    start: clock(0),
    end: clock(seconds),
    duration: seconds,
    location: 'Outdoor',
    isIndoor: false,
    distance: { qty: 3, units: 'mi' },
    elevationUp: { qty: 100, units: 'ft' },
    heartRate: { min: { qty: 90, units: 'count/min' }, avg: { qty: 150, units: 'count/min' }, max: { qty: 171, units: 'count/min' } },
    stepCadence: { qty: 172, units: 'count/min' },
    heartRateData: every(seconds, 5, at => ({ date: clock(at), Min: 150, Avg: 150, Max: 150, units: 'count/min', source: 'Watch' })),
    route: every(seconds, 1, at => ({
        latitude: 41.9 + at * 2.4e-5,
        longitude: -87.6,
        altitude: 180,
        speed: 2.7,
        horizontalAccuracy: 4,
        timestamp: clock(at),
    })),
    metadata: { anything: [1, { nested: true }] },
    ...more,
})
beforeEach(() => DB.batch(['DELETE FROM activities', "DELETE FROM ingest_tokens WHERE source='apple'"].map(sql => DB.prepare(sql))))

it('reads the time with its zone, from a 24-hour and a 12-hour clock', () => {
    expect(appleTime('2024-02-06 07:00:00 -0800')).toEqual({ time: Date.UTC(2024, 1, 6, 15), zone: -480 })
    expect(appleTime('2024-02-06 7:00:00\u202fPM +0530')).toEqual({ time: Date.UTC(2024, 1, 6, 13, 30), zone: 330 })
    expect(appleTime('2024-02-06 12:00:00 AM +0000').time).toBe(Date.UTC(2024, 1, 6))
    for (const wrong of ['', '2024-02-06', '2024-02-06 07:00:00', 'yesterday', '2024-13-40 07:00:00 -0800'])
        expect(() => appleTime(wrong)).toThrow()
})

it('imports a run with its route, heart rate, local time and units', async () => {
    const reply = await phone(await connect(), send([run()]))
    expect(reply.status).toBe(200)
    expect(await reply.json()).toEqual({ received: 1, imported: 1, updated: 0, unchanged: 0, review: 0, skipped: 0 })
    const [saved] = await mine()
    expect(saved).toMatchObject({
        source: 'apple_health',
        sport: 'road_run',
        startTimeUtc: '2026-12-20T12:00:00.000Z',
        tzOffsetMinutes: -300,
        durationSec: 1800,
        avgHr: 150,
        maxHr: 171,
        avgCadence: 172,
    })
    expect(must(saved).distanceM).toBeCloseTo(4828.03, 1)
    expect(must(saved).elevationGainM).toBeCloseTo(30.48, 2)
    expect(must(saved).treadmill).toBeUndefined()
})

it('fills heart rate in between readings, so the analysis covers the whole run', () => {
    const { streams = [], sport } = readWorkout(run())
    expect(streams).toHaveLength(1801)
    expect(streams.every(sample => sample.hr === 150)).toBe(true)
    const result = analyzeWorkout({ sport, streams })
    expect(result.missing).toEqual([])
    expect(Object.keys(result.best).length).toBeGreaterThan(0)
    // A sensor that stopped is a gap, not a steady heart.
    const lost = readWorkout(run(1800, { heartRateData: [{ date: clock(0), Avg: 140 }] })).streams ?? []
    expect(lost.filter(sample => sample.hr !== undefined)).toHaveLength(61)
})

it('takes the same days again without adding anything, and a route that came late', async () => {
    const token = await connect()
    await phone(token, send([run(1800, { route: [], heartRateData: [] })]))
    expect(await (await phone(token, send([run()]))).json()).toMatchObject({ imported: 0, updated: 1 })
    expect(await (await phone(token, send([run()]))).json()).toMatchObject({ imported: 0, updated: 0, unchanged: 1 })
    // The app's settings were changed, and the route is not lost.
    await phone(token, send([run(1800, { route: [] })]))
    const rows = await stored()
    expect(rows).toHaveLength(1)
    const { route } = await readObject(STREAMS, must(rows[0]).object_key)
    expect(route.forServer().flat().length).toBeGreaterThan(1000)
})

it('joins a workout that a Garmin recorded too', async () => {
    const { save } = await import('./store')
    await save(env, 'zoe', 'garmin', [
        {
            upstream: '77',
            sport: 'road_run',
            startTimeUtc: '2026-12-20T12:00:20.000Z',
            tzOffsetMinutes: -300,
            durationSec: 1790,
            distanceM: 4800,
        },
    ])
    await phone(await connect(), send([run()]))
    expect(await stored()).toHaveLength(1)
})

it('keeps an indoor run a treadmill run, and a ride without a distance as cardio', () => {
    const indoor = { route: undefined, isIndoor: true, location: 'Indoor' }
    const treadmill = readWorkout(run(1800, { ...indoor, name: 'Indoor Run' }))
    expect(treadmill).toMatchObject({ sport: 'road_run', treadmill: true })
    // No gap is long enough to read as a pause.
    expect(treadmill.streams).toHaveLength(361)
    const ride = readWorkout(
        run(1800, {
            ...indoor,
            name: 'Indoor Cycling',
            distance: undefined,
            cyclingPower: every(1800, 5, at => ({ date: clock(at), qty: 210, units: 'W' })),
        }),
    )
    expect(ride.sport).toBe('cardio')
    expect(ride.streams?.[100]).toMatchObject({ hr: 150, powerW: 210 })
    expect(ride.avgCadence).toBeUndefined()
})

it('names the sports Apple names', () => {
    const names = {
        'Outdoor Run': 'road_run',
        Running: 'road_run',
        'Outdoor Cycle': 'cycling',
        Cycling: 'cycling',
        'Outdoor Walk': 'walking',
        Hiking: 'hiking',
        'Pool Swim': 'swimming',
        'Open Water Swim': 'swimming',
        'Traditional Strength Training': 'strength',
        'Functional Strength Training': 'strength',
        'High Intensity Interval Training': 'hiit',
        Yoga: 'yoga',
        Rower: 'rowing',
        'Stair Stepper': 'stairs',
        Pickleball: 'pickleball',
    }
    expect(Object.fromEntries(Object.keys(names).map(name => [name, readWorkout(run(600, { name })).sport]))).toEqual(names)
})

it('drops positions and speeds the phone does not trust', () => {
    const route = [
        { latitude: 41.9, longitude: -87.6, speed: -1, horizontalAccuracy: 5, timestamp: clock(0) },
        { latitude: 0, longitude: 0, speed: 3, horizontalAccuracy: -1, timestamp: clock(1) },
        { latitude: 41.9001, longitude: -87.6, speed: 3, horizontalAccuracy: 5, timestamp: clock(2) },
        { latitude: 41.9001, longitude: -87.6, speed: 3, horizontalAccuracy: 5, timestamp: clock(2) },
        { latitude: 41.9002, longitude: -87.6, speed: 3, horizontalAccuracy: 5, timestamp: clock(9000) },
    ]
    const item = readWorkout(run(1800, { route }))
    expect(item.route?.map(point => point.t)).toEqual([0, 2])
    expect(item.streams?.map(sample => sample.speedMps)).toEqual([undefined, 3])
})

it('skips one workout it cannot read and stores the others', async () => {
    const odd = [run(1800, { distance: { qty: 3, units: 'leagues' } }), run(1800, { start: 'soon' })]
    const good = run(900, { id: '6F1B0C9E-0D0F-4B52-9C53-3C0A6C9E1A02' })
    expect(await (await phone(await connect(), send([...odd, good]))).json()).toMatchObject({ received: 3, imported: 1, skipped: 2 })
})

it('says what to change in the app, and takes an export with nothing in it', async () => {
    const token = await connect()
    const answer = async (body: unknown, type?: string) => {
        const res = await phone(token, body, { type })
        return [res.status, JSON.stringify(await res.json())] as const
    }
    expect((await answer(send([])))[0]).toBe(200)
    expect((await answer({ data: { metrics: [] } }))[0]).toBe(200)
    expect(await answer(send([{ name: 'Running', start: clock(0), end: clock(60) }]))).toEqual([400, expect.stringContaining('Version 2')])
    expect(await answer('PK', 'application/zip')).toEqual([400, expect.stringContaining('JSON')])
    expect(await answer('not json')).toEqual([400, expect.stringContaining('JSON')])
    expect(await answer(send(Array.from({ length: 201 }, () => run(60))))).toEqual([413, expect.stringContaining('Batch Requests')])
    expect(await answer(' '.repeat(16 * 1024 * 1024 + 1))).toEqual([413, expect.stringContaining('Batch Requests')])
})

it('opens only its own door, and only for its own member', async () => {
    const token = await connect()
    for (const path of ['start', 'activities', 'finish', 'apple/more']) expect((await phone(token, {}, { path })).status).toBe(401)
    expect((await phone('split_' + '0'.repeat(64), send([run()]))).status).toBe(401)
    // A Garmin importer token cannot send Apple workouts.
    const garmin = (await (await member('tokens', { label: 'Garmin', source: 'garmin' }, 'dev')).json<{ token: string }>()).token
    expect((await phone(garmin, send([run()]))).status).toBe(401)
    await phone(token, send([run()]))
    for (const who of ['mia', 'eli', 'dev']) expect(await stored(who)).toHaveLength(0)
    // It signs nobody in.
    const res = await createApp(metadata, async () => Promise.reject(new Error('No'))).request(
        origin + '/api/dashboard',
        { headers: { authorization: 'Bearer ' + token } },
        env,
    )
    expect(res.status).toBe(403)
})

it('stores only a hash, replaces the old token, and stops when disconnected', async () => {
    const first = await connect(),
        second = await connect()
    expect(JSON.stringify((await DB.prepare('SELECT * FROM ingest_tokens').all()).results)).not.toContain(second)
    expect((await phone(first, send([]))).status).toBe(401)
    expect((await phone(second, send([run()]))).status).toBe(200)
    expect((await member('apple/disconnect', {}, 'dev')).status).toBe(404)
    expect((await phone(second, send([]))).status).toBe(200)
    // Works while sync is off.
    expect((await member('apple/disconnect', {}, 'zoe', { ...env, APPLE_ENABLED: '0' })).status).toBe(200)
    expect((await phone(second, send([]))).status).toBe(401)
    expect(await stored()).toHaveLength(1)
})

it('is off unless it is turned on', async () => {
    const token = await connect()
    for (const APPLE_ENABLED of ['0', '', undefined]) {
        const bindings = { ...env, APPLE_ENABLED }
        expect((await phone(token, send([run()]), { bindings })).status).toBe(503)
        expect((await member('apple/connect', {}, 'zoe', bindings)).status).toBe(403)
    }
    expect(await stored()).toHaveLength(0)
})

it('tells the member when the phone last sent something, and keeps the token out of the Garmin list', async () => {
    const read = async (path: string) =>
        (await as('zoe').request(origin + '/api/' + path, { headers: { 'x-split-viewer': 'zoe' } }, env)).json<Record<string, unknown>>()
    expect((await read('connections')).apple).toEqual({ on: true, link: null })
    const token = await connect()
    expect((await read('connections')).apple).toEqual({ on: true, link: { used: null } })
    await phone(token, send([]))
    expect((await read('connections')).apple).toEqual({ on: true, link: { used: expect.any(Number) as number } })
    expect((await read('settings')).tokens).toEqual([])
})
