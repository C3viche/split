import { Encoder, Profile } from '@garmin/fitsdk'
import { zipSync } from 'fflate'
import { beforeEach, expect, it } from 'vitest'
import { createApp } from './app'
import { database, bucket, allow, metadata } from './fixture'
import { syncGarmin } from './garmin'
import { must } from '../src/testing'

const DB = await database(),
    STREAMS = await bucket()
const origin = 'https://example.org'
const env = {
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
const headers = { origin, 'content-type': 'application/json', 'x-split-viewer': 'zoe' }
const { id, token } = await (
    await app.request(
        origin + '/api/tokens',
        { method: 'POST', headers, body: JSON.stringify({ label: 'Watch', source: 'garmin', health: true }) },
        env,
    )
).json<{ id: string; token: string }>()
const personal = {
    GARMIN_PERSONAL_API_KEY: 'synthetic',
    SPLIT_TOKEN: token,
    SPLIT: { fetch: async (req: Request): Promise<Response> => app.request(req, {}, env) },
}

const ago = (days: number) => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10)
const boundary = ago(29)
let serial = 9000
// Hours apart, so that no two are taken for the same workout.
const page = (length: number, date = ago(1)) =>
    Array.from({ length }, (_, i) => ({
        activityId: String(++serial),
        activityType: { typeKey: 'running' },
        startTimeGMT: `${date} ${String(i).padStart(2, '0')}:00:00`,
        startTimeLocal: `${date} ${String(i).padStart(2, '0')}:00:00`,
        duration: 200,
        distance: 1000,
    }))
type Row = ReturnType<typeof page>[number]
function fit(row: Row) {
    const encoder = new Encoder(),
        start = new Date(row.startTimeGMT.replace(' ', 'T') + 'Z')
    // The SDK types omit common fields such as timestamp.
    const write = (message: object) => encoder.writeMesg(message as Parameters<Encoder['writeMesg']>[0])
    for (let i = 0; i < 3; i++) write({ mesgNum: Profile.MesgNum.RECORD, timestamp: new Date(+start + i * 1000), heartRate: 140 })
    write({
        mesgNum: Profile.MesgNum.SESSION,
        timestamp: start,
        startTime: start,
        totalElapsedTime: 200,
        totalTimerTime: 200,
        totalDistance: 1000,
        sport: 'running',
        subSport: 'street',
    })
    return new Response(zipSync({ 'w.fit': encoder.close() }))
}
type Bad = Record<string, () => Response | Promise<Response>>
/** Answers every request, except the downloads in `bad` and anything `other` answers first. */
function garmin({
    recent = [],
    older = [],
    bad = {},
    other,
}: {
    recent?: Row[]
    older?: Row[]
    bad?: Bad
    other?: (url: URL) => Response | undefined
}) {
    const downloads: string[] = []
    const provider = async (address: string) => {
        const url = new URL(address),
            path = url.pathname
        const own = other?.(url)
        if (own) return own
        if (path.endsWith('/token')) return new Response('temporary')
        if (path.includes('/download')) {
            const upstream = path.split('/').at(-1)!
            downloads.push(upstream)
            return bad[upstream] ? bad[upstream]() : fit([...recent, ...older].find(row => row.activityId === upstream)!)
        }
        if (path.includes('/activitylist')) {
            const rows = url.searchParams.get('endDate')! > boundary ? recent : older,
                from = Number(url.searchParams.get('start'))
            return Response.json(rows.slice(from, from + 20))
        }
        if (path.includes('dailysummaries')) return Response.json({ data: [] })
        if (path.includes('/hrv/')) return Response.json({ hrvSummaries: [] })
        return Response.json([])
    }
    return { provider, downloads }
}
async function sync(fake: ReturnType<typeof garmin>, worker = personal) {
    await DB.prepare('UPDATE connections SET retry=0 WHERE id=?').bind(id).run()
    await syncGarmin(worker, fake.provider)
}
const connection = () =>
    DB.prepare('SELECT state,cursor,failures,retry FROM connections WHERE id=?')
        .bind(id)
        .first<{ state: string; cursor: string | null; failures: number; retry: number }>()
const history = async () =>
    JSON.parse((await DB.prepare('SELECT cursor FROM history WHERE connection=?').bind(id).first<string>('cursor')) ?? 'null')
/** Which of these have a recording, as 1 or 0. */
const recorded = (rows: Row[]) =>
    Promise.all(
        rows.map(row =>
            DB.prepare(
                `SELECT object_key IS NOT NULL kept FROM activities
    JOIN aliases ON activity=id WHERE upstream=?`,
            )
                .bind(row.activityId)
                .first('kept'),
        ),
    )
