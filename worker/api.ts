import { and, eq, isNotNull, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { except } from 'hono/combine'
import { z } from 'zod'
import { authorize, callback, enabled, revoke } from './oauth'
import { syncCoros } from './coros'
import type { Connection } from './sync'
import { reads } from './reads'
import { accountReads, accountWrites } from './account'
import { raceWrites } from './races'
import { blockWrites, progressReads } from './progress'
import { formulaWrites } from './formulas'
import { layoutWrites } from './layout'
import { mapReads } from './map'
import { planReads, planWrites } from './plan'
import { planFriendReads, planFriendWrites } from './plan-friends'
import { planImport } from './plan-import'
import { maxHrWrites } from './maxHr'
import { shoeReads, shoeWrites } from './shoes'
import { targetReads, targetWrites } from './targets'
import { groupTargetReads, groupTargetWrites, leaveTargets } from './group-targets'
import { trackReads, trackWrites } from './track'
import { workoutReads } from './workouts'
import { SettingsSchema } from '../src/data'
import { chosenCategories, healthSwitch } from './privacy'
import { bounded, maxFile, parseFile } from './files'
import { resolveMatch, save } from './store'
import { connections, pendingAuth, audit, settings, tokens } from './db'
import type { ContextEnv } from './app'
import { settingsFor, storedKeysOn } from './env'
import { garmin } from './garmin-connect'
import { apple } from './apple'
import { digest, newToken } from './token'

export const api = new Hono<ContextEnv>()
const label = z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[\p{L}\p{N} ._()-]+$/u)
/** Health is always imported. An older page may still send its choice, which is ignored. */
const health = z.boolean().optional()
const tokenInput = z.strictObject({ label, source: z.literal('garmin').optional(), health })
const empty = z.strictObject({})
const confirmation = z.strictObject({ confirm: z.literal('DELETE') })
const fields = {
    id: tokens.id,
    label: tokens.label,
    createdAt: tokens.createdAt,
    revokedAt: tokens.revokedAt,
    lastUsedAt: tokens.lastUsedAt,
}

api.route('/', reads)
api.route('/', accountReads)
api.route('/', progressReads)
api.route('/', mapReads)
api.route('/', targetReads)
api.route('/', groupTargetReads)
api.route('/', planReads)
api.route('/', planFriendReads)
api.route('/', shoeReads)
api.route('/', trackReads)
api.route('/', workoutReads)

api.get('/coros/callback', callback)
api.get('/connections', async c => {
    const { results } = await c.env.DB.prepare(
        `SELECT id,source,
        CASE WHEN instr(state,':') THEN substr(state,1,instr(state,':')-1) ELSE state END AS state,checked,health,
        (credential IS NOT NULL AND source='garmin') AS managed,history.connection AS tracked,reached,done
        FROM connections LEFT JOIN history ON history.connection=connections.id WHERE owner=?`,
    )
        .bind(c.var.athleteId)
        .all()
    const links = results.map(({ tracked, reached, done, managed, ...link }) => ({
        ...link,
        managed: !!managed,
        history: tracked ? { reached, done: !!done } : null,
    }))
    const phone = await c.env.DB.prepare("SELECT last_used_at AS used FROM ingest_tokens WHERE athlete_id=? AND source='apple'")
        .bind(c.var.athleteId)
        .first<{ used: number | null }>()
    return c.json({
        coros: enabled(c.env),
        // Whether Garmin can be connected with a key, which is more than the private Worker's switch.
        garmin: storedKeysOn(c.env),
        apple: { on: settingsFor(c.env).apple, link: phone },
        connections: links,
    })
})

