import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { garminFake, garminHost } from './garmin-fake'
import { importGarmin } from './garmin'

// Outside the Worker runtime there are no bindings, so the local Worker loads with the test ones.
vi.mock('cloudflare:workers', async () => {
    const { database, bucket, allow, metadata } = await import('./fixture')
    const ASSETS = { fetch: async () => new Response() }
    return { env: { DB: await database(), STREAMS: await bucket(), ...metadata, AUTH_LIMIT: allow, INGEST_LIMIT: allow, ASSETS } }
})
await import('./local')

const provider = (url: string, init: RequestInit) => Promise.resolve(garminFake(new Request(url, init)))
const ok = { ok: true }

/** A Split that notes what it is sent. */
function noting(first: number | null = null) {
    const posted: { path: string; body: Record<string, unknown> }[] = []
    const split = async (request: Request) => {
        const path = new URL(request.url).pathname.replace('/api/ingest/', '')
        const body = await request.json<Record<string, unknown>>()
        posted.push({ path, body })
        if (path !== 'start') return Response.json(path === 'finish' ? ok : { results: [] })
        return Response.json({
            lease: crypto.randomUUID(),
            health: true,
            checked: first,
            cursor: null,
            records: true,
            pointTimes: true,
            sports: true,
            reasons: true,
            history: { target: new Date(Date.now() - 1100 * 86400000).toISOString().slice(0, 10), cursor: null, done: false },
        })
    }
    return { posted, split, at: (path: string) => posted.filter(p => p.path === path).map(p => p.body) }
}
const run = (key: string, split: (request: Request) => Promise<Response>) => importGarmin({ split, key: async () => key, provider })

it('imports a page of recordings and health for an accepted key', async () => {
    const note = noting()
    await run('practice-garmin-key-1', note.split)
    const items = note.at('activities').flatMap(body => body.items as { upstream: string; streams?: unknown[]; route: unknown[] }[])
    expect(items.length).toBeGreaterThanOrEqual(20)
    const recorded = items.filter(item => item.streams)
    expect(recorded.length).toBeGreaterThanOrEqual(20)
    for (const item of recorded) {
        expect(item.upstream).toMatch(/^\d+$/)
        expect(item.streams?.length).toBeGreaterThan(1000)
        expect(item.route.length).toBeGreaterThan(1000)
    }
    expect(note.at('daily-metrics').flatMap(body => body.items as object[]).length).toBeGreaterThan(20)
    expect(note.at('daily-metrics')[0]?.items).toContainEqual(
        expect.objectContaining({ restingHr: expect.any(Number), hrvMs: expect.any(Number) }),
    )
    expect(note.at('health-records').length).toBeGreaterThan(0)
    expect(note.at('finish').at(-1)).toMatchObject({ state: expect.stringMatching(/current|partial/) })
})

it('pages back through years of history without errors', async () => {
    const note = noting(Date.now())
    await run('practice-garmin-key-2', note.split)
    const finish = note.at('finish').at(-1)
    expect(finish).not.toHaveProperty('reason')
    expect(finish?.history).toMatchObject({ reached: expect.any(String) })
    const one = noting(Date.now()),
        two = noting(Date.now())
    await run('practice-garmin-key-1', one.split)
    await run('practice-garmin-key-2', two.split)
    const ids = (note: ReturnType<typeof noting>) =>
        note.at('activities').flatMap(b => (b.items as { upstream: string }[]).map(i => i.upstream))
    expect(ids(one).filter(id => ids(two).includes(id))).toEqual([])
})

it('has activities about four a week for over three years, newest first', async () => {
    const token = await garminFake(
        new Request(garminHost + '/personalapitoken-service/personal-api/personal-api-key/token', {
            method: 'POST',
            headers: { authorization: 'ApiKey practice-garmin-key-1' },
        }),
    ).text()
    const headers = { authorization: 'Bearer ' + token }
    const all: { activityId: string; startTimeGMT: string }[] = []
    for (let start = 0; ; start += 20) {
        const url = `${garminHost}/activitylist-service/activities/search/activities?startDate=2000-01-01&endDate=2100-01-01&start=${start}&limit=20`
        const rows = await garminFake(new Request(url, { headers })).json<typeof all>()
        all.push(...rows)
        if (rows.length < 20) break
    }
    expect(all.length / (1130 / 7)).toBeGreaterThan(3.5)
    expect(all.map(a => a.startTimeGMT)).toEqual([...all.map(a => a.startTimeGMT)].sort().reverse())
    expect(new Set(all.map(a => a.activityId)).size).toBe(all.length)
})

it('ends a refused key in reconnect and a busy one in delayed', async () => {
    for (const key of ['practice-garmin-expired', 'anything-else']) {
        const note = noting()
        await run(key, note.split)
        expect(note.at('finish').at(-1)).toMatchObject({ state: 'reconnect' })
    }
    const busy = noting()
    await run('practice-garmin-busy', busy.split)
    expect(busy.at('finish').at(-1)).toMatchObject({ state: 'delayed', retryMs: 60000 })
})

it('refuses a bad bearer', () => {
    const request = new Request(garminHost + '/hrv-service/hrv/daily/2026-01-01/2026-01-02', { headers: { authorization: 'Bearer nope' } })
    expect(garminFake(request).status).toBe(401)
})

it('answers only Garmin addresses from the fake', async () => {
    const own = await fetch(garminHost + '/personalapitoken-service/personal-api/personal-api-key/token', {
        method: 'POST',
        headers: { authorization: 'ApiKey practice-garmin-key-1' },
    })
    expect(own.status).toBe(200)
    const other = await fetch('https://example.invalid/').catch(() => undefined)
    expect(other?.status).not.toBe(200)
})

it('is referenced by the local Worker alone', () => {
    for (const file of ['worker/index.ts', 'cloudflare.config.ts']) expect(readFileSync(file, 'utf8')).not.toMatch(/garmin-fake/)
})
