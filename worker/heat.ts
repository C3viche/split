/**
 * Heatmaps: every street a member ran, rode or swam along in the last 12 months, merged into one network of pieces, each with
 * a coarse count. They are made here once a day, and not when somebody looks. What is stored holds no workout: no id, date,
 * time, direction or order, and a piece says "passed 2 or 3 times" and never "twice".
 */
import { shift } from '../src/metrics'
import type { Heat } from '../src/workouts/friends'
import { heatOf } from '../src/workouts/heatmap'

/** The day that heatmaps are made for: the same for everyone, whatever zone they look from. */
export const heatDay = (now = new Date()) => now.toISOString().slice(0, 10)
/** The last 12 months, for a member, as of `today`. */
export async function buildHeat(db: D1Database, athlete: string, today: string): Promise<Heat> {
    const { results } = await db
        .prepare(
            `SELECT l.line FROM route_lines l JOIN activities a ON a.id=l.activity AND a.object_key=l.object_key
        WHERE a.owner=? AND a.pending=0 AND l.line IS NOT NULL AND a.day>?`,
        )
        .bind(athlete, shift(today, -365))
        .all<{ line: string }>()
    return heatOf(results.map(({ line }) => line))
}

/**
 * The heatmap of a member as stored. One of an earlier day is made again, and so is a missing one, so that what a friend sees
 * changes once a day at most, and workouts older than 12 months leave it within a day.
 */
export async function storedHeat(db: D1Database, athlete: string, today: string): Promise<Heat> {
    const row = await db.prepare('SELECT built,body FROM heatmaps WHERE athlete=?').bind(athlete).first<{ built: string; body: string }>()
    if (row?.built === today) return JSON.parse(row.body) as Heat
    return makeHeat(db, athlete, today)
}

/** Makes the heatmap and stores it. A route that changes in the moments between the two is left out only by the next one, a day later. */
async function makeHeat(db: D1Database, athlete: string, today: string): Promise<Heat> {
    const heat = await buildHeat(db, athlete, today)
    await db
        .prepare(
            `INSERT INTO heatmaps(athlete,built,body) SELECT ?1,?2,?3 WHERE EXISTS(SELECT 1 FROM users WHERE athlete_id=?1)
        ON CONFLICT(athlete) DO UPDATE SET built=excluded.built,stale=0,body=excluded.body`,
        )
        .bind(athlete, today, JSON.stringify(heat))
        .run()
    return heat
}

/** The members who share a heatmap with some group that is not paused. */
const sharing = `SELECT DISTINCT owner FROM members WHERE maps_off=0 AND EXISTS(SELECT 1 FROM json_each(maps) WHERE value='heatmap')`

/**
 * What the scheduled run does: heatmaps that nobody shares any more go, and those of an earlier day are made again, a few at a time.
 * Returns how many were made.
 */
export async function refreshHeats(db: D1Database, today: string, limit = 2): Promise<number> {
    // One round trip, because a scheduled run on the free plan has few queries to spare.
    const [, found] = await db.batch<{ owner: string }>([
        db.prepare(`DELETE FROM heatmaps WHERE athlete NOT IN (${sharing})`),
        db
            .prepare(
                `SELECT owner FROM (${sharing}) WHERE owner NOT IN (SELECT athlete FROM heatmaps WHERE built=?) ORDER BY owner LIMIT ?`,
            )
            .bind(today, limit),
    ])
    const results = found?.results ?? []
    for (const { owner } of results) await makeHeat(db, owner, today)
    return results.length
}
