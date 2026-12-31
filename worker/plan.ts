/** Training plans of the viewer, of those who share theirs and of those who asked the viewer to help. */
import { Hono, type Context } from 'hono'
import { z } from 'zod'
import { disciplineOf } from '../src/analysis/sports'
import type { NormalizedActivity, Sport } from '../src/data'
import { shift, todayIn } from '../src/metrics'
import {
    DayLogInputSchema,
    PlanBlockChangeSchema,
    PlanBlockInputSchema,
    PlanDaysInputSchema,
    PlannersSchema,
    PlanSchema,
    planSpan,
    PlanWeeksInputSchema,
    type Actual,
    type DayLog,
    type Plan,
    type PlannedDay,
    type PlannedWeek,
} from '../src/plan'
import { blocksOf, photoUrl } from './account'
import type { ContextEnv } from './app'
import { planAccess, type PlanAccess } from './plan-access'
import { sharePlan } from './privacy'
import { addBlock, changeBlock } from './progress'
import { guard } from './store'

const missing = { error: 'Not found' },
    invalid = { error: 'Invalid request' }

type Workout = { day: string; sport: Sport; summary: string }

/** Workouts added up by day and sport, and what was typed in for a sport nothing was recorded of that day. */
export function actuals(workouts: Workout[], logs: (DayLog & { day: string })[]): Actual[] {
    const sums = new Map<string, Actual & { beats: number; beatSec: number }>()
    const add = (
        day: string,
        sport: Actual['sport'],
        logged: boolean,
        strength: boolean,
        { distanceM = 0, durationSec = 0, avgHr }: { distanceM?: number; durationSec?: number; avgHr?: number },
    ) => {
        const key = day + ' ' + sport
        const sum = sums.get(key) ?? {
            ...{ day, sport, strength: false, count: 0, distanceM: 0, durationSec: 0, avgHr: null, logged },
            ...{ beats: 0, beatSec: 0 },
        }
        if (sum.logged !== logged) return
        // Heart rate over the day is weighted by time. One without a time counts as a second.
        const weight = avgHr ? durationSec || 1 : 0
        sums.set(key, {
            ...sum,
            strength: sum.strength || strength,
            count: sum.count + 1,
            distanceM: sum.distanceM + distanceM,
            durationSec: sum.durationSec + durationSec,
            beats: sum.beats + (avgHr ?? 0) * weight,
            beatSec: sum.beatSec + weight,
        })
    }
    for (const { day, sport, summary } of workouts)
        add(day, disciplineOf[sport], false, sport === 'strength', JSON.parse(summary) as NormalizedActivity)
    for (const { day, logged } of logs) for (const item of logged ?? []) add(day, item.sport, true, false, item)
    return [...sums.values()]
        .map(({ beats, beatSec, ...sum }) => ({ ...sum, avgHr: beatSec ? Math.round(beats / beatSec) : null }))
        .sort((a, b) => a.day.localeCompare(b.day))
}

export const planReads = new Hono<ContextEnv>()

planReads.get('/planners', async c => {
    const viewer = c.var.athleteId,
        open = await planAccess(c.env.DB, viewer)
    const { results } = await c.env.DB.prepare(
        `SELECT athlete_id id,display_name name,photo_key photo FROM users
        WHERE athlete_id IN (SELECT value FROM json_each(?1)) ORDER BY athlete_id!=?2,display_name,athlete_id`,
    )
        .bind(JSON.stringify([...open.keys()]), viewer)
        .all<{ id: string; name: string; photo: string | null }>()
    return c.json(PlannersSchema.parse(results.map(p => ({ ...p, photo: photoUrl(p.photo), canEdit: open.get(p.id)?.canEdit ?? false }))))
})

const window = z
    .object({ athlete: z.string().min(1).optional(), from: z.iso.date(), to: z.iso.date() })
    .refine(({ from, to }) => from <= to && to < shift(from, planSpan))

