import { Encoder } from '@garmin/fitsdk'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Bindings } from './app'
import { scheduled, syncCoros } from './coros'
import { database, bucket, metadata, allow } from './fixture'
import { seal } from './oauth'
import { parseFile } from './files'
import { readObject, save } from './store'
import { bodyOf, must } from '../src/testing'

const DB = await database(),
    STREAMS = await bucket(),
    owner = 'mia',
    id = 'coros-link'
const env: Bindings = {
    ...metadata,
    DB,
    STREAMS: STREAMS as unknown as Bindings['STREAMS'],
    AUTH_LIMIT: allow,
    INGEST_LIMIT: allow,
    ACCESS_AUD: 'test',
    ACCESS_ISSUER: 'https://example.org',
    ASSETS: { fetch: async () => new Response() },
    COROS_CLIENT_ID: 'test',
    SPLIT_ORIGIN: 'https://example.org',
    COROS_KEYS: JSON.stringify({ current: 'v1', keys: { v1: btoa('a'.repeat(32)) } }),
}
// Far ahead of SQLite's real clock, which decides whether a lease has expired. A nearby date passes only until that day.
const now = Date.parse('2099-12-23T12:00:00Z'),
    hour = 3600000

// SYNTHETIC values. The layout is THIRD-PARTY: deepak-science/taiga-backend docs/sources.md, recorded from
// mcpus.coros.com on 2026-11-21, including the broken line for a workout without distance. The live flags
// on 2026-12-23 prove only the quoted wrapper, "Sport Records", Duration, Distance, startTimestamp and the ID line.
const entry = (n: number, label: string, sport = 100, extra = '') => `${n}. Outdoor Run — 2026-12-20
   Location: 1. Private place (9 records)
   Time Window: startTimestamp=1766232000 | endTimestamp=1766235600
   Duration: 1:00:00${sport === 400 ? '\n |' : ' | Distance: 10.00 km\n   Average Pace: 6:00 /km |'} Avg HR: 150 bpm
${extra}   LabelId: ${label} | SportType: ${sport}
`
const report = (entries: string[], count = entries.length) =>
    `Sport Records — 2026-11-24 to 2026-12-23 (${count} records)\n========================\n\n${entries.join('\n')}`
const text = (value: string) => ({ content: [{ type: 'text', text: value }], isError: false })
const quoted = (value: string) => text(JSON.stringify(value))
const runs = (...labels: string[]) => quoted(report(labels.map((x, i) => entry(i + 1, x))))
// THIRD-PARTY wording: taiga-backend and strideflux, both from live empty windows.
const none = quoted('No sport records found from 2026-11-24 to 2026-12-23.')
// THIRD-PARTY wording: coroslab/COROS-MCP issue 5.
const anomaly = text('Tool call anomalies detected. High risk of session context pollution or request exceeds the LLM capability boundary.')

const epoch = 631065600,
    ids = ['400000000000002856', '400000000000007616']
// SYNTHETIC recording encoded with the official Garmin FIT SDK.
function recording({
    offset = -300,
    begin = now / 1000 - 86400,
    distance = 10000,
}: { offset?: number | null | number[]; begin?: number; distance?: number } = {}) {
    const encoder = new Encoder(),
        startTime = begin - epoch
    // The SDK types omit common fields such as timestamp.
    const fit = { writeMesg: (message: object) => encoder.writeMesg(message as Parameters<Encoder['writeMesg']>[0]) }
    for (let i = 0; i <= 60; i++)
        fit.writeMesg({
            mesgNum: 20,
            timestamp: startTime + i,
            heartRate: 140 + (i % 5),
            enhancedSpeed: 3,
            positionLat: Math.round(((41 + i / 1000) * 2 ** 31) / 180),
            positionLong: Math.round((-87 * 2 ** 31) / 180),
        })
    fit.writeMesg({ mesgNum: 19, timestamp: startTime + 60, startTime, totalTimerTime: 60, totalDistance: distance, avgHeartRate: 142 })
    fit.writeMesg({
        mesgNum: 18,
        timestamp: startTime + 60,
        startTime,
        totalElapsedTime: 62,
        totalTimerTime: 60,
        totalDistance: distance,
        sport: 'running',
        avgHeartRate: 142,
    })
    for (const minutes of [offset].flat())
        fit.writeMesg({
            mesgNum: 34,
            timestamp: startTime + 62,
            numSessions: 1,
            ...(minutes == null ? {} : { localTimestamp: startTime + 62 + minutes * 60 }),
        })
    return encoder.close()
}
// OFFICIAL shape: MCP 2025-06-18 embedded resource; COROS's tool description promises "binary resources".
// THIRD-PARTY: the leading text item and _meta follow CodeWithCJ/SparkyFitness corosSync.test.ts.
const file = (bytes: Uint8Array, label?: string) => ({
    isError: false,
    content: [
        { type: 'text', text: 'Returned raw FIT file(s).' },
        {
            type: 'resource',
            resource: {
                uri: 'coros://activity-fit-files/x.fit',
                mimeType: 'application/octet-stream',
                ...(label ? { _meta: { labelId: label } } : {}),
                blob: btoa(String.fromCharCode(...bytes)),
            },
        },
    ],
})

