import { Hono, type Context } from 'hono'
import { z } from 'zod'
import type { Row } from '../src/analysis/estimates'
import { buildLab, LabSchema } from '../src/analysis/lab'
import { buildProgress, ProgressSchema, recentDays } from '../src/analysis/progress'
import { profiles, type Discipline } from '../src/analysis/sports'
import { BlockInputSchema, GoalSchema, type DailyMetrics, type NormalizedActivity, type Sport } from '../src/data'
import { goalOn, readPlan } from '../src/races'
import { shift, todayIn } from '../src/metrics'
import { blocksOf } from './account'
import { climbColumns, climbJoin, withClimb, type Said } from './climb'
import type { ContextEnv } from './app'
import { formulasOf } from './formulas'
import { setMaxHr } from './maxHr'
import { seesDay, shareProgress, type Access } from './privacy'
import { roster } from './reads'

/** Where all years start at most. An older date is from a device whose clock was wrong. */
const firstDay = '1970-01-01'
/** `range=all` reads every year. Without it the last three are shown, and nothing older is read than they need. */
const RangeSchema = z.literal('all').optional()
const blockLimit = 50
const missing = { error: 'Not found' }
const invalid = { error: 'Invalid request' }

async function workouts(db: D1Database, owner: string, from: string, to: string, races: ReadonlySet<string>): Promise<Row[]> {
    const { results } = await db
        .prepare(
            `SELECT a.id,a.day,a.sport,a.summary,${climbColumns},n.data analysis FROM activities a ${climbJoin}
        LEFT JOIN analysis n ON n.activity=a.id WHERE a.owner=? AND a.pending=0 AND a.day BETWEEN ? AND ?
        ORDER BY a.start,a.id`,
        )
        .bind(owner, from, to)
        .all<{ id: string; day: string; sport: Sport; summary: string; analysis: string | null } & Said>()
    return results.map(({ id, day, sport, summary, analysis, typedM, checkedM }) => {
        const { durationSec, distanceM, elevationGainM, avgHr, treadmill } = withClimb(summary, { typedM, checkedM }) as NormalizedActivity
        return {
            day,
            sport,
            durationSec,
            distanceM,
            elevationGainM,
            avgHr,
            treadmill,
            ...(races.has(id) ? { race: true } : {}),
            ...(analysis ? { analysis: JSON.parse(analysis) as Row['analysis'] } : {}),
        }
    })
}

async function dailyHealth(db: D1Database, owner: string, from: string, to: string) {
    const { results } = await db
        .prepare('SELECT day,data FROM daily WHERE owner=? AND day BETWEEN ? AND ? ORDER BY day,source')
        .bind(owner, from, to)
        .all<{ day: string; data: string }>()
    return results.map(({ day, data }) => {
        const reading = JSON.parse(data) as DailyMetrics
        // Absent keys stay absent, so one source's gap does not erase another's reading of the day.
        return {
            day,
            ...Object.fromEntries(
                (['restingHr', 'hrvMs', 'vo2Max'] as const).flatMap(key => (reading[key] === undefined ? [] : [[key, reading[key]]])),
            ),
        }
    })
}

/** Trends follow one race: the main one, or with a sport the one that training for it is for. */
function goalFor(stored: string | null, today: string, discipline?: string) {
    const goal = goalOn(readPlan(stored), today, discipline)
    return goal && GoalSchema.omit({ athleteId: true, others: true }).parse(goal)
}

/** What the trends of one athlete are worked out from. `seen` says whether tomorrow, which some already have, may be used. */
async function recorded(
    db: D1Database,
    athlete: string,
    today: string,
    goal: string | null,
    seen: (day: string, rows: Row[], readings: Awaited<ReturnType<typeof dailyHealth>>) => boolean,
    { all, discipline }: { all: boolean; discipline?: string },
) {
    // An athlete's local day can be a day ahead.
    const from = all ? firstDay : shift(today, -recentDays),
        to = shift(today, 1)
    const races = new Set(readPlan(goal).races.flatMap(race => race.activity ?? []))
    const rows = await workouts(db, athlete, from, to, races),
        readings = await dailyHealth(db, athlete, from, to)
    const last = seen(to, rows, readings) ? to : today
    const until = <T extends { day: string }>(list: T[]) => list.filter(({ day }) => day <= last)
    return {
        athleteId: athlete,
        today,
        all,
        rows: until(rows),
        health: until(readings),
        goal: goalFor(goal, today, discipline),
        blocks: await blocksOf(db, athlete),
        maxHr: (await setMaxHr(db, athlete)) ?? undefined,
        formulas: (await formulasOf(db, athlete)) ?? undefined,
    }
}

/** Trends of one athlete, as far as `access` goes. */
export async function trendsFor(
    db: D1Database,
    { id, goal, access }: { id: string; goal: string | null; access: Access },
    today: string,
    { all, discipline }: { all: boolean; discipline: Discipline },
) {
    // Estimates use all of the athlete's real data. What the viewer may not see is blanked afterwards.
    const input = await recorded(db, id, today, goal, (day, rows, readings) => seesDay(access, day, rows, readings), { all, discipline })
    return ProgressSchema.parse(shareProgress(buildProgress({ ...input, discipline }), access))
}

export const progressReads = new Hono<ContextEnv>()

