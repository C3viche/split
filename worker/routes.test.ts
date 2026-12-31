import { beforeEach, describe, expect, it } from 'vitest'
import { encodeLine } from '../src/routes/geo'
import { mostPoints, savedLimit, type RouteSummary, type SavedRoute } from '../src/routes/saved'
import { createApp } from './app'
import { allow, bucket, database, metadata } from './fixture'

const origin = 'https://example.org'
const DB = await database(),
    STREAMS = await bucket()
const env = { ...metadata, DB, STREAMS, AUTH_LIMIT: allow, INGEST_LIMIT: allow, GARMIN_ENABLED: '1' }
const as = (who: string) => createApp(metadata, async () => who + '@example.org')
const get = (path: string, who = 'mia') =>
    Promise.resolve(as(who).request(origin + '/api/' + path, { headers: { 'x-split-viewer': who } }, env))
const post = (path: string, body: unknown, who = 'mia') =>
    Promise.resolve(
        as(who).request(
            origin + '/api/' + path,
            { method: 'POST', headers: { origin, 'x-split-viewer': who, 'content-type': 'application/json' }, body: JSON.stringify(body) },
            env,
        ),
    )
const sql = (text: string, ...values: unknown[]) =>
    DB.prepare(text)
        .bind(...values)
        .run()

/** A route from a place near a secret-looking start, with a name that must never turn up in anyone else's answer. */
const secret = { name: 'Zzyzx Home Loop', lat: 41.89123, lng: -87.63456 }
const line = Array.from({ length: 30 }, (_, i) => ({ lat: secret.lat + i * 0.001, lng: secret.lng + i * 0.0005 }))
const spots = [line[0]!, line[10]!, line[29]!].map((at, i) => ({ ...at, snap: i > 0 }))
const draft = (name = secret.name, overrides: Record<string, unknown> = {}) => ({
    name,
    points: spots,
    line: encodeLine(line),
    ...overrides,
})
async function add(who = 'mia', name = secret.name) {
    const res = await post('routes', draft(name), who)
    expect(res.status).toBe(201)
    return res.json<{ id: string; changed: number; distanceM: number }>()
}
const today = new Date().toISOString().slice(0, 10)
const ago = (days: number) => new Date(Date.parse(today) - days * 86_400_000).toISOString().slice(0, 10)

beforeEach(async () => {
    for (const table of ['route_uses', 'routes', 'plan_days', 'plan_helpers', 'blocks']) await sql('DELETE FROM ' + table)
    await sql('UPDATE users SET joined=1')
    await sql("DELETE FROM members WHERE owner IN ('mia','eli')")
    await sql("INSERT INTO members(group_id,owner,shared,share_plan,level) VALUES('club','mia',1,1,'group'),('club','eli',1,1,'group')")
    await sql("UPDATE athlete_settings SET visibility='group',share_routes=1")
})

describe('saved routes', () => {
    it('come back as drawn, with the distance counted by the Worker', async () => {
        expect((await get('routes')).status).toBe(200)
        expect(await (await get('routes')).json()).toEqual([])
        const { id, distanceM } = await add()
        expect(distanceM).toBeGreaterThan(3000)
        const list = await (await get('routes')).json<RouteSummary[]>()
        expect(list).toMatchObject([{ id, name: secret.name, distanceM }])
        const one = await (await get('routes/' + id)).json<SavedRoute>()
        expect(one.points).toEqual(spots)
        expect(one.distanceM).toBe(distanceM)
    })

    it('never take a distance from the page', async () => {
        expect((await post('routes', { ...draft(), distanceM: 1 })).status).toBe(400)
    })

    it('are refused when they are too large, too short or oddly named', async () => {
        const many = Array.from({ length: mostPoints + 1 }, () => spots[0]!)
        expect((await post('routes', draft(secret.name, { points: many }))).status).toBe(400)
        expect((await post('routes', draft(secret.name, { points: [spots[0]] }))).status).toBe(400)
        expect((await post('routes', draft('a\u202eb'))).status).toBe(400)
        expect((await post('routes', draft(''))).status).toBe(400)
        expect((await post('routes', draft('x'.repeat(81)))).status).toBe(400)
        expect((await post('routes', draft(secret.name, { line: 'not a line!' }))).status).toBe(400)
        const long = Array.from({ length: 6001 }, (_, i) => ({ lat: 40 + (i % 2) * 0.00001, lng: i * 0.00001 }))
        expect((await post('routes', draft(secret.name, { line: encodeLine(long) }))).status).toBe(400)
        const far = [
            { lat: 0, lng: 0 },
            { lat: 0, lng: 20 },
        ]
        expect((await post('routes', draft(secret.name, { line: encodeLine(far) }))).status).toBe(400)
        expect(await (await get('routes')).json()).toEqual([])
    })

    it('stop at the limit for each member, without stopping anyone else', async () => {
        const rows = Array.from({ length: savedLimit }, (_, i) =>
            DB.prepare('INSERT INTO routes(id,owner,name,distance_m,points,line,changed) VALUES(?,?,?,?,?,?,?)').bind(
                crypto.randomUUID(),
                'mia',
                'r' + i,
                1,
                '[]',
                encodeLine(line),
                i,
            ),
        )
        await DB.batch(rows)
        expect((await post('routes', draft())).status).toBe(400)
        expect((await post('routes', draft(), 'eli')).status).toBe(201)
    })

    it('are changed only by a page that has read the last change', async () => {
        const { id, changed } = await add()
        const first = await post('routes/' + id, { ...draft('Short'), was: changed })
        expect(first.status).toBe(200)
        expect((await post('routes/' + id, { ...draft('Stale'), was: changed })).status).toBe(409)
        expect((await (await get('routes/' + id)).json<SavedRoute>()).name).toBe('Short')
    })

    it('are deleted with the uses of them', async () => {
        const { id } = await add()
        expect((await post('routes/uses', { day: ago(1), uses: [{ slot: 0, route: id }] })).status).toBe(200)
        expect((await post('routes/' + id + '/delete', {})).status).toBe(200)
        expect((await get('routes/' + id)).status).toBe(404)
        expect(await (await get(`routes/uses?from=${ago(3)}&to=${today}`)).json()).toEqual([])
    })

    it('go with the account', async () => {
        const { id } = await add('zoe')
        await sql("DELETE FROM users WHERE athlete_id='zoe'")
        expect((await sql('SELECT 1 FROM routes WHERE id=?', id)).results).toEqual([])
        await sql("INSERT INTO users(athlete_id,email,role,joined) VALUES('zoe','zoe@example.org','member',1)")
    })
})