type Args = Record<string, string | number>
let calls: { name: string; args: Args }[] = [],
    urls: string[] = []
let tools: Record<string, (args: Args) => object>
function provide(
    records: object | ((args: Args) => object),
    fit: (args: Args) => object = args => file(recording({ begin: now / 1000 - 86400 - ids.indexOf(String(args.labelId)) * 3600 })),
) {
    tools = {
        querySportRecords: args => (typeof records === 'function' ? records(args) : records),
        downloadActivityFitFiles: fit,
        queryDailyHealthData: () => text('private readings'),
    }
}
const downloads = () => calls.filter(x => x.name === 'downloadActivityFitFiles').map(x => x.args)
const link = () =>
    DB.prepare('SELECT state,cursor,checked,retry,failures,lease FROM connections WHERE id=?')
        .bind(id)
        .first<{ state: string; cursor: string | null; checked: number | null; retry: number; failures: number; lease: string | null }>()
        .then(x => x!)
const why = async () => {
    const { cursor } = await link()
    return cursor?.startsWith('{') ? JSON.parse(cursor).why : []
}
const saved = async () =>
    (
        await DB.prepare('SELECT summary FROM activities WHERE owner=? ORDER BY start DESC').bind(owner).all<{ summary: string }>()
    ).results.map(x => JSON.parse(x.summary))
type Waiting = { upstream: string; since?: number; tries?: number; due?: number; history?: number }
const enqueue = (rows: Waiting[]) =>
    DB.batch(
        rows.map(({ upstream, since = now, tries = 0, due = 0, history = 1 }) =>
            DB.prepare('INSERT INTO waiting(connection,upstream,sport,since,tries,due,history) VALUES(?,?,100,?,?,?,?)').bind(
                id,
                upstream,
                since,
                tries,
                due,
                history,
            ),
        ),
    )
const queue = async () =>
    (await DB.prepare('SELECT upstream id,sport,since,tries,due,why,history FROM waiting WHERE connection=? ORDER BY rowid').bind(id).all())
        .results
const past = () => DB.prepare('SELECT target,reached,done FROM history WHERE connection=?').bind(id).first()
const spend = (count: number) =>
    DB.batch(Array.from({ length: count }, () => DB.prepare('INSERT INTO fit_requests VALUES(?,?)').bind(owner, now - hour)))
// The check for new workouts always ends today. Every earlier range is history.
const split =
    (recent: object, older: (args: Args) => object = () => none) =>
    (args: Args) =>
        args.endDate === '20991223' ? recent : older(args)
