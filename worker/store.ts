import { z } from 'zod'
import { gzipSync, gunzipSync, strToU8, strFromU8 } from 'fflate'
import {
    needsDistance,
    NormalizedActivitySchema,
    SourceSchema,
    RoutePointSchema,
    StreamSampleSchema,
    type NormalizedActivity,
    type RoutePoint,
    type Sport,
    type StreamSample,
} from '../src/data'
import { routeCells } from '../src/analysis/route'
import { analyzeWorkout } from '../src/analysis/workout'
import { localDay } from '../src/metrics'
import { lineVersion, packLine, unpackLine } from '../src/workouts/line'
import type { Place } from '../src/workouts/rows'
import { defined, present } from './present'
import { StoredRoute } from './stored-route'

export interface StorageEnv {
    DB: D1Database
    STREAMS?: ObjectBucket
}
export interface Fence {
    id: string
    lease: string
}
export interface Result {
    status: 'created' | 'updated' | 'duplicate' | 'review' | 'rejected'
    id?: string
    reason?: string
}
// A workout of a measured sport needs a distance. No more than a week, 60 000 route points or samples, and 500 laps.
export const itemSchema = z
    .strictObject({
        ...z.object(NormalizedActivitySchema.shape).omit({ id: true, source: true, athleteId: true }).shape,
        upstream: z
            .string()
            .trim()
            .regex(/^[\w.:-]{1,150}$/),
        session: z.int().min(0).max(99).default(0),
    })
    .refine(
        x =>
            (x.distanceM != null || !needsDistance(x.sport)) &&
            x.durationSec <= 604800 &&
            (x.route?.length ?? 0) <= 60000 &&
            (x.streams?.length ?? 0) <= 60000 &&
            (x.laps?.length ?? 0) <= 500,
    )
export type Item = z.infer<typeof itemSchema>
const detail = z.object({ segments: z.array(z.array(RoutePointSchema)), streams: z.array(StreamSampleSchema) })
export interface Recording {
    route: StoredRoute
    streams: StreamSample[]
}
export function parseObject(bytes: ArrayBuffer): Recording {
    const { segments, streams } = detail.parse(JSON.parse(strFromU8(gunzipSync(new Uint8Array(bytes)))))
    return { route: new StoredRoute(segments), streams }
}
/** As every version has stored it, so that the one before this can read it too. */
const pack = ({ route, streams }: Recording) => gzipSync(strToU8(JSON.stringify({ segments: route.forServer(), streams })))
export async function readObject(bucket: ObjectBucket, key: string) {
    const file = await bucket.get(key)
    if (!file) throw Error('Missing detail')
    return parseObject(await file.arrayBuffer())
}
/** Writes nothing unless the recording it describes is still the stored one. */
export function analysisUpsert(
    db: D1Database,
    id: string,
    key: string,
    sport: Sport,
    treadmill: boolean | undefined,
    { route, streams }: Recording,
) {
    const result = analyzeWorkout({ sport, treadmill, streams })
    const cells = routeCells(route.forServer())
    return db
        .prepare(
            `INSERT INTO analysis SELECT ?1,?2,?3,?4 WHERE EXISTS(SELECT 1 FROM activities WHERE id=?1 AND object_key=?5)
        ON CONFLICT(activity) DO UPDATE SET version=excluded.version,data=excluded.data,route=excluded.route`,
        )
        .bind(id, result.version, JSON.stringify(result), cells ? JSON.stringify(cells) : null, key)
}
/** A point at least this often along a route, so that cutting the ends of it by distance is exact and not by where the line bends. */
const stepM = 20

/**
 * The route of a stored line: whole, as it is kept for drawing, with points put in along the straight parts. It still has to be
 * cut by `shareRoute` for anyone else.
 */
