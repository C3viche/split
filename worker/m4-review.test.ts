import { afterEach, expect, it, vi } from 'vitest'
import { createApp, type Bindings } from './app'
import { database, bucket, allow, metadata } from './fixture'
import { readObject, save } from './store'
import { seal, accessToken, openSecret } from './oauth'
import { start } from './sync'
import { Encoder } from '@garmin/fitsdk'
import { zipSync } from 'fflate'
import { syncCoros } from './coros'
import { syncGarmin } from './garmin'
import { bodyOf, firsts, must } from '../src/testing'

const DB = await database(),
    STREAMS = await bucket()
const origin = 'https://example.org'
const env: Bindings = {
    DB,
    ...metadata,
    AUTH_LIMIT: allow,
    INGEST_LIMIT: allow,
    ACCESS_AUD: 'test',
    ACCESS_ISSUER: origin,
    ASSETS: { fetch: async () => new Response() },
    COROS_CLIENT_ID: 'test',
    SPLIT_ORIGIN: origin,
    COROS_KEYS: JSON.stringify({ current: 'v1', keys: { v1: btoa('a'.repeat(32)) } }),
}
const app = createApp(metadata, async () => 'mia@example.org')
const api = (path: string, body: object) =>
    app.request(
        origin + '/api/' + path,
        { method: 'POST', headers: { origin, 'x-split-viewer': 'mia', 'content-type': 'application/json' }, body: JSON.stringify(body) },
        env,
    )
const event = {
    upstream: 'one',
    sport: 'road_run',
    durationSec: 3600,
    distanceM: 10000,
    startTimeUtc: '2026-12-19T12:00:00Z',
    tzOffsetMinutes: 0,
}
const children = [
    { ...event, session: 1, durationSec: 1800, distanceM: 5000 },
    { ...event, session: 2, durationSec: 1800, distanceM: 5000, startTimeUtc: '2026-12-19T12:30:00Z' },
]
afterEach(() => vi.unstubAllGlobals())

it('counts timed sessions once even after two sources matched the parent', async () => {
    await save(env, 'eli', 'garmin', [event])
    await save(env, 'eli', 'coros', [{ ...event, upstream: 'two' }])
    await save(env, 'eli', 'garmin', children)
    await save(env, 'eli', 'coros', [{ ...event, upstream: 'two' }])
    const totals = () => DB.prepare("SELECT count(*) n,sum(duration) seconds FROM activities WHERE owner='eli' AND pending=0").first()
    expect(await totals()).toEqual({ n: 2, seconds: 3600 })
    await save(
        env,
        'eli',
        'coros',
        children.map(x => ({ ...x, upstream: 'two' })),
    )
    expect(await totals()).toEqual({ n: 2, seconds: 3600 })
})
it('keeps the parent intact if any sibling fails validation', async () => {
    await save(env, 'zoe', 'garmin', [event])
    const broken = [...children, { ...children[1], session: 3, durationSec: -1 }]
    expect((await save(env, 'zoe', 'garmin', broken)).map(x => x.status)).toEqual(['rejected', 'rejected', 'rejected'])
    expect(must((await save(env, 'zoe', 'garmin', [children[0]]))[0]).status).toBe('rejected')
    expect(await DB.prepare("SELECT duration FROM activities WHERE owner='zoe'").first('duration')).toBe(3600)
})
it('stores a recording once, whatever distance is hidden', async () => {
    const route = [0, 0.004, 0.01, 0.02, 0.004, 0].map(lat => ({ lat, lng: 0 }))
    const item = { ...event, route }
    const [a] = firsts(await save({ DB, STREAMS }, 'dev', 'fit_upload', [item]), 1)
    await DB.prepare("UPDATE athlete_settings SET privacy_zone_radius_m=800, revision='new' WHERE athlete_id='dev'").run()
    expect(await save({ DB, STREAMS }, 'dev', 'fit_upload', [item])).toEqual([{ id: a.id, status: 'duplicate' }])
    const row = await DB.prepare('SELECT object_key,radius FROM activities WHERE id=?')
        .bind(a.id)
        .first<{ object_key: string; radius: number }>()
    expect(row?.radius).toBe(0)
    expect((await readObject(STREAMS, row!.object_key)).route.forServer()).toEqual([route])
})
it('rejects reads from a different signed-in viewer', async () => {
    for (const path of ['connections', 'review', 'activities/123']) {
        const res = await app.request(origin + '/api/' + path, { headers: { 'x-split-viewer': 'eli' } }, env)
        expect(res.status).toBe(403)
    }
})

