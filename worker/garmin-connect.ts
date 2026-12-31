import { Hono } from 'hono'
import { z } from 'zod'
import type { Bindings, ContextEnv } from './app'
import { storedKeysOn } from './env'
import { bounded } from './files'
import { exchangeKey, importGarmin } from './garmin'
import { ingest } from './ingest'
import { openSecret, seal } from './oauth'

// Garmin's Personal API is for personal, non-commercial use. Split is a private tool for invited members,
// and each one connects only their own account. Printable ASCII only, so the key is always a valid header value.
const input = z.strictObject({
    key: z
        .string()
        .trim()
        .regex(/^[\x21-\x7e]{8,3000}$/),
})
const target = z.strictObject({ id: z.uuid() })
type Fetch = (url: string, init: RequestInit) => Promise<Response>

/**
 * Split answers the importer in the same Worker, where a database error would be a 503 from the app. Thrown here
 * it would reach the importer as something else, and one bad recording could then block a connection for good.
 */
const inProcess = (env: Bindings, id: string) => (request: Request) =>
    ingest(env, request, id).catch(() => Response.json({ error: 'Import unavailable' }, { status: 503 }))

/** One run for one connection. The key is read once the lease is held, so a replaced key is never used. */
function run(env: Bindings, id: string, stopAt: number, provider?: Fetch, room?: () => number) {
    return importGarmin({
        split: inProcess(env, id),
        provider,
        stopAt,
        room,
        key: async () => {
            const row = await env.DB.prepare('SELECT owner,credential FROM connections WHERE id=?')
                .bind(id)
                .first<{ owner: string; credential: string | null }>()
            // A database failure rejects, and the run is delayed. Only a key that cannot be opened asks for a new one.
            return row?.credential ? openSecret(env, row.owner, id, row.credential).catch(() => null) : null
        },
    })
}

// CPU time is what runs out first: Cloudflare gives a scheduled run 30 seconds. A recording took 80 ms for one hour
// of running and 150 ms for three, measured on a laptop. Looked at between members, and one member can bring 39,
// so a run stays under about 100. Its 17 or so subrequests each are far from the 10,000 allowed.
export const recordingsPerRun = 60
// Of those, what asking again for old routes leaves for the members after it: their new workouts come first.
const keptForNew = 20
// A lease lasts five minutes and Cloudflare ends a scheduled run after 15, so each member's run
// stops starting work after four, and no new member is started after ten.
const memberMs = 240000
const runMs = 600000

/** Runs every stored key that is due, the one that has waited longest first. */
export async function scheduledGarmin(env: Bindings, limits: { recordings?: number; provider?: Fetch } = {}) {
    if (!storedKeysOn(env)) return
    const { recordings = recordingsPerRun, provider = fetch } = limits
    const began = Date.now()
    const { results } = await env.DB.prepare(
        `SELECT id FROM connections WHERE source='garmin' AND credential IS NOT NULL AND retry<=? AND state!='reconnect'
        ORDER BY retry`,
    )
        .bind(began)
        .all<{ id: string }>()
    let downloaded = 0,
        failed = 0
    const counted: Fetch = (url, init) => {
        if (String(url).includes('/download-service/')) downloaded++
        return provider(url, init)
    }
    for (const { id } of results) {
        if (downloaded >= recordings || Date.now() - began > runMs) break
        // One member's failure must not hold up the others.
        await run(env, id, Math.min(Date.now() + memberMs, began + runMs), counted, () => recordings - downloaded - keptForNew).catch(
            () => {
                failed++
            },
        )
    }
    // Rejecting shows the run as failed in Cloudflare's Cron Events. Only counts, never a reason.
    if (failed) throw new Error(`Garmin check could not run for ${failed} of ${results.length}`)
}

export const garmin = new Hono<ContextEnv>()