const listings = () => calls.filter(x => x.name === 'querySportRecords').map(x => [x.args.startDate, x.args.endDate])
function serve() {
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        urls.push(url)
        const { method, id, params } = JSON.parse(bodyOf(init))
        if (method === 'notifications/initialized') return new Response(null, { status: 202 })
        if (method === 'initialize') return Response.json({ jsonrpc: '2.0', id, result: { protocolVersion: '2025-06-18' } })
        calls.push({ name: params.name, args: params.arguments })
        const result = must(tools[params.name])(params.arguments)
        return result instanceof Response ? result : Response.json({ jsonrpc: '2.0', id, result })
    })
}
async function sync() {
    await DB.prepare('UPDATE connections SET retry=0 WHERE id=?').bind(id).run()
    calls = []
    await syncCoros(env, id)
}
beforeEach(async () => {
    vi.useFakeTimers({ now, toFake: ['Date'] })
    const grant = await seal(env, owner, id, JSON.stringify({ access_token: 'synthetic', expires: now + 90 * 24 * hour }))
    // leaseGuard compares with SQLite's real clock, so the lease must outlive it too.
    await DB.prepare("INSERT INTO connections(id,owner,source,credential) VALUES(?,?,'coros',?)").bind(id, owner, grant).run()
    urls = []
    serve()
})
afterEach(async () => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
    for (const table of ['connections', 'activities', 'fit_requests', 'aliases'])
        await DB.prepare(`DELETE FROM ${table} WHERE owner=?`).bind(owner).run()
})

it('imports listed workouts from FIT with their recorded offset, and a second run adds nothing', async () => {
    provide(runs(...ids))
    await sync()
    expect(downloads()).toEqual(ids.map(labelId => ({ labelId, sportType: 100 })))
    const first = await saved()
    expect(first).toHaveLength(2)
    expect(first[0]).toMatchObject({
        source: 'coros',
        sport: 'road_run',
        tzOffsetMinutes: -300,
        distanceM: 10000,
        durationSec: 60,
        elapsedSec: 62,
        avgHr: 142,
        startTimeUtc: '2099-12-22T12:00:00.000Z',
    })
    expect(await DB.prepare('SELECT count(*) n FROM laps').first('n')).toBe(2)
    const key = await DB.prepare('SELECT object_key FROM activities WHERE owner=? LIMIT 1').bind(owner).first<string>('object_key')
    expect((await readObject(STREAMS, key!)).streams).toHaveLength(61)
    expect(await link()).toMatchObject({ state: 'current', cursor: '', checked: now, failures: 0, lease: null })
    await sync()
    expect(downloads()).toEqual([])
    expect(await saved()).toEqual(first)
    expect(await DB.prepare("SELECT count(*) n FROM aliases WHERE source='coros'").first('n')).toBe(2)
})

it('reads an empty window as no workouts', async () => {
    provide(none)
    await sync()
    expect(await link()).toMatchObject({ state: 'empty', cursor: '', checked: now })
})

it('narrows a full text page and resumes the later dates', async () => {
    const ranges: Args[] = [],
        full = report(
            Array.from({ length: 100 }, (_, i) => entry(i + 1, String(i + 1))),
            130,
        )
    provide(args => {
        ranges.push(args)
        return ranges.length === 1 ? quoted(full) : none
    })
    await sync()
    expect(await link()).toMatchObject({ state: 'partial', checked: null })
    await sync()
    expect(ranges.map(x => [x.startDate, x.endDate])).toEqual([
        ['20991124', '20991223'],
        ['20991124', '20991208'],
        ['20991209', '20991223'],
    ])
    expect(downloads()).toEqual([])
    expect(await link()).toMatchObject({ state: 'current', cursor: '', checked: now })
})

it.each([
    ['count', report([entry(1, must(ids[0]))], 2)],
    ['count', report([entry(1, must(ids[0])), entry(3, must(ids[1]))])],
    ['ids', report([entry(1, must(ids[0])), entry(2, 'x')])],
    ['ids', report([entry(1, must(ids[0])), entry(2, must(ids[1]), 100, '   LabelId: 7 | SportType: 100\n')])],
    ['heading', 'Sport Records — private\n' + entry(1, must(ids[0]))],
])('fails closed when the list has a bad %s', async (word, value) => {
    provide(quoted(value))
    await sync()
    const { state, cursor, checked } = await link()
    expect(state).toMatch(new RegExp('^delayed:records_quoted:[a-z:]*' + word + '$'))
    expect({ cursor, checked }).toEqual({ cursor: null, checked: null })
    expect(downloads()).toEqual([])
})

