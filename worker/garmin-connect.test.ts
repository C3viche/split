import { Encoder, Profile } from '@garmin/fitsdk'
import { zipSync } from 'fflate'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, type Bindings } from './app'
import { garminCron, dashboardCron } from './schedule'
import { allow, bucket, database, metadata } from './fixture'
import { scheduledGarmin } from './garmin-connect'
import { importGarmin, syncGarmin } from './garmin'
import { ingest } from './ingest'
import { openSecret, seal } from './oauth'
import { must } from '../src/testing'

const DB = await database(),
    STREAMS = await bucket()
const origin = 'https://example.org'
const ring = JSON.stringify({ current: 'v1', keys: { v1: btoa('k'.repeat(32)) } })
const env = {
    ...metadata,
    DB,
    STREAMS,
    ASSETS: { fetch: async () => new Response() },
    ACCESS_AUD: 'test',
    ACCESS_ISSUER: origin,
    AUTH_LIMIT: allow,
    INGEST_LIMIT: allow,
    GARMIN_ENABLED: '1',
    COROS_KEYS: ring,
}
// The same bindings as the Worker is typed with.
const bindings = (more: object = {}) => ({ ...env, ...more }) as unknown as Bindings
// Seeded members: mia, eli, zoe and dev.
const as = (who: string) => createApp(metadata, async () => who + '@example.org')
const pending: Promise<unknown>[] = []
const context = {
    waitUntil: (work: Promise<unknown>) => pending.push(work),
    passThroughOnException: () => {},
    props: {},
} as unknown as ExecutionContext
const settle = async () => {
    while (pending.length) await Promise.allSettled(pending.splice(0))
}

// Everything a member could see or an operator could read, searched for keys at the end of a test.
const replies: string[] = []
const logged: string[] = []
const calls: { url: string; auth: string }[] = []
;(['log', 'info', 'warn', 'error', 'debug', 'trace', 'count'] as const).map(name =>
    vi.spyOn(console, name).mockImplementation((...args: unknown[]) => void logged.push(JSON.stringify(args))),
)

type Options = { headers?: Record<string, string>; method?: string; env?: object; text?: string }
async function call(path: string, body: unknown, who = 'zoe', options: Options = {}) {
    const res = await as(who).request(
        origin + '/api/' + path,
        {
            method: options.method ?? 'POST',
            headers: { origin, 'x-split-viewer': who, 'content-type': 'application/json', ...options.headers },
            body: options.method === 'GET' ? undefined : (options.text ?? JSON.stringify(body)),
        },
        options.env ?? env,
        context,
    )
    replies.push(await res.clone().text())
    return res
}
const connect = (key: string, who = 'zoe', options?: Options) => call('garmin/connect', { key }, who, options)
const read = async (path: string, who = 'zoe') => {
    const res = await as(who).request(origin + '/api/' + path, { headers: { 'x-split-viewer': who } }, env, context)
    replies.push(await res.clone().text())
    return res
}

const secretOf = (name: string) => 'FAKEKEY-' + name + '-Zq7Xp9Lm2'
const ago = (days: number) => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10)
let serial = 4000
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