garmin.post('/connect', async c => {
    const { athleteId: owner } = c.var,
        db = c.env.DB
    if (!storedKeysOn(c.env)) return c.json({ error: 'Unavailable' }, 403)
    if (!(await c.env.AUTH_LIMIT.limit({ key: 'garmin:' + owner })).success) return c.json({ error: 'Too many requests' }, 429)
    const body = input.safeParse(c.var.input)
    if (!body.success) return c.json({ error: 'Invalid request' }, 400)
    const { key } = body.data
    // Prove the key works before touching anything. Nothing here keeps what Garmin says.
    const reply = await exchangeKey(key).catch(() => null)
    if (!reply) return c.json({ error: 'Try again later' }, 503)
    if (reply.status === 401 || reply.status === 403) {
        await reply.body?.cancel()
        return c.json({ error: 'Key refused' }, 422)
    }
    const token = reply.ok ? await bounded(reply, 16384).catch(() => null) : null
    if (!token || !new TextDecoder().decode(token).trim()) {
        await reply.body?.cancel().catch(() => {})
        return c.json({ error: 'Try again later' }, 503)
    }
    // A connection keeps its id when its key is replaced or it moves from a private Worker: history and
    // what is waiting refer to it. The key is sealed to the id, so the id must be the one that gets stored.
    const previous = await db.prepare("SELECT id FROM connections WHERE owner=? AND source='garmin'").bind(owner).first<string>('id')
    const id = previous ?? crypto.randomUUID()
    const credential = await seal(c.env, owner, id, key)
    const now = Date.now()
    // Only if the stored key is this one, which a second request for the same member may have made untrue
    // by creating the connection first under another id.
    const mine = "EXISTS(SELECT 1 FROM connections WHERE owner=? AND source='garmin' AND id=? AND credential=?)"
    const [saved] = await db.batch([
        db
            .prepare(
                `INSERT INTO connections(id,owner,source,credential,health) VALUES(?,?,'garmin',?,1)
                ON CONFLICT(owner,source) DO UPDATE SET credential=excluded.credential,state='ready',lease=NULL,expires=NULL,
                retry=0,failures=0,health=1 WHERE connections.id=excluded.id`,
            )
            .bind(id, owner, credential),
        // The private Worker's token, if there is one, shares the connection's id.
        db
            .prepare(`UPDATE ingest_tokens SET revoked_at=? WHERE revoked_at IS NULL AND id=? AND athlete_id=? AND ${mine}`)
            .bind(now, id, owner, owner, id, credential),
        db.prepare(`DELETE FROM parts WHERE connection=? AND ${mine}`).bind(id, owner, id, credential),
        db.prepare(`INSERT INTO audit_log SELECT ?,'create',? WHERE ${mine}`).bind(owner, now, owner, id, credential),
    ])
    if (!saved?.meta.changes) return c.json({ error: 'Try again later' }, 503)
    // The next scheduled run does what this short check cannot finish.
    c.executionCtx.waitUntil(run(c.env, id, Date.now() + 10000).catch(() => {}))
    return c.json({ ok: true }, 202)
})

const stored = "owner=? AND id=? AND source='garmin' AND credential IS NOT NULL"
garmin.post('/sync', async c => {
    const body = target.safeParse(c.var.input)
    if (!body.success) return c.json({ error: 'Invalid request' }, 400)
    if (!storedKeysOn(c.env)) return c.json({ error: 'Unavailable' }, 403)
    const row = await c.env.DB.prepare(`SELECT state FROM connections WHERE ${stored}`)
        .bind(c.var.athleteId, body.data.id)
        .first<{ state: string }>()
    if (!row) return c.json({ error: 'Not found' }, 404)
    if (row.state === 'reconnect') return c.json({ error: 'Key refused' }, 409)
    c.executionCtx.waitUntil(run(c.env, body.data.id, Date.now() + 10000).catch(() => {}))
    return c.json({ ok: true }, 202)
})

// Works while Garmin is off, so a stored key can always be removed. Workouts stay.
garmin.post('/disconnect', async c => {
    const body = target.safeParse(c.var.input)
    if (!body.success) return c.json({ error: 'Invalid request' }, 400)
    const { athleteId: owner } = c.var,
        { id } = body.data,
        db = c.env.DB
    const found = `EXISTS(SELECT 1 FROM connections WHERE ${stored})`
    const [, , gone] = await db.batch([
        db.prepare(`INSERT INTO audit_log SELECT ?,'disconnect',? WHERE ${found}`).bind(owner, Date.now(), owner, id),
        // Revoked when the key was saved, and of no more use.
        db
            .prepare(`DELETE FROM ingest_tokens WHERE id=? AND athlete_id=? AND revoked_at IS NOT NULL AND ${found}`)
            .bind(id, owner, owner, id),
        db.prepare(`DELETE FROM connections WHERE ${stored}`).bind(owner, id),
    ])
    if (!gone?.meta.changes) return c.json({ error: 'Not found' }, 404)
    return c.json({ ok: true })
})
