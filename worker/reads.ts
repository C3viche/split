import { Hono } from 'hono'
import { z } from 'zod'
import { sameRoute } from '../src/analysis/route'
import { disciplineOf } from '../src/analysis/sports'
import { DashboardDataSchema, NormalizedActivitySchema, type Sport } from '../src/data'
import { goalOn, readPlan } from '../src/races'
import { shift, todayIn } from '../src/metrics'
import type { ContextEnv } from './app'
import { accessAcross, endsOf, project, shareActivity, shareRoute, shareStreams } from './privacy'
import type { SharedRoute } from './stored-route'
import { photoUrl } from './account'
import { sharedWith } from './choices'
import { climbColumns, climbJoin, withClimb, type Said } from './climb'
import { readLayout } from './layout'
import { planOf } from './races'
import { readObject, candidates } from './store'

export const reads = new Hono<ContextEnv>()
type Person = { id: string; name: string; photo: string | null; goal: string | null; radius: number; ends: number }
const missing = { error: 'Not found' }
const groupsOf = async (db: D1Database, viewer: string) =>
    (
        await db
            .prepare('SELECT id,name FROM training_groups JOIN members ON id=group_id WHERE owner=? ORDER BY members.rowid')
            .bind(viewer)
            .all<{ id: string; name: string }>()
    ).results

/**
 * The viewer and everyone who shares with them, each with what the viewer may see of them: in one group, or in all of their
 * groups together when none is named. Null when the viewer is not in that group.
 */
export async function roster(db: D1Database, viewer: string, group?: string) {
    const groups = await groupsOf(db, viewer)
    if (group && !groups.some(g => g.id === group)) return null
    const given = await sharedWith(db, viewer, group)
    const { results } = await db
        .prepare(
            `SELECT u.athlete_id id,display_name name,photo_key photo,goal,privacy_zone_radius_m radius,hide_ends ends
        FROM users u JOIN athlete_settings USING(athlete_id) WHERE u.athlete_id IN (SELECT value FROM json_each(?)) ORDER BY id`,
        )
        .bind(JSON.stringify([viewer, ...given.keys()]))
        .all<Person>()
    const members = results.map(({ radius, ends, ...person }) => {
        const policies = given.get(person.id) ?? []
        return {
            ...person,
            policies,
            access: accessAcross({ athleteId: person.id, privacyZoneRadiusM: radius, hideEnds: !!ends }, policies, viewer),
        }
    })
    if (!members.some(x => x.id === viewer)) return null
    return { members, groups }
}

/** Stored workouts and daily readings of `owners` from 34 days back through tomorrow, or null beyond 2000 workouts. */
export async function recent(db: D1Database, owners: string[], today: string) {
    const args = [JSON.stringify(owners), shift(today, -34), shift(today, 1)]
    const clause = 'owner IN (SELECT value FROM json_each(?)) AND day BETWEEN ? AND ?'
    const { results } = await db
        .prepare(
            `SELECT a.summary,${climbColumns} FROM activities a ${climbJoin} WHERE a.pending=0 AND ${clause} ORDER BY a.start DESC LIMIT 2001`,
        )
        .bind(...args)
        .all<{ summary: string } & Said>()
    if (results.length > 2000) return null
    const daily = await db
        .prepare('SELECT data FROM daily WHERE ' + clause)
        .bind(...args)
        .all<{ data: string }>()
    return {
        activities: results.map(a => withClimb(a.summary, a)),
        dailyMetrics: daily.results.map(d => JSON.parse(d.data) as unknown),
    }
}
export const goalsOn = (people: { id: string; goal: string | null }[], today: string) =>
    people.flatMap(({ id, goal }) => {
        const next = goalOn(readPlan(goal), today)
        return next ? [{ ...next, athleteId: id }] : []
    })

/**
 * The viewer's overview of one group: workouts and health readings from 34 days back through tomorrow, cut down by what each member shares.
 * Answers 413 beyond 2000 workouts.
 */