it.each([
    ['fit_no_offset', () => file(recording({ offset: null }))],
    ['fit_no_offset', () => file(recording({ offset: -301 }))],
    ['fit_no_offset', () => file(recording({ offset: 900 }))],
    ['fit_no_offset', () => file(recording({ offset: [-300, -360] }))],
    ['fit_unreadable', () => file(new TextEncoder().encode('private'))],
    ['fit_text', () => text('private details')],
    ['fit_quoted:progress', () => quoted('This activity is still in progress; the FIT file is available after it ends.')],
    ['fit_text:link', () => text('1. x.fit\n https://s3.coros.com/fit/private.fit')],
    ['fit_link', () => ({ content: [{ type: 'resource_link', uri: 'https://s3.coros.com/fit/private.fit', name: 'private' }] })],
    ['fit_other', () => file(recording(), '999')],
    ['fit_many', () => ({ content: [...file(recording()).content, ...file(recording()).content] })],
    ['fit_error', () => ({ content: [{ type: 'text', text: 'private' }], isError: true })],
    ['fit_http', () => new Response('private', { status: 500 })],
] as const)('keeps a workout pending as %s without blocking the next one', async (word, bad) => {
    provide(runs(...ids), args => (args.labelId === ids[0] ? bad() : file(recording())))
    await sync()
    expect(await saved()).toHaveLength(1)
    const row = await link()
    expect(row).toMatchObject({ state: 'partial', checked: now, failures: 0 })
    expect(await why()).toEqual([word])
    expect(row.state + JSON.stringify(await why())).not.toMatch(/private|\d{4}|s3/)
    expect(new Set(urls)).toEqual(new Set(['https://mcpus.coros.com/mcp']))
    // The next check leaves it alone until its retry is due, then imports it, even outside the listed window.
    await sync()
    expect(downloads()).toEqual([])
    vi.setSystemTime(now + 5 * 24 * hour)
    provide(none)
    await sync()
    expect(downloads()).toEqual([{ labelId: ids[0], sportType: 100 }])
    expect(await saved()).toHaveLength(2)
    expect(await link()).toMatchObject({ cursor: '' })
})

it('stops downloading for hours when COROS refuses FIT access', async () => {
    provide(runs(...ids), () => anomaly)
    await sync()
    expect(downloads()).toHaveLength(1)
    expect(await link()).toMatchObject({ state: 'partial', failures: 0, checked: now })
    expect(await why()).toEqual(['fit_text:anomaly'])
    vi.setSystemTime(now + 5 * hour)
    await sync()
    expect(downloads()).toEqual([])
    vi.setSystemTime(now + 7 * hour)
    await sync()
    expect(downloads()).toHaveLength(1)
})

it('imports a long history in small runs within Workers Free query limits', async () => {
    const labels = Array.from({ length: 30 }, (_, i) => '4000000000000' + (10000 + i))
    provide(runs(...labels), args => file(recording({ begin: now / 1000 - 86400 - labels.indexOf(String(args.labelId)) * 7200 })))
    let queries = 0
    // Count each query and unwrap statements again for native batches.
    const native = new WeakMap<object, D1PreparedStatement>()
    const wrap = (s: D1PreparedStatement): D1PreparedStatement => {
        const w = {
            bind: (...a: unknown[]) => wrap(s.bind(...a)),
            first: (...a: []) => {
                queries++
                return s.first(...a)
            },
            all: () => {
                queries++
                return s.all()
            },
            run: () => {
                queries++
                return s.run()
            },
            raw: () => {
                queries++
                return s.raw()
            },
        } as unknown as D1PreparedStatement
        native.set(w, s)
        return w
    }
    const counted = {
        prepare: (q: string) => wrap(DB.prepare(q)),
        batch: (list: D1PreparedStatement[]) => {
            queries++
            return DB.batch(list.map(s => native.get(s)!))
        },
    } as unknown as D1Database
    for (let run = 1; run <= 8; run++) {
        await DB.prepare('UPDATE connections SET retry=0 WHERE id=?').bind(id).run()
        calls = []
        queries = 0
        await scheduled({ ...env, DB: counted })
        expect(downloads().length).toBeLessThanOrEqual(4)
        // One of them looks for heatmaps to make. Making one takes three more, which a run that has them has room for.
        expect(queries).toBeLessThanOrEqual(43)
    }
    expect(await saved()).toHaveLength(30)
    expect(await link()).toMatchObject({ state: 'current', cursor: '' })
    expect(await DB.prepare('SELECT count(*) n FROM fit_requests').first('n')).toBe(30)
})

