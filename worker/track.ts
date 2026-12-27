/** Track workouts that the viewer saved. No one else can read or change them. */
import { Hono } from 'hono'
import { z } from 'zod'
import { savedLimit, SavedWorkoutSchema, TrackWorkoutChangeSchema, TrackWorkoutInputSchema } from '../src/track/saved'
import type { ContextEnv } from './app'

const missing = { error: 'Not found' },
    invalid = { error: 'Invalid request' }

interface Stored {
    id: string
    name: string
    data: string
    changed: number
}
/** A stored row as it is sent, or nothing when this version cannot read it. */
function readSaved({ data, ...row }: Stored) {
    try {
        return SavedWorkoutSchema.safeParse({ ...row, plan: JSON.parse(data) as unknown }).data
    } catch {
        return undefined
    }
}

export const trackReads = new Hono<ContextEnv>()

/** All of the viewer's, the newest change first. It takes no athlete. One that cannot be read is left out, and stays stored. */
trackReads.get('/track/workouts', async c => {
    const { results } = await c.env.DB.prepare('SELECT id,name,data,changed FROM track_workouts WHERE owner=? ORDER BY changed DESC,id')
        .bind(c.var.athleteId)
        .all<Stored>()
    return c.json(results.flatMap(row => readSaved(row) ?? []))
})

/** JSON changes, mounted behind the same Origin, viewer and content type checks as account changes. */
export const trackWrites = new Hono<ContextEnv>()

trackWrites.post('/track/workouts', async c => {
    const body = TrackWorkoutInputSchema.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const { name, plan } = body.data,
        id = crypto.randomUUID(),
        changed = Date.now()
    // Counted and written in one statement, so two requests cannot both take the last place.
    const added = await c.env.DB.prepare(
        `INSERT INTO track_workouts(id,owner,name,data,changed) SELECT ?1,?2,?3,?4,?5
        WHERE (SELECT count(*) FROM track_workouts WHERE owner=?2)<${savedLimit}`,
    )
        .bind(id, c.var.athleteId, name, JSON.stringify(plan), changed)
        .run()
    return added.meta.changes ? c.json({ id, changed }, 201) : c.json({ error: 'Too many workouts' }, 400)
})

trackWrites.post('/track/workouts/:id', async c => {
    const body = TrackWorkoutChangeSchema.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const { name, plan, was } = body.data,
        db = c.env.DB,
        owner = c.var.athleteId,
        id = c.req.param('id')
    // Later than before even within a millisecond or when the clock went back, so that a stale page is always noticed.
    const changed = await db
        .prepare(
            'UPDATE track_workouts SET name=?3,data=?4,changed=max(?5,changed+1) WHERE id=?1 AND owner=?2 AND changed=?6 RETURNING changed',
        )
        .bind(id, owner, name, JSON.stringify(plan), Date.now(), was)
        .first<number>('changed')
    if (changed !== null) return c.json({ ok: true, changed })
    return (await db.prepare('SELECT 1 FROM track_workouts WHERE id=? AND owner=?').bind(id, owner).first())
        ? c.json({ error: 'Workout changed' }, 409)
        : c.json(missing, 404)
})

trackWrites.post('/track/workouts/:id/delete', async c => {
    if (!z.strictObject({}).safeParse(c.var.input).success) return c.json(invalid, 400)
    const change = await c.env.DB.prepare('DELETE FROM track_workouts WHERE id=? AND owner=?')
        .bind(c.req.param('id'), c.var.athleteId)
        .run()
    return change.meta.changes ? c.json({ ok: true }) : c.json(missing, 404)
})
