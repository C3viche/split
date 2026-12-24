/**
 * Goals of a group. Progress is counted fresh from the runs of those who joined. What is kept is the first win, the
 * best streak and, once somebody leaves, the weeks that have begun. The database itself removes whoever leaves the group,
 * notes when, and deletes an open goal nobody is left in (0012_group_targets.sql).
 */
import { Hono, type Context } from 'hono'
import { z } from 'zod'
import { groupStanding, weeksToKeep, type GroupStanding, type Joined } from '../src/analysis/group-targets'
import { GroupTargetNameSchema, GroupTargetSchema, targetLimit, type GroupTarget } from '../src/data'
import { shift, todayIn } from '../src/metrics'
import { batch2, batch3 } from './db'
import { photoUrl } from './account'
import type { ContextEnv } from './app'
import { shareGroupTarget } from './privacy'
import { changed, checking, empty, invalid, missing, onTime, runsOfAll, shownWin, type Counted } from './targets'

type Person = { id: string; name: string; photo: string | null; joined: string; seen: boolean }
type Stored = {
    id: string
    goal: GroupTarget
    creator: string | null
    streak: number
    reached: string | null
    run: string | null
    leftAt: number | null
    excluded: Set<string>
    people: Person[]
    weeks: Map<string, boolean>
}
type Runs = Map<string, Counted[]>

/** Whether ?2 is in the goal's group, and whether they manage it. Part of each statement that writes. */
const inGroup = 'group_id IN (SELECT group_id FROM members WHERE owner=?2)'
const manages = `${inGroup} AND (creator=?2 OR EXISTS(SELECT 1 FROM users WHERE athlete_id=?2 AND role='admin'))`

/** Goals with those who joined. Read as one, so that the people, the weeks and the last departure belong together. */
async function stored(db: D1Database, where: string, ...values: unknown[]): Promise<Stored[]> {
    const from = `targets t WHERE t.group_id IS NOT NULL AND ${where}`
    const [goals, people, weeks] = await batch3(db, [
        db
            .prepare(
                `SELECT t.id,t.mode,t.data,t.creator,t.streak,t.reached,t.run,t.left_at leftAt,
            (SELECT json_group_array(x.run) FROM target_exclusions x WHERE x.target=t.id) excluded
            FROM ${from} ORDER BY t.group_id,t.created,t.id`,
            )
            .bind(...values),
        db
            .prepare(
                `SELECT p.target,p.owner id,p.joined,p.seen,u.display_name name,u.photo_key photo FROM target_members p
            JOIN users u ON u.athlete_id=p.owner WHERE p.target IN (SELECT t.id FROM ${from}) ORDER BY u.display_name,p.owner`,
            )
            .bind(...values),
        db.prepare(`SELECT w.target,w.week,w.met FROM target_weeks w WHERE w.target IN (SELECT t.id FROM ${from})`).bind(...values),
    ])
    const found = new Map(
        (
            goals.results as (Pick<Stored, 'id' | 'creator' | 'streak' | 'reached' | 'run' | 'leftAt'> & {
                mode: string
                data: string
                excluded: string
            })[]
        ).map(({ mode, data, excluded, ...row }) => [
            row.id,
            {
                ...row,
                goal: GroupTargetSchema.parse({ mode, target: JSON.parse(data) as unknown }),
                excluded: new Set(JSON.parse(excluded) as string[]),
                people: [] as Person[],
                weeks: new Map<string, boolean>(),
            },
        ]),
    )
    for (const { target, photo, seen, ...person } of people.results as (Omit<Person, 'seen'> & { target: string; seen: number })[])
        found.get(target)!.people.push({ ...person, photo: photoUrl(photo), seen: !!seen })
    for (const { target, week, met } of weeks.results as { target: string; week: string; met: number }[])
        found.get(target)!.weeks.set(week, !!met)
    return [...found.values()]
}

const runsFor = (db: D1Database, rows: Stored[], today: string) =>
    runsOfAll(
        db,
        [...new Set(rows.flatMap(({ people }) => people.map(({ id }) => id)))],
        rows.map(({ goal }) => goal),
        today,
    )

/** Those who joined, with the runs that count for this goal. */
const joinedOf = ({ people, excluded }: Stored, runs: Runs): Joined[] =>
    people.map(({ id, joined }) => ({ id, joined, runs: (runs.get(id) ?? []).filter(run => !excluded.has(run.id)) }))
const standingOf = (row: Stored, runs: Runs, today: string) => groupStanding(row.goal, joinedOf(row, runs), row, today)
/** The first saved day stands, also when the runs now show an earlier one. */
const winOf = ({ reached, run }: Stored, live: GroupStanding) => (reached === null ? live.win : { day: reached, run })

