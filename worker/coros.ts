import { z } from 'zod'
import type { Bindings } from './app'
import { accessToken, enabled, issuer, Reconnect } from './oauth'
import { backfill, fillLines } from './analyze'
import { heatDay, refreshHeats } from './heat'
import { refillCoros, type Judged } from './coros-refill'
import { checkClimbs } from './climb-check'
import { nameLines } from './places'
import { recordTargets } from './targets'
import { recordGroupTargets } from './group-targets'
import { bounded, decodeFit, fitOffset, maxFile } from './files'
import { batch2 } from './db'
import { leaseGuard, save, sweep } from './store'
import { finish, firstDay, start } from './sync'

class Throttled extends Error {
    constructor(readonly wait: number) {
        super('Delayed')
    }
}
// The reply category uses these fixed words only, never provider content.
class Unsupported extends Error {
    constructor(readonly shape: string) {
        super('Unsupported')
    }
}
// Recognizable parts of a text reply. Only their names are kept, never the text.
const markers: [string, RegExp][] = [
    ['list', /^Sport Records\b/],
    ['none', /^No sport records found\b/],
    ['anomaly', /^Tool call anomalies detected\b/],
    ['identity', /\bidentity mismatched\b/],
    ['duration', /^\s*Duration: [\d:]+/m],
    ['distance', /\bDistance: [\d.]+ k?m\b/],
    ['start', /\bstartTimestamp=\d+/],
    ['label', /^\s*LabelId: \d+ \| SportType: \d+\s*$/m],
    ['progress', /\bstill in progress\b/i],
    ['limit', /\blimit\b/i],
    ['link', /\bhttps?:/i],
    ['day', /^-{3} \d{8} -{3}\s*$/m],
    ['resting', /\b(?:Resting (?:HR|Heart Rate)|Test RHR): \d+/i],
    ['sleep', /\bSleep\b/i],
]
const result = z.object({
    structuredContent: z.unknown().optional(),
    isError: z.boolean().optional(),
    content: z
        .array(
            z.object({
                type: z.string().optional(),
                text: z.string().optional(),
                resource: z
                    .object({
                        blob: z.string().optional(),
                        _meta: z.object({ labelId: z.union([z.string(), z.number()]).optional() }).optional(),
                    })
                    .optional(),
            }),
        )
        .optional(),
})
type Output = z.infer<typeof result>
type Reply = { shape: string; data?: unknown; text?: string }
// COROS sends some reports as a JSON string inside the text item, others as plain text.
function read(output: Output): Reply {
    if (output.structuredContent != null) return { shape: 'structured', data: output.structuredContent }
    const text = output.content?.find(x => x.text != null)?.text
    if (text == null) return { shape: output.content?.some(x => x.type === 'resource_link') ? 'link' : 'empty' }
    let data: unknown
    try {
        data = JSON.parse(text)
    } catch {
        return { shape: 'text', text }
    }
    return typeof data === 'string' ? { shape: 'quoted', text: data } : { shape: 'object', data }
}
const describe = ({ shape, text = '' }: Reply) => [shape, ...markers.filter(([, x]) => x.test(text)).map(([name]) => name)].join(':')
type Tool = 'querySportRecords' | 'downloadActivityFitFiles' | 'queryDailyHealthData'
async function client(token: string) {
    let session = '',
        seq = 0
    const version = '2025-06-18'
    async function rpc(method: string, params: object, notify = false) {
        const id = ++seq
        const res = await fetch(issuer + '/mcp', {
            method: 'POST',
            redirect: 'manual',
            signal: AbortSignal.timeout(20000),
            headers: {
                authorization: 'Bearer ' + token,
                'content-type': 'application/json',
                accept: 'application/json, text/event-stream',
                ...(session ? { 'mcp-session-id': session } : {}),
                ...(id > 1 ? { 'mcp-protocol-version': version } : {}),
            },
            body: JSON.stringify({ jsonrpc: '2.0', method, params, ...(notify ? {} : { id }) }),
        })
        if (res.status === 401 || res.status === 403) throw new Reconnect()
        // Retry-After is seconds or a date. Wait for it, but never less than a minute.
        if (res.status === 429) {
            const retry = res.headers.get('retry-after') ?? '60'
            throw new Throttled(Math.max(60000, Number(retry) * 1000 || Date.parse(retry) - Date.now() || 60000))
        }
        if (!res.ok) throw new Unsupported('http')
        session = res.headers.get('mcp-session-id') ?? session
        if (notify) return
        const text = new TextDecoder().decode(await bounded(res, 15 * 1024 * 1024))
        const entries = res.headers.get('content-type')?.startsWith('text/event-stream')
            ? text
                  .split(/\r?\n/)
                  .filter(x => x.startsWith('data:'))
                  .map(x => x.slice(5))
            : [text]
        for (const entry of entries) {
            const reply = z
                .object({ jsonrpc: z.literal('2.0'), id: z.literal(id), result: z.unknown().optional(), error: z.unknown().optional() })
                .safeParse(JSON.parse(entry)).data
            if (reply?.error != null) throw new Unsupported('rpc')
            if (reply && 'result' in reply) return reply.result
        }
        throw Error('Invalid MCP response')
    }
    z.object({ protocolVersion: z.literal(version) }).parse(
        await rpc('initialize', { protocolVersion: version, capabilities: {}, clientInfo: { name: 'Split', version: '1' } }),
    )
    await rpc('notifications/initialized', {}, true)
    return async (name: Tool, args: object) => {
        const output = result.parse(await rpc('tools/call', { name, arguments: args }))
        if (output.isError) throw new Unsupported(describe({ ...read(output), shape: 'error' }))
        return output
    }
}

