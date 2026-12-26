/** The plans of a group beside each other, and whom an athlete lets see or help with their own. */
import { Hono, type Context } from 'hono'
import { z } from 'zod'
import { GroupPlansSchema, groupPlanSpan, PlanSharingSchema, type FriendPlan, type GroupPlans, type PlanSharing } from '../src/friendPlans'
import { monday, shift, todayIn } from '../src/metrics'
import { planSports, type DayLog, type Plan, type PlannedDay, type PlannedWeek, type Session } from '../src/plan'
import type { Sport } from '../src/data'
import { photoUrl } from './account'
import type { ContextEnv } from './app'
import { batch2 } from './db'
import { actuals } from './plan'
import { planAccess, type PlanAccess } from './plan-access'
import { sharePlan } from './privacy'

const missing = { error: 'Not found' },
    invalid = { error: 'Invalid request' }

export const planFriendReads = new Hono<ContextEnv>()

const window = z
    .object({ group: z.string().min(1), from: z.iso.date(), to: z.iso.date() })
    .refine(({ from, to }) => from <= to && to < shift(from, groupPlanSpan))

/** What the sessions of a day add up to for each sport with a distance. */
function sums(sessions: Session[]) {
    return planSports.flatMap(sport => {
        const those = sessions.filter(session => session.sport === sport)
        if (!those.length) return []
        const ranges = those.flatMap(({ distanceM }) => distanceM ?? [])
        const distanceM = ranges.length
            ? { min: ranges.reduce((sum, { min }) => sum + min, 0), max: ranges.reduce((sum, { max }) => sum + max, 0) }
            : null
        return [{ sport, distanceM, durationSec: those.reduce((sum, { durationSec = 0 }) => sum + durationSec, 0) || null }]
    })
}

/** The little of a plan that is set beside others: no workout details, notes, heart rate or editors. */
function outline({ athlete, own, canEdit, blocks, days, weeks, actual, logs }: Plan, photo: string | null): FriendPlan {
    const plans = new Map(days.map(({ day, sessions }) => [day, sessions]))
    const gym = new Set([
        ...(actual ?? []).filter(({ strength }) => strength).map(({ day }) => day),
        ...(logs ?? []).filter(log => log.gym).map(({ day }) => day),
    ])
    const known = new Set([...plans.keys(), ...gym, ...(actual ?? []).filter(({ sport }) => sport !== 'other').map(({ day }) => day)])
    return {
        ...athlete,
        photo,
        you: own,
        canEdit,
        trained: actual !== null,
        block: blocks[0] ?? null,
        days: [...known].sort().map(day => {
            const sessions = plans.get(day)
            return {
                day,
                planned: sessions
                    ? {
                          sports: sums(sessions),
                          gym: sessions.some(({ sport }) => sport === 'gym'),
                          other: sessions.some(({ sport }) => sport === 'other'),
                      }
                    : null,
                done: (actual ?? []).flatMap(({ sport, distanceM, durationSec, ...item }) =>
                    item.day === day && sport !== 'other' ? [{ sport, distanceM, durationSec }] : [],
                ),
                gym: gym.has(day),
            }
        }),
        weeks: weeks.map(({ week, goals, phase, down }) => ({ week, goals, phase, down: !!down })),
    }
}

type Person = { id: string; name: string; photo: string | null }
type Block = { owner: string; id: string; name: string; start: string; end: string }