/** Saves a win and the best streak, unless somebody left or a run was taken back since they were worked out. */
const saving = (db: D1Database, { id, streak, reached, leftAt }: Stored, { win, bestStreak }: GroupStanding) =>
    reached !== null
        ? []
        : [
              ...(win
                  ? [
                        db
                            .prepare(
                                `UPDATE targets SET reached=?2,run=?3 WHERE id=?1 AND reached IS NULL AND left_at IS ?4
        AND NOT EXISTS(SELECT 1 FROM target_exclusions WHERE target=?1 AND run=?3)`,
                            )
                            .bind(id, win.day, win.run || null, leftAt),
                    ]
                  : []),
              ...(bestStreak > streak ? [db.prepare('UPDATE targets SET streak=max(streak,?2) WHERE id=?1').bind(id, bestStreak)] : []),
          ]

/** A day ahead, so that a run dated tomorrow somewhere counts. A week missed a day early makes no win. */
const ahead = (now: Date) => shift(todayIn(undefined, now), 1)

/** Saves wins and best streaks. The pages work out their own, so nothing waits for this. */
export async function recordGroupTargets(db: D1Database, now = new Date(), group: string | null = null): Promise<number> {
    const today = ahead(now)
    const groups = await db
        .prepare(
            `SELECT DISTINCT group_id id FROM targets WHERE group_id IS NOT NULL AND reached IS NULL
        AND (?1 IS NULL OR group_id=?1)`,
        )
        .bind(group)
        .all<{ id: string }>()
    let saved = 0
    for (const { id } of groups.results) {
        const rows = await stored(db, 't.reached IS NULL AND t.group_id=?1', id),
            runs = await runsFor(db, rows, today)
        const changes = rows.flatMap(row => saving(db, row, standingOf(row, runs, today)))
        if (changes.length) saved += (await db.batch(changes)).reduce((sum, result) => sum + result.meta.changes, 0)
    }
    return saved
}

/**
 * Takes someone out of one goal, of a group's or of all. What the others have reached by then is saved first, and the
 * weeks that have begun are settled, so that leaving neither loses a win nor gets anyone out of a week.
 */
export async function leaveTargets(
    db: D1Database,
    owner: string,
    { group = null, target = null }: { group?: string | null; target?: string | null } = {},
    now = new Date(),
    zone?: string,
): Promise<void> {
    const rows = await stored(
        db,
        `EXISTS(SELECT 1 FROM target_members j WHERE j.target=t.id AND j.owner=?1)
        AND (?2 IS NULL OR t.group_id=?2) AND (?3 IS NULL OR t.id=?3)`,
        owner,
        group,
        target,
    )
    if (!rows.length) return
    // Whichever day is earlier. A week is owed, and its day of grace is over, once that is so on both clocks.
    const [utc, local] = [todayIn(undefined, now), todayIn(zone, now)]
    const today = utc < local ? utc : local
    const runs = await runsFor(db, rows, ahead(now))
    await db.batch([
        ...rows.flatMap(row => {
            const written = weeksToKeep(row.goal, joinedOf(row, runs), row, owner, today)
            return [
                ...saving(db, row, standingOf(row, runs, ahead(now))),
                ...(written.size
                    ? [
                          db
                              .prepare(
                                  `INSERT OR IGNORE INTO target_weeks SELECT t.id,w.key,w.value
                    FROM targets t, json_each(?2) w WHERE t.id=?1`,
                              )
                              .bind(row.id, JSON.stringify(Object.fromEntries(written))),
                      ]
                    : []),
            ]
        }),
        db
            .prepare('DELETE FROM target_members WHERE owner=? AND target IN (SELECT value FROM json_each(?))')
            .bind(owner, JSON.stringify(rows.map(({ id }) => id))),
    ])
}

type C = Context<ContextEnv>
const zoneOf = (c: C) => c.req.header('X-Split-Zone')
const memberOf = (db: D1Database, viewer: string, group: string) =>
    db.prepare('SELECT 1 FROM members WHERE group_id=? AND owner=?').bind(group, viewer).first()
/** One goal of a group the viewer is in. */
const visible = async (c: C): Promise<Stored | undefined> =>
    (await stored(c.env.DB, 't.id=?1 AND t.' + inGroup, c.req.param('id'), c.var.athleteId))[0]