/** The member's own sharing choices. `revision` goes back in X-Split-Revision when they are saved. */
api.get('/settings', async c => {
    const { db, athleteId } = c.var
    const [profile] = await db.select().from(settings).where(eq(settings.athleteId, athleteId))
    const list = await db
        .select(fields)
        .from(tokens)
        .where(and(eq(tokens.athleteId, athleteId), eq(tokens.source, 'garmin')))
    if (!profile) return c.json({ error: 'Unavailable' }, 503)
    return c.json({
        athleteId,
        revision: profile.revision,
        confirmed: profile.categories !== null,
        settings: {
            visibility: profile.visibility,
            shareRoutes: profile.shareRoutes,
            categories: chosenCategories(profile.categories, profile.shareHealthMetrics),
            privacyZoneRadiusM: profile.privacyZoneRadiusM,
        },
        tokens: list,
    })
})

api.post('/activities/upload', async c => {
    const type = c.req.header('content-type') ?? ''
    if (c.req.header('Origin') !== new URL(c.req.url).origin || c.req.header('X-Split-Viewer') !== c.var.athleteId)
        return c.json({ error: 'Forbidden' }, 403)
    if (!type.startsWith('multipart/form-data;')) return c.json({ error: 'Expected a file' }, 400)
    const bytes = await bounded(c.req.raw, maxFile + 16384).catch(() => null)
    if (!bytes) return c.json({ error: 'File too large' }, 413)
    const form = await new Response(bytes, { headers: { 'content-type': type } }).formData().catch(() => null)
    const file = form?.get('file'),
        zone = form?.get('zone')
    if (!file || typeof file === 'string' || form?.getAll('file').length !== 1 || typeof zone !== 'string')
        return c.json({ error: 'Choose one file and a timezone' }, 400)
    if (file.size > maxFile) return c.json({ error: 'File too large' }, 413)
    const items = await parseFile(new Uint8Array(await file.arrayBuffer()), file.name, zone).catch(() => null)
    if (!items) return c.json({ error: 'Use a valid FIT activity or timed GPX track and timezone' }, 400)
    return c.json({ results: await save(c.env, c.var.athleteId, /\.fit$/i.test(file.name) ? 'fit_upload' : 'gpx_upload', items) })
})

// JSON changes are small. The upload route above is registered first, so it keeps its own larger limit.
// A whole plan is written at once when it is copied or brought from a spreadsheet, so plans get more room.
const upTo = (maxSize: number) => bodyLimit({ maxSize, onError: c => c.json({ error: 'Request too large' }, 413) })
api.use('*', except('/api/plan/*', upTo(4096)))
api.use('/plan/*', upTo(512 * 1024))
api.use('*', async (c, next) => {
    if (c.req.method !== 'POST') return c.json({ error: 'Not found' }, 404)
    if (
        c.req.header('Origin') !== new URL(c.req.url).origin ||
        c.req.header('X-Split-Viewer') !== c.var.athleteId ||
        c.req.header('Content-Type')?.split(';')[0] !== 'application/json'
    )
        return c.json({ error: 'Forbidden' }, 403)
    const input = await c.req.json().catch(() => null)
    if (!input) return c.json({ error: 'Invalid request' }, 400)
    c.set('input', input)
    await next()
})
api.route('/', accountWrites)
api.route('/', blockWrites)
api.route('/', raceWrites)
api.route('/', maxHrWrites)
api.route('/', formulaWrites)
api.route('/', layoutWrites)
api.route('/', targetWrites)
api.route('/', groupTargetWrites)
api.route('/', planWrites)
api.route('/', planFriendWrites)
api.route('/', shoeWrites)
api.route('/', trackWrites)
api.route('/', planImport)
api.route('/garmin', garmin)
api.route('/apple', apple)

function event(actor: string, action: typeof audit.$inferInsert.action) {
    return { actor, action, timestamp: Date.now() }
}

api.post('/connections/recheck', async c => {
    const body = z.strictObject({ id: z.uuid() }).safeParse(c.var.input)
    if (!body.success) return c.json({ error: 'Invalid request' }, 400)
    // Schedule a bounded history check without overriding retry-after or an active lease.
    const change = await c.env.DB.prepare(
        `UPDATE connections SET cursor='history',state='ready'
        WHERE owner=? AND id=? AND (lease IS NULL OR expires<=?) AND state!='confirm'
        AND (state!='reconnect' OR (source='garmin' AND credential IS NULL))`,
    )
        .bind(c.var.athleteId, body.data.id, Date.now())
        .run()
    if (!change.meta.changes) return c.json({ error: 'Unavailable' }, 409)
    return c.json({ ok: true }, 202)
})