export function routeOfLine(line: string) {
    const parts = unpackLine(line).map(part =>
        part.flatMap((point, i) => {
            const before = part[i - 1]
            if (!before) return [point]
            const meters = 111_320 * Math.hypot(point.lat - before.lat, (point.lng - before.lng) * Math.cos((point.lat * Math.PI) / 180))
            const steps = Math.max(1, Math.ceil(meters / stepM))
            return Array.from({ length: steps }, (_, k) => ({
                lat: before.lat + ((point.lat - before.lat) * (k + 1)) / steps,
                lng: before.lng + ((point.lng - before.lng) * (k + 1)) / steps,
            }))
        }),
    )
    return new StoredRoute(parts)
}
/** Leaves a result as it is, and counts it as current. For a recording that can no longer be read. */
export function keepAnalysis(db: D1Database, id: string, key: string, version: number) {
    return db
        .prepare(
            `UPDATE analysis SET version=?3 WHERE activity=?1
        AND EXISTS(SELECT 1 FROM activities WHERE id=?1 AND object_key=?2)`,
        )
        .bind(id, key, version)
}
/**
 * Keeps the route of a recording for drawing, or that it has none. Writes nothing unless the recording is still the stored
 * one. Its town is looked up later, because a new route may have begun somewhere else.
 */
export function lineUpsert(db: D1Database, id: string, key: string, route: StoredRoute) {
    return db
        .prepare(
            `INSERT INTO route_lines(activity,object_key,version,line) SELECT ?1,?2,?3,?4
        WHERE EXISTS(SELECT 1 FROM activities WHERE id=?1 AND object_key=?2)
        ON CONFLICT(activity) DO UPDATE SET object_key=excluded.object_key,version=excluded.version,line=excluded.line,
        map=NULL,place=NULL,lat=NULL,lng=NULL`,
        )
        .bind(id, key, lineVersion, packLine(route.forServer()))
}
/** Keeps the towns that a map file gave for lines, or that it had none, and leaves lines that were made again meanwhile. */
export function placesUpdate(db: D1Database, map: string, found: { id: string; key: string; place: Place | null }[]) {
    return db
        .prepare(
            `UPDATE route_lines SET map=?1,place=value->>'$.place.name',lat=value->>'$.place.lat',lng=value->>'$.place.lng'
        FROM json_each(?2) WHERE activity=value->>'$.id' AND object_key=value->>'$.key'`,
        )
        .bind(map, JSON.stringify(found))
}
/**
 * Stores a corrected copy of a workout's recording. Nothing is written if the workout has
 * changed since it was read. The owner's version rises, so a save that read the old row
 * starts again instead of leaving the new object with nothing pointing at it.
 */
export async function replaceRecording(
    { DB, STREAMS }: Required<StorageEnv>,
    old: { id: string; key: string; sport: Sport },
    summary: { treadmill?: boolean },
    recording: Recording,
    also: D1PreparedStatement[] = [],
) {
    const next = crypto.randomUUID()
    // Queue the new object first, so an interrupted run cannot leave it behind.
    await DB.prepare('INSERT INTO cleanup VALUES(?,?)')
        .bind(next, Date.now() + 3600000)
        .run()
    await STREAMS.put(next, pack(recording))
    await DB.batch([
        guard(DB, 'EXISTS(SELECT 1 FROM activities WHERE id=? AND object_key=?)', old.id, old.key),
        DB.prepare('UPDATE activities SET summary=?,object_key=? WHERE id=?').bind(JSON.stringify(summary), next, old.id),
        ...also,
        DB.prepare('DELETE FROM cleanup WHERE key=?').bind(next),
        discard(DB, old.key),
        analysisUpsert(DB, old.id, next, old.sport, summary.treadmill, recording),
        lineUpsert(DB, old.id, next, recording.route),
        DB.prepare('UPDATE users SET version=version+1 WHERE athlete_id=(SELECT owner FROM activities WHERE id=?)').bind(old.id),
        DB.prepare('DELETE FROM guards'),
    ])
}
/** Whether a route goes through every position of another one, in the same order. To about ten centimetres. */
function contains(whole: RoutePoint[], part: RoutePoint[]) {
    let next = 0
    for (const { lat, lng, t } of whole) {
        const wanted = part[next]
        if (!wanted) break
        const same = Math.abs(wanted.lat - lat) < 1e-6 && Math.abs(wanted.lng - lng) < 1e-6
        if (same && (wanted.t === undefined || t !== undefined)) next++
    }
    return next === part.length
}
/** `different` and `unreadable` will not change by asking the source again. */
export type Restored = 'restored' | 'none' | 'different' | 'unreadable' | 'gone'
/**
 * Puts the whole route in place of one that an earlier version cut the ends off. The route has to come from the recording that
 * the stored one was made from, and to hold all that is stored of it. Nothing else of the workout changes, and a recording that
 * cannot be read stays as it is. `none` means that there was no route to cut.
 */