reads.get('/dashboard', async c => {
    const viewer = c.var.athleteId,
        db = c.env.DB
    // The page opens on a group. The answer names which one, and holds what is shared with that one alone.
    const selected = c.req.query('group') || (await groupsOf(db, viewer))[0]?.id
    const scope = await roster(db, viewer, selected)
    if (!scope) return c.json(missing, 404)
    const { members } = scope
    const sharing = await db
        .prepare(
            `SELECT coalesce(sum(owner<>?2 AND (shared=0 OR level='private')),0) others,
        max(owner=?2 AND shared=1 AND level<>'private') own,max(owner=?2 AND shows IS NOT NULL) chosen FROM members WHERE group_id=?1`,
        )
        .bind(selected ?? null, viewer)
        .first<{ others: number; own: number | null; chosen: number | null }>()
    // Only how many. A page about training never names someone who keeps theirs private.
    const groups = scope.groups.map(g =>
        g.id === selected
            ? {
                  ...g,
                  athleteIds: members.map(m => m.id),
                  sharing: !!sharing?.own,
                  quiet: sharing?.others ?? 0,
                  chosen: !!sharing?.chosen,
              }
            : { ...g, athleteIds: [viewer] },
    )
    const today = todayIn(c.req.header('X-Split-Zone'))
    const window = await recent(
        db,
        members.map(m => m.id),
        today,
    )
    if (!window) return c.json({ error: 'Window too large' }, 413)
    const data = DashboardDataSchema.parse({
        viewerId: viewer,
        groups,
        athletes: members.map(({ id, name, photo }, colorIndex) => ({
            id,
            name,
            colorIndex: colorIndex + 6,
            ...(photo ? { photo: photoUrl(photo) } : {}),
        })),
        goals: goalsOn(members, today),
        ...window,
    })
    const own = await db
        .prepare('SELECT unit,theme,layout,progress_layout FROM users WHERE athlete_id=?')
        .bind(viewer)
        .first<{ unit: string; theme: string; layout: string | null; progress_layout: string | null }>()
    // Beside the preferences and not inside them: a page that is already open refuses fields there that it does not know.
    return c.json({
        today,
        demo: false,
        preferences: own && { unit: own.unit, theme: own.theme },
        layout: readLayout(own?.layout ?? null),
        progressLayout: readLayout(own?.progress_layout ?? null),
        // The viewer's own, past ones included, which say what workouts were races. Friends are told in `goals` alone.
        races: (await planOf(db, viewer, members.find(m => m.id === viewer)?.goal ?? null)).races,
        data: project(
            data,
            viewer,
            members.flatMap(m => m.policies),
            today,
        ),
    })
})
/** A page of 50 workouts, newest first, from members whose workouts the viewer may see. `next` is the offset of the following page, or null. */
reads.get('/activities', async c => {
    const scope = await roster(c.env.DB, c.var.athleteId, c.req.query('group'))
    if (!scope) return c.json(missing, 404)
    const { from = '1970-01-01', to = '9999-12-31', sport = '', athlete = '', offset = '0' } = c.req.query()
    if (!z.iso.date().safeParse(from).success || !z.iso.date().safeParse(to).success || from > to || !/^\d{1,6}$/.test(offset))
        return c.json({ error: 'Invalid range' }, 400)
    const listed = new Map(
        scope.members
            .filter(m => (m.access.own || m.access.shown.has('workouts')) && (!athlete || athlete === m.id))
            .map(m => [m.id, m.access]),
    )
    // One row more than a page, to learn whether there is a next page.
    const { results } = await c.env.DB.prepare(
        `SELECT a.summary,${climbColumns} FROM activities a ${climbJoin} WHERE a.pending=0 AND a.owner IN (SELECT value FROM json_each(?))
        AND a.day BETWEEN ? AND ? AND (?='' OR a.sport=?) ORDER BY a.start DESC,a.id LIMIT 51 OFFSET ?`,
    )
        .bind(JSON.stringify([...listed.keys()]), from, to, sport, sport, Number(offset))
        .all<{ summary: string } & Said>()
    const items = results.slice(0, 50).flatMap(x => {
        const activity = NormalizedActivitySchema.parse(withClimb(x.summary, x))
        return shareActivity(activity, listed.get(activity.athleteId)!) ?? []
    })
    return c.json({ items, next: results.length > 50 ? Number(offset) + 50 : null })
})
// How many other workouts are compared, and how many of those on the same route are listed.
const compared = 500,
    listed = 20