type Mode = 'ok' | 'refused' | 'forbidden' | 'down' | 'limited' | 'empty' | 'lost'
interface Account {
    key: string
    token: string
    mode: Mode
    recent: Row[]
}
const accounts = new Map<string, Account>()
/** A made-up Garmin. Each key has its own workouts. Never reaches the network. */
function account(name: string, recent: Row[] = page(2), mode: Mode = 'ok') {
    const made = { key: secretOf(name), token: 'token-' + name, mode, recent }
    accounts.set(made.key, made)
    return made
}
const downloads: string[] = []
const exchanges: string[] = []
async function garmin(input: string, init?: RequestInit) {
    const address = String(input),
        url = new URL(address)
    const headers = new Headers(init?.headers)
    const auth = headers.get('authorization') ?? ''
    calls.push({ url: address, auth })
    if (url.pathname.endsWith('/token')) {
        const found = accounts.get(auth.slice('ApiKey '.length))
        if (!found) return new Response('no', { status: 401 })
        exchanges.push(found.key)
        switch (found.mode) {
            case 'refused':
                return new Response('no', { status: 401 })
            case 'forbidden':
                return new Response('no', { status: 403 })
            case 'down':
                return new Response('no', { status: 503 })
            case 'limited':
                return new Response('no', { status: 429 })
            case 'empty':
                return new Response(' ')
            case 'lost':
                throw new Error('network')
            default:
                return new Response(found.token)
        }
    }
    const owner = [...accounts.values()].find(a => 'Bearer ' + a.token === auth)
    if (!owner) return new Response('no', { status: 401 })
    if (url.pathname.includes('/download-service/')) {
        const upstream = url.pathname.split('/').at(-1)!
        downloads.push(upstream)
        return fit(must(owner.recent.find(row => row.activityId === upstream)))
    }
    if (url.pathname.includes('/activitylist')) {
        const recent = url.searchParams.get('endDate')! > ago(29)
        return Response.json(recent ? owner.recent.slice(Number(url.searchParams.get('start')), 20) : [])
    }
    if (url.pathname.includes('dailysummaries')) return Response.json({ data: [] })
    if (url.pathname.includes('/hrv/')) return Response.json({ hrvSummaries: [] })
    return Response.json([])
}

beforeEach(async () => {
    vi.stubGlobal('fetch', vi.fn(garmin))
    accounts.clear()
    for (const list of [replies, logged, calls, downloads, exchanges]) list.length = 0
    await DB.batch([
        DB.prepare('DELETE FROM connections'),
        ...['ingest_tokens', 'audit_log', 'activities', 'cleanup', 'fit_requests'].map(name => DB.prepare('DELETE FROM ' + name)),
    ])
})
afterEach(async () => {
    await settle()
    vi.unstubAllGlobals()
})

const connection = async (who = 'zoe') =>
    (await DB.prepare("SELECT * FROM connections WHERE owner=? AND source='garmin'").bind(who).first<{
        id: string
        credential: string | null
        state: string
        retry: number
        failures: number
        lease: string | null
        cursor: string | null
    }>()) ?? undefined
const count = async (table: string, where = '1') => (await DB.prepare(`SELECT count(*) n FROM ${table} WHERE ${where}`).first<number>('n'))!
const due = () => DB.prepare('UPDATE connections SET retry=0').run()
const connectAndSettle = async (name: string, who = 'zoe', recent?: Row[]) => {
    const made = account(name, recent)
    expect((await connect(made.key, who)).status).toBe(202)
    await settle()
    return { ...made, id: must(await connection(who)).id }
}

/** Every text value in every table, but the sealed key itself, which is the one place it may be. */
async function stored() {
    const { results } = await DB.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
    ).all<{
        name: string
    }>()
    const rows: unknown[] = []
    for (const { name } of results) {
        const all = await DB.prepare(`SELECT * FROM "${name}"`).all()
        for (const row of all.results) {
            if (name === 'connections') delete row.credential
            rows.push(row)
        }
    }
    return JSON.stringify(rows)
}
async function expectNoKeyAnywhere(keys: string[]) {
    const everywhere = [replies.join('\n'), logged.join('\n'), calls.map(c => c.url).join('\n'), await stored()].join('\n')
    for (const key of keys) {
        expect(everywhere).not.toContain(key)
        const sealed = await DB.prepare('SELECT credential FROM connections WHERE credential IS NOT NULL').all<{ credential: string }>()
        for (const { credential } of sealed.results) expect(credential).not.toContain(key)
    }
}