export async function restoreRoute(
    env: Required<StorageEnv>,
    owner: string,
    fence: Fence,
    from: { source: string; upstream: string; session: number },
    points: RoutePoint[],
): Promise<Restored> {
    const { DB, STREAMS } = env
    const old = await DB.prepare(
        `SELECT a.id,a.object_key key,a.sport,a.summary FROM aliases x JOIN activities a ON a.owner=x.owner AND a.id=x.activity
        WHERE x.owner=?1 AND x.source=?2 AND x.upstream=?3 AND x.session=?4 AND a.object_key IS NOT NULL AND a.radius>0
        AND a.summary->>'$.source'=?2`,
    )
        .bind(owner, from.source, from.upstream, from.session)
        .first<{ id: string; key: string; sport: Sport; summary: string }>()
    if (!old) return 'gone'
    // Storage that cannot be reached throws, so this is tried again.
    const bytes = await (await STREAMS.get(old.key))?.arrayBuffer()
    let recording: Recording | undefined
    try {
        recording = bytes && parseObject(bytes)
    } catch {
        recording = undefined
    }
    if (!recording) return 'unreadable'
    const route = StoredRoute.whole(points)
    if (!contains(points, recording.route.forServer().flat())) return 'different'
    const mark = DB.prepare('UPDATE activities SET radius=0 WHERE id=?').bind(old.id)
    if (route.empty) {
        const unchanged = guard(DB, 'EXISTS(SELECT 1 FROM activities WHERE id=? AND object_key=?)', old.id, old.key)
        await DB.batch([unchanged, leaseGuard(DB, owner, fence), mark, DB.prepare('DELETE FROM guards')])
        return 'none'
    }
    const summary = JSON.parse(old.summary) as { treadmill?: boolean }
    await replaceRecording(env, old, summary, { route, streams: recording.streams }, [leaseGuard(DB, owner, fence), mark])
    return 'restored'
}
/** Hex SHA-256 of the bytes. */
export async function fingerprint(bytes: Uint8Array<ArrayBuffer>) {
    const hash = await crypto.subtle.digest('SHA-256', bytes)
    return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('')
}
type Match = {
    id: string
    sport: Sport
    /** Meters cut from the start and finish when it was saved. 0 for a whole one, as every new one is. */
    radius: number | null
    quality: number
    pending: number
    object_key: string | null
    summary: string
    fingerprint?: string
}
/**
 * Workouts of the owner that may be the same one as a new item: starting within two minutes, lasting within 3 percent,
 * not yet linked to this source, and of the same sport or an unknown one. At most 20.
 */
export function candidates(db: D1Database, owner: string, source: string, start: number, duration: number, sport: string) {
    // One provider may name a sport that another left unknown, as Split itself did before it knew the name.
    return db
        .prepare(
            `SELECT a.* FROM activities a WHERE owner=?1 AND pending=0
        AND start BETWEEN ?2 AND ?3 AND (sport=?4 OR 'unknown' IN (sport,?4)) AND abs(duration-?5)<=0.03*max(duration,?5)
        AND NOT EXISTS (SELECT 1 FROM aliases x WHERE x.activity=a.id AND source=?6)
        ORDER BY start LIMIT 20`,
        )
        .bind(owner, start - 120000, start + 120000, sport, duration, source)
}
/**
 * A statement for a batch that fails, and so rolls the whole batch back, unless the condition holds: the guards table only accepts 1.
 * Every batch that uses it ends by emptying that table.
 */