it('stops at the daily file budget and resumes when it frees up', async () => {
    provide(runs(...ids))
    await DB.batch(Array.from({ length: 47 }, () => DB.prepare('INSERT INTO fit_requests VALUES(?,?)').bind(owner, now - hour)))
    await sync()
    expect(downloads()).toHaveLength(1)
    expect(await why()).toEqual(['fit_budget'])
    vi.setSystemTime(now + 24 * hour)
    await sync()
    expect(await saved()).toHaveLength(2)
})

it('records an attempt before downloading so an interrupted run moves on', async () => {
    let during: unknown[] = []
    provide(runs(...ids), () => {
        throw Error('unused')
    })
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
        const { method, id: rpc, params } = JSON.parse(bodyOf(init))
        if (method === 'initialize') return Response.json({ jsonrpc: '2.0', id: rpc, result: { protocolVersion: '2025-06-18' } })
        if (!params?.name) return new Response(null, { status: 202 })
        if (params.name === 'querySportRecords') return Response.json({ jsonrpc: '2.0', id: rpc, result: runs(...ids) })
        if (!during.length) during = await queue()
        return Response.json({ jsonrpc: '2.0', id: rpc, result: file(recording()) })
    })
    await sync()
    expect(during[0]).toMatchObject({ id: ids[0], tries: 1, why: 'fit_interrupted' })
})

it('keeps the queue when COROS rate limits a download', async () => {
    provide(runs(...ids), () => new Response('', { status: 429, headers: { 'retry-after': '600' } }))
    await sync()
    const row = await link()
    expect(row.state).toBe('delayed:rate_limit')
    expect(row.retry).toBeGreaterThanOrEqual(now + 600000)
    expect(await queue()).toHaveLength(2)
})

it('reports the health reply once without saving it or slowing workouts', async () => {
    await DB.prepare('UPDATE connections SET health=1 WHERE id=?').bind(id).run()
    provide(runs(...ids))
    for (const probes of [1, 0]) {
        await sync()
        expect(calls.filter(x => x.name === 'queryDailyHealthData')).toHaveLength(probes)
        // Every connection imports health, so the probe must not leave all of them looking unfinished.
        expect(await link()).toMatchObject({ state: 'current', failures: 0, checked: now, retry: now + 30000 })
        expect(await why()).toEqual(['health_text'])
    }
    expect(await saved()).toHaveLength(2)
    expect(await DB.prepare("SELECT count(*) n FROM daily WHERE source='coros'").first('n')).toBe(0)
})

it('moves the queue in an old cursor to the table without losing an entry, even when COROS is down', async () => {
    const later = now + 24 * hour
    const old = [
        { id: ids[0], sport: 100, since: now - 3 * 24 * hour, tries: 2, due: later, why: 'fit_text' },
        { id: ids[1], sport: 400, since: now - 2 * hour, tries: 0, due: later },
        // Older than the 35 days a new entry is kept, so it starts that period again.
        { id: '7', sport: 100, since: now - 40 * 24 * hour, tries: 5, due: later, why: 'fit_http' },
    ]
    const moved = old.map((x, i) => ({ why: null, ...x, since: i === 2 ? now : x.since, history: 0 }))
    await DB.prepare("UPDATE connections SET state='partial',checked=?,cursor=? WHERE id=?")
        .bind(now - hour, JSON.stringify({ waiting: old, hold: now + hour, why: ['fit_text', 'fit_http'] }), id)
        .run()
    vi.stubGlobal('fetch', async () => new Response('', { status: 500 }))
    await sync()
    const down = await link()
    expect(down.state).toBe('delayed:initialize_http')
    expect(JSON.parse(down.cursor!)).toEqual({ hold: now + hour, why: ['fit_text', 'fit_http'] })
    expect(await queue()).toEqual(moved)

    serve()
    provide(split(none))
    await sync()
    expect(await queue()).toEqual(moved)
    expect(await link()).toMatchObject({ state: 'partial', failures: 0 })
    expect(JSON.parse((await link()).cursor!)).toMatchObject({ hold: now + hour, why: expect.arrayContaining(['fit_text', 'fit_http']) })
    // History continues from the oldest day this check listed, so nothing before it is skipped.
    expect(listings()).toEqual([
        ['20991221', '20991223'],
        ['20991121', '20991220'],
    ])
    // A requested recheck replaces the cursor, which no longer holds the queue.
    await DB.prepare("UPDATE connections SET cursor='history' WHERE id=?").bind(id).run()
    await sync()
    expect(await queue()).toEqual(moved)
})