it('saves the key sealed, imports at once, and shows the connection as managed', async () => {
    const made = account('one')
    const res = await connect(made.key)
    expect(res.status).toBe(202)
    expect(await res.json()).toEqual({ ok: true })
    await settle()
    const row = must(await connection())
    expect(row.credential).toMatch(/^v1\./)
    expect(await openSecret(env, 'zoe', row.id, row.credential ?? '')).toBe(made.key)
    expect(row.state).toMatch(/^(current|empty|partial)/)
    expect(await count('activities', "owner='zoe'")).toBe(2)
    expect(await count('audit_log', "actor='zoe' AND action='create'")).toBe(1)
    const list = await (await read('connections')).json<{ garmin: boolean; connections: Record<string, unknown>[] }>()
    expect(list.garmin).toBe(true)
    expect(list.connections).toEqual([expect.objectContaining({ id: row.id, source: 'garmin', managed: true, health: 1 })])
    expect(JSON.stringify(list)).not.toContain('credential')
    await expectNoKeyAnywhere([made.key])
})

it('never lets the key out, through connect, sync, scheduled runs, a refusal or a disconnect', async () => {
    const made = await connectAndSettle('leak')
    const refused = account('refused', [], 'refused')
    expect((await connect(refused.key, 'eli')).status).toBe(422)
    expect((await connect('bad key with spaces', 'eli')).status).toBe(400)
    expect((await call('garmin/sync', { id: made.id })).status).toBe(202)
    await settle()
    await due()
    await scheduledGarmin(bindings())
    await due()
    await DB.prepare("UPDATE connections SET credential='garbage'").run()
    await scheduledGarmin(bindings())
    expect(must(await connection()).state).toBe('reconnect')
    await expectNoKeyAnywhere([made.key, refused.key])
})

it('repeated scheduled runs make no duplicates', async () => {
    await connectAndSettle('again', 'zoe', page(3))
    const before = await count('activities')
    for (let i = 0; i < 3; i++) {
        await due()
        await scheduledGarmin(bindings())
    }
    expect(before).toBe(3)
    expect(await count('activities')).toBe(3)
    expect(await count('aliases')).toBe(3)
})

it.each([
    ['refused', 422],
    ['forbidden', 422],
    ['down', 503],
    ['limited', 503],
    ['empty', 503],
    ['lost', 503],
] as const)('a key Garmin answers with %s stores nothing for a new member (%i)', async (mode, status) => {
    const made = account('new', [], mode)
    const res = await connect(made.key)
    expect(res.status).toBe(status)
    expect(await res.json()).toEqual({ error: status === 422 ? 'Key refused' : 'Try again later' })
    await settle()
    expect(await connection()).toBeUndefined()
    expect(await count('audit_log')).toBe(0)
    expect(pending).toHaveLength(0)
    await expectNoKeyAnywhere([made.key])
})

it.each(['refused', 'down', 'empty'] as const)(
    'a new key that Garmin answers with %s leaves an existing connection exactly as it was',
    async mode => {
        await connectAndSettle('first')
        await DB.prepare("UPDATE connections SET state='reconnect'").run()
        const snapshot = async () =>
            JSON.stringify([
                await connection(),
                (await DB.prepare('SELECT * FROM audit_log').all()).results,
                (await DB.prepare('SELECT * FROM ingest_tokens').all()).results,
                (await DB.prepare('SELECT * FROM history').all()).results,
            ])
        const before = await snapshot()
        const next = account('next', [], mode)
        expect((await connect(next.key)).status).toBeGreaterThanOrEqual(422)
        await settle()
        expect(await snapshot()).toBe(before)
    },
)

it('a first check cut short is taken up again by the next run, with nothing passed over', async () => {
    const mine = account('short', page(20, ago(20)))
    await connect(mine.key)
    await settle()
    const { id } = must(await DB.prepare("SELECT id FROM connections WHERE owner='zoe' AND source='garmin'").first<{ id: string }>())
    await DB.prepare('UPDATE connections SET checked=NULL,cursor=NULL,retry=0 WHERE id=?').bind(id).run()
    const row = () => DB.prepare('SELECT state,checked,cursor,failures FROM connections WHERE id=?').bind(id).first<Record<string, unknown>>()
    const check = (stopAt?: number) =>
        importGarmin({ split: request => ingest(bindings(), request, id), key: async () => mine.key, provider: garmin, stopAt })

    // Out of time before the first recording.
    downloads.length = 0
    await check(Date.now() - 1)
    expect(downloads).toEqual([])
    const stopped = must(await row())
    expect(stopped).toMatchObject({ state: 'partial', checked: null, failures: 0 })
    expect(JSON.parse(String(stopped.cursor))).toMatchObject({ startDate: ago(29), offset: 0 })

    // The next run reads the same 29 days, and so gets the recordings from 20 days ago.
    await DB.prepare('UPDATE connections SET retry=0 WHERE id=?').bind(id).run()
    await check()
    expect(downloads).toHaveLength(20)
})