export function guard(db: D1Database, condition: string, ...values: unknown[]) {
    return db.prepare('INSERT INTO guards SELECT CASE WHEN (' + condition + ') THEN 1 ELSE 0 END').bind(...values)
}
export function leaseGuard(db: D1Database, owner: string, fence: Fence) {
    return guard(
        db,
        'EXISTS(SELECT 1 FROM connections WHERE owner=? AND id=? AND lease=? AND expires>unixepoch()*1000)',
        owner,
        fence.id,
        fence.lease,
    )
}
export function discard(db: D1Database, key: string) {
    return db.prepare('INSERT OR REPLACE INTO cleanup VALUES(?,?)').bind(key, Date.now())
}
/** Deletes up to 100 stored objects that are due. A row leaves the list only after its object is gone. */
export async function sweep({ DB, STREAMS }: StorageEnv) {
    if (!STREAMS) return
    const { results } = await DB.prepare('SELECT key FROM cleanup WHERE due<=? LIMIT 100').bind(Date.now()).all<{ key: string }>()
    for (const { key } of results) {
        await STREAMS.delete(key)
        await DB.prepare('DELETE FROM cleanup WHERE key=?').bind(key).run()
    }
}
/**
 * Whether a recording gives the stored one the point times or the ends of the route it lacks, and loses nothing: about as many
 * samples and positions, and every kind of reading. A missing or damaged one is never replaced for this.
 */
