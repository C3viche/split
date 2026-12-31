import { z } from 'zod'
import { bounded } from './files'
import { type Connection, daily, finish, firstDay, healthRecords, start } from './sync'
import { answerRefill } from './refill'
import { fingerprint, save, type StorageEnv, type Fence } from './store'
import { StreamSampleSchema } from '../src/data'

const batch = z.strictObject({ lease: z.uuid(), items: z.array(z.unknown()).min(1).max(25) })
const complete = z.strictObject({
    lease: z.uuid(),
    state: z.enum(['current', 'empty', 'partial', 'delayed', 'reconnect']),
    // Fixed words of the importer, never provider content.
    reason: z
        .string()
        .max(40)
        .regex(/^[a-z]+(_[a-z]+)*$/)
        .optional(),
    cursor: z.string().max(500).optional(),
    retryMs: z.int().nonnegative().max(604800000).optional(),
    history: z.strictObject({ cursor: z.string().max(500), reached: z.iso.date().nullable(), done: z.boolean() }).optional(),
})
// History is read three years at a time, newest first.
const historyDays = 1095
const daysBefore = (day: string | number, days: number) => new Date(new Date(day).getTime() - days * 86400000).toISOString().slice(0, 10)
/**
 * Once an importer has read back to its target, this gives it the three years before. It covers imports that finished when
 * three years was all there was. The cursor is the importer's own, in the form worker/garmin.ts reads. Workouts are listed
 * in one request however empty the years are, but health takes one for every 28 days, so it ends after three years with nothing.
 */
async function goFurther(db: D1Database, id: string, owner: string) {
    const row = await db
        .prepare('SELECT target FROM history WHERE connection=? AND done=1 AND target>?')
        .bind(id, firstDay)
        .first<{ target: string }>()
    if (!row) return
    const { target: end } = row,
        next = daysBefore(end, historyDays)
    const found = await db
        .prepare(
            `SELECT EXISTS(SELECT 1 FROM activities WHERE owner=?1 AND day BETWEEN ?2 AND ?3)
            OR EXISTS(SELECT 1 FROM daily WHERE owner=?1 AND source='garmin' AND day BETWEEN ?2 AND ?3) AS found`,
        )
        .bind(owner, end, daysBefore(end, -historyDays))
        .first<number>('found')
    await db
        .prepare('UPDATE history SET target=?,cursor=?,done=0 WHERE connection=? AND done=1 AND target=?')
        .bind(next > firstDay ? next : firstDay, JSON.stringify({ end, offset: 0, healthEnd: found ? end : null }), id, end)
        .run()
}
// A long recording comes in up to 30 parts of at most 2000 samples. Each part carries its hash, and publish joins them.
const chunk = z.strictObject({
    lease: z.uuid(),
    transfer: z.uuid(),
    part: z.int().min(0).max(29),
    hash: z.string().regex(/^[a-f0-9]{64}$/),
    samples: z.array(StreamSampleSchema.strict()).min(1).max(2000),
})
const publish = z.strictObject({
    lease: z.uuid(),
    transfer: z.uuid(),
    total: z.int().min(1).max(30),
    item: z.record(z.string(), z.unknown()),
})
/**
 * Handles the Garmin Worker's calls under /api/ingest/. Every step but start needs the lease that start gave out,
 * and a missing or expired lease is a 409. Failures carry no detail.
 */