const status =
    (code: number, init: ResponseInit = {}) =>
    () =>
        new Response('private', { ...init, status: code })
const timeout = () => Promise.reject(new DOMException('private', 'TimeoutError'))
const lost = () => Promise.reject(Error('private'))

beforeEach(async () => {
    await DB.batch([
        DB.prepare('DELETE FROM history'),
        DB.prepare('DELETE FROM activities'),
        DB.prepare("UPDATE connections SET cursor=NULL,checked=NULL,failures=0,state='ready',lease=NULL,expires=NULL WHERE id=?").bind(id),
    ])
})

it.each([
    ['server', status(503)],
    ['client', status(400)],
    ['redirect', status(302)],
    ['missing', status(404)],
    ['timeout', timeout],
    ['network', lost],
    ['damaged', () => new Response('private')],
    ['size', () => new Response('private', { headers: { 'content-length': '99999999' } })],
])('one download that fails (%s) costs only that recording, and history still moves', async (kind, reply) => {
    const recent = page(3)
    await sync(garmin({ recent, bad: { [must(recent[0]).activityId]: reply } }))
    expect(await connection()).toMatchObject({ state: 'partial:download_' + kind, cursor: '', failures: 0 })
    expect(await recorded(recent)).toEqual([0, 1, 1])
    expect(await history()).toMatchObject({ end: null, healthEnd: ago(28) })
})

it('one failed download in history does not hold its page back', async () => {
    const older = page(20, ago(40))
    await sync(garmin({ older, bad: { [must(older[4]).activityId]: status(500) } }))
    expect(await recorded(older)).toEqual(older.map((_, i) => (i === 4 ? 0 : 1)))
    expect(await history()).toMatchObject({ end: boundary, offset: 20 })
    expect((await connection())!.state).toBe('empty:history_download_server')
})

it('a recording Split refuses costs only that recording', async () => {
    const recent = page(2)
    const strict = {
        ...personal,
        SPLIT: {
            fetch: async (req: Request) =>
                req.url.endsWith('/activities') && /"streams"/.test(await req.clone().text())
                    ? Response.json({ results: [{ status: 'rejected' }] })
                    : app.request(req, {}, env),
        },
    }
    await sync(garmin({ recent }), strict)
    expect(await connection()).toMatchObject({ state: 'partial:publish_rejected', cursor: '' })
})

it('a recording that Split itself cannot store stops holding the import back after three runs', async () => {
    const recent = page(2)
    const broken = {
        ...personal,
        SPLIT: {
            fetch: async (req: Request) => {
                const text = req.url.endsWith('/activities') ? await req.clone().text() : ''
                return text.includes('"streams"') && text.includes(must(recent[0]).activityId)
                    ? new Response('private', { status: 503 })
                    : app.request(req, {}, env)
            },
        },
    }
    for (let failures = 1; failures <= 3; failures++) {
        await sync(garmin({ recent }), broken)
        expect(await connection()).toMatchObject({ state: 'delayed:publish_split_server', failures })
    }
    await sync(garmin({ recent }), broken)
    expect(await connection()).toMatchObject({ state: 'partial:publish_split_server', cursor: '', failures: 0 })
    expect(await recorded(recent)).toEqual([0, 1])
})

it.each([
    ['a refused key', status(401), 'reconnect'],
    ['a rate limit', status(429, { headers: { 'retry-after': '7200' } }), 'delayed:download_limit'],
])('%s on a download still ends the run', async (_name, reply, state) => {
    const recent = page(3),
        fake = garmin({ recent, bad: { [must(recent[0]).activityId]: reply } })
    await sync(fake)
    expect(fake.downloads).toHaveLength(1)
    const after = (await connection())!
    expect(after.state).toBe(state)
    if (state !== 'reconnect') expect(after.retry).toBeGreaterThan(Date.now() + 7000000)
})

it('a lost lease still ends the run', async () => {
    const recent = page(3)
    const fake = garmin({
        recent,
        bad: {
            [must(recent[0]).activityId]: async () => {
                await DB.prepare("UPDATE connections SET lease='another' WHERE id=?").bind(id).run()
                return fit(must(recent[0]))
            },
        },
    })
    await expect(sync(fake)).rejects.toThrow()
    expect(fake.downloads).toHaveLength(1)
    expect((await connection())!.state).toBe('checking')
})