it('checks the request like every other change, and the key itself', async () => {
    const made = account('checks')
    const ok = { key: made.key }
    expect((await call('garmin/connect', ok, 'zoe', { method: 'GET' })).status).toBe(404)
    expect((await call('garmin/connect', ok, 'zoe', { headers: { origin: 'https://other.example' } })).status).toBe(403)
    expect((await call('garmin/connect', ok, 'zoe', { headers: { 'x-split-viewer': 'eli' } })).status).toBe(403)
    expect((await call('garmin/connect', ok, 'zoe', { headers: { 'content-type': 'text/plain' } })).status).toBe(403)
    expect((await call('garmin/connect', ok, 'zoe', { text: JSON.stringify({ key: 'x'.repeat(5000) }) })).status).toBe(413)
    for (const bad of [
        {},
        { key: 'short' },
        { key: 'has a space in it' },
        { key: 'caf\u00e9-caf\u00e9-caf\u00e9' },
        { key: made.key, health: false },
        { key: 7 },
    ])
        expect((await call('garmin/connect', bad)).status).toBe(400)
    expect((await call('garmin/connect', ['a'], 'zoe')).status).toBe(400)
    // A key with spaces around it is trimmed, and is the same key.
    expect((await connect('  ' + made.key + '  ')).status).toBe(202)
    await settle()
    expect(await connection()).toBeDefined()
    expect(exchanges).toEqual([made.key, made.key])
})

it('answers 429 over the limit, keyed by the member, and 403 while Garmin or the sealing key is off', async () => {
    const made = account('limits')
    const limit = vi.fn(async () => ({ success: false }))
    const limited = { ...env, AUTH_LIMIT: { limit } }
    expect((await connect(made.key, 'zoe', { env: limited })).status).toBe(429)
    expect(limit).toHaveBeenCalledWith({ key: 'garmin:zoe' })
    expect(await connection()).toBeUndefined()
    for (const off of [{ GARMIN_ENABLED: '0' }, { GARMIN_ENABLED: undefined }, { COROS_KEYS: undefined }, { COROS_KEYS: 'not json' }]) {
        expect((await connect(made.key, 'zoe', { env: { ...env, ...off } })).status).toBe(403)
        expect((await call('garmin/sync', { id: crypto.randomUUID() }, 'zoe', { env: { ...env, ...off } })).status).toBe(403)
    }
    expect(exchanges).toEqual([])
    expect(await connection()).toBeUndefined()
})

it("lets no member sync, disconnect or recheck another member's connection", async () => {
    const mine = await connectAndSettle('mine', 'zoe')
    await connectAndSettle('theirs', 'eli')
    const before = JSON.stringify(await connection())
    expect((await call('garmin/sync', { id: mine.id }, 'eli')).status).toBe(404)
    expect((await call('garmin/disconnect', { id: mine.id }, 'eli')).status).toBe(404)
    expect((await call('connections/recheck', { id: mine.id }, 'eli')).status).toBe(409)
    expect((await call('garmin/sync', { id: 'not-an-id' })).status).toBe(400)
    expect(await count('audit_log', "action='disconnect'")).toBe(0)
    expect(JSON.stringify(await connection())).toBe(before)
    expect(await count('connections', 'credential IS NOT NULL')).toBe(2)
})

