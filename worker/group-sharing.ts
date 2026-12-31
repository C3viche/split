/** What the viewer shares with each of their own groups: choosing, pausing, looking at it as the group does, and leaving. */
import { Hono, type Context } from 'hono'
import { z } from 'zod'
import { SharingSchema, type Sharing } from '../src/data'
import type { GroupSharing } from '../src/groups/sharing'
import { todayIn } from '../src/metrics'
import type { ContextEnv } from './app'
import { choiceColumns, pausedNow, policyFor, policyNow, policyOf, sharingOf, type ChoiceRow } from './choices'
import { leaveTargets } from './group-targets'
import { narrowest, seenKinds } from './privacy'
import { seenBy } from './seen-by'
import { guard } from './store'

const missing = { error: 'Not found' },
    invalid = { error: 'Invalid request' },
    changed = { error: 'Sharing changed' }

type Membership = ChoiceRow & { group: string; edition: string }
/** The choices of one member for each of their groups. */
const own = (db: D1Database, owner: string) =>
    db
        .prepare(
            `SELECT m.group_id "group",m.edition,${choiceColumns} FROM members m JOIN athlete_settings s ON s.athlete_id=m.owner
        WHERE m.owner=?`,
        )
        .bind(owner)

/** What the viewer chose for each group and what comes of it, by group. */
export async function sharingByGroup(db: D1Database, viewer: string): Promise<Map<string, GroupSharing>> {
    const rows = (await own(db, viewer).all<Membership>()).results
    const { results: beside } = await db
        .prepare(
            `SELECT m.group_id "group",u.athlete_id id,u.display_name name FROM members mine JOIN members m USING(group_id)
        JOIN users u ON u.athlete_id=m.owner WHERE mine.owner=?1 AND m.owner<>?1 ORDER BY u.display_name,u.athlete_id`,
        )
        .bind(viewer)
        .all<{ group: string; id: string; name: string }>()
    const seen = new Map(rows.map(row => [row.group, seenKinds(policyNow(row))]))
    return new Map(
        rows.map(row => {
            const here = seen.get(row.group) ?? []
            // Someone may be in another group with the viewer, and see there what this one does not.
            const elsewhere = beside
                .filter(({ group }) => group === row.group)
                .flatMap(({ id, name }) => {
                    const other = beside.find(item => item.id === id && seen.get(item.group)?.some(kind => !here.includes(kind)))
                    return other ? [{ name, group: other.group }] : []
                })
            return [
                row.group,
                {
                    sharing: sharingOf(row),
                    sees: here,
                    paused: (row.level !== 'private' || sharingOf(row).maps.includes('heatmap')) && pausedNow(row),
                    chosen: row.shows !== null,
                    revision: row.edition,
                    elsewhere,
                },
            ]
        }),
    )
}

type C = Context<ContextEnv>
/** JSON changes, mounted behind the same Origin, viewer and content type checks as account changes. Each is about the viewer. */
export const groupSharing = new Hono<ContextEnv>()

/**
 * Stores a choice, if the group still has the one that was read as `edition`. The same batch writes what the previous
 * Worker may show, worked out from every group, so it is tried again when another choice was stored in between.
 */
async function choose(db: D1Database, owner: string, group: string, edition: string, sharing: Sharing) {
    for (let tries = 0; tries < 5; tries++) {
        const revision = await db.prepare('SELECT revision FROM athlete_settings WHERE athlete_id=?').bind(owner).first<string>('revision')
        const rows = (await own(db, owner).all<Membership>()).results
        const row = rows.find(item => item.group === group)
        if (!row) return missing
        if (row.edition !== edition) return changed
        const all = narrowest(rows.map(item => (item === row ? policyFor(sharing, owner, row.radius, !!row.ends) : policyOf(item))))
        const { shareHealthMetrics: health } = policyFor(sharing, owner, row.radius, !!row.ends),
            next = crypto.randomUUID()
        try {
            await db.batch([
                guard(
                    db,
                    `EXISTS(SELECT 1 FROM athlete_settings WHERE athlete_id=?1 AND revision=?2)
                    AND EXISTS(SELECT 1 FROM members WHERE owner=?1 AND group_id=?3 AND edition=?4)`,
                    ...[owner, revision, group, edition],
                ),
                db
                    .prepare(
                        `UPDATE athlete_settings SET visibility=?2,share_routes=?3,share_health_metrics=?4,categories=?5,share_plan=0,
                    revision=?6,by_group=?6 WHERE athlete_id=?1`,
                    )
                    .bind(
                        ...[owner, all.visibility, Number(all.shareRoutes), Number(all.shareHealthMetrics)],
                        ...[all.categories && JSON.stringify(all.categories), next],
                    ),
                db
                    .prepare(
                        `UPDATE members SET level=?3,shows=?4,shows_health=?5,maps=?6,share_plan=?7,shared=?8,edition=?9,maps_off=0
                    WHERE owner=?1 AND group_id=?2`,
                    )
                    .bind(
                        ...[owner, group, sharing.visibility, JSON.stringify(sharing.categories), Number(health)],
                        ...[JSON.stringify(sharing.maps), Number(sharing.plans), Number(sharing.visibility !== 'private'), next],
                    ),
                // The previous Worker would show a group that is switched on what the others see.
                db.prepare("UPDATE members SET shared=0 WHERE owner=? AND level='private'").bind(owner),
                db.prepare("INSERT INTO audit_log VALUES(?,'settings',?)").bind(owner, Date.now()),
                db.prepare('DELETE FROM guards'),
            ])
            return null
        } catch (error) {
            if (!(error instanceof Error && /CHECK constraint failed/.test(error.message))) throw error
        }
    }
    return changed
}

