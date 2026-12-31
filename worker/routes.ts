/** Routes that the viewer drew. No one else can read or change them, and no read of a plan, group or preview joins them. */
import { Hono } from 'hono'
import { z } from 'zod'
import { decodeLine, encodeLine, lengthOf, simplify } from '../src/routes/geo'
import { RouteChangeSchema, RouteInputSchema, savedLimit, UsesInputSchema } from '../src/routes/saved'
import type { ContextEnv } from './app'

const missing = { error: 'Not found' },
    invalid = { error: 'Invalid request' }
const thumbPoints = 48

export const routeReads = new Hono<ContextEnv>()

interface Stored {
    id: string
    name: string
    distance_m: number
    points: string
    line: string
    changed: number
}

/** The viewer's own, the newest change first. */
routeReads.get('/routes', async c => {
    const { results } = await c.env.DB.prepare('SELECT id,name,distance_m,line,changed FROM routes WHERE owner=? ORDER BY changed DESC,id')
        .bind(c.var.athleteId)
        .all<Omit<Stored, 'points'>>()
    return c.json(
        results.map(({ distance_m: distanceM, line, ...row }) => {
            const found = decodeLine(line) ?? []
            const every = Math.max(1, Math.floor(found.length / thumbPoints))
            return { ...row, distanceM, thumb: encodeLine(found.filter((_, i) => i % every === 0 || i === found.length - 1)) }
        }),
    )
})

/** Which route each planned session of the viewer uses, in a stretch of days. */
routeReads.get('/routes/uses', async c => {
    const range = z.object({ from: z.iso.date(), to: z.iso.date() }).safeParse(c.req.query())
    if (!range.success) return c.json(invalid, 400)
    const { results } = await c.env.DB.prepare(
        'SELECT day,slot,route FROM route_uses WHERE owner=? AND day BETWEEN ? AND ? ORDER BY day,slot',
    )
        .bind(c.var.athleteId, range.data.from, range.data.to)
        .all()
    return c.json(results)
})

routeReads.get('/routes/:id', async c => {
    const row = await c.env.DB.prepare('SELECT id,name,distance_m,points,line,changed FROM routes WHERE id=? AND owner=?')
        .bind(c.req.param('id'), c.var.athleteId)
        .first<Stored>()
    if (!row) return c.json(missing, 404)
    const { distance_m: distanceM, points, ...rest } = row
    return c.json({ ...rest, distanceM, points: JSON.parse(points) as unknown })
})

export const routeWrites = new Hono<ContextEnv>()

/** The line as the Worker keeps it, with the distance worked out here. */
function measured(line: string) {
    const found = decodeLine(line) ?? []
    // Kept as the page drew it, within about a meter, so that distances agree.
    return { line: encodeLine(simplify(found, 0.5)), distanceM: Math.round(lengthOf(found) * 10) / 10 }
}

routeWrites.post('/routes', async c => {
    const body = RouteInputSchema.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const { name, points } = body.data,
        { line, distanceM } = measured(body.data.line),
        id = crypto.randomUUID(),
        changed = Date.now()
    // Counted and written in one statement, so two requests cannot both take the last place.
    const added = await c.env.DB.prepare(
        `INSERT INTO routes(id,owner,name,distance_m,points,line,changed) SELECT ?1,?2,?3,?4,?5,?6,?7
        WHERE (SELECT count(*) FROM routes WHERE owner=?2)<${savedLimit}`,
    )
        .bind(id, c.var.athleteId, name, distanceM, JSON.stringify(points), line, changed)
        .run()
    return added.meta.changes ? c.json({ id, changed, distanceM }, 201) : c.json({ error: 'Too many routes' }, 400)
})

routeWrites.post('/routes/uses', async c => {
    const body = UsesInputSchema.safeParse(c.var.input)
    if (!body.success || new Set(body.data.uses.map(use => use.slot)).size !== body.data.uses.length) return c.json(invalid, 400)
    const { day, uses } = body.data,
        db = c.env.DB,
        owner = c.var.athleteId
    const chosen = uses.flatMap(({ slot, route }) => (route ? [{ slot, route }] : []))
    // Only the viewer's own routes can be used. A route that is not theirs says no more than one that is not there.
    const own = await db
        .prepare('SELECT id FROM routes WHERE owner=? AND id IN (SELECT value FROM json_each(?))')
        .bind(owner, JSON.stringify(chosen.map(use => use.route)))
        .all<{ id: string }>()
    const have = new Set(own.results.map(row => row.id))
    if (chosen.some(use => !have.has(use.route))) return c.json(missing, 404)
    await db.batch([
        db.prepare('DELETE FROM route_uses WHERE owner=? AND day=?').bind(owner, day),
        ...chosen.map(({ slot, route }) =>
            db.prepare('INSERT INTO route_uses(owner,day,slot,route) VALUES(?,?,?,?)').bind(owner, day, slot, route),
        ),
    ])
    return c.json({ ok: true })
})

routeWrites.post('/routes/:id', async c => {
    const body = RouteChangeSchema.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const { name, points, was } = body.data,
        { line, distanceM } = measured(body.data.line),
        db = c.env.DB,
        owner = c.var.athleteId,
        id = c.req.param('id')
    const changed = await db
        .prepare(
            'UPDATE routes SET name=?3,distance_m=?4,points=?5,line=?6,changed=max(?7,changed+1) WHERE id=?1 AND owner=?2 AND changed=?8 RETURNING changed',
        )
        .bind(id, owner, name, distanceM, JSON.stringify(points), line, Date.now(), was)
        .first<number>('changed')
    if (changed !== null) return c.json({ ok: true, changed, distanceM })
    return (await db.prepare('SELECT 1 FROM routes WHERE id=? AND owner=?').bind(id, owner).first())
        ? c.json({ error: 'Route changed' }, 409)
        : c.json(missing, 404)
})

routeWrites.post('/routes/:id/delete', async c => {
    if (!z.strictObject({}).safeParse(c.var.input).success) return c.json(invalid, 400)
    const change = await c.env.DB.prepare('DELETE FROM routes WHERE id=? AND owner=?').bind(c.req.param('id'), c.var.athleteId).run()
    return change.meta.changes ? c.json({ ok: true }) : c.json(missing, 404)
})