it('keeps the old cursor queue when moving it to the table fails', async () => {
    const old = [{ id: ids[0], sport: 100, since: now - 2 * hour, tries: 2, due: now + 24 * hour, why: 'fit_text' }]
    const cursor = JSON.stringify({ waiting: old, hold: now + hour })
    await DB.prepare("UPDATE connections SET state='partial',checked=?,cursor=? WHERE id=?")
        .bind(now - hour, cursor, id)
        .run()
    // The database fails once, on the move, which is this run's first batch.
    let failed = false
    const flaky = new Proxy(DB, {
        get: (db, key) => {
            if (key === 'batch' && !failed)
                return async () => {
                    failed = true
                    throw Error('D1 unavailable')
                }
            const value = Reflect.get(db, key) as unknown
            return typeof value === 'function' ? value.bind(db) : value
        },
    })
    await syncCoros({ ...env, DB: flaky }, id)
    expect(await link()).toMatchObject({ state: 'delayed:queue', cursor, lease: null })
    expect(await queue()).toEqual([])

    provide(split(none))
    await sync()
    expect(await queue()).toMatchObject([{ id: ids[0], tries: 2, why: 'fit_text' }])
})

it('downloads new workouts before queued history, then fewest tries and newest first', async () => {
    const month = 30 * 24 * hour
    await enqueue([
        { upstream: '11', since: now - 2 * month },
        { upstream: '12', since: now - month },
        { upstream: '13', since: now - month, tries: 1 },
        { upstream: '14', since: now - month },
    ])
    provide(split(runs(must(ids[0]))))
    await sync()
    expect(downloads().map(x => x.labelId)).toEqual([ids[0], '12', '14', '11'])
})

it('stops history at 40 requests a day while new workouts and their retries still download', async () => {
    await spend(39)
    await enqueue([{ upstream: '11' }, { upstream: '12' }])
    provide(split(none))
    await sync()
    expect(downloads().map(x => x.labelId)).toEqual(['11'])
    expect(await queue()).toEqual([expect.objectContaining({ id: '12', tries: 0, why: 'fit_budget' })])

    await enqueue([{ upstream: must(ids[1]), history: 0, tries: 1 }])
    provide(split(runs(must(ids[0]))))
    await sync()
    expect(downloads().map(x => x.labelId)).toEqual([ids[0], ids[1]])
    expect(await queue()).toEqual([expect.objectContaining({ id: '12', tries: 0, why: 'fit_budget' })])

    vi.setSystemTime(now + 24 * hour)
    provide(none)
    await sync()
    expect(downloads().map(x => x.labelId)).toEqual(['12'])
})

it('goes on to 2000 after an import that had finished at three years', async () => {
    const seed = DB.prepare('INSERT INTO history(connection,target,reached,done) VALUES(?1,?2,?2,1)')
    await seed.bind(id, '2096-12-23').run()
    provide(split(none))
    await sync()
    expect(listings()[1]).toEqual(['20961123', '20961222'])
    expect(await past()).toEqual({ target: '2000-01-01', reached: '2096-11-23', done: 0 })
})

it('walks back through empty windows to the target, then stops', async () => {
    // Close to its end, since the clock of these tests is in 2099.
    await DB.prepare("INSERT INTO history(connection,target,reached) VALUES(?,'2000-01-01','2002-12-15')").bind(id).run()
    const windows: string[][] = []
    provide(
        split(none, args => {
            windows.push([String(args.startDate), String(args.endDate)])
            return none
        }),
    )
    for (let run = 0; run < 40; run++) await sync()
    expect(windows).toHaveLength(36)
    expect(windows[0]).toEqual(['20021115', '20021214'])
    const days = (value: string) => Date.parse(value.replace(/(\d{4})(\d\d)/, '$1-$2-')) / (24 * hour)
    for (let i = 1; i < windows.length; i++) expect(days(must(must(windows[i])[1]))).toBe(days(must(must(windows[i - 1])[0])) - 1)
    expect(windows.at(-1)![0]).toBe('20000101')
    expect(await past()).toEqual({ target: '2000-01-01', reached: '2000-01-01', done: 1 })
    expect(await link()).toMatchObject({ state: 'empty', cursor: '' })
})