groupSharing.post('/groups/:id/sharing', async c => {
    const body = SharingSchema.safeParse(c.var.input),
        edition = c.req.header('X-Split-Revision')
    if (!body.success || !edition) return c.json(invalid, 400)
    const refused = await choose(c.env.DB, c.var.athleteId, c.req.param('id'), edition, body.data)
    return refused ? c.json(refused, refused === missing ? 404 : 409) : c.json({ ok: true })
})

const memberOf = (c: C) =>
    c.env.DB.prepare('SELECT 1 FROM members WHERE group_id=? AND owner=?')
        .bind(c.req.param('id') ?? '', c.var.athleteId)
        .first()

/** Pausing always works. Sharing again is refused when the choices are no longer those that were read. */
groupSharing.post('/groups/:id/pause', async c => {
    const body = z.strictObject({ paused: z.boolean() }).safeParse(c.var.input),
        edition = c.req.header('X-Split-Revision')
    if (!body.success || (!body.data.paused && !edition)) return c.json(invalid, 400)
    const { paused } = body.data
    const change = await c.env.DB.prepare(
        // The level nothing keeps `shared` at 0 for the previous Worker, and pauses only a heatmap, with `maps_off`.
        `UPDATE members SET shared=CASE WHEN level='private' THEN 0 ELSE ?3 END,maps_off=1-?3,edition=?4
        WHERE group_id=?1 AND owner=?2 AND (level<>'private' OR EXISTS(SELECT 1 FROM json_each(maps) WHERE value='heatmap'))
        AND (?3=0 OR edition=?5)`,
    )
        .bind(c.req.param('id'), c.var.athleteId, Number(!paused), crypto.randomUUID(), edition ?? null)
        .run()
    if (change.meta.changes) return c.json({ ok: true })
    return (await memberOf(c)) ? c.json(changed, 409) : c.json(missing, 404)
})

/** The viewer's own training as the group sees it, or as it would with a draft that is stored nowhere. */
groupSharing.post('/groups/:id/preview', async c => {
    const body = z.strictObject({ draft: SharingSchema.nullable() }).safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const viewer = c.var.athleteId
    const row = (await own(c.env.DB, viewer).all<Membership>()).results.find(({ group }) => group === c.req.param('id'))
    if (!row) return c.json(missing, 404)
    const { draft } = body.data
    const policy = draft ? policyFor(draft, viewer, row.radius, !!row.ends) : policyNow(row)
    const seen = await seenBy(c.env, policy, todayIn(c.req.header('X-Split-Zone')))
    return seen ? c.json(seen) : c.json({ error: 'Window too large' }, 413)
})

groupSharing.post('/groups/:id/leave', async c => {
    if (!z.strictObject({}).safeParse(c.var.input).success) return c.json(invalid, 400)
    return (await leaveGroup(c, c.req.param('id'), c.var.athleteId)) ? c.json({ ok: true }) : c.json(missing, 404)
})

/** Takes someone out of a group, and with that ends sharing both ways. Whoever is added again starts by sharing nothing. */
export async function leaveGroup(c: C, group: string, owner: string): Promise<boolean> {
    const db = c.env.DB
    // Someone can always leave. The database takes them out of the group's goals even if this fails.
    await leaveTargets(db, owner, { group }, undefined, c.req.header('X-Split-Zone')).catch(() => console.count('leaving goals failed'))
    const change = await db.prepare('DELETE FROM members WHERE group_id=? AND owner=?').bind(group, owner).run()
    return !!change.meta.changes
}