/** Every sport of the viewer. It takes no athlete, so nobody else's lab can be asked for. */
progressReads.get('/lab', async c => {
    const range = RangeSchema.safeParse(c.req.query('range'))
    if (!range.success) return c.json(invalid, 400)
    const viewer = c.var.athleteId,
        db = c.env.DB,
        scope = await roster(db, viewer, undefined)
    const own = scope?.members.find(m => m.id === viewer)
    if (!own) return c.json(missing, 404)
    const today = todayIn(c.req.header('X-Split-Zone'))
    return c.json(LabSchema.parse(buildLab(await recorded(db, viewer, today, own.goal, () => true, { all: !!range.data }))))
})

/**
 * Trends of one athlete and discipline, the viewer and running when not named. Worked out from all of the athlete's data
 * and blanked afterwards to what the viewer may see.
 */
progressReads.get('/progress', async c => {
    const viewer = c.var.athleteId,
        db = c.env.DB
    const discipline = c.req.query('discipline') ?? 'run'
    if (!Object.hasOwn(profiles, discipline)) return c.json({ error: 'Unknown discipline' }, 400)
    const range = RangeSchema.safeParse(c.req.query('range'))
    if (!range.success) return c.json(invalid, 400)
    const athlete = c.req.query('athlete') ?? viewer
    const scope = await roster(db, viewer, c.req.query('group'))
    const member = scope?.members.find(m => m.id === athlete)
    // Trends are drawn from whole workouts, so a summary-only member has none to show.
    if (!member?.access.full) return c.json(missing, 404)
    const today = todayIn(c.req.header('X-Split-Zone'))
    return c.json(await trendsFor(db, member, today, { all: !!range.data, discipline: discipline as Discipline }))
})

/** JSON changes, mounted behind the same Origin, viewer and content type checks as account changes. */
export const blockWrites = new Hono<ContextEnv>()

/** Whether another block of athlete ?2 covers any day from ?4 to ?5. */
const overlap = 'EXISTS(SELECT 1 FROM blocks WHERE owner=?2 AND id!=?1 AND start_day<=?5 AND end_day>=?4)'
const overlapping = { error: 'Blocks cannot overlap' }

/** Adds a block to `owner`. Whether the caller may is decided before this. */
export async function addBlock(c: Context<ContextEnv>, owner: string, { name, start, end, sport }: z.infer<typeof BlockInputSchema>) {
    const db = c.env.DB,
        id = crypto.randomUUID()
    const values = [id, owner, name, start, end]
    // Checked and written in one statement, so two requests cannot both pass.
    const added = await db
        .prepare(
            `INSERT INTO blocks(id,owner,name,start_day,end_day,sport) SELECT ?1,?2,?3,?4,?5,?6 WHERE NOT ${overlap}
        AND (SELECT count(*) FROM blocks WHERE owner=?2)<${blockLimit}`,
        )
        .bind(...values, sport ?? null)
        .run()
    if (added.meta.changes) return c.json({ id }, 201)
    return (await db
        .prepare(`SELECT ${overlap} clash`)
        .bind(...values)
        .first('clash'))
        ? c.json(overlapping, 409)
        : c.json({ error: 'Too many blocks' }, 400)
}

/** Changes one block of `owner`, or answers 412 when it is no longer as it was in `was`. */
export async function changeBlock(
    c: Context<ContextEnv>,
    owner: string,
    id: string,
    { name, start, end, sport }: z.infer<typeof BlockInputSchema>,
    was?: z.infer<typeof BlockInputSchema>,
) {
    const db = c.env.DB
    const changed = await db
        .prepare(
            `UPDATE blocks SET name=?3,start_day=?4,end_day=?5,sport=coalesce(?9,sport)
        WHERE id=?1 AND owner=?2 AND NOT ${overlap} AND (?6 IS NULL OR (name=?6 AND start_day=?7 AND end_day=?8))`,
        )
        .bind(id, owner, name, start, end, was?.name ?? null, was?.start ?? null, was?.end ?? null, sport ?? null)
        .run()
    if (changed.meta.changes) return c.json({ ok: true })
    const now = await db
        .prepare('SELECT name,start_day start,end_day end FROM blocks WHERE id=? AND owner=?')
        .bind(id, owner)
        .first<z.infer<typeof BlockInputSchema>>()
    if (!now) return c.json(missing, 404)
    const stale = was && (now.name !== was.name || now.start !== was.start || now.end !== was.end)
    return stale ? c.json({ error: 'Block changed' }, 412) : c.json(overlapping, 409)
}

blockWrites.post('/blocks', async c => {
    const body = BlockInputSchema.safeParse(c.var.input)
    return body.success ? addBlock(c, c.var.athleteId, body.data) : c.json(invalid, 400)
})

blockWrites.post('/blocks/:id', async c => {
    const body = BlockInputSchema.safeParse(c.var.input)
    return body.success ? changeBlock(c, c.var.athleteId, c.req.param('id'), body.data) : c.json(invalid, 400)
})

blockWrites.post('/blocks/:id/delete', async c => {
    if (!z.strictObject({}).safeParse(c.var.input).success) return c.json(invalid, 400)
    const change = await c.env.DB.prepare('DELETE FROM blocks WHERE id=? AND owner=?').bind(c.req.param('id'), c.var.athleteId).run()
    return change.meta.changes ? c.json({ ok: true }) : c.json(missing, 404)
})
