import { z } from 'zod'
import { DailyMetricsSchema } from '../src/data'
import { leaseGuard, type Fence } from './store'

/** History is read back to here, from before any watch kept workouts online. */
export const firstDay = '2000-01-01'
export type Connection = {
    id: string
    owner: string
    source: 'garmin' | 'coros'
    health: number
    credential: string | null
    external_id: string | null
    /** As stored. finish() keeps it when given none, so pass finish() the new one instead of assigning here. */
    readonly cursor: string | null
    checked: number | null
    state: string
    lease: string | null
    expires: number | null
    failures: number
}
/**
 * Takes the lease for a five minute run. Returns nothing while another run holds a live lease, while a retry time
 * has not come, or while the member has to reconnect or confirm.
 */
export async function start(db: D1Database, id: string) {
    const now = Date.now()
    return db
        .prepare(
            `UPDATE connections SET lease=?,expires=?,state='checking'
        WHERE id=? AND (lease IS NULL OR expires<=?) AND retry<=? AND state NOT IN ('reconnect','confirm')
        RETURNING *`,
        )
        .bind(crypto.randomUUID(), now + 300000, id, now, now)
        .first<Connection & { lease: string }>()
}
/** The reason is kept after the state, as in delayed:list_timeout. Members see the state alone. */
export async function finish(db: D1Database, run: Connection, state: string, cursor?: string, retryMs = 0, reason?: string) {
    // An explicit cursor means committed summaries. Optional detail failures
    // keep the partial badge without exponentially backing off a healthy feed.
    const progressed = state === 'partial' && cursor !== undefined
    const good = state === 'current' || state === 'empty' || (progressed && cursor === '')
    // A healthy or progressing run comes back in 30 s, or when the provider allows. Otherwise wait for the larger of retryMs and a backoff that doubles
    // from 60 s up to a day, with up to the same again added at random.
    const delay =
        good || progressed
            ? Math.max(retryMs, 30000)
            : Math.max(retryMs, Math.min(86400000, 60000 * 2 ** Math.min(run.failures, 10)) * (1 + Math.random()))
    return db
        .prepare(
            `UPDATE connections SET lease=NULL,expires=NULL,state=?,checked=?,cursor=?,retry=?,failures=?
        WHERE id=? AND lease=? AND expires>?`,
        )
        .bind(
            reason && state !== 'reconnect' ? state + ':' + reason : state,
            good ? Date.now() : run.checked,
            cursor ?? run.cursor,
            Date.now() + delay,
            good || progressed ? 0 : run.failures + 1,
            run.id,
            run.lease,
            Date.now(),
        )
        .run()
}
const day = z.strictObject({ ...DailyMetricsSchema.omit({ athleteId: true }).shape })
/**
 * Merges one day of health readings for each item: a field that is sent replaces the stored one and others stay.
 * Each result is created, updated, duplicate or rejected (nothing but the date). Throws without the member's consent.
 */
export async function daily(db: D1Database, run: Connection & Fence, items: unknown[]) {
    if (!run.health) throw Error('No consent')
    const results = []
    for (const item of items) {
        const d = day.safeParse(item).data
        if (!d || Object.keys(d).length < 2) {
            results.push({ status: 'rejected' })
            continue
        }
        const data = JSON.stringify({ ...d, athleteId: run.owner, source: run.source })
        const old = await db
            .prepare('SELECT data FROM daily WHERE owner=? AND source=? AND day=?')
            .bind(run.owner, run.source, d.date)
            .first('data')
        await db.batch([
            leaseGuard(db, run.owner, run),
            db
                .prepare(
                    `INSERT INTO daily VALUES(?,?,?,?)
            ON CONFLICT(owner,source,day) DO UPDATE SET data=json_patch(data,excluded.data)`,
                )
                .bind(run.owner, run.source, d.date, data),
            db.prepare('DELETE FROM guards'),
        ])
        results.push({ status: !old ? 'created' : old === data ? 'duplicate' : 'updated' })
    }
    return results
}

/** Whole records of a day, as the provider sends them. */
const healthRecord = z.strictObject({
    date: z.iso.date(),
    kind: z.enum(['summary', 'hrv', 'sleep', 'vo2max']),
    record: z.record(z.string(), z.unknown()),
})
/** Stored for indicators Split does not have yet. Nothing reads them back, for their owner or anyone else. */
export async function healthRecords(db: D1Database, run: Connection & Fence, items: unknown[]) {
    if (!run.health) throw Error('No consent')
    const rows = items.map(item => {
        const parsed = healthRecord.safeParse(item).data
        const data = parsed && JSON.stringify(parsed.record)
        return parsed && data!.length <= 500000 ? { ...parsed, data: data! } : undefined
    })
    await db.batch([
        leaseGuard(db, run.owner, run),
        ...rows.flatMap(row =>
            row
                ? [
                      db
                          .prepare(
                              `INSERT INTO health_records
        VALUES(?,?,?,?,?) ON CONFLICT(owner,source,day,kind) DO UPDATE SET data=excluded.data`,
                          )
                          .bind(run.owner, run.source, row.date, row.kind, row.data),
                  ]
                : [],
        ),
        db.prepare('DELETE FROM guards'),
    ])
    return rows.map(row => ({ status: row ? 'stored' : 'rejected' }))
}