type Row = { id: string; sport: number }
const listed = z.union([z.array(z.unknown()), z.object({ records: z.array(z.unknown()) }).transform(x => x.records)])
const identity = z
    .object({ labelId: z.string().regex(/^\d{1,30}$/), sportType: z.int().nonnegative() })
    .transform(x => ({ id: x.labelId, sport: x.sportType }))
const pageSize = 100
// Use the list only to discover workouts. Every entry must be accounted for, so
// a changed layout stops the check instead of silently skipping recordings.
function records(output: Output): { full: boolean; rows: Row[] } {
    const reply = read(output)
    if (reply.text == null) {
        const data = listed.safeParse(reply.data).data
        if (!data) throw new Unsupported(reply.shape)
        if (data.length >= pageSize) return { full: true, rows: [] }
        const rows = z.array(identity).safeParse(data).data
        if (!rows) throw new Unsupported(reply.shape + ':ids')
        return { full: false, rows }
    }
    const fail = (problem: string) => new Unsupported(reply.shape === 'text' ? 'text' : describe(reply) + ':' + problem)
    if (/^No sport records found\b/.test(reply.text)) return { full: false, rows: [] }
    const lines = reply.text.trim().split(/\r?\n/)
    const total = lines[0]?.match(/^Sport Records\b.*\((\d+) records?\)\s*$/)?.[1]
    if (total == null) throw fail('heading')
    const rows: Row[] = []
    let entries = 0
    for (const line of lines.slice(1)) {
        const number = line.match(/^\s*(\d+)\. \S/)?.[1]
        if (number) {
            if (rows.length !== entries) throw fail('ids')
            if (Number(number) !== ++entries) throw fail('count')
        }
        const ids = line.match(/^\s*LabelId: (\d{1,30}) \| SportType: (\d{1,9})\s*$/)
        const [, id, sport] = ids ?? []
        if (id !== undefined && sport !== undefined && rows.push({ id, sport: Number(sport) }) !== entries) throw fail('ids')
    }
    if (rows.length !== entries) throw fail('ids')
    if (entries !== Number(total) && !(entries === pageSize && Number(total) > entries)) throw fail('count')
    return { full: entries >= pageSize, rows }
}

function recording(output: Output, row: Row) {
    const files = (output.content ?? []).flatMap(x =>
        x.resource?.blob == null ? [] : [{ blob: x.resource.blob, label: x.resource._meta?.labelId }],
    )
    const [file, ...others] = files
    if (!file) throw new Unsupported(describe(read(output)))
    if (others.length) throw new Unsupported('many')
    const { blob, label } = file
    if (label != null && String(label) !== row.id) throw new Unsupported('other')
    if (blob.length > Math.ceil(maxFile / 3) * 4) throw new Unsupported('large')
    let bytes, items
    try {
        bytes = Uint8Array.from(atob(blob), x => x.charCodeAt(0))
        items = decodeFit(bytes, row.id, 0)
    } catch (e) {
        throw new Unsupported(e instanceof z.ZodError ? 'invalid' : 'unreadable')
    }
    // The recording states its own local time. Without it the workout waits: an
    // account, location or viewer time zone would only be a guess.
    const tzOffsetMinutes = fitOffset(bytes)
    if (tzOffsetMinutes == null) throw new Unsupported('no_offset')
    return items.map(item => ({ ...item, tzOffsetMinutes }))
}

