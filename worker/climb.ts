/**
 * The climb of a workout. A member may type the right one when the watch recorded an impossible height, and say that a
 * recorded one is right. Both are kept in `activity_climbs`, apart from the summary that an import rewrites.
 */
import { Hono } from 'hono'
import { ClimbInputSchema } from '../src/climb'
import type { ContextEnv } from './app'

/** Joins what the member said about a workout, as `c`, to `activities` as `a`. */
export const climbJoin = 'LEFT JOIN activity_climbs c ON c.activity=a.id'
/** The climb that counts: the typed one if there is one, else the recorded one. */
export const climbOf = "coalesce(c.typed_m,a.summary->>'$.elevationGainM')"
/** The columns that `withClimb` needs. */
export const climbColumns = 'c.typed_m typedM,c.checked_m checkedM'

export interface Said {
    typedM: number | null
    checkedM: number | null
}

/**
 * A stored summary as it counts: with the typed climb, and without the loss, which came from the same heights. The recorded
 * climb is added for the owner to see, and `climbChecked` when the recorded one is the one confirmed. This is `climbOf` for a whole summary.
 */
export function withClimb(summary: string, { typedM, checkedM }: Said): unknown {
    const stored = JSON.parse(summary) as { elevationGainM?: number; elevationLossM?: number }
    const recorded = stored.elevationGainM
    if (typedM !== null) {
        const adjusted = {
            ...stored,
            elevationGainM: typedM,
            climbAdjusted: true,
            ...(recorded === undefined ? {} : { climbRecordedM: recorded }),
        }
        delete adjusted.elevationLossM
        return adjusted
    }
    return checkedM !== null && checkedM === recorded ? { ...stored, climbChecked: true } : stored
}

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
    return c.json({ ok: true })
})