/** The owner's own workouts of the same discipline over the same route, or with `all=1` every one of those compared. No one else may ask. */
reads.get('/activities/:id/similar', async c => {
    const { id } = c.req.param(),
        viewer = c.var.athleteId,
        db = c.env.DB
    const own = await db
        .prepare(
            `SELECT a.sport,json_extract(a.summary,'$.distanceM') distance,n.route FROM activities a
        LEFT JOIN analysis n ON n.activity=a.id WHERE a.id=? AND a.owner=? AND a.pending=0`,
        )
        .bind(id, viewer)
        .first<{ sport: Sport; distance: number | null; route: string | null }>()
    if (!own) return c.json(missing, 404)
    if (!own.route || !own.distance) return c.json({ ids: [] })
    const sports = Object.entries(disciplineOf)
        .filter(([, d]) => d === disciplineOf[own.sport])
        .map(([sport]) => sport)
    const { results } = await db
        .prepare(
            `SELECT a.id,n.route FROM activities a JOIN analysis n ON n.activity=a.id
        WHERE a.owner=?1 AND a.pending=0 AND a.id!=?2 AND n.route IS NOT NULL AND a.sport IN (SELECT value FROM json_each(?3))
        AND abs(json_extract(a.summary,'$.distanceM')-?4)<=0.1*max(json_extract(a.summary,'$.distanceM'),?4)
        ORDER BY a.start DESC,a.id LIMIT ?5`,
        )
        .bind(viewer, id, JSON.stringify(sports), own.distance, compared)
        .all<{ id: string; route: string }>()
    const cells = JSON.parse(own.route) as string[]
    return c.json({
        ids: results
            .filter(x => sameRoute(cells, JSON.parse(x.route) as string[]))
            .slice(0, c.req.query('all') === '1' ? compared : listed)
            .map(x => x.id),
    })
})
/** A workout with its laps, or with `streams` its samples and route. Not found when the viewer may not see it. */
reads.get('/activities/:id/:part?', async c => {
    const { id, part } = c.req.param()
    const scope = await roster(c.env.DB, c.var.athleteId, c.req.query('group'))
    const row = await c.env.DB.prepare(
        `SELECT a.owner,a.summary,a.object_key,a.radius,${climbColumns} FROM activities a ${climbJoin} WHERE a.id=? AND a.pending=0`,
    )
        .bind(id)
        .first<{ owner: string; summary: string; object_key: string | null; radius: number | null } & Said>()
    const member = scope?.members.find(m => m.id === row?.owner)
    if (!row || !member || !(member.access.own || member.access.shown.has('workouts'))) return c.json(missing, 404)
    if (part) {
        if (part !== 'streams') return c.json(missing, 404)
        if (!row.object_key) return c.json({ streams: [] })
        if (!c.env.STREAMS) return c.json({ error: 'Unavailable' }, 503)
        const { streams, route } = await readObject(c.env.STREAMS, row.object_key)
        const segments: SharedRoute | undefined = shareRoute(route, member.access, row.radius)
        return c.json({
            streams: shareStreams(streams, member.access),
            ...(segments && { segments, ends: endsOf(member.access, row.radius) }),
        })
    }
    const laps = await c.env.DB.prepare('SELECT data FROM laps WHERE activity=? ORDER BY position').bind(id).all<{ data: string }>()
    const activity = NormalizedActivitySchema.parse({
        ...(withClimb(row.summary, row) as object),
        laps: laps.results.map(l => JSON.parse(l.data) as unknown),
    })
    return c.json(shareActivity(activity, member.access))
})
/** The viewer's workouts that wait for review, at most 10, each with the workouts it may be the same as. */
reads.get('/review', async c => {
    const { results } = await c.env.DB.prepare('SELECT summary FROM activities WHERE pending=1 AND owner=? LIMIT 10')
        .bind(c.var.athleteId)
        .all<{ summary: string }>()
    return c.json(
        await Promise.all(
            results.map(async row => {
                const a = NormalizedActivitySchema.parse(JSON.parse(row.summary))
                const options = await candidates(
                    c.env.DB,
                    c.var.athleteId,
                    a.source,
                    Date.parse(a.startTimeUtc),
                    a.durationSec,
                    a.sport,
                ).all<{ summary: string }>()
                return { activity: a, matches: options.results.map(r => JSON.parse(r.summary) as unknown) }
            }),
        ),
    )
})
