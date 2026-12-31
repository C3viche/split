import { Hono } from 'hono'
import { RouteEndsSchema } from '../src/routeEnds'
import type { ContextEnv } from './app'

export const routeEndsWrites = new Hono<ContextEnv>()

/** Whether others see routes without their start and finish, and how much of them is hidden. Applies to stored routes at once. */
routeEndsWrites.post('/route-ends', async c => {
    const parsed = RouteEndsSchema.safeParse(c.var.input)
    if (!parsed.success) return c.json({ error: 'Invalid request' }, 400)
    const previous = c.req.header('X-Split-Revision')
    if (!previous) return c.json({ error: 'Missing revision' }, 400)
    const { hide, radiusM } = parsed.data,
        { athleteId: owner } = c.var,
        db = c.env.DB,
        revision = crypto.randomUUID()
    const mine = 'WHERE athlete_id=? AND revision=?'
    const [changed] = await db.batch([
        db.prepare(`UPDATE athlete_settings SET privacy_zone_radius_m=?,revision=? ${mine}`).bind(radiusM, revision, owner, previous),
        // After the distance, because a change of that alone hides the ends (migration 0023).
        db.prepare(`UPDATE athlete_settings SET hide_ends=? ${mine}`).bind(Number(hide), owner, revision),
        db.prepare(`INSERT INTO audit_log SELECT athlete_id,'settings',? FROM athlete_settings ${mine}`).bind(Date.now(), owner, revision),
    ])
    return changed?.meta.changes ? c.json({ ok: true }) : c.json({ error: 'Settings changed' }, 409)
})