/** Plans of `ids`, whom the viewer may open, each cut down to what they share. A few statements, however many people. */
async function plansOf(db: D1Database, viewer: string, open: Map<string, PlanAccess>, today: string, from: string, to: string) {
    const [people, blocks] = await batch2(db, [
        db
            .prepare(
                `SELECT athlete_id id,display_name name,photo_key photo FROM users
            WHERE athlete_id IN (SELECT value FROM json_each(?1)) ORDER BY athlete_id!=?2,display_name,athlete_id`,
            )
            .bind(JSON.stringify([...open.keys()]), viewer),
        db
            .prepare(
                `SELECT owner,id,name,start_day start,end_day "end" FROM blocks
            WHERE owner IN (SELECT value FROM json_each(?1)) AND ?2 BETWEEN start_day AND end_day`,
            )
            .bind(JSON.stringify([...open.keys()]), today),
    ])
    const current = new Map((blocks.results as Block[]).map(({ owner, ...block }) => [owner, block]))
    // Everyone has a stretch of their own: what was asked for and all of the plan they are in, begun on a Monday.
    const spans = JSON.stringify(
        [...open.keys()].map(owner => {
            const block = current.get(owner)
            return {
                owner,
                from: monday(block && block.start < from ? block.start : from),
                to: block && block.end > to ? block.end : to,
            }
        }),
    )
    const within = (table: string, key = 'day') =>
        `json_each(?1) s JOIN ${table} t ON t.owner=s.value->>'owner' AND t.${key} BETWEEN s.value->>'from' AND s.value->>'to'`
    const [days, weeks, logs, workouts] = await db.batch<Record<string, never>>([
        db.prepare(`SELECT owner,day,data FROM ${within('plan_days')} ORDER BY day`).bind(spans),
        db.prepare(`SELECT owner,week,data FROM ${within('plan_weeks', 'week')} ORDER BY week`).bind(spans),
        // Nobody's notes are read, and of the gym only the viewer's own.
        db
            .prepare(
                `SELECT owner,day,data->'$.logged' logged,CASE WHEN owner=?2 THEN data->>'$.gym' END gym FROM ${within('day_logs')}
            WHERE data->'$.logged' IS NOT NULL OR (owner=?2 AND data->>'$.gym' IS NOT NULL)`,
            )
            .bind(spans, viewer),
        db
            .prepare(
                `SELECT owner,day,sport,summary->>'$.distanceM' distanceM,summary->>'$.durationSec' durationSec
            FROM ${within('activities')} WHERE pending=0`,
            )
            .bind(spans),
    ])
    const rows = <T>(answer: D1Result | undefined) => {
        const byOwner = new Map<string, T[]>()
        for (const { owner, ...row } of (answer?.results ?? []) as ({ owner: string } & T)[])
            byOwner.set(owner, [...(byOwner.get(owner) ?? []), row as T])
        return (owner: string) => byOwner.get(owner) ?? []
    }
    const daysOf = rows<{ day: string; data: string }>(days),
        weeksOf = rows<{ week: string; data: string }>(weeks),
        logsOf = rows<{ day: string; logged: string | null; gym: string | null }>(logs),
        workoutsOf = rows<{ day: string; sport: Sport; distanceM: number | null; durationSec: number | null }>(workouts)
    // Who wrote a day, and how often it changed, matters only where it is edited.
    const unedited = { revision: 0, editor: null }
    return (people.results as Person[]).flatMap(({ id, name, photo }): FriendPlan[] => {
        const allowed = open.get(id)
        if (!allowed) return []
        const block = current.get(id)
        const written = logsOf(id).map(({ day, logged, gym }) => ({
            day,
            ...(logged ? { logged: JSON.parse(logged) as DayLog['logged'] } : {}),
            ...(gym ? { gym } : {}),
        }))
        const done = workoutsOf(id).map(({ day, sport, distanceM, durationSec }) => ({
            ...{ day, sport },
            summary: JSON.stringify({ distanceM: distanceM ?? 0, durationSec: durationSec ?? 0 }),
        }))
        const plan: Plan = {
            athlete: { id, name },
            own: allowed.own,
            canEdit: allowed.canEdit,
            ...{ today, from, to },
            blocks: block ? [block] : [],
            days: daysOf(id).map(({ day, data }) => ({ ...(JSON.parse(data) as PlannedDay), day, ...unedited })),
            weeks: weeksOf(id).map(({ week, data }) => ({ ...(JSON.parse(data) as PlannedWeek), week, ...unedited })),
            actual: actuals(done, written),
            logs: written,
        }
        return [outline(sharePlan(plan, allowed.access, viewer), photoUrl(photo))]
    })
}

/**
 * What everyone in a group planned and did, of those whose plan the viewer may open: who shares plans with this group, and
 * whom the viewer helps. Nothing tells of anyone else, not even how many there are.
 */
planFriendReads.get('/plans', async c => {
    const query = window.safeParse(c.req.query())
    if (!query.success) return c.json(invalid, 400)
    const { group, from, to } = query.data,
        db = c.env.DB,
        viewer = c.var.athleteId
    const { results: members } = await db
        .prepare(
            `SELECT m.owner id FROM members m WHERE m.group_id=?1 AND EXISTS(SELECT 1 FROM members WHERE group_id=?1 AND owner=?2)
        AND (m.owner=?2 OR m.shared=1 OR EXISTS(SELECT 1 FROM plan_helpers h WHERE h.owner=m.owner AND h.helper=?2))`,
        )
        .bind(group, viewer)
        .all<{ id: string }>()
    if (!members.length) return c.json(missing, 404)
    const open = await planAccess(
        db,
        viewer,
        members.map(({ id }) => id),
    )
    const today = todayIn(c.req.header('X-Split-Zone'))
    const people = await plansOf(db, viewer, open, today, from, to)
    return c.json(GroupPlansSchema.parse({ group, today, from, to, people } satisfies GroupPlans))
})