it('syncs now, but answers 409 once the key was refused', async () => {
    const made = await connectAndSettle('sync')
    const exchanged = exchanges.length
    await due()
    expect((await call('garmin/sync', { id: made.id })).status).toBe(202)
    await settle()
    expect(exchanges.length).toBeGreaterThan(exchanged)
    await DB.prepare("UPDATE connections SET state='reconnect'").run()
    expect((await call('garmin/sync', { id: made.id })).status).toBe(409)
})

it('runs the member who has waited longest first, and stops when the recordings of a run are used up', async () => {
    const order = ['mia', 'eli', 'zoe']
    const keys: Record<string, string> = {}
    for (const who of order) keys[who] = (await connectAndSettle(who, who)).key
    const now = Date.now()
    for (const [i, who] of ['eli', 'zoe', 'mia'].entries())
        await DB.prepare("UPDATE connections SET retry=? WHERE owner=? AND source='garmin'")
            .bind(now - 3000 + i, who)
            .run()
    exchanges.length = 0
    await scheduledGarmin(bindings())
    expect(exchanges).toEqual([keys.eli, keys.zoe, keys.mia])
    // Each member has two recordings, so after the first one the run is at its limit.
    for (const who of order) await DB.prepare('DELETE FROM activities WHERE owner=?').bind(who).run()
    await DB.prepare(
        "UPDATE connections SET cursor=NULL,checked=NULL,retry=CASE owner WHEN 'eli' THEN 1 WHEN 'zoe' THEN 2 ELSE 3 END",
    ).run()
    exchanges.length = 0
    await scheduledGarmin(bindings(), { recordings: 1 })
    expect(exchanges).toEqual([keys.eli])
    // The one who waited is first in the next run, and nobody is left out for good.
    exchanges.length = 0
    await scheduledGarmin(bindings(), { recordings: 1 })
    expect(exchanges[0]).toBe(keys.zoe)
})

/** The same database, except that statements of one kind fail for one connection. */
function failing(kind: (sql: string) => boolean, id: string, times = Infinity) {
    let left = times
    return new Proxy(DB, {
        get(target, name) {
            const value = Reflect.get(target, name) as unknown
            if (name !== 'prepare') return typeof value === 'function' ? value.bind(target) : value
            return (sql: string) => {
                const statement = target.prepare(sql)
                if (!kind(sql)) return statement
                const refuse = () => Promise.reject(new Error('database'))
                return {
                    bind: (...args: unknown[]) =>
                        args.includes(id) && left-- > 0 ? { first: refuse, run: refuse, all: refuse } : statement.bind(...args),
                }
            }
        },
    })
}

it('goes on past one expired key, and one member whose run cannot even start', async () => {
    await connectAndSettle('good', 'eli')
    const expired = await connectAndSettle('expired', 'zoe')
    const broken = await connectAndSettle('broken', 'mia')
    await DB.prepare('DELETE FROM activities').run()
    await due()
    await DB.prepare("UPDATE connections SET retry=5 WHERE owner='eli'").run()
    accounts.get(expired.key)!.mode = 'refused'
    const error = await scheduledGarmin(bindings({ DB: failing(sql => sql.includes("state='checking'"), broken.id) })).catch(
        (e: unknown) => e,
    )
    expect(error).toBeInstanceOf(Error)
    // Only counts reach Cloudflare's log.
    expect((error as Error).message).toBe('Garmin check could not run for 1 of 3')
    expect(must(await connection('zoe')).state).toBe('reconnect')
    expect(await count('activities', "owner='eli'")).toBe(2)
})

it('delays a run when the database fails while its key is read, and does not ask the member to reconnect', async () => {
    const made = await connectAndSettle('read')
    await due()
    const before = exchanges.length
    await scheduledGarmin(bindings({ DB: failing(sql => sql.startsWith('SELECT owner,credential'), made.id) }))
    const row = must(await connection())
    expect(row.state).toMatch(/^delayed/)
    expect(row.credential).not.toBeNull()
    expect(exchanges).toHaveLength(before)
})