it('narrows a full history window toward its newest days', async () => {
    const full = quoted(
        report(
            Array.from({ length: 100 }, (_, i) => entry(i + 1, String(i + 1))),
            130,
        ),
    )
    provide(split(none, args => (args.startDate === '20991025' ? full : none)))
    await sync()
    expect(listings().slice(1)).toEqual([
        ['20991025', '20991123'],
        ['20991109', '20991123'],
    ])
    expect(await past()).toMatchObject({ reached: '2099-11-09', done: 0 })
    expect(await queue()).toEqual([])
    await sync()
    expect(listings().slice(1)).toEqual([['20991010', '20991108']])
})

it('keeps a history entry older than 35 days and drops it after six tries', async () => {
    const old = now - 100 * 24 * hour
    await enqueue([
        { upstream: '11', since: old, tries: 5 },
        { upstream: '12', tries: 6 },
        { upstream: '13', since: now - 36 * 24 * hour, history: 0, due: now + hour },
    ])
    provide(split(none), () => text('private'))
    await sync()
    expect(await queue()).toEqual([expect.objectContaining({ id: '11', since: old, tries: 6 })])
    await sync()
    expect(await queue()).toEqual([])
    expect(await link()).toMatchObject({ cursor: '' })
})

it('queues only unknown workouts from a history window, without calling the check incomplete', async () => {
    provide(split(runs(must(ids[0])), () => runs(must(ids[0]), must(ids[1]))))
    await sync()
    expect(await queue()).toEqual([{ id: ids[1], sport: 100, since: Date.parse('2099-11-23'), tries: 0, due: 0, why: null, history: 1 }])
    expect(await link()).toMatchObject({ state: 'current', checked: now })
    await sync()
    expect(await saved()).toHaveLength(2)
    expect(await queue()).toEqual([])
})

it('stops listing history while 100 entries are waiting', async () => {
    await enqueue(Array.from({ length: 100 }, (_, i) => ({ upstream: String(i + 1), due: now + hour })))
    provide(split(none))
    await sync()
    expect(listings()).toHaveLength(1)
    await DB.prepare("DELETE FROM waiting WHERE connection=? AND upstream='1'").bind(id).run()
    await sync()
    expect(listings()).toHaveLength(2)
})

it('leaves the incremental result current when a history listing fails, and repeats that window', async () => {
    provide(split(runs(...ids), () => new Response('private', { status: 500 })))
    await sync()
    expect(await saved()).toHaveLength(2)
    expect(await link()).toMatchObject({ state: 'current', checked: now, failures: 0, retry: now + 30000, lease: null })
    expect(await why()).toEqual(['history_http'])
    expect(await past()).toEqual({ target: '2000-01-01', reached: '2099-11-24', done: 0 })
    provide(split(runs(...ids)))
    await sync()
    expect(listings().slice(1)).toEqual([['20991025', '20991123']])
    expect(await past()).toMatchObject({ reached: '2099-10-25' })
    expect(await link()).toMatchObject({ state: 'current', cursor: '' })
})

it('keeps new workouts when COROS rate limits a history listing', async () => {
    provide(split(runs(...ids), () => new Response('', { status: 429, headers: { 'retry-after': '600' } })))
    await sync()
    expect(await saved()).toHaveLength(2)
    expect(await link()).toMatchObject({ state: 'delayed:rate_limit', checked: now })
    expect((await link()).retry).toBeGreaterThanOrEqual(now + 600000)
    expect(await past()).toMatchObject({ reached: '2099-11-24' })
})

it('keeps one workout when COROS sends a recording that was already uploaded', async () => {
    const bytes = recording(),
        upload = await parseFile(bytes, 'export.fit', 'Asia/Tokyo')
    expect(await save(env, owner, 'fit_upload', upload)).toMatchObject([{ status: 'created' }])
    provide(runs(must(ids[0])), () => file(bytes))
    await sync()
    expect(downloads()).toHaveLength(1)
    expect(await saved()).toMatchObject([{ source: 'fit_upload', tzOffsetMinutes: -300 }])
    expect(await queue()).toEqual([])
})