const day = 86400000
const midnight = (time: number) => Math.floor(time / day) * day
const isoDate = (n: number) => new Date(n).toISOString().slice(0, 10)
const date = (n: number) => isoDate(n).replaceAll('-', '')
const hour = 3600000
// Only for moving the queue that earlier versions kept in the cursor.
const waitingSchema = z.object({ id: z.string(), sport: z.int(), since: z.int(), tries: z.int(), due: z.int(), why: z.string().optional() })
// Discovery and downloads progress separately. A listed workout stays in the waiting table
// until its recording is saved, so it never holds up later dates or new workouts.
const planSchema = z.object({
    from: z.int().optional(),
    until: z.int().optional(),
    waiting: z.array(waitingSchema).optional(),
    hold: z.int().default(0),
    health: z.string().optional(),
    older: z.string().optional(),
    why: z.array(z.string()).optional(),
})
type Plan = z.infer<typeof planSchema>
type Waiting = { id: string; sport: number; tries: number; due: number; why: string | null; history: number }
const longestRetry = 168
const retryHours = [1, 6, 24, 72, longestRetry]
const perRun = 4,
    historyQueue = 100,
    historyTries = 6,
    newDays = 35
// COROS allows each user 50 files in 24 hours (coroslab/coros-mcp, docs/en/tools.md), so these cannot go
// higher. A long history arrives sooner as a COROS bulk export, uploaded in Connected accounts.
// Requests allowed in the last 24 hours before one more: [first attempt, retry].
// History stops first, which leaves the rest for new workouts. The start and finish of old routes come after both.
const budgets = { recent: [48, 44], history: [40, 36], refill: 36 }
// Every queue write in a run must still hold the lease.
async function guarded(db: D1Database, run: { id: string; owner: string; lease: string }, statements: D1PreparedStatement[]) {
    await db.batch([leaseGuard(db, run.owner, run), ...statements, db.prepare('DELETE FROM guards')])
}
// Saved workouts leave the queue here. Their aliases show what was saved, even by an interrupted run.
// The cursor is empty once nothing is left to do apart from listing older dates.
async function remember(db: D1Database, run: { id: string; owner: string; lease: string }, plan: Plan) {
    const [, { results }] = await batch2<{ why: string | null; history: number }>(db, [
        db
            .prepare(
                `DELETE FROM waiting WHERE connection=?1
            AND upstream IN (SELECT upstream FROM aliases WHERE owner=?2 AND source='coros')
            AND EXISTS(SELECT 1 FROM connections WHERE id=?1 AND lease=?3 AND expires>?4)`,
            )
            .bind(run.id, run.owner, run.lease, Date.now()),
        db.prepare('SELECT why,min(history) history FROM waiting WHERE connection=? GROUP BY why').bind(run.id),
    ])
    // Only why is safe to read as a diagnostic. It holds fixed words, never provider content.
    const why = [...new Set([...results.map(x => x.why), plan.health, plan.older].filter(x => x != null))]
    const { from, until, hold, health, older } = plan
    const cursor = from != null || health || older || results.length ? JSON.stringify({ from, until, hold, health, older, why }) : ''
    return { cursor, recent: results.some(x => !x.history) }
}
/** An answer about the whole account, whatever recording was asked for. */
const refusal = (e: unknown) => e instanceof Unsupported && /:(anomaly|identity|limit)\b/.test(e.shape)
function judge(e: unknown): Judged {
    if (e instanceof Throttled) return { why: 'limit', waitMs: e.wait }
    if (refusal(e)) return { why: 'limit' }
    if (e instanceof Reconnect) return { why: 'refused' }
    return e instanceof Unsupported && e.shape !== 'http' ? { why: 'damaged', onlyThis: true } : { why: 'other' }
}
/** Whether old routes may have a turn: all history is listed, none of it waits now, and there are downloads left for today. */
async function ready(db: D1Database, run: { id: string; owner: string }) {
    const now = Date.now()
    const open = await db
        .prepare(
            `SELECT EXISTS(SELECT 1 FROM history WHERE connection=?1 AND done=1)
            AND NOT EXISTS(SELECT 1 FROM waiting WHERE connection=?1 AND due<=?2)
            AND (SELECT count(*) FROM fit_requests WHERE owner=?3 AND requested>?4)<?5 AS open`,
        )
        .bind(run.id, now, run.owner, now - day, budgets.refill)
        .first<number>('open')
    return !!open
}
const word = (e: unknown, stage: string) => stage + (e instanceof Unsupported ? '_' + e.shape : '')
export async function syncCoros(env: Bindings, id: string) {
    if (!enabled(env)) return false
    const db = env.DB
    const run = await start(db, id)
    if (!run || run.source !== 'coros') return false
    const began = Date.now(),
        today = midnight(began)
    // Only fixed stage names can enter the retry state, never provider content.
    let stage = 'queue',
        plan: Plan | undefined
    // The cursor this run has stored, which changes only once a write of it has succeeded.
    let stored = run.cursor
    try {
        const recheck = run.cursor === 'history'
        const next = planSchema.parse(run.cursor && !recheck ? JSON.parse(run.cursor) : {})
        // Move a queue kept in the cursor before anything that can fail. An entry that
        // already outlived the time new workouts are kept starts that time again.
        if (next.waiting) {
            const moved = next.waiting.map(x => ({ ...x, since: x.since > began - newDays * day ? x.since : began }))
            delete next.waiting
            const emptied = JSON.stringify(next)
            await guarded(db, run, [
                db
                    .prepare(
                        `INSERT OR IGNORE INTO waiting(connection,upstream,sport,since,tries,due,why)
                SELECT ?,value->>'id',value->>'sport',value->>'since',value->>'tries',value->>'due',value->>'why'
                FROM json_each(?)`,
                    )
                    .bind(id, JSON.stringify(moved)),
                db.prepare('UPDATE connections SET cursor=? WHERE id=?').bind(emptied, id),
            ])
            stored = emptied
        }
        stage = 'token'
        const token = await accessToken(env, run)
        stage = 'initialize'
        const call = await client(token)
        stage = 'records'
        // COROS lists by calendar range. Never treat a full page as complete:
        // narrow toward one end of the range until it fits.
        const list = async (first: number, last: number, keep: 'oldest' | 'newest') => {
            const query = async () =>
                records(await call('querySportRecords', { startDate: date(first), endDate: date(last), limit: pageSize }))
            let page = await query()
            while (page.full && last > first) {
                if (keep === 'oldest') last = midnight((first + last) / 2)
                else first = midnight((first + last + day) / 2)
                page = await query()
            }
            if (page.full) throw new Unsupported('full')
            return { rows: page.rows, first, last }
        }
        const continued = next.from != null
        const from = next.from ?? (run.checked && !recheck ? midnight(run.checked) - 2 * day : today - 29 * day),
            until = next.until ?? today
        const page = await list(from, Math.min(until, from + 29 * day), 'oldest')
        stage = 'workout'
        // New entries expire by age, older ones by attempts. Saved workouts leave the queue.
        // History starts before the first day listed here and walks back from there.
        await guarded(db, run, [
            db
                .prepare(
                    `DELETE FROM waiting WHERE connection=?1 AND (history=0 AND since<=?2 OR history=1 AND tries>=?3
                OR upstream IN (SELECT upstream FROM aliases WHERE owner=?4 AND source='coros'))`,
                )
                .bind(id, began - newDays * day, historyTries, run.owner),
            db
                .prepare(
                    `INSERT OR IGNORE INTO waiting(connection,upstream,sport,since)
                SELECT ?1,value->>'id',value->>'sport',?2 FROM json_each(?3)
                WHERE NOT EXISTS(SELECT 1 FROM aliases WHERE owner=?4 AND source='coros' AND upstream=value->>'id')`,
                )
                .bind(id, began, JSON.stringify(page.rows), run.owner),
            db
                .prepare(
                    // An import that finished when three years was all there was goes on from the day it reached.
                    `INSERT INTO history(connection,target,reached) VALUES(?,?,?)
                ON CONFLICT(connection) DO UPDATE SET target=excluded.target,done=0 WHERE history.target>excluded.target`,
                )
                .bind(id, firstDay, isoDate(from)),
        ])
        const more = page.last < until
        next.from = more ? page.last + day : undefined
        next.until = more ? until : undefined
        if (!more) run.checked = began
        plan = next

        stage = 'fit'
        // New recordings go first. The small batch fits a Sync now request and the
        // query limit of Workers Free. The schedule continues with the rest.
        const due =
            plan.hold > began
                ? []
                : (
                      await db
                          .prepare(
                              `SELECT upstream id,sport,tries,due,why,history FROM waiting
            WHERE connection=? AND due<=? ORDER BY history,tries,since DESC,rowid LIMIT ?`,
                          )
                          .bind(id, began, perRun)
                          .all<Waiting>()
                  ).results
        const room = (limit: number | undefined, now: number) => ({
            sql: `(SELECT count(*) FROM fit_requests WHERE owner=? AND requested>?)<? AND ${held}`,
            values: [run.owner, now - day, limit, id, run.lease, now],
        })
        const held = 'EXISTS(SELECT 1 FROM connections WHERE id=? AND lease=? AND expires>?)'
        const update = (item: Waiting, why: string) =>
            db
                .prepare(`UPDATE waiting SET why=? WHERE connection=? AND upstream=? AND ${held}`)
                .bind(why, id, item.id, id, run.lease, Date.now())
        for (const item of due) {
            if (Date.now() - began > 15000) break
            const now = Date.now()
            const { sql, values } = room(budgets[item.history ? 'history' : 'recent'][item.tries ? 1 : 0], now)
            // Count the attempt first. If this run is killed, the next one moves on to another recording.
            const [, reserved] = await batch2(db, [
                db
                    .prepare(`UPDATE waiting SET tries=tries+1,due=?,why='fit_interrupted' WHERE connection=? AND upstream=? AND ${sql}`)
                    .bind(now + (retryHours[Math.min(item.tries, retryHours.length - 1)] ?? longestRetry) * hour, id, item.id, ...values),
                db.prepare(`INSERT INTO fit_requests SELECT ?,? WHERE ${sql}`).bind(run.owner, now, ...values),
            ])
            if (!reserved.meta.changes) {
                await update(item, 'fit_budget').run()
                break
            }
            try {
                const items = recording(await call('downloadActivityFitFiles', { labelId: item.id, sportType: item.sport }), item)
                const outcome = await save(env, run.owner, 'coros', items, run)
                if (outcome.some(x => x.status === 'rejected')) throw new Unsupported('rejected')
            } catch (e) {
                await update(item, word(e, stage)).run()
                if (e instanceof Reconnect || e instanceof Throttled) throw e
                // A refusal concerns the whole account, so do not repeat it for every workout.
                if (refusal(e)) {
                    plan.hold = Date.now() + 6 * hour
                    break
                }
            }
        }
        if (run.health && !plan.health) {
            // The daily format is unconfirmed. Classify one short reply and save nothing.
            const range = { startDate: date(today - day), endDate: date(today) }
            plan.health = await call('queryDailyHealthData', range).then(
                x => 'health_' + describe(read(x)),
                (e: unknown) => word(e, 'health'),
            )
        }
        // One older window per run, only after the check for new workouts has had its turn
        // and was not catching up over several runs.
        stage = 'history'
        if (!continued && !more && Date.now() - began <= 15000) {
            const past = await db
                .prepare(
                    `SELECT target,reached FROM history WHERE connection=?1 AND done=0
                AND (SELECT count(*) FROM waiting WHERE connection=?1 AND history=1)<?2`,
                )
                .bind(id, historyQueue)
                .first<{ target: string; reached: string }>()
            if (past)
                try {
                    const target = Date.parse(past.target),
                        last = Date.parse(past.reached) - day
                    const older = await list(Math.max(target, last - 29 * day), last, 'newest')
                    // For history, since is the newest day of the window, which orders the downloads.
                    await guarded(db, run, [
                        db
                            .prepare(
                                `INSERT OR IGNORE INTO waiting(connection,upstream,sport,since,history)
                        SELECT ?1,value->>'id',value->>'sport',?2,1 FROM json_each(?3)
                        WHERE NOT EXISTS(SELECT 1 FROM aliases WHERE owner=?4 AND source='coros' AND upstream=value->>'id')`,
                            )
                            .bind(id, last, JSON.stringify(older.rows), run.owner),
                        db
                            .prepare('UPDATE history SET reached=?,done=? WHERE connection=?')
                            .bind(isoDate(older.first), Number(older.first <= target), id),
                    ])
                    delete plan.older
                } catch (e) {
                    if (e instanceof Reconnect || e instanceof Throttled) throw e
                    // The same window is listed again next time.
                    plan.older = word(e, stage)
                }
        }
        // Last, with what is left of the day's downloads, and once nothing older waits to be imported. A run that was busy with
        // imports has no room for it under the query limit of Workers Free.
        const { STREAMS } = env
        let pause = 0
        if (STREAMS && !continued && !more && due.length < perRun && plan.hold <= began && (await ready(db, run)))
            pause = await refillCoros({ DB: db, STREAMS }, run, perRun, {
                list: async (first, last) => (await list(first, last, 'newest')).rows,
                download: async row => recording(await call('downloadActivityFitFiles', { labelId: row.id, sportType: row.sport }), row),
                reserve: async () => {
                    const now = Date.now(),
                        { sql, values } = room(budgets.refill, now)
                    const reserved = db.prepare(`INSERT INTO fit_requests SELECT ?,? WHERE ${sql}`).bind(run.owner, now, ...values)
                    return (await reserved.run()).meta.changes > 0
                },
                late: () => Date.now() - began > 15000,
                judge,
            }).catch(() => {
                console.count('refill stopped')
                return 0
            })
        const { cursor, recent } = await remember(db, run, plan)
        // Neither waiting history nor the health probe makes the check for new workouts incomplete.
        const partial = recent || plan.from != null
        await finish(db, run, partial ? 'partial' : page.rows.length || (run.cursor && !recheck) ? 'current' : 'empty', cursor, pause)
    } catch (e) {
        const reason = e instanceof Throttled ? 'rate_limit' : word(e, stage)
        await finish(
            db,
            run,
            e instanceof Reconnect ? 'reconnect' : 'delayed:' + reason,
            plan ? (await remember(db, run, plan)).cursor : (stored ?? undefined),
            e instanceof Throttled ? e.wait : 0,
        )
    }
    return true
}
/**
 * Lines that one run makes. An hour of running took 6 ms and three hours 16 ms, measured on a laptop, so even at three times
 * that this stays well under the 30 seconds of CPU time that Cloudflare gives a scheduled run.
 */