export async function ingest(env: StorageEnv, request: Request, id: string) {
    const { DB } = env
    const fail = (status: number) => Response.json({ error: 'Import unavailable' }, { status })
    if (request.method !== 'POST' || !request.headers.get('content-type')?.startsWith('application/json')) return fail(400)
    const bytes = await bounded(request, 2097152).catch(() => null)
    if (!bytes) return fail(413)
    let body: unknown
    try {
        body = JSON.parse(new TextDecoder().decode(bytes))
    } catch {
        return fail(400)
    }
    const path = new URL(request.url).pathname.slice('/api/ingest/'.length)
    if (path === 'start' && z.strictObject({}).safeParse(body).success) {
        const run = await start(DB, id)
        if (!run) return fail(409)
        await DB.prepare('INSERT OR IGNORE INTO history(connection,target) VALUES(?,?)').bind(id, daysBefore(Date.now(), historyDays)).run()
        await goFurther(DB, id, run.owner)
        const history = (await DB.prepare('SELECT target,cursor,done FROM history WHERE connection=?')
            .bind(id)
            .first<{ target: string; cursor: string | null; done: number }>())!
        return Response.json({
            lease: run.lease,
            health: !!run.health,
            cursor: run.cursor,
            checked: run.checked,
            history: { ...history, done: !!history.done },
            records: true,
            pointTimes: true,
            sports: true,
            reasons: true,
            failures: run.failures,
            refill: !!env.STREAMS,
        })
    }
    const lease = z.object({ lease: z.uuid() }).safeParse(body).data?.lease
    if (!lease) return fail(400)
    const run = await DB.prepare("SELECT * FROM connections WHERE id=? AND source='garmin' AND lease=? AND expires>?")
        .bind(id, lease, Date.now())
        .first<Connection & Fence>()
    if (!run) return fail(409)
    if (path === 'finish') {
        const data = complete.safeParse(body).data
        if (!data) return fail(400)
        // Written while this run still holds the lease, which finish releases.
        if (data.history) {
            const { cursor, reached, done } = data.history
            await DB.prepare(
                `UPDATE history SET cursor=?,reached=coalesce(?,reached),done=? WHERE connection=?
                AND EXISTS(SELECT 1 FROM connections WHERE id=? AND lease=? AND expires>?)`,
            )
                .bind(cursor, reached, Number(done), id, id, lease, Date.now())
                .run()
            await goFurther(DB, id, run.owner)
        }
        const result = await finish(DB, run, data.state, data.cursor, data.retryMs, data.reason)
        return result.meta.changes ? Response.json({ ok: true }) : fail(409)
    }
    if (path === 'refill') {
        if (!env.STREAMS) return fail(503)
        const answer = await answerRefill({ DB, STREAMS: env.STREAMS }, { ...run, source: 'garmin' }, body)
        return answer ? Response.json(answer) : fail(400)
    }
    if (path === 'part') {
        const part = chunk.safeParse(body).data
        if (!part) return fail(400)
        const data = JSON.stringify(part.samples)
        if (data.length > 750000 || (await fingerprint(new TextEncoder().encode(data))) !== part.hash) return fail(400)
        const result = await DB.prepare(
            `INSERT OR IGNORE INTO parts SELECT ?,?,?,?,? WHERE
            (SELECT count(*) FROM parts WHERE connection=? AND transfer=?)=? AND
            (SELECT count(*) FROM parts WHERE connection=?)<60`,
        )
            .bind(id, part.transfer, part.part, data, Date.now() + 600000, id, part.transfer, part.part, id)
            .run()
        return result.meta.changes ? Response.json({ ok: true }) : fail(409)
    }
    if (path === 'publish') {
        const data = publish.safeParse(body).data
        if (!data) return fail(400)
        const { results } = await DB.prepare('SELECT data FROM parts WHERE connection=? AND transfer=? AND expires>? ORDER BY part')
            .bind(id, data.transfer, Date.now())
            .all<{ data: string }>()
        if (results.length !== data.total) return fail(409)
        const items = [{ ...data.item, streams: results.flatMap(r => JSON.parse(r.data) as unknown[]) }]
        const saved = await save(env, run.owner, 'garmin', items, run)
        await DB.prepare('DELETE FROM parts WHERE transfer=? AND connection=?').bind(data.transfer, id).run()
        return Response.json({ results: saved })
    }
    const data = batch.safeParse(body).data
    if (!data) return fail(400)
    if (path === 'activities') return Response.json({ results: await save(env, run.owner, 'garmin', data.items, run) })
    if (path === 'daily-metrics') return run.health ? Response.json({ results: await daily(DB, run, data.items) }) : fail(403)
    if (path === 'health-records') return run.health ? Response.json({ results: await healthRecords(DB, run, data.items) }) : fail(403)
    return fail(404)
}