it('does nothing while Garmin or the sealing key is off, and skips connections that need a new key', async () => {
    await connectAndSettle('skipped', 'eli')
    await connectAndSettle('waiting', 'zoe')
    await due()
    await DB.prepare("UPDATE connections SET state='reconnect' WHERE owner='zoe'").run()
    exchanges.length = 0
    await scheduledGarmin(bindings({ GARMIN_ENABLED: '0' }))
    await scheduledGarmin(bindings({ COROS_KEYS: undefined }))
    expect(exchanges).toEqual([])
    await scheduledGarmin(bindings())
    expect(exchanges).toHaveLength(1)
})

async function waitingAndHistory(id: string) {
    await DB.batch([
        DB.prepare("INSERT OR IGNORE INTO history(connection,target) VALUES(?,'2024-01-01')").bind(id),
        DB.prepare("UPDATE history SET reached='2025-06-01' WHERE connection=?").bind(id),
        DB.prepare("INSERT OR REPLACE INTO waiting(connection,upstream,sport,since) VALUES(?,'777',1,1)").bind(id),
    ])
}
const progress = async (id: string) => ({
    history: await DB.prepare('SELECT * FROM history WHERE connection=?').bind(id).first(),
    waiting: (await DB.prepare('SELECT * FROM waiting WHERE connection=?').bind(id).all()).results,
})

it('replaces an expired key and keeps the connection, its history and what waits, and ends a run in progress', async () => {
    const first = await connectAndSettle('old')
    await waitingAndHistory(first.id)
    const kept = await progress(first.id)
    const lease = crypto.randomUUID()
    await DB.prepare("UPDATE connections SET state='reconnect',lease=?,expires=?,retry=99,failures=4 WHERE id=?")
        .bind(lease, Date.now() + 300000, first.id)
        .run()
    await DB.prepare('INSERT INTO parts VALUES(?,?,0,?,?)')
        .bind(first.id, crypto.randomUUID(), '[]', Date.now() + 600000)
        .run()
    const fresh = account('new', page(1))
    expect((await connect(fresh.key)).status).toBe(202)
    await settle()
    const row = must(await connection())
    expect(row.id).toBe(first.id)
    expect(await openSecret(env, 'zoe', row.id, row.credential ?? '')).toBe(fresh.key)
    expect(row.state).toMatch(/^(current|empty|partial)/)
    expect(row.failures).toBe(0)
    // History carries on from where it was, and the run may have moved it a little further back.
    const after = await progress(first.id)
    expect(after.history).toMatchObject({ target: (kept.history as { target: string }).target, reached: '2025-06-01' })
    expect(after.waiting).toEqual(kept.waiting)
    expect(await count('parts')).toBe(0)
    expect(await count('connections')).toBe(1)
    // The run that held the old lease finds it gone.
    const late = await ingest(
        env,
        new Request('https://split.internal/api/ingest/finish', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ lease, state: 'current' }),
        }),
        first.id,
    )
    expect(late.status).toBe(409)
    expect(await count('audit_log', "action='create'")).toBe(2)
})

it("moves a private Worker's connection to a stored key without losing its workouts or history, and its token stops working", async () => {
    const made = account('moving', page(2))
    const created = await (await call('tokens', { label: 'Watch', source: 'garmin' })).json<{ id: string; token: string }>()
    const worker = {
        GARMIN_PERSONAL_API_KEY: made.key,
        SPLIT_TOKEN: created.token,
        SPLIT: { fetch: async (req: Request) => as('zoe').request(req, {}, env, context) },
    }
    await syncGarmin(worker, garmin)
    const workouts = await count('activities', "owner='zoe'")
    expect(workouts).toBe(2)
    const before = await progress(created.id)
    expect(before.history).not.toBeNull()
    expect((await connect(made.key)).status).toBe(202)
    await settle()
    const row = must(await connection())
    expect(row.id).toBe(created.id)
    expect(row.credential).not.toBeNull()
    expect(await count('activities', "owner='zoe'")).toBe(workouts)
    expect((await progress(created.id)).history).not.toBeNull()
    const old = await as('zoe').request(
        origin + '/api/ingest/start',
        { method: 'POST', headers: { authorization: 'Bearer ' + created.token, 'content-type': 'application/json' }, body: '{}' },
        env,
        context,
    )
    expect(old.status).toBe(401)
    expect(
        must(await DB.prepare('SELECT revoked_at FROM ingest_tokens WHERE id=?').bind(created.id).first<number | null>('revoked_at')),
    ).toBeGreaterThan(0)
    // Revoking the old token in Settings only revokes it. The key's connection stays.
    expect((await call(`tokens/${created.id}/revoke`, {})).status).toBe(200)
    expect(must(await connection()).credential).not.toBeNull()
    expect(await count('activities', "owner='zoe'")).toBe(workouts)
})

