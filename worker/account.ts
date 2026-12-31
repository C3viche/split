import { Hono, type MiddlewareHandler } from 'hono'
import { z } from 'zod'
import type { ContextEnv } from './app'
import { batch3 } from './db'
import { bounded } from './files'
import { formulasOf } from './formulas'
import { leaveTargets } from './group-targets'
import { maxHrOf } from './maxHr'
import { cleanJpeg, maxPhoto } from './photo'
import { guard } from './store'
import { EmailSchema, GroupNameSchema, PreferencesSchema, ProfileSchema } from '../src/data'
import type { Plan } from '../src/plan'
import { planOf } from './races'

export const photoUrl = (key: string | null) => (key ? '/api/photos/' + key : null)
/** Membership of the same group, which is what entitles someone to a full name and photo. */
const together = `EXISTS(SELECT 1 FROM members a JOIN members b USING(group_id) WHERE a.owner=? AND b.owner=u.athlete_id)`
type Person = { id: string; displayName: string; fullName: string | null; photo: string | null }

type PlanBlock = Plan['blocks'][number]
export async function blocksOf(db: D1Database, owner: string) {
    const { results } = await db
        .prepare(
            `SELECT id,name,start_day start,end_day "end",sport FROM blocks
        WHERE owner=? ORDER BY start_day`,
        )
        .bind(owner)
        .all<Omit<PlanBlock, 'sport'> & { sport: PlanBlock['sport'] | null }>()
    return results.map(({ sport, ...block }): PlanBlock => (sport ? { ...block, sport } : block))
}

/** Reads and the binary upload, mounted ahead of the JSON-only middleware. */
export const accountReads = new Hono<ContextEnv>()

accountReads.get('/account', async c => {
    const viewer = c.var.athleteId,
        db = c.env.DB
    if (c.req.header('X-Split-Viewer') !== viewer) return c.json({ error: 'Forbidden' }, 403)
    const me = await db
        .prepare(
            `SELECT display_name displayName,full_name fullName,photo_key photo,goal,unit,theme
        FROM users WHERE athlete_id=?`,
        )
        .bind(viewer)
        .first<{ displayName: string; fullName: string | null; photo: string | null; goal: string | null; unit: string; theme: string }>()
    if (!me) return c.json({ error: 'Unavailable' }, 503)
    const settings = await db
        .prepare('SELECT visibility FROM athlete_settings WHERE athlete_id=?')
        .bind(viewer)
        .first<{ visibility: string }>()
    const { results: rows } = await db
        .prepare(
            `SELECT g.id groupId,g.name,mine.shared,u.athlete_id id,
        u.display_name displayName,u.full_name fullName,u.photo_key photo
        FROM members mine JOIN training_groups g ON g.id=mine.group_id JOIN members m ON m.group_id=g.id
        JOIN users u ON u.athlete_id=m.owner WHERE mine.owner=? ORDER BY g.name,g.id,u.display_name,u.athlete_id`,
        )
        .bind(viewer)
        .all<Person & { groupId: string; name: string; shared: number }>()
    const groups = new Map<string, { id: string; name: string; shared: boolean; members: (Person & { you: boolean })[] }>()
    for (const { groupId, name, shared, ...person } of rows) {
        const group = groups.get(groupId) ?? { id: groupId, name, shared: !!shared, members: [] }
        group.members.push({ ...person, photo: photoUrl(person.photo), you: person.id === viewer })
        groups.set(groupId, group)
    }
    return c.json({
        profile: { displayName: me.displayName, fullName: me.fullName, photo: photoUrl(me.photo) },
        preferences: { unit: me.unit, theme: me.theme },
        goal: await planOf(db, viewer, me.goal),
        blocks: await blocksOf(db, viewer),
        maxHr: await maxHrOf(db, viewer),
        formulas: await formulasOf(db, viewer),
        visibility: settings?.visibility ?? 'private',
        groups: [...groups.values()],
        admin: c.var.admin,
        ...(c.var.admin ? await roster(db, viewer) : {}),
    })
})

/** Everyone invited, for managing groups. Strangers stay limited to a display name and invitation email. */
async function roster(db: D1Database, viewer: string) {
    const [people, groups, members] = await batch3(db, [
        db
            .prepare(
                `SELECT athlete_id id,display_name displayName,email,joined,full_name fullName,photo_key photo,
            (athlete_id=? OR ${together}) near FROM users u ORDER BY display_name,email`,
            )
            .bind(viewer, viewer),
        db.prepare('SELECT id,name FROM training_groups ORDER BY name,id'),
        db.prepare(`SELECT group_id groupId,owner,shared=0 OR visibility='private' quiet FROM members
            JOIN athlete_settings ON athlete_id=owner`),
    ])
    return {
        people: people.results.map(p => ({
            id: p.id,
            displayName: p.displayName,
            email: p.email,
            pending: !p.joined,
            ...(p.near ? { fullName: p.fullName, photo: photoUrl(p.photo as string | null) } : {}),
        })),
        allGroups: groups.results.map(g => ({
            id: g.id,
            name: g.name,
            members: members.results.filter(m => m.groupId === g.id).map(m => m.owner),
            quiet: members.results.filter(m => m.groupId === g.id && m.quiet).map(m => m.owner),
        })),
    }
}