const managed = (c: C, { creator }: Stored) => c.var.admin || creator === c.var.athleteId
/** Why a change did nothing: the goal is not theirs to see, or only not theirs to change. */
const refused = async (c: C) => ((await visible(c)) ? c.json({ error: 'Forbidden' }, 403) : c.json(missing, 404))

export const groupTargetReads = new Hono<ContextEnv>()

groupTargetReads.get('/group-targets', async c => {
    const viewer = c.var.athleteId,
        db = c.env.DB,
        group = c.req.query('group') ?? ''
    if (!(await memberOf(db, viewer, group))) return c.json(missing, 404)
    const today = todayIn(zoneOf(c))
    const rows = await stored(db, 't.group_id=?1 AND t.' + inGroup, group, viewer)
    // A reached goal shows nothing that has to be counted.
    const runs = await runsFor(
        db,
        rows.filter(({ reached }) => reached === null),
        today,
    )
    return c.json({
        group,
        targets: rows.map(row =>
            shareGroupTarget({
                ...row,
                viewer,
                manage: managed(c, row),
                live: standingOf(row, runs, today),
                checking: row.people.some(({ id }) => checking(row.goal.target, runs.get(id) ?? [])),
            }),
        ),
    })
})

/** JSON changes, mounted behind the same Origin, viewer and content type checks as account changes. */
export const groupTargetWrites = new Hono<ContextEnv>()

groupTargetWrites.post('/group-targets', async c => {
    const { group, ...rest } = c.var.input as Record<string, unknown>
    const body = GroupTargetSchema.safeParse(rest)
    if (!body.success || typeof group !== 'string') return c.json(invalid, 400)
    const goal = body.data,
        { mode, target } = goal,
        db = c.env.DB,
        owner = c.var.athleteId,
        today = todayIn(zoneOf(c))
    // Nobody had joined before today, so nobody could have been expected.
    if (!onTime(target, today) || (mode === 'everyone' && target.kind === 'habit' && target.start < today)) return c.json(invalid, 400)
    if (!(await memberOf(db, owner, group))) return c.json(missing, 404)
    const runs = await runsOfAll(db, [owner], [goal], today)
    const { win } = groupStanding(
        goal,
        [{ id: owner, joined: today, runs: runs.get(owner) ?? [] }],
        { weeks: new Map(), leftAt: null },
        today,
    )
    if (win) return c.json({ met: { day: win.day, value: win.value } })
    // A win that is not saved yet must not take up one of the places.
    await recordGroupTargets(db, undefined, group)
    const id = crypto.randomUUID()
    const [added] = await batch2(db, [
        db
            .prepare(
                `INSERT INTO targets(id,group_id,mode,data,created,creator) SELECT ?1,group_id,?4,?5,?6,?2 FROM members
            WHERE owner=?2 AND group_id=?3 AND (SELECT count(*) FROM targets WHERE group_id=?3 AND reached IS NULL)<${targetLimit}`,
            )
            .bind(id, owner, group, mode, JSON.stringify(target), Date.now()),
        db.prepare('INSERT INTO target_members(target,owner,joined) SELECT id,creator,?2 FROM targets WHERE id=?1').bind(id, today),
    ])
    return added.meta.changes ? c.json({ id }, 201) : c.json({ error: 'Too many goals' }, 409)
})

groupTargetWrites.post('/group-targets/:id/join', async c => {
    if (!empty.safeParse(c.var.input).success) return c.json(invalid, 400)
    const db = c.env.DB,
        id = c.req.param('id'),
        viewer = c.var.athleteId
    const place = await db
        .prepare('SELECT group_id id FROM targets WHERE id=?1 AND ' + inGroup)
        .bind(id, viewer)
        .first<{ id: string }>()
    if (!place) return c.json(missing, 404)
    // What the others have reached is theirs, even if the job that saves it has not run yet.
    await recordGroupTargets(db, undefined, place.id)
    await db
        .prepare(
            `INSERT INTO target_members(target,owner,joined) SELECT id,?2,?3 FROM targets
        WHERE id=?1 AND reached IS NULL AND ${inGroup} ON CONFLICT DO NOTHING`,
        )
        .bind(id, viewer, todayIn(zoneOf(c)))
        .run()
    const row = await visible(c)
    if (!row) return c.json(missing, 404)
    return row.people.some(person => person.id === viewer) ? c.json({ ok: true }) : c.json({ error: 'Already reached' }, 409)
})

groupTargetWrites.post('/group-targets/:id/leave', async c => {
    if (!empty.safeParse(c.var.input).success) return c.json(invalid, 400)
    if (!(await visible(c))) return c.json(missing, 404)
    await leaveTargets(c.env.DB, c.var.athleteId, { target: c.req.param('id') }, undefined, zoneOf(c))
    return c.json({ ok: true })
})