it('refuses an importer token for a connection with a stored key, even one that was not revoked', async () => {
    const made = await connectAndSettle('both')
    const token = 'split_' + 'a'.repeat(64)
    const { digest } = await import('./api')
    await DB.prepare('INSERT INTO ingest_tokens(id,athlete_id,hash,label,created_at) VALUES(?,?,?,?,?)')
        .bind(made.id, 'zoe', await digest(token), 'Old', 1)
        .run()
    const res = await as('zoe').request(
        origin + '/api/ingest/start',
        { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: '{}' },
        env,
        context,
    )
    expect(res.status).toBe(401)
})

it('disconnects: the key goes, the workouts stay, and it works while Garmin is off', async () => {
    const made = await connectAndSettle('leaving', 'zoe', page(2))
    await connectAndSettle('staying', 'eli', page(1))
    const off = { env: { ...env, GARMIN_ENABLED: '0' } }
    expect((await call('garmin/disconnect', { id: made.id }, 'zoe', off)).status).toBe(200)
    expect(await connection()).toBeUndefined()
    expect(await count('activities', "owner='zoe'")).toBe(2)
    expect(await count('audit_log', "actor='zoe' AND action='disconnect'")).toBe(1)
    expect(await count('connections', "owner='eli' AND credential IS NOT NULL")).toBe(1)
    const again = await call('garmin/disconnect', { id: made.id }, 'zoe', off)
    expect(again.status).toBe(404)
    expect(await count('audit_log', "action='disconnect'")).toBe(1)
    // A connection without a stored key is not this route's to remove.
    const created = await (await call('tokens', { label: 'Watch', source: 'garmin' }, 'dev')).json<{ id: string }>()
    expect((await call('garmin/disconnect', { id: created.id }, 'dev')).status).toBe(404)
    expect(await count('connections', "owner='dev'")).toBe(1)
    expect(await count('ingest_tokens', "athlete_id='dev'")).toBe(1)
})

it("removes the old token record with a moved connection, and no one else's", async () => {
    const made = account('token', [])
    const created = await (await call('tokens', { label: 'Watch', source: 'garmin' })).json<{ id: string }>()
    const other = await (await call('tokens', { label: 'Other', source: 'garmin' }, 'dev')).json<{ id: string }>()
    expect((await connect(made.key)).status).toBe(202)
    await settle()
    expect((await call('garmin/disconnect', { id: created.id })).status).toBe(200)
    expect(await count('ingest_tokens', 'id=?'.replace('?', `'${created.id}'`))).toBe(0)
    expect(await count('ingest_tokens', `id='${other.id}'`)).toBe(1)
})

it('removes the key with the account', async () => {
    await DB.batch([
        DB.prepare("INSERT INTO users(athlete_id,email) VALUES('tia','tia@example.org')"),
        DB.prepare("INSERT INTO athlete_settings(athlete_id) VALUES('tia')"),
    ])
    await connectAndSettle('gone', 'tia')
    expect(await count('connections', "owner='tia' AND credential IS NOT NULL")).toBe(1)
    expect((await call('delete', { confirm: 'DELETE' }, 'tia')).status).toBe(200)
    expect(await count('connections', "owner='tia'")).toBe(0)
    expect(await count('connections', 'credential IS NOT NULL')).toBe(0)
})