api.post('/coros/start', authorize)
api.post('/coros/:action', async c => {
    const owner = c.var.athleteId,
        db = c.env.DB
    const body = z.strictObject({ id: z.uuid() }).safeParse(c.var.input)
    if (!body.success) return c.json({ error: 'Invalid request' }, 400)
    const row = await db
        .prepare("SELECT * FROM connections WHERE owner=? AND id=? AND source='coros'")
        .bind(owner, body.data.id)
        .first<Connection>()
    if (!row) return c.json({ error: 'Not found' }, 404)
    switch (c.req.param('action')) {
        case 'disconnect':
            await db.prepare('DELETE FROM connections WHERE id=? AND owner=?').bind(row.id, owner).run()
            return c.json({ ok: true, revoked: await revoke(c.env, row) })
        case 'confirm': {
            const changed = await db
                .prepare("UPDATE connections SET state='ready',expires=NULL WHERE id=? AND state='confirm' AND expires>?")
                .bind(row.id, Date.now())
                .run()
            if (!changed.meta.changes) return c.json({ error: 'Expired' }, 409)
            break
        }
        case 'sync':
            break
        default:
            return c.json({ error: 'Not found' }, 404)
    }
    c.executionCtx.waitUntil(syncCoros(c.env, row.id))
    return c.json({ ok: true }, 202)
})

api.post('/review', async c => {
    const body = z.strictObject({ id: z.uuid(), target: z.uuid().nullable() }).safeParse(c.var.input)
    if (!body.success) return c.json({ error: 'Invalid request' }, 400)
    return (await resolveMatch(c.env.DB, c.var.athleteId, body.data.id, body.data.target))
        ? c.json({ ok: true })
        : c.json({ error: 'Not found' }, 404)
})

api.post('/settings', async c => {
    const { db, athleteId, input } = c.var
    const parsed = SettingsSchema.safeParse(input)
    if (!parsed.success) return c.json({ error: 'Invalid request' }, 400)
    const previous = c.req.header('X-Split-Revision')
    if (!previous) return c.json({ error: 'Missing revision' }, 400)
    const revision = crypto.randomUUID()
    const { categories, ...choice } = parsed.data
    const stored = { ...choice, categories: JSON.stringify(categories), shareHealthMetrics: healthSwitch(categories) }
    // Only a successful compare-and-swap can produce this revision and its audit row.
    const [changed] = await db.batch([
        db
            .update(settings)
            .set({ ...stored, revision })
            .where(and(eq(settings.athleteId, athleteId), eq(settings.revision, previous)))
            .returning({ revision: settings.revision }),
        db.insert(audit).select(
            db
                .select({
                    actor: settings.athleteId,
                    action: sql<string>`'settings'`.as('action'),
                    timestamp: sql<number>`${Date.now()}`.as('timestamp'),
                })
                .from(settings)
                .where(and(eq(settings.athleteId, athleteId), eq(settings.revision, revision))),
        ),
    ])
    if (!changed.length) return c.json({ error: 'Settings changed' }, 409)
    return c.json({ ok: true })
})