/** Whether ?1 and the user `u` are in a group together. */
const together = 'EXISTS(SELECT 1 FROM members a JOIN members b USING(group_id) WHERE a.owner=?1 AND b.owner=u.athlete_id)'

/** The viewer's own choices. */
planFriendReads.get('/plan/sharing', async c => {
    const viewer = c.var.athleteId,
        db = c.env.DB
    const person = 'u.athlete_id id,u.display_name name,u.photo_key photo'
    const [settings, groups, helpers, candidates] = await db.batch<Record<string, never>>([
        db.prepare('SELECT visibility,share_plan shared FROM athlete_settings WHERE athlete_id=?').bind(viewer),
        db
            .prepare(
                'SELECT g.id,g.name,m.shared FROM members m JOIN training_groups g ON g.id=m.group_id WHERE m.owner=? ORDER BY m.rowid',
            )
            .bind(viewer),
        db
            .prepare(
                `SELECT ${person},${together} together FROM plan_helpers h JOIN users u ON u.athlete_id=h.helper
            WHERE h.owner=?1 ORDER BY u.display_name,u.athlete_id`,
            )
            .bind(viewer),
        db
            .prepare(
                `SELECT ${person} FROM users u WHERE u.athlete_id!=?1 AND u.joined=1 AND ${together}
            AND NOT EXISTS(SELECT 1 FROM plan_helpers WHERE owner=?1 AND helper=u.athlete_id) ORDER BY u.display_name,u.athlete_id`,
            )
            .bind(viewer),
    ])
    const rows = <T>(answer: D1Result | undefined) => (answer?.results ?? []) as T[]
    const own = rows<{ visibility: PlanSharing['visibility']; shared: number }>(settings)[0]
    if (!own) return c.json({ error: 'Unavailable' }, 503)
    const mine = rows<{ id: string; name: string; shared: number }>(groups).map(group => ({ ...group, shared: !!group.shared }))
    return c.json(
        PlanSharingSchema.parse({
            shared: !!own.shared,
            open: own.visibility === 'group' && mine.some(({ shared }) => shared),
            visibility: own.visibility,
            groups: mine,
            helpers: rows<Person & { together: number }>(helpers).map(helper => ({
                ...helper,
                photo: photoUrl(helper.photo),
                together: !!helper.together,
            })),
            candidates: rows<Person>(candidates).map(candidate => ({ ...candidate, photo: photoUrl(candidate.photo) })),
        } satisfies PlanSharing),
    )
})

/** JSON changes, mounted behind the same Origin, viewer and content type checks as account changes. Each is about the viewer. */
export const planFriendWrites = new Hono<ContextEnv>()
const done = (c: Context<ContextEnv>) => c.json({ ok: true })

planFriendWrites.post('/plan/sharing', async c => {
    const body = z.strictObject({ shared: z.boolean() }).safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    await c.env.DB.prepare('UPDATE athlete_settings SET share_plan=? WHERE athlete_id=?')
        .bind(Number(body.data.shared), c.var.athleteId)
        .run()
    return done(c)
})

/** Lets someone help with the viewer's own plans, or no longer. */
planFriendWrites.post('/plan/helpers', async c => {
    const body = z.strictObject({ helper: z.string().min(1).max(64), on: z.boolean() }).safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const { helper, on } = body.data,
        owner = c.var.athleteId,
        db = c.env.DB
    if (!on) {
        await db.prepare('DELETE FROM plan_helpers WHERE owner=? AND helper=?').bind(owner, helper).run()
        return done(c)
    }
    const [, found] = await batch2(db, [
        db
            .prepare(
                `INSERT INTO plan_helpers SELECT ?1,u.athlete_id FROM users u WHERE u.athlete_id=?2 AND u.athlete_id!=?1 AND ${together}
            ON CONFLICT DO NOTHING`,
            )
            .bind(owner, helper),
        db
            .prepare(`SELECT 1 FROM plan_helpers h JOIN users u ON u.athlete_id=h.helper WHERE h.owner=?1 AND h.helper=?2 AND ${together}`)
            .bind(owner, helper),
    ])
    return found.results.length ? done(c) : c.json(missing, 404)
})

/** The viewer no longer helps with someone's plans. */
planFriendWrites.post('/plan/helping/stop', async c => {
    const body = z.strictObject({ athlete: z.string().min(1).max(64) }).safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    await c.env.DB.prepare('DELETE FROM plan_helpers WHERE owner=? AND helper=?').bind(body.data.athlete, c.var.athleteId).run()
    return done(c)
})