/** The plan of an athlete whom `viewer` may open, cut down to what they may see, with what was done. */
export async function planFor(
    db: D1Database,
    viewer: string,
    athlete: string,
    allowed: PlanAccess,
    { today, from, to }: { today: string; from: string; to: string },
): Promise<Plan> {
    const within = 'owner=? AND day BETWEEN ? AND ? ORDER BY day'
    const [person, days, weeks, workouts, logs] = await db.batch<Record<string, never>>([
        db.prepare('SELECT display_name name FROM users WHERE athlete_id=?').bind(athlete),
        db.prepare('SELECT day,data,revision,editor FROM plan_days WHERE ' + within).bind(athlete, from, to),
        // From the Monday of the first day, so that a week begun before it is there.
        db
            .prepare('SELECT week,data,revision,editor FROM plan_weeks WHERE owner=? AND week BETWEEN ? AND ? ORDER BY week')
            .bind(athlete, shift(from, -6), to),
        db.prepare('SELECT day,sport,summary FROM activities WHERE pending=0 AND ' + within + ',start').bind(athlete, from, to),
        // What someone wrote about their days is theirs alone, and so is training they typed in, also as a total.
        ...(allowed.own ? [db.prepare('SELECT day,data FROM day_logs WHERE ' + within).bind(athlete, from, to)] : []),
    ])
    const rows = <T>(answer: D1Result | undefined) => (answer?.results ?? []) as T[]
    const written = rows<{ day: string; data: string }>(logs).map(({ day, data }) => ({ ...(JSON.parse(data) as DayLog), day }))
    type Stored = { data: string; revision: number; editor: string | null }
    const plan = PlanSchema.parse({
        athlete: { id: athlete, name: rows<{ name: string }>(person)[0]?.name },
        own: allowed.own,
        canEdit: allowed.canEdit,
        today,
        from,
        to,
        blocks: await blocksOf(db, athlete),
        days: rows<Stored & { day: string }>(days).map(({ data, ...row }) => ({ ...(JSON.parse(data) as PlannedDay), ...row })),
        weeks: rows<Stored & { week: string }>(weeks).map(({ data, ...row }) => ({ ...(JSON.parse(data) as PlannedWeek), ...row })),
        actual: actuals(rows<Workout>(workouts), written),
        logs: written,
    })
    return sharePlan(plan, allowed.access, viewer)
}

/** One athlete's plan from `from` through `to`, with what was done. The viewer's own when nobody is named. */
planReads.get('/plan', async c => {
    const query = window.safeParse(c.req.query())
    if (!query.success) return c.json(invalid, 400)
    const viewer = c.var.athleteId,
        db = c.env.DB,
        { from, to, athlete = viewer } = query.data
    const allowed = (await planAccess(db, viewer, { owners: [athlete] })).get(athlete)
    if (!allowed) return c.json(missing, 404)
    const today = todayIn(c.req.header('X-Split-Zone'))
    return c.json(await planFor(db, viewer, athlete, allowed, { today, from, to }))
})

/** JSON changes, mounted behind the same Origin, viewer and content type checks as account changes. */
export const planWrites = new Hono<ContextEnv>()

const mayEdit = async (db: D1Database, viewer: string, owner: string) =>
    (await planAccess(db, viewer, { owners: [owner] })).get(owner)?.canEdit ?? false

/**
 * Writes all of the rows or, when any of them has changed since it was read, none. A new row starts at the time in
 * milliseconds, so that one taken away and made again never has a revision that somebody still holds.
 */
async function write(
    db: D1Database,
    { table, key }: { table: 'plan_days'; key: 'day' } | { table: 'plan_weeks'; key: 'week' },
    owner: string,
    editor: string,
    rows: { key: string; data: object | null; revision: number | null }[],
) {
    if (new Set(rows.map(row => row.key)).size < rows.length) return 'invalid'
    const input = JSON.stringify(rows.map(({ data, ...row }) => ({ ...row, data: data && JSON.stringify(data) })))
    const given = `json_each(?2) i LEFT JOIN ${table} t ON t.owner=?1 AND t.${key}=i.value->>'key'`
    try {
        await db.batch([
            guard(db, `NOT EXISTS(SELECT 1 FROM ${given} WHERE t.revision IS NOT i.value->>'revision')`, owner, input),
            db
                .prepare(
                    `DELETE FROM ${table} WHERE owner=?1 AND ${key} IN (SELECT value->>'key' FROM json_each(?2) WHERE value->>'data' IS NULL)`,
                )
                .bind(owner, input),
            db
                .prepare(
                    `INSERT INTO ${table}(owner,${key},data,editor,revision)
                SELECT ?1,value->>'key',value->>'data',?3,CAST(unixepoch('subsec')*1000 AS INTEGER) FROM json_each(?2)
                WHERE value->>'data' IS NOT NULL
                ON CONFLICT(owner,${key}) DO UPDATE SET data=excluded.data,editor=excluded.editor,revision=revision+1`,
                )
                .bind(owner, input, editor),
            db.prepare('DELETE FROM guards'),
        ])
        return 'ok'
    } catch (error) {
        if (error instanceof Error && /CHECK constraint failed/.test(error.message)) return 'changed'
        throw error
    }
}
const answer = (c: Context<ContextEnv>, result: Awaited<ReturnType<typeof write>>) =>
    result === 'ok' ? c.json({ ok: true }) : result === 'changed' ? c.json({ error: 'Plan changed' }, 409) : c.json(invalid, 400)