let nonce = ''
vi.mock('jose', async importOriginal => ({
    ...(await importOriginal<typeof import('jose')>()),
    jwtVerify: async () => ({ payload: { nonce, sub: 'synthetic' } }),
}))
it('disconnect during COROS exchange cancels the final grant', async () => {
    const res = await api('coros/start', { health: false })
    const params = new URL((await res.json<{ url: string }>()).url).searchParams
    nonce = params.get('nonce')!
    const cookie = must(res.headers.get('set-cookie')!.split(';')[0])
    let disconnected = false,
        revoked = false
    vi.stubGlobal('fetch', async (url: string) => {
        if (url.endsWith('/revoke')) {
            revoked = true
            return new Response()
        }
        disconnected = (await api('disconnect', {})).status === 200
        return Response.json({ access_token: 'synthetic', id_token: 'synthetic' })
    })
    const path = origin + '/api/coros/callback?code=test&state=' + params.get('state')
    const result = await app.request(path, { headers: { cookie } }, env)
    expect(disconnected).toBe(true)
    expect(revoked).toBe(true)
    expect(result.headers.get('location')).not.toContain('confirm')
    expect(await DB.prepare("SELECT id FROM connections WHERE owner='mia'").first()).toBeNull()
    expect((await app.request(path, { headers: { cookie } }, env)).status).toBe(403)
})
it('subdivides capped COROS windows and resumes the remaining dates', async () => {
    const id = crypto.randomUUID()
    const grant = await seal(env, 'dev', id, JSON.stringify({ access_token: 'synthetic', expires: Date.now() + 3600000 }))
    await DB.prepare("INSERT INTO connections(id,owner,source,credential) VALUES(?,'dev','coros',?)").bind(id, grant).run()
    const ranges: { startDate: string; endDate: string }[] = []
    const redirects = new Set<string | undefined>()
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
        redirects.add(init.redirect)
        const { method, id, params } = JSON.parse(bodyOf(init))
        const reply = (result: object) => Response.json({ jsonrpc: '2.0', id, result })
        if (method === 'initialize') return reply({ protocolVersion: '2025-06-18' })
        if (method === 'notifications/initialized') return new Response()
        ranges.push(params.arguments)
        return reply({ structuredContent: ranges.length === 1 ? Array(100).fill({}) : [] })
    })
    await syncCoros(env, id)
    await DB.prepare('UPDATE connections SET retry=0 WHERE id=?').bind(id).run()
    await syncCoros(env, id)
    expect(ranges).toHaveLength(3)
    expect(redirects).toEqual(new Set(['manual']))
    expect(must(ranges[1]).startDate).toBe(must(ranges[0]).startDate)
    expect(Number(must(ranges[2]).startDate)).toBeGreaterThan(Number(must(ranges[1]).endDate))
    expect(must(ranges[2]).endDate).toBe(must(ranges[0]).endDate)
})
it('identifies unsupported COROS responses without saving any provider text', async ({ onTestFinished }) => {
    const id = crypto.randomUUID()
    const grant = await seal(env, 'eli', id, JSON.stringify({ access_token: 'synthetic', expires: Date.now() + 3600000 }))
    await DB.prepare("INSERT INTO connections(id,owner,source,credential) VALUES(?,'eli','coros',?)").bind(id, grant).run()
    onTestFinished(async () => {
        await DB.prepare('DELETE FROM connections WHERE id=?').bind(id).run()
    })
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
        const { method, id } = JSON.parse(bodyOf(init))
        const result =
            method === 'initialize' ? { protocolVersion: '2025-06-18' } : { content: [{ text: 'Sport Records — private details' }] }
        return Response.json({ jsonrpc: '2.0', id, result })
    })
    await syncCoros(env, id)
    expect(await DB.prepare('SELECT state,checked,cursor FROM connections WHERE id=?').bind(id).first()).toEqual({
        state: 'delayed:records_text',
        checked: null,
        cursor: null,
    })
})