describe('who can see a route', () => {
    it('is the owner alone, whatever the group or the plan', async () => {
        const { id } = await add()
        for (const who of ['eli', 'zoe']) {
            expect(await (await get('routes', who)).json()).toEqual([])
            expect((await get('routes/' + id, who)).status).toBe(404)
            expect((await post('routes/' + id, { ...draft('Mine'), was: 1 }, who)).status).toBe(404)
            expect((await post('routes/' + id + '/delete', {}, who)).status).toBe(404)
            expect((await post('routes/uses', { day: ago(1), uses: [{ slot: 0, route: id }] }, who)).status).toBe(404)
        }
        expect((await get('routes/' + id)).status).toBe(200)
    })

    it('does not turn up in what a friend, a plan helper or a preview is shown, also when a run uses it', async () => {
        const { id } = await add()
        await sql("INSERT INTO blocks(id,owner,name,start_day,end_day) VALUES('b','mia','Spring build',?,?)", ago(40), ago(-40))
        await sql(
            "INSERT INTO plan_days(owner,day,data) VALUES('mia',?,?)",
            ago(1),
            JSON.stringify({ sessions: [{ sport: 'run', distanceM: { min: 9000, max: 9000 } }] }),
        )
        expect((await post('routes/uses', { day: ago(1), uses: [{ slot: 0, route: id }] })).status).toBe(200)
        await sql("INSERT INTO plan_helpers VALUES('mia','eli')")
        const span = `from=${ago(5)}&to=${ago(-5)}`
        const reads = [
            `plan?athlete=mia&${span}`,
            'planners',
            `plans?group=club&${span}`,
            'plan/sharing',
            'workouts',
            'account',
            'settings',
            'track/workouts',
        ]
        const needles = [secret.name, 'Zzyzx', id, '41.89', '-87.63', encodeLine(line).slice(0, 12), 'route_uses', 'routeId']
        for (const who of ['eli', 'zoe']) {
            for (const path of reads) {
                const res = await get(path, who)
                const text = await res.text()
                for (const needle of needles) expect(text, `${who} reads ${path}`).not.toContain(needle)
            }
        }
        // The helper reads the owner's plan, which holds the run and nothing of the route.
        const plan = await (await get(`plan?athlete=mia&${span}`, 'eli')).text()
        expect(plan).toContain('"run"')
        // The owner's own read of the plan does not hold it either: uses are read from /routes/uses.
        expect(await (await get(`plan?athlete=mia&${span}`)).text()).not.toContain(id)
        expect(await (await get(`routes/uses?from=${ago(3)}&to=${today}`)).json()).toEqual([{ day: ago(1), slot: 0, route: id }])
        expect(await (await get(`routes/uses?from=${ago(3)}&to=${today}`, 'eli')).json()).toEqual([])
    })

    it('is not shown when a helper changes the plan day that uses it', async () => {
        const { id } = await add()
        await sql("INSERT INTO plan_helpers VALUES('mia','eli')")
        await sql("INSERT INTO blocks(id,owner,name,start_day,end_day) VALUES('b','mia','Spring build',?,?)", ago(40), ago(-40))
        await post('routes/uses', { day: ago(1), uses: [{ slot: 0, route: id }] })
        const res = await post(
            'plan/days',
            {
                athlete: 'mia',
                days: [{ day: ago(1), plan: { sessions: [{ sport: 'run', distanceM: { min: 5000, max: 5000 } }] }, revision: null }],
            },
            'eli',
        )
        expect(res.status).toBe(200)
        expect(await res.text()).not.toContain(id)
    })

    it('has no way to be read through a map or an error', async () => {
        expect(await (await get('routes/not-an-id')).text()).not.toContain('not-an-id')
        expect((await get('routes/' + crypto.randomUUID())).status).toBe(404)
    })
})