async function completes(bucket: ObjectBucket, stored: { key: string; radius: number | null }, next: Recording) {
    const points = next.route.forServer().flat()
    if (!points.length) return false
    // Storage that cannot be reached throws, so the import is tried again.
    const bytes = await (await bucket.get(stored.key))?.arrayBuffer()
    if (!bytes) return false
    let old: Recording
    try {
        old = parseObject(bytes)
    } catch {
        return false
    }
    const before = old.route.forServer().flat()
    const timed = (route: RoutePoint[]) => route.every(p => p.t !== undefined)
    const kinds = ({ streams }: Recording) =>
        new Set(streams.flatMap(sample => Object.entries(sample).flatMap(([kind, value]) => (defined(value) ? [kind] : []))))
    const has = kinds(next)
    const most = (now: unknown[], then: unknown[]) => now.length >= 0.95 * then.length
    return (
        ((!timed(before) && timed(points)) || (stored.radius !== 0 && points.length > before.length)) &&
        (timed(points) || !before.length || !timed(before)) &&
        most(next.streams, old.streams) &&
        [...kinds(old)].every(kind => has.has(kind)) &&
        most(points, before)
    )
}
async function write(env: StorageEnv, owner: string, source: string, items: Item[], fence?: Fence): Promise<Result[]> {
    const { DB: db, STREAMS } = env
    const version = await db.prepare('SELECT version FROM users WHERE athlete_id=?').bind(owner).first<number>('version')
    if (version === null) throw Error('Unavailable')
    const [head] = items
    if (!head) return []
    const sql = (q: string, ...args: unknown[]) => db.prepare(q).bind(...args)
    const ops = [guard(db, 'EXISTS(SELECT 1 FROM users WHERE athlete_id=? AND version=?)', owner, version)]
    if (fence) ops.push(leaseGuard(db, owner, fence))
    const results: Result[] = []
    const seen = new Set<string>()
    const upstream = head.upstream
    const linked = (session: number) =>
        sql(
            `SELECT a.*,x.fingerprint FROM aliases x JOIN activities a ON a.id=x.activity
        WHERE x.owner=? AND source=? AND upstream=? AND session=?`,
            owner,
            source,
            upstream,
            session,
        ).first<Match>()
    // Move all matched provisional identities together. Summary replays from
    // either provider will find session 1 instead of recreating the parent.
    let parents: { source: string; upstream: string }[] = []
    if (head.session > 0) {
        const parent = await linked(0)
        if (parent) {
            const aliases = await sql('SELECT source,upstream,session FROM aliases WHERE owner=? AND activity=?', owner, parent.id).all<{
                source: string
                upstream: string
                session: number
            }>()
            if (aliases.results.some(x => x.session > 0)) {
                // A timed session from another recording is not a provisional parent.
                ops.push(sql('DELETE FROM aliases WHERE owner=? AND source=? AND upstream=? AND session=0', owner, source, upstream))
            } else {
                parents = aliases.results.filter(x => x.source !== source || x.upstream !== upstream)
                if (parent.object_key) ops.push(discard(db, parent.object_key))
                ops.push(sql('DELETE FROM activities WHERE owner=? AND id=?', owner, parent.id))
            }
        }
    } else if (await linked(1)) return [{ status: 'duplicate' }]
    for (const item of items) {
        const { session, streams = [], route: points = [], laps = [], ...fields } = item
        const start = Date.parse(item.startTimeUtc)
        const hash = await fingerprint(new TextEncoder().encode(JSON.stringify(item)))
        const existing = await linked(session)
        const route = StoredRoute.whole(points)
        // The same file again, of which an earlier version cut the ends off.
        const mends = existing?.fingerprint === hash && existing.radius !== 0 && !route.empty
        if (existing?.fingerprint === hash && !mends) {
            results.push({ id: existing.id, status: existing.pending ? 'review' : 'duplicate' })
            continue
        }
        const matches = existing
            ? []
            : (await candidates(db, owner, source, start, item.durationSec, item.sport).all<Match>()).results.filter(x => !seen.has(x.id))
        const old = existing ?? (matches.length === 1 ? matches[0] : null)
        const id = old?.id ?? crypto.randomUUID()
        seen.add(id)
        const pending = old?.pending ?? Number(matches.length > 1)
        const measured = Object.fromEntries(Object.entries(fields).filter(([, v]) => present(v)))
        // Ranks the versions of one workout: a recording counts most, then laps, then a route, then one for each measured field.
        const quality = (streams.length ? 100 : 0) + (laps.length ? 50 : 0) + (route.empty ? 0 : 20) + Object.keys(measured).length
        const previous = old ? NormalizedActivitySchema.parse(JSON.parse(old.summary)) : undefined
        const replace =
            !old ||
            quality > old.quality ||
            (quality === old.quality && (!!existing || (old.sport === 'unknown' && item.sport !== 'unknown'))) ||
            (!!STREAMS && !!old.object_key && (await completes(STREAMS, { key: old.object_key, radius: old.radius }, { route, streams })))
        if (replace) {
            const activity = NormalizedActivitySchema.parse({ ...previous, ...measured, id, athleteId: owner, source })
            let key = null
            if (streams.length || !route.empty) {
                if (!STREAMS) throw Error('Storage unavailable')
                key = crypto.randomUUID()
                await sql('INSERT INTO cleanup VALUES(?,?)', key, Date.now() + 3600000).run()
                await STREAMS.put(key, pack({ route, streams }))
                ops.push(sql('DELETE FROM cleanup WHERE key=?', key))
            }
            if (old?.object_key) ops.push(discard(db, old.object_key))
            ops.push(
                sql(
                    `INSERT INTO activities VALUES(?,?,?,?,?,?,?,?,?,?,?)
                ON CONFLICT(id) DO UPDATE SET day=excluded.day,start=excluded.start,sport=excluded.sport,
                duration=excluded.duration,summary=excluded.summary,object_key=excluded.object_key,
                radius=excluded.radius,quality=excluded.quality`,
                    id,
                    owner,
                    localDay(activity),
                    start,
                    item.sport,
                    item.durationSec,
                    JSON.stringify(activity),
                    key,
                    0,
                    Math.max(quality, old?.quality ?? 0),
                    pending,
                ),
            )
            ops.push(
                ...(key
                    ? [analysisUpsert(db, id, key, activity.sport, activity.treadmill, { route, streams }), lineUpsert(db, id, key, route)]
                    : [sql('DELETE FROM analysis WHERE activity=?', id), sql('DELETE FROM route_lines WHERE activity=?', id)]),
            )
            if (laps.length)
                ops.push(
                    sql('DELETE FROM laps WHERE activity=?', id),
                    sql('INSERT INTO laps SELECT ?,key,value FROM json_each(?)', id, JSON.stringify(laps)),
                )
        }
        ops.push(
            sql(
                `INSERT INTO aliases VALUES(?,?,?,?,?,?) ON CONFLICT(owner,source,upstream,session)
            DO UPDATE SET fingerprint=excluded.fingerprint`,
                owner,
                source,
                upstream,
                session,
                id,
                hash,
            ),
        )
        for (const alias of parents) {
            ops.push(sql('INSERT INTO aliases VALUES(?,?,?,?,?,?)', owner, alias.source, alias.upstream, session, id, ''))
        }
        results.push({ id, status: pending ? 'review' : !old ? 'created' : replace ? 'updated' : 'duplicate' })
    }
    ops.push(sql('UPDATE users SET version=version+1 WHERE athlete_id=?', owner), db.prepare('DELETE FROM guards'))
    await db.batch(ops)
    return results
}

