/**
 * Asks sources again for the starts and finishes that earlier versions cut off before saving. What is left to ask for is read
 * from the stored workouts, so this can stop and start at any time.
 */
import { z } from 'zod'
import { RoutePointSchema } from '../src/data'
import { leaseGuard, restoreRoute, type Fence, type StorageEnv } from './store'

export interface Run extends Fence {
    owner: string
    source: 'garmin' | 'coros'
}
const day = 86400000
const mostTries = 4
/** After a source limits or refuses requests, nothing more is asked of it for this long at least. */
const pauseMs = 6 * 3600000
/** A failure that says something about the account and not about one recording. */
const holds = ['limit', 'refused']
/** The source would only send the same recording again. */
const final = ['different', 'unreadable']

/**
 * The workouts whose recording an earlier version cut and which its own source may still have, those with a line first, then
 * the newest. A workout without a distance, or on a treadmill, has no route to ask for.
 */
export async function listRefills(db: D1Database, { owner, source }: Run, limit: number) {
    const now = Date.now()
    const { results } = await db
        .prepare(
            `SELECT x.upstream,max(a.day) day FROM activities a JOIN aliases x ON x.owner=a.owner AND x.activity=a.id AND x.source=?2
        LEFT JOIN route_lines l ON l.activity=a.id AND l.object_key=a.object_key
        LEFT JOIN refills r ON r.activity=a.id AND r.object_key=a.object_key
        WHERE a.owner=?1 AND a.radius>0 AND a.object_key IS NOT NULL AND a.summary->>'$.source'=?2
        AND a.summary->>'$.distanceM'>0 AND a.summary->>'$.treadmill' IS NOT 1
        AND (r.tries IS NULL OR (r.tries<?3 AND r.due<=?4))
        AND NOT EXISTS(SELECT 1 FROM refills h JOIN activities b ON b.id=h.activity
            WHERE b.owner=?1 AND b.summary->>'$.source'=?2 AND h.why IN (SELECT value FROM json_each(?5)) AND h.due>?4)
        GROUP BY x.upstream ORDER BY min(coalesce(r.tries,0)),max(l.line IS NOT NULL) DESC,max(a.start) DESC LIMIT ?6`,
        )
        .bind(owner, source, mostTries, now, JSON.stringify(holds), limit)
        .all<{ upstream: string; day: string }>()
    return results
}

const ofUpstream = `SELECT a.id FROM aliases x JOIN activities a ON a.owner=x.owner AND a.id=x.activity
    WHERE x.owner=?1 AND x.source=?2 AND x.upstream=?3`
const fenced = (db: D1Database, run: Run, ...statements: D1PreparedStatement[]) =>
    db.batch([leaseGuard(db, run.owner, run), ...statements, db.prepare('DELETE FROM guards')])

/** Counts a try before it is made, so that a recording which stops the Worker is not tried forever. */
export async function beginRefill(db: D1Database, run: Run, upstream: string) {
    const attempt = db
        .prepare(
            `INSERT INTO refills(activity,object_key,tries,due,why) SELECT id,object_key,1,?4,'interrupted' FROM activities
        WHERE id IN (${ofUpstream}) AND object_key IS NOT NULL AND radius>0
        ON CONFLICT(activity) DO UPDATE SET tries=CASE WHEN refills.object_key=excluded.object_key THEN refills.tries+1 ELSE 1 END,
        object_key=excluded.object_key,due=excluded.due,why=excluded.why`,
        )
        .bind(run.owner, run.source, upstream, Date.now() + day)
    await fenced(db, run, attempt)
}

/** Keeps why a try brought nothing. The next one waits longer each time, and one that a limit stopped does not count. */
export async function failRefill(db: D1Database, run: Run, upstream: string, why: string, waitMs = 0) {
    const limited = why === 'limit'
    const change = limited ? 'tries=tries-1,due=?5' : final.includes(why) ? `tries=${mostTries},due=?5` : `due=?5+${day}*tries*tries`
    const update = db
        .prepare(`UPDATE refills SET why=?4,${change} WHERE activity IN (${ofUpstream})`)
        .bind(run.owner, run.source, upstream, why, Date.now() + (limited ? Math.max(waitMs, pauseMs) : 0))
    await fenced(db, run, update)
}

const upstream = z.string().regex(/^[\w.:-]{1,150}$/)
export const routesSchema = z
    .array(z.strictObject({ session: z.int().min(0).max(99), route: z.array(RoutePointSchema.strict()).max(60000) }))
    .min(1)
    .max(20)

/** Stores the whole routes of one recording, one for each of its sessions. */
export async function endRefill(env: Required<StorageEnv>, run: Run, upstream: string, routes: z.infer<typeof routesSchema>) {
    for (const { session, route } of routes) {
        const outcome = await restoreRoute(env, run.owner, run, { source: run.source, upstream, session }, route)
        if (final.includes(outcome)) await failRefill(env.DB, run, upstream, outcome)
    }
    // Nothing is left to remember of those that are whole now.
    const settled = env.DB.prepare(
        `DELETE FROM refills WHERE activity IN (${ofUpstream}) AND activity IN (SELECT id FROM activities WHERE radius=0)`,
    ).bind(run.owner, run.source, upstream)
    await fenced(env.DB, run, settled)
}

/** What the Garmin importer sends: only its lease to get the list, and then how each one went and which it tries next. */
const request = z.strictObject({
    lease: z.uuid(),
    done: z
        .union([
            z.strictObject({ upstream, routes: routesSchema }),
            z.strictObject({
                upstream,
                why: z
                    .string()
                    .max(20)
                    .regex(/^[a-z]+$/),
                retryMs: z.int().nonnegative().max(604800000).optional(),
            }),
        ])
        .optional(),
    next: upstream.optional(),
})
/**
 * Recordings that one Garmin run asks for again. Made in the same Worker run as the import, which has 30 s of CPU: putting a
 * route back took 0.2 s for an hour of running and 0.5 s for ten (laptop, with storage), and reading the file about as much
 * again, so 25 stay under 15 s even if all are ultras. Garmin's history import has always read 20 each run, so this asks for
 * a quarter more, one after the other, and stops at the first 429. Two runs an hour make 50 an hour.
 */
export const refillsPerRun = 25

/** Undefined for a request that does not fit. */
export async function answerRefill(env: Required<StorageEnv>, run: Run, body: unknown) {
    const asked = request.safeParse(body).data
    if (!asked) return undefined
    const { done, next } = asked
    if (done && 'routes' in done) await endRefill(env, run, done.upstream, done.routes)
    else if (done) await failRefill(env.DB, run, done.upstream, done.why, done.retryMs)
    if (next !== undefined) await beginRefill(env.DB, run, next)
    if (done) return { ok: true }
    const list = await listRefills(env.DB, run, refillsPerRun)
    if (list[0]) await beginRefill(env.DB, run, list[0].upstream)
    return { upstreams: list.map(item => item.upstream) }
}