it("does not wake a connection whose key was refused, but still rechecks a private Worker's", async () => {
    const made = await connectAndSettle('wake')
    await DB.prepare("UPDATE connections SET state='reconnect'").run()
    expect((await call('connections/recheck', { id: made.id })).status).toBe(409)
    expect(must(await connection()).state).toBe('reconnect')
    await DB.prepare("UPDATE connections SET state='ready' WHERE id=?").bind(made.id).run()
    expect((await call('connections/recheck', { id: made.id })).status).toBe(202)
    const created = await (await call('tokens', { label: 'Watch', source: 'garmin' }, 'dev')).json<{ id: string }>()
    await DB.prepare("UPDATE connections SET state='reconnect' WHERE id=?").bind(created.id).run()
    expect((await call('connections/recheck', { id: created.id }, 'dev')).status).toBe(202)
    expect(must(await connection('dev')).state).toBe('ready')
})

it('turns a key that cannot be opened into a request to reconnect', async () => {
    const made = await connectAndSettle('unreadable')
    // Sealed for another connection, as if copied from a different row.
    await DB.prepare('UPDATE connections SET credential=?,retry=0')
        .bind(await seal(env, 'zoe', crypto.randomUUID(), made.key))
        .run()
    exchanges.length = 0
    await scheduledGarmin(bindings())
    expect(must(await connection()).state).toBe('reconnect')
    expect(exchanges).toEqual([])
    expect(logged.join('')).not.toContain(made.key)
})

it('answers the importer 503 when Split itself fails, so the failure is never taken for something else', async () => {
    const made = await connectAndSettle('throwing', 'zoe', page(1))
    await DB.prepare('DELETE FROM activities').run()
    await DB.prepare('UPDATE connections SET retry=0,cursor=NULL,checked=NULL,failures=0').run()
    await scheduledGarmin(bindings({ DB: failing(sql => sql.includes('lease=? AND expires>?'), made.id, 1) }))
    expect(must(await connection())).toMatchObject({ state: 'delayed:summaries_split_server', failures: 1 })
})

it('keeps one connection, with a key that opens, when two requests connect a new member at once', async () => {
    const first = account('race-1'),
        second = account('race-2')
    const results = await Promise.all([connect(first.key), connect(second.key)])
    await settle()
    const statuses = results.map(r => r.status).sort()
    expect(statuses[0]).toBe(202)
    expect(await count('connections', "owner='zoe'")).toBe(1)
    const row = must(await connection())
    const opened = await openSecret(env, 'zoe', row.id, row.credential ?? '')
    expect([first.key, second.key]).toContain(opened)
    // A request that stored nothing leaves no audit row.
    expect(await count('audit_log', "action='create'")).toBe(statuses.filter(s => s === 202).length)
})

it('does not store a key sealed for another id over an existing connection', async () => {
    const made = await connectAndSettle('sealed')
    const before = must(await connection()).credential
    const statement = DB.prepare(
        `INSERT INTO connections(id,owner,source,credential,health) VALUES(?,?,'garmin',?,1)
        ON CONFLICT(owner,source) DO UPDATE SET credential=excluded.credential WHERE connections.id=excluded.id`,
    )
    const [result] = await DB.batch([statement.bind(crypto.randomUUID(), 'zoe', 'other')])
    expect(result?.meta.changes).toBe(0)
    expect(must(await connection()).credential).toBe(before)
    expect(made.id).toBe(must(await connection()).id)
})

it('runs the stored-key schedule at its own time, and the config files agree with schedule.ts', () => {
    const wrangler = JSON.parse(readFileSync('wrangler.jsonc', 'utf8')) as { env: { production: { triggers: { crons: string[] } } } }
    expect(wrangler.env.production.triggers.crons).toEqual([dashboardCron, garminCron])
    expect(dashboardCron).not.toBe(garminCron)
    const config = readFileSync('cloudflare.config.ts', 'utf8')
    expect(config).toContain("from './worker/schedule.ts'")
    expect(config).toContain('[dashboardCron, garminCron]')
    expect(config).not.toContain(garminCron)
})