/**
 * Stores workouts from one source and answers for each item, in order. Items with the same upstream id are one atomic group
 * (a workout with numbered sessions). A write that a concurrent change trips up is tried three times.
 */
export async function save(env: StorageEnv, owner: string, source: string, items: unknown[], fence?: Fence): Promise<Result[]> {
    const groups = new Map<string, number[]>()
    const parsed = items.map(item => itemSchema.safeParse(item).data)
    const results: Result[] = items.map(() => ({ status: 'rejected', reason: 'Invalid workout' }))
    if (!SourceSchema.safeParse(source).success || source === 'mock') return results
    const identity = z.object({ upstream: z.string().trim(), session: z.unknown().optional() })
    parsed.forEach((x, i) => {
        // Include malformed numbered siblings in the atomic group. Unrelated
        // invalid standalone items still receive independent rejection results.
        const raw = identity.safeParse(items[i]).data
        if (!x && (!raw || raw.session == null || raw.session === 0)) return
        const key = x ? x.upstream : raw?.upstream
        if (key === undefined) return
        groups.set(key, [...(groups.get(key) ?? []), i])
    })
    for (const indexes of groups.values()) {
        const values = indexes.flatMap(i => parsed[i] ?? [])
        if (indexes.length > 20 || values.length !== indexes.length) continue
        if (values.some((x, i) => x.session !== (values.length === 1 ? 0 : i + 1))) continue
        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                const outcome = await write(env, owner, source, values, fence)
                indexes.forEach((index, i) => {
                    const result = outcome[i]
                    if (result) results[index] = result
                })
                break
            } catch (error) {
                if (attempt === 2 || !String(error).includes('CHECK constraint')) throw error
            }
        }
    }
    return results
}

/**
 * Settles a workout that waits for review. With a target it is merged into that match, keeping the one with more detail.
 * Without one it stays as its own workout. False when there is nothing to settle.
 */
export async function resolveMatch(db: D1Database, owner: string, id: string, target: string | null) {
    const row = await db.prepare('SELECT * FROM activities WHERE id=? AND owner=? AND pending=1').bind(id, owner).first<Match>()
    if (!row) return false
    const ops = [guard(db, 'EXISTS(SELECT 1 FROM activities WHERE id=? AND owner=? AND pending=1)', id, owner)]
    if (target) {
        const a = JSON.parse(row.summary) as NormalizedActivity
        const match = (await candidates(db, owner, a.source, Date.parse(a.startTimeUtc), a.durationSec, a.sport).all<Match>()).results.find(
            x => x.id === target,
        )
        if (!match) return false
        const [keep, drop] = row.quality > match.quality ? [row, match] : [match, row]
        ops.push(
            db.prepare('UPDATE aliases SET activity=? WHERE owner=? AND activity=?').bind(keep.id, owner, drop.id),
            // The shoes chosen for the run go along with it, unless the recording that stays has a choice of its own.
            db.prepare('UPDATE OR IGNORE run_shoes SET activity=? WHERE owner=? AND activity=?').bind(keep.id, owner, drop.id),
            // And what the member said about its climb.
            db.prepare('UPDATE OR IGNORE activity_climbs SET activity=? WHERE activity=?').bind(keep.id, drop.id),
            // So does the race that it was.
            db
                .prepare('UPDATE users SET goal=replace(goal,?,?) WHERE athlete_id=?')
                .bind(`"activity":"${drop.id}"`, `"activity":"${keep.id}"`, owner),
            db.prepare('DELETE FROM activities WHERE owner=? AND id=?').bind(owner, drop.id),
        )
        if (drop.object_key) ops.push(discard(db, drop.object_key))
    }
    ops.push(
        db.prepare('UPDATE activities SET pending=0 WHERE owner=? AND id=?').bind(owner, id),
        db.prepare('UPDATE users SET version=version+1 WHERE athlete_id=?').bind(owner),
        db.prepare('DELETE FROM guards'),
    )
    await db.batch(ops)
    return true
}

interface ObjectBucket {
    put(key: string, data: Uint8Array): Promise<unknown>
    get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>
    delete(key: string): Promise<void>
}