it.each(['recent', 'older'] as const)('waits out an outage of all downloads, but not for ever (%s)', async part => {
    const rows = page(5, part === 'older' ? ago(40) : undefined)
    const bad = Object.fromEntries(rows.map(row => [row.activityId, status(503)]))
    const state = part === 'older' ? 'delayed:history_download_server' : 'delayed:download_server'
    for (let failures = 1; failures <= 3; failures++) {
        const fake = garmin({ [part]: rows, bad })
        await sync(fake)
        expect(fake.downloads).toHaveLength(3)
        expect(await connection()).toMatchObject({ state, failures })
    }
    // The summaries are stored, so the rest of the page is given up and the import moves on.
    const fake = garmin({ [part]: rows, bad })
    await sync(fake)
    expect(fake.downloads).toHaveLength(3)
    expect(await connection()).toMatchObject({ failures: 0, cursor: '' })
    expect(await history()).toMatchObject({ end: null })
})

it.each<[string, string, (url: URL) => Response | undefined]>([
    ['token_server', '/token', status(500)],
    ['token_empty', '/token', () => new Response(' ')],
    ['list_limit', '/activitylist', status(429)],
    ['list_missing', '/activitylist', status(404)],
    ['list_shape', '/activitylist', () => Response.json({ private: 'details' })],
    ['list_shape', '/activitylist', () => new Response('private')],
])('records %s as the reason, in fixed words', async (reason, path, reply) => {
    await sync(garmin({ other: url => (url.pathname.includes(path) ? reply(url) : undefined) }))
    expect((await connection())!.state).toBe('delayed:' + reason)
})

it('names the reply of Split that ended a run', async () => {
    for (const [code, kind] of [
        [503, 'server'],
        [429, 'limit'],
        [413, 'client'],
        [409, 'conflict'],
    ] as const) {
        await sync(garmin({ recent: page(1) }), {
            ...personal,
            SPLIT: {
                fetch: async req =>
                    req.url.endsWith('/activities') ? new Response('private', { status: code }) : app.request(req, {}, env),
            },
        })
        expect((await connection())!.state).toBe('delayed:summaries_split_' + kind)
    }
})

it('shows members the state without its reason', async () => {
    for (const state of ['partial', 'current', 'empty', 'delayed']) {
        await DB.prepare('UPDATE connections SET state=? WHERE id=?')
            .bind(state + ':download_server', id)
            .run()
        const { connections } = await (
            await app.request(origin + '/api/connections', { headers }, env)
        ).json<{ connections: { state: string }[] }>()
        expect(must(connections[0]).state).toBe(state)
    }
})

// AGENTS.md: a new field waits until the dashboard says it understands it.
it('sends a dashboard that does not ask for reasons none, so either Worker can deploy first', async () => {
    const sent: Record<string, unknown>[] = []
    const older = {
        fetch: async (req: Request) => {
            if (req.url.endsWith('/finish')) sent.push(await req.clone().json<Record<string, unknown>>())
            const res = await app.request(req, {}, env)
            if (!req.url.endsWith('/start')) return res
            const body = await res.json<Record<string, unknown>>()
            delete body.reasons
            delete body.failures
            return Response.json(body)
        },
    }
    const recent = page(4),
        bad = Object.fromEntries(recent.map(row => [row.activityId, status(503)]))
    await sync(garmin({ recent, bad }), { ...personal, SPLIT: older })
    expect((await connection())!.state).toBe('partial')
    await sync(garmin({ other: url => (url.pathname.includes('/activitylist') ? status(500)() : undefined) }), {
        ...personal,
        SPLIT: older,
    })
    expect((await connection())!.state).toBe('delayed')
    expect(sent).toHaveLength(2)
    for (const body of sent) expect(body).not.toHaveProperty('reason')
})

it('takes a reason only in plain words, and never beside a refused key', async () => {
    const send = (path: string, body: object) =>
        app.request(
            origin + '/api/ingest/' + path,
            {
                method: 'POST',
                headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
                body: JSON.stringify(body),
            },
            env,
        )
    await DB.prepare('UPDATE connections SET retry=0 WHERE id=?').bind(id).run()
    const { lease } = await (await send('start', {})).json<{ lease: string }>()
    for (const reason of ['Private', 'https://x', 'id_123', 'a b', 'x'.repeat(41), ''])
        expect((await send('finish', { lease, state: 'delayed', reason })).status).toBe(400)
    expect((await send('finish', { lease, state: 'reconnect', reason: 'token_refused' })).status).toBe(200)
    expect((await connection())!.state).toBe('reconnect')
})