accountReads.get('/photos/:key', async c => {
    const key = c.req.param('key')
    const viewer = c.var.athleteId
    const allowed = await c.env.DB.prepare(`SELECT 1 FROM users u WHERE photo_key=? AND (athlete_id=? OR ${together})`)
        .bind(key, viewer, viewer)
        .first()
    const file = allowed && c.env.STREAMS ? await c.env.STREAMS.get(key) : null
    if (!file) return c.json({ error: 'Not found' }, 404)
    return c.body(await file.arrayBuffer(), 200, { 'Content-Type': 'image/jpeg', 'Content-Disposition': 'inline' })
})

accountReads.post('/photo', async c => {
    const viewer = c.var.athleteId,
        db = c.env.DB
    if (c.req.header('Origin') !== new URL(c.req.url).origin || c.req.header('X-Split-Viewer') !== viewer)
        return c.json({ error: 'Forbidden' }, 403)
    if (c.req.header('Content-Type') !== 'image/jpeg') return c.json({ error: 'Expected a JPEG picture' }, 415)
    const input = await bounded(c.req.raw, maxPhoto).catch(() => null)
    if (!input) return c.json({ error: 'Picture too large' }, 413)
    const picture = cleanJpeg(input)
    if (!picture) return c.json({ error: 'Use a JPEG no larger than 512 pixels' }, 400)
    if (!c.env.STREAMS) return c.json({ error: 'Unavailable' }, 503)
    const key = crypto.randomUUID()
    // Queue the object first, so an interrupted upload cannot leave it behind.
    await db
        .prepare('INSERT INTO cleanup VALUES(?,?)')
        .bind(key, Date.now() + 3600000)
        .run()
    await c.env.STREAMS.put(key, picture)
    await db.batch([
        guard(db, 'EXISTS(SELECT 1 FROM users WHERE athlete_id=?)', viewer),
        db.prepare('DELETE FROM cleanup WHERE key=?').bind(key),
        db.prepare('UPDATE users SET photo_key=? WHERE athlete_id=?').bind(key, viewer),
        db.prepare('DELETE FROM guards'),
    ])
    return c.json({ photo: photoUrl(key) })
})

/** JSON changes. The caller has already checked Origin, viewer and content type. */
export const accountWrites = new Hono<ContextEnv>()
const invalid = { error: 'Invalid request' }
const missing = { error: 'Not found' }
const empty = z.strictObject({})

accountWrites.post('/profile', async c => {
    const body = ProfileSchema.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    await c.env.DB.prepare('UPDATE users SET display_name=?,full_name=? WHERE athlete_id=?')
        .bind(body.data.displayName, body.data.fullName || null, c.var.athleteId)
        .run()
    return c.json({ ok: true })
})

accountWrites.post('/photo/delete', async c => {
    if (!empty.safeParse(c.var.input).success) return c.json(invalid, 400)
    await c.env.DB.prepare('UPDATE users SET photo_key=NULL WHERE athlete_id=?').bind(c.var.athleteId).run()
    return c.json({ ok: true })
})

accountWrites.post('/preferences', async c => {
    const body = PreferencesSchema.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    await c.env.DB.prepare('UPDATE users SET unit=?,theme=? WHERE athlete_id=?')
        .bind(body.data.unit, body.data.theme, c.var.athleteId)
        .run()
    return c.json({ ok: true })
})

accountWrites.post('/groups/:id/sharing', async c => {
    const body = z.strictObject({ shared: z.boolean() }).safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    // The choice of each group is read from the membership, so the account-wide choice is copied to it as it is switched.
    const change = await c.env.DB.prepare(
        `UPDATE members SET shared=?3,(level,shows,shows_health,maps)=(
            SELECT CASE WHEN ?3=1 THEN visibility ELSE 'private' END,categories,share_health_metrics,
                CASE WHEN share_routes=1 THEN '["routes"]' ELSE '[]' END FROM athlete_settings WHERE athlete_id=?2)
        WHERE group_id=?1 AND owner=?2`,
    )
        .bind(c.req.param('id'), c.var.athleteId, Number(body.data.shared))
        .run()
    return change.meta.changes ? c.json({ ok: true }) : c.json(missing, 404)
})

