/** The changes a member makes to the climb of their own workouts. */
import { Hono } from 'hono'
import { ClimbInputSchema } from '../src/climb'
import type { ContextEnv } from './app'
import { recordTargets } from './targets'

const missing = { error: 'Not found' },
    invalid = { error: 'Invalid request' }
export const climbWrites = new Hono<ContextEnv>()

/** One's own workout that is not waiting for review. Anyone else's is as good as not there. */
const own = 'FROM activities WHERE owner=?1 AND id=?2 AND pending=0'

climbWrites.post('/activities/:id/climb', async c => {
    const body = ClimbInputSchema.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const db = c.env.DB,
        owner = c.var.athleteId,
        id = c.req.param('id'),
        input = body.data
    const [found, ...changes] = await db.batch([
        db.prepare('SELECT 1 ' + own).bind(owner, id),
        ...('confirm' in input
            ? [
                  db
                      .prepare(
                          `INSERT INTO activity_climbs(activity,checked_m) SELECT id,summary->>'$.elevationGainM' ${own}
                          AND summary->>'$.elevationGainM' IS NOT NULL
                          ON CONFLICT(activity) DO UPDATE SET checked_m=excluded.checked_m`,
                      )
                      .bind(owner, id),
              ]
            : input.climbM === null
              ? [
                    db.prepare(`UPDATE activity_climbs SET typed_m=NULL WHERE activity IN (SELECT id ${own})`).bind(owner, id),
                    db
                        .prepare(
                            `DELETE FROM activity_climbs WHERE typed_m IS NULL AND checked_m IS NULL AND activity IN (SELECT id ${own})`,
                        )
                        .bind(owner, id),
                ]
              : [
                    db
                        .prepare(
                            `INSERT INTO activity_climbs(activity,typed_m) SELECT id,?3 ${own}
                            ON CONFLICT(activity) DO UPDATE SET typed_m=excluded.typed_m`,
                        )
                        .bind(owner, id, input.climbM),
                ]),
    ])
    if (!found?.results.length) return c.json(missing, 404)
    // Confirming a workout without a recorded climb has nothing to confirm.
    if ('confirm' in input && !changes[0]?.meta.changes) return c.json(invalid, 400)
    // A goal for climbing may be met, or no longer met, by the number that counts now.
    await recordTargets(db, undefined, owner).catch(() => console.count('goals failed'))
    return c.json({ ok: true })
})