groupTargetWrites.post('/group-targets/:id/rename', async c => {
    const body = z.strictObject({ name: GroupTargetNameSchema.nullable() }).safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const change = await c.env.DB.prepare(
        `UPDATE targets SET data=CASE WHEN ?3 IS NULL THEN json_remove(data,'$.name')
        ELSE json_set(data,'$.name',?3) END WHERE id=?1 AND ${manages}`,
    )
        .bind(c.req.param('id'), c.var.athleteId, body.data.name)
        .run()
    return change.meta.changes ? c.json({ ok: true }) : refused(c)
})

/** A goal the viewer sees, and its win as it is now. */
async function current(c: C) {
    const row = await visible(c)
    if (!row) return undefined
    const today = todayIn(zoneOf(c)),
        live = standingOf(row, await runsFor(c.env.DB, [row], today), today)
    return { row, live, win: winOf(row, live) }
}

groupTargetWrites.post('/group-targets/:id/undo', async c => {
    const body = shownWin.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const found = await current(c)
    if (!found) return c.json(missing, 404)
    const { row, live, win } = found,
        { kind } = row.goal.target,
        db = c.env.DB,
        viewer = c.var.athleteId,
        { day } = body.data
    if (!managed(c, row)) return c.json({ error: 'Forbidden' }, 403)
    // What was run is never shown with a win of the group.
    if (win?.day !== day || body.data.value !== null) return c.json(changed, 409)
    // Only the win that was shown, which may not be saved yet, and not another that came in since.
    const shown = `${manages} AND (reached IS NULL OR reached=?3)`
    // With nobody in it, only weeks that were settled can still reach a goal.
    const settled = !row.people.length && !!live.win
    const results = await db.batch([
        // For a goal that one run does: the run of whoever did it last no longer counts. A total is simply counted again.
        ...(win.run && (kind === 'speed' || kind === 'single')
            ? [
                  db
                      .prepare(
                          `INSERT OR IGNORE INTO target_exclusions
            SELECT t.id,a.id FROM targets t, activities a WHERE t.id=?1 AND a.id=?4 AND t.${shown}`,
                      )
                      .bind(row.id, viewer, day, win.run),
              ]
            : []),
        db
            .prepare(`UPDATE target_members SET seen=0 WHERE target IN (SELECT id FROM targets WHERE id=?1 AND ${shown})`)
            .bind(row.id, viewer, day),
        db.prepare(`UPDATE targets SET reached=NULL,value=NULL,run=NULL,streak=0 WHERE id=?1 AND ${shown}`).bind(row.id, viewer, day),
        // Whoever left while it was reached did not delete it.
        ...(settled
            ? []
            : [
                  db
                      .prepare(
                          `DELETE FROM targets WHERE id=?1 AND reached IS NULL AND ${manages}
            AND NOT EXISTS(SELECT 1 FROM target_members WHERE target=?1)`,
                      )
                      .bind(row.id, viewer),
              ]),
    ])
    if (!results.at(settled ? -1 : -2)!.meta.changes) return c.json(changed, 409)
    const after = await current(c)
    return c.json({ reached: !!after?.win, ...(after ? {} : { deleted: true }) })
})

groupTargetWrites.post('/group-targets/:id/seen', async c => {
    if (!empty.safeParse(c.var.input).success) return c.json(invalid, 400)
    const found = await current(c),
        db = c.env.DB,
        viewer = c.var.athleteId
    if (!found?.row.people.some(({ id }) => id === viewer)) return c.json(missing, 404)
    const { row, live } = found
    // Someone who has been told of a win keeps it, even if the job that saves them has not run yet.
    const results = await db.batch([
        ...saving(db, row, live),
        db
            .prepare(
                `UPDATE target_members SET seen=1 WHERE target IN (SELECT id FROM targets WHERE id=?1 AND reached IS NOT NULL
            AND ${inGroup}) AND owner=?2`,
            )
            .bind(row.id, viewer),
    ])
    return results.at(-1)!.meta.changes ? c.json({ ok: true }) : c.json(changed, 409)
})

groupTargetWrites.post('/group-targets/:id/delete', async c => {
    if (!empty.safeParse(c.var.input).success) return c.json(invalid, 400)
    const change = await c.env.DB.prepare(`DELETE FROM targets WHERE id=?1 AND ${manages}`).bind(c.req.param('id'), c.var.athleteId).run()
    return change.meta.changes ? c.json({ ok: true }) : refused(c)
})