const admin: MiddlewareHandler<ContextEnv> = async (c, next) => {
    if (!c.var.admin) return c.json({ error: 'Forbidden' }, 403)
    await next()
}
const named = z.strictObject({ name: GroupNameSchema })
const member = z.strictObject({ athleteId: z.string().min(1).max(64) })

accountWrites.post('/admin/groups', admin, async c => {
    const body = named.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const id = crypto.randomUUID()
    // Whoever makes a group is in it. Like everyone else, they share nothing until they choose to.
    await c.env.DB.batch([
        c.env.DB.prepare('INSERT INTO training_groups VALUES(?,?)').bind(id, body.data.name),
        c.env.DB.prepare('INSERT INTO members(group_id,owner) VALUES(?,?)').bind(id, c.var.athleteId),
    ])
    return c.json({ id }, 201)
})

accountWrites.post('/admin/groups/:id', admin, async c => {
    const body = named.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const change = await c.env.DB.prepare('UPDATE training_groups SET name=? WHERE id=?').bind(body.data.name, c.req.param('id')).run()
    return change.meta.changes ? c.json({ ok: true }) : c.json(missing, 404)
})

accountWrites.post('/admin/groups/:id/delete', admin, async c => {
    if (!empty.safeParse(c.var.input).success) return c.json(invalid, 400)
    const change = await c.env.DB.prepare('DELETE FROM training_groups WHERE id=?').bind(c.req.param('id')).run()
    return change.meta.changes ? c.json({ ok: true }) : c.json(missing, 404)
})

accountWrites.post('/admin/groups/:id/members', admin, async c => {
    const body = member.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const group = c.req.param('id'),
        owner = body.data.athleteId,
        db = c.env.DB
    // Adding twice keeps the member's own sharing choice.
    await db
        .prepare(
            `INSERT INTO members(group_id,owner) SELECT g.id,u.athlete_id FROM training_groups g, users u
        WHERE g.id=? AND u.athlete_id=? ON CONFLICT DO NOTHING`,
        )
        .bind(group, owner)
        .run()
    const added = await db.prepare('SELECT 1 FROM members WHERE group_id=? AND owner=?').bind(group, owner).first()
    return added ? c.json({ ok: true }) : c.json(missing, 404)
})

accountWrites.post('/admin/groups/:id/members/remove', admin, async c => {
    const body = member.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const group = c.req.param('id'),
        owner = body.data.athleteId,
        db = c.env.DB
    // Someone can always be removed. The database takes them out of the group's goals even if this fails.
    await leaveTargets(db, owner, { group }, undefined, c.req.header('X-Split-Zone')).catch(() => console.count('leaving goals failed'))
    const change = await db.prepare('DELETE FROM members WHERE group_id=? AND owner=?').bind(group, owner).run()
    return change.meta.changes ? c.json({ ok: true }) : c.json(missing, 404)
})

accountWrites.post('/admin/invite', admin, async c => {
    const body = z.strictObject({ email: EmailSchema }).safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const db = c.env.DB,
        id = crypto.randomUUID()
    const taken = () => db.prepare('SELECT 1 FROM users WHERE email=?').bind(body.data.email).first()
    if (await taken()) return c.json({ error: 'Already invited' }, 409)
    // The same private rows as scripts/invite-athlete.mjs. Cloudflare Access is allowed separately.
    await db.batch([
        db.prepare("INSERT INTO users(athlete_id,email,role) VALUES(?,?,'member')").bind(id, body.data.email),
        db
            .prepare("INSERT INTO athlete_settings(athlete_id,visibility,share_routes,share_health_metrics) VALUES(?,'private',0,0)")
            .bind(id),
    ])
    return c.json({ id }, 201)
})

accountWrites.post('/admin/invite/cancel', admin, async c => {
    const body = member.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const db = c.env.DB
    // Only an untouched invitation. This must never become a way to delete someone's account.
    const change = await db
        .prepare(
            `DELETE FROM users WHERE athlete_id=? AND role='member' AND joined=0
        AND display_name='Athlete' AND photo_key IS NULL
        AND NOT EXISTS(SELECT 1 FROM athlete_settings s WHERE s.athlete_id=users.athlete_id AND visibility!='private')
        AND NOT EXISTS(SELECT 1 FROM connections WHERE owner=users.athlete_id)
        AND NOT EXISTS(SELECT 1 FROM activities WHERE owner=users.athlete_id)
        AND NOT EXISTS(SELECT 1 FROM daily WHERE owner=users.athlete_id)`,
        )
        .bind(body.data.athleteId)
        .run()
    if (change.meta.changes) return c.json({ ok: true })
    const exists = await db.prepare('SELECT 1 FROM users WHERE athlete_id=?').bind(body.data.athleteId).first()
    return exists ? c.json({ error: 'This person has already signed in' }, 409) : c.json(missing, 404)
})