api.post('/tokens', async c => {
    const { athleteId, input } = c.var
    const parsed = tokenInput.safeParse(input)
    if (!parsed.success) return c.json({ error: 'Invalid request' }, 400)
    const id = crypto.randomUUID()
    const token = newToken()
    if (!parsed.data.source || !settingsFor(c.env).garmin) return c.json({ error: 'Importer disabled' }, 403)
    const store = c.env.DB
    if (await store.prepare("SELECT id FROM connections WHERE owner=? AND source='garmin'").bind(athleteId).first())
        return c.json({ error: 'Already connected' }, 409)
    await store.batch([
        store.prepare("INSERT INTO connections(id,owner,source,health) VALUES(?,?,'garmin',1)").bind(id, athleteId),
        store
            .prepare('INSERT INTO ingest_tokens(id,athlete_id,hash,label,created_at) VALUES(?,?,?,?,?)')
            .bind(id, athleteId, await digest(token), parsed.data.label, Date.now()),
        store.prepare("INSERT INTO audit_log VALUES(?,'create',?)").bind(athleteId, Date.now()),
    ])
    return c.json({ id, token }, 201)
})

api.post('/tokens/clear-revoked', async c => {
    const { db, athleteId, input } = c.var
    if (!empty.safeParse(input).success) return c.json({ error: 'Invalid request' }, 400)
    await db.delete(tokens).where(and(eq(tokens.athleteId, athleteId), isNotNull(tokens.revokedAt)))
    return c.json({ ok: true })
})

api.post('/tokens/:id/revoke', async c => {
    const { db, athleteId, input } = c.var
    if (!empty.safeParse(input).success) return c.json({ error: 'Invalid request' }, 400)
    const owned = and(eq(tokens.id, c.req.param('id')), eq(tokens.athleteId, athleteId))
    const [record] = await db.select({ id: tokens.id }).from(tokens).where(owned)
    if (!record) return c.json({ error: 'Not found' }, 404)
    const store = c.env.DB
    await store.batch([
        // After a key is saved the token and the connection share an id, and the connection is the key's.
        store.prepare('DELETE FROM connections WHERE owner=? AND id=? AND credential IS NULL').bind(athleteId, record.id),
        store
            .prepare('UPDATE ingest_tokens SET revoked_at=? WHERE id=? AND athlete_id=? AND revoked_at IS NULL')
            .bind(Date.now(), record.id, athleteId),
        store.prepare("INSERT INTO audit_log VALUES(?,'revoke',?)").bind(athleteId, Date.now()),
    ])
    return c.json({ ok: true })
})

api.post('/disconnect', async c => {
    const { db, athleteId, input } = c.var
    if (!empty.safeParse(input).success) return c.json({ error: 'Invalid request' }, 400)
    const grant = await c.env.DB.prepare("SELECT * FROM connections WHERE owner=? AND source='coros'").bind(athleteId).first<Connection>()
    await db.batch([
        db.delete(pendingAuth).where(eq(pendingAuth.owner, athleteId)),
        db.delete(connections).where(eq(connections.owner, athleteId)),
        db.delete(tokens).where(eq(tokens.athleteId, athleteId)),
        db.insert(audit).values(event(athleteId, 'disconnect')),
    ])
    return c.json({ ok: true, revoked: grant ? await revoke(c.env, grant) : true })
})

api.post('/delete', async c => {
    const { athleteId, input } = c.var
    if (!confirmation.safeParse(input).success) return c.json({ error: 'Invalid request' }, 400)
    const db = c.env.DB
    const grant = await db.prepare("SELECT * FROM connections WHERE owner=? AND source='coros'").bind(athleteId).first<Connection>()
    // An account can always be deleted. The database removes them from their group's goals even if this fails.
    await leaveTargets(db, athleteId, {}, undefined, c.req.header('X-Split-Zone')).catch(() => console.count('leaving goals failed'))
    await db.batch([
        db
            .prepare('INSERT OR REPLACE INTO cleanup SELECT object_key,0 FROM activities WHERE owner=? AND object_key IS NOT NULL')
            .bind(athleteId),
        db.prepare('DELETE FROM users WHERE athlete_id=?').bind(athleteId),
        db.prepare("INSERT INTO audit_log VALUES(?,'delete',?)").bind(athleteId, Date.now()),
    ])
    return c.json({ ok: true, cleanup: 'pending', revoked: grant ? await revoke(c.env, grant) : true })
})