it('bad optional Garmin FIT does not stall later recordings or pages', async () => {
    const lease = crypto.randomUUID(),
        downloads: string[] = []
    const sent: Record<string, unknown>[] = []
    const provider = async (url: string) => {
        if (url.endsWith('/token')) return new Response('synthetic')
        if (url.includes('/download')) {
            downloads.push(url)
            return downloads.length === 1 ? new Response('broken') : new Response('', { status: 404 })
        }
        return Response.json(
            Array.from({ length: 20 }, (_, i) => ({
                activityId: String(i),
                activityType: { typeKey: 'running' },
                startTimeGMT: '2026-12-19 11:00:00',
                startTimeLocal: '2026-12-19 06:00:00',
                duration: 200,
                distance: 1000,
            })),
        )
    }
    await syncGarmin(
        {
            GARMIN_PERSONAL_API_KEY: 'test',
            SPLIT_TOKEN: 'test',
            SPLIT: {
                fetch: async req => {
                    sent.push(await req.json<Record<string, unknown>>())
                    return Response.json(
                        req.url.endsWith('/start')
                            ? { lease, health: false, checked: null, cursor: null }
                            : { results: [{ status: 'created' }] },
                    )
                },
            },
        },
        provider,
    )
    expect(downloads).toHaveLength(20)
    expect(sent.at(-1)).toMatchObject({ state: 'partial', cursor: expect.stringContaining('"offset":20') })
})
it('keeps measured values and laps when richer samples arrive without them', async () => {
    const a = { ...event, upstream: 'rich', avgHr: 130, laps: [{ distanceM: 10000, durationSec: 3600 }] }
    const [row] = firsts(await save({ DB, STREAMS }, 'mia', 'garmin', [a]), 1)
    await save({ DB, STREAMS }, 'mia', 'garmin', [{ ...event, upstream: 'rich', streams: [{ elapsedSec: 0, hr: 122 }] }])
    const summary = await DB.prepare('SELECT summary FROM activities WHERE id=?').bind(row.id).first<string>('summary')
    expect(JSON.parse(summary!)).toMatchObject({ avgHr: 130 })
    expect(await DB.prepare('SELECT count(*) n FROM laps WHERE activity=?').bind(row.id).first('n')).toBe(1)
})
it('a replaced Garmin key can resume through a viewer-bound history request', async () => {
    const id = crypto.randomUUID()
    await DB.prepare("INSERT INTO connections(id,owner,source,state) VALUES(?,'mia','garmin','reconnect')").bind(id).run()
    expect((await api('connections/recheck', { id })).status).toBe(202)
    expect(await DB.prepare('SELECT state,cursor FROM connections WHERE id=?').bind(id).first()).toEqual({
        state: 'ready',
        cursor: 'history',
    })
    await DB.prepare("UPDATE connections SET state='checking',lease='active',expires=? WHERE id=?")
        .bind(Date.now() + 60000, id)
        .run()
    expect((await api('connections/recheck', { id })).status).toBe(409)
})
it('a synthetic Garmin binding publishes one workout after two scheduled checks', async () => {
    const owner = createApp(metadata, async () => 'zoe@example.org')
    const bindings = { ...env, GARMIN_ENABLED: '1' }
    const res = await owner.request(
        origin + '/api/tokens',
        {
            method: 'POST',
            headers: {
                origin,
                'content-type': 'application/json',
                'x-split-viewer': 'zoe',
            },
            body: JSON.stringify({ label: 'Watch', source: 'garmin' }),
        },
        bindings,
    )
    expect(res.status).toBe(201)
    const { id, token } = await res.json<{ id: string; token: string }>()
    const personal = {
        GARMIN_PERSONAL_API_KEY: 'synthetic',
        SPLIT_TOKEN: token,
        SPLIT: { fetch: async (req: Request) => owner.request(req, {}, bindings) },
    }
    const fit = new Encoder()
    const startTime = Math.floor(Date.now() / 1000) - 631065600 - 300
    const startStamp = new Date((startTime + 631065600) * 1000).toISOString()
    const session = { mesgNum: 18, startTime, totalTimerTime: 60, totalDistance: 200, sport: 'running' }
    fit.writeMesg(session)
    const archive = zipSync({ 'run.fit': fit.close() })
    const provider = async (url: string) => {
        if (url.endsWith('/token')) return new Response('temporary')
        if (url.includes('/download')) return new Response(new Uint8Array(archive))
        // Daily health is read on every connection, and this account has none.
        if (url.includes('dailysummaries')) return Response.json({ data: [] })
        if (url.includes('/hrv/')) return Response.json({ hrvSummaries: [] })
        if (url.includes('sleep-service') || url.includes('maxmet')) return Response.json([])
        return Response.json([
            {
                activityId: '123',
                activityType: { typeKey: 'running' },
                startTimeGMT: startStamp,
                startTimeLocal: startStamp,
                duration: 60,
                distance: 195,
                averageHR: 149,
            },
        ])
    }
    for (let i = 0; i < 2; i++) {
        await syncGarmin(personal, provider)
        expect(await DB.prepare('SELECT state FROM connections WHERE id=?').bind(id).first('state')).toBe('current')
        await DB.prepare('UPDATE connections SET retry=0 WHERE id=?').bind(id).run()
    }
    const dashboard = await owner.request(origin + '/api/dashboard', {}, bindings)
    const result = await dashboard.json<{ data: { activities: { startTimeUtc: string }[] } }>()
    expect(result.data.activities.filter(a => a.startTimeUtc === startStamp)).toEqual([
        expect.objectContaining({ source: 'garmin', distanceM: 200, avgHr: 149 }),
    ])
})
it('refresh persists the rotated credential only under the active lease', async () => {
    const id = crypto.randomUUID()
    const sealed = await seal(env, 'eli', id, JSON.stringify({ access_token: 'old', refresh_token: 'first', expires: 0 }))
    await DB.prepare("INSERT INTO connections(id,owner,source,credential) VALUES(?,'eli','coros',?)").bind(id, sealed).run()
    const run = await start(DB, id)
    vi.stubGlobal('fetch', async () => Response.json({ access_token: 'next', refresh_token: 'second' }))
    expect(await accessToken(env, run!)).toBe('next')
    const newGrant = await DB.prepare('SELECT credential FROM connections WHERE id=?').bind(id).first<string>('credential')
    expect(JSON.parse(await openSecret(env, 'eli', id, newGrant!))).toMatchObject({ refresh_token: 'second' })
    await expect(accessToken(env, run!)).rejects.toThrow()
})

it('refuses a sealed value that is cut short or names a key it does not hold, rather than opening part of it', async () => {
    const env = { COROS_KEYS: JSON.stringify({ current: 'v1', keys: { v1: btoa('a'.repeat(32)) } }) }
    const sealed = await seal(env, 'eli', 'link', 'secret')
    await expect(openSecret(env, 'eli', 'link', sealed)).resolves.toBe('secret')
    const [id, iv] = sealed.split('.')
    await expect(openSecret(env, 'eli', 'link', `${id}.${iv}`)).rejects.toThrow()
    await expect(openSecret(env, 'eli', 'link', '')).rejects.toThrow()
    await expect(openSecret(env, 'eli', 'link', sealed.replace(/^v1/, 'v9'))).rejects.toThrow('Invalid key')
})