planWrites.post('/plan/days', async c => {
    const body = PlanDaysInputSchema.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const { athlete, days } = body.data,
        db = c.env.DB
    if (!(await mayEdit(db, c.var.athleteId, athlete))) return c.json(missing, 404)
    const rows = days.map(({ day, plan, revision }) => ({ key: day, data: plan, revision }))
    return answer(c, await write(db, { table: 'plan_days', key: 'day' }, athlete, c.var.athleteId, rows))
})

planWrites.post('/plan/weeks', async c => {
    const body = PlanWeeksInputSchema.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const { athlete, weeks } = body.data,
        db = c.env.DB
    if (!(await mayEdit(db, c.var.athleteId, athlete))) return c.json(missing, 404)
    const rows = weeks.map(({ week, plan, revision }) => ({ key: week, data: plan, revision }))
    return answer(c, await write(db, { table: 'plan_weeks', key: 'week' }, athlete, c.var.athleteId, rows))
})

planWrites.post('/plan/blocks', async c => {
    const body = PlanBlockInputSchema.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const { athlete, block } = body.data
    return (await mayEdit(c.env.DB, c.var.athleteId, athlete)) ? addBlock(c, athlete, block) : c.json(missing, 404)
})

planWrites.post('/plan/blocks/:id', async c => {
    const body = PlanBlockChangeSchema.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const { athlete, block, was } = body.data
    return (await mayEdit(c.env.DB, c.var.athleteId, athlete))
        ? changeBlock(c, athlete, c.req.param('id'), block, was)
        : c.json(missing, 404)
})

const RemovalSchema = z.strictObject({ athlete: z.string().min(1), days: z.boolean() })

/** Takes a plan away, and with `days` everything planned in it. What the athlete wrote about their days stays. */
planWrites.post('/plan/blocks/:id/delete', async c => {
    const body = RemovalSchema.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const { athlete, days } = body.data,
        db = c.env.DB,
        id = c.req.param('id')
    if (!(await mayEdit(db, c.var.athleteId, athlete))) return c.json(missing, 404)
    const run = (sql: string) => db.prepare(sql).bind(athlete, id)
    const planned = [
        run(
            'DELETE FROM plan_days WHERE owner=?1 AND EXISTS(SELECT 1 FROM blocks b WHERE b.owner=?1 AND b.id=?2 AND day BETWEEN b.start_day AND b.end_day)',
        ),
        // One plan may end in the week another begins. That week stays, because its goal is the other plan's too.
        run(`DELETE FROM plan_weeks WHERE owner=?1
            AND EXISTS(SELECT 1 FROM blocks b WHERE b.owner=?1 AND b.id=?2 AND b.start_day<=date(week,'+6 days') AND b.end_day>=week)
            AND NOT EXISTS(SELECT 1 FROM blocks b WHERE b.owner=?1 AND b.id<>?2 AND b.start_day<=date(week,'+6 days') AND b.end_day>=week)`),
    ]
    const results = await db.batch([...(days ? planned : []), run('DELETE FROM blocks WHERE owner=?1 AND id=?2')])
    return results.at(-1)?.meta.changes ? c.json({ ok: true }) : c.json(missing, 404)
})

/** Only ever the viewer's own day. */
planWrites.post('/plan/log', async c => {
    const body = DayLogInputSchema.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const { day, log } = body.data,
        db = c.env.DB,
        owner = c.var.athleteId
    if (log && Object.keys(log).length)
        await db
            .prepare('INSERT INTO day_logs VALUES(?,?,?) ON CONFLICT(owner,day) DO UPDATE SET data=excluded.data')
            .bind(owner, day, JSON.stringify(log))
            .run()
    else await db.prepare('DELETE FROM day_logs WHERE owner=? AND day=?').bind(owner, day).run()
    return c.json({ ok: true })
})