const linesPerRun = 500
export async function scheduled(env: Bindings) {
    const now = Date.now(),
        db = env.DB
    await db.batch([
        db.prepare('DELETE FROM pending_auth WHERE expires<=?').bind(now),
        db.prepare("DELETE FROM connections WHERE state='confirm' AND expires<=?").bind(now),
        db.prepare('DELETE FROM parts WHERE expires<=?').bind(now),
        db.prepare('DELETE FROM fit_requests WHERE requested<=?').bind(now - 86400000),
    ])
    await sweep(env)
    // Stored recordings need no provider, and a failure here must not stop the imports.
    await backfill(env).catch(() => console.count('backfill failed'))
    await recordTargets(db).catch(() => console.count('goals failed'))
    await recordGroupTargets(db).catch(() => console.count('group goals failed'))
    try {
        if (enabled(env)) await importDue(db, env, now)
    } finally {
        // Last, so that a long queue of lines cannot use up the time that the imports need.
        await fillLines(env, linesPerRun).catch(() => console.count('lines failed'))
        await nameLines(env).catch(() => console.count('places failed'))
        await checkClimbs(env).catch(() => console.count('climbs failed'))
        // One heatmap a run keeps the queries of a run within the free plan's 50.
        await refreshHeats(db, heatDay(), 1).catch(() => console.count('heatmaps failed'))
    }
}
async function importDue(db: D1Database, env: Bindings, now: number) {
    const { results } = await db
        .prepare(
            `SELECT id FROM connections WHERE source='coros' AND retry<=?
        AND state NOT IN ('confirm','reconnect') ORDER BY retry LIMIT 10`,
        )
        .bind(now)
        .all<{ id: string }>()
    for (const { id } of results) await syncCoros(env, id)
}
