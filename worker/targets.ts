/** Goals other than the race. Progress is counted fresh from the runs each time, and only a win is kept. */
import { Hono } from 'hono'
import { z } from 'zod'
import { standing, type Run, type TargetStatus } from '../src/analysis/targets'
import { analysisVersion } from '../src/analysis/workout'
import { SportSchema, targetLimit, TargetSchema, type Target } from '../src/data'
import { isRun, shift, todayIn } from '../src/metrics'
import type { ContextEnv } from './app'
import { shareTargets } from './privacy'
import { roster } from './reads'

/** How far back and ahead a goal may start. */
const startDays = {back:1095, ahead:366} as const
const missing = {error:'Not found'}
const invalid = {error:'Invalid request'}
const runSports = SportSchema.options.filter(isRun)

type Stored = {id:string, owner:string, target:Target, excluded:Set<string>, streak:number,
    reached:string|null, value:number|null, run:string|null, marked:number, seen:number}
type Counted = Run & {waiting:boolean}

async function stored(db:D1Database, where:string, ...values:unknown[]):Promise<Stored[]> {
    const {results} = await db.prepare(`SELECT t.id,t.owner,t.data,t.streak,t.reached,t.value,t.run,t.marked,t.seen,
        (SELECT json_group_array(x.run) FROM target_exclusions x WHERE x.target=t.id) excluded
        FROM targets t WHERE t.owner IS NOT NULL AND ${where} ORDER BY t.owner,t.created,t.id`).bind(...values)
        .all<Omit<Stored,'target'|'excluded'> & {data:string, excluded:string}>()
    return results.map(({data,excluded,...row}) =>
        ({...row, target:TargetSchema.parse(JSON.parse(data)), excluded:new Set(JSON.parse(excluded) as string[])}))
}

/** Runs from a day on, oldest first. Those still waiting for review do not count. */
async function runsOf(db:D1Database, owner:string, from:string, to:string):Promise<Counted[]> {
    const {results} = await db.prepare(`SELECT a.id,a.day,a.start startedAt,a.duration durationSec,
        json_extract(a.summary,'$.distanceM') distanceM,json_extract(a.summary,'$.elevationGainM') climbM,
        json_extract(a.summary,'$.treadmill') treadmill,json_extract(n.data,'$.bestTimes') bestTimes,
        a.object_key IS NOT NULL AND coalesce(n.version,0)<? waiting
        FROM activities a LEFT JOIN analysis n ON n.activity=a.id WHERE a.owner=? AND a.pending=0 AND a.day BETWEEN ? AND ?
        AND a.sport IN (SELECT value FROM json_each(?)) ORDER BY a.day,a.start,a.id`)
        .bind(analysisVersion,owner,from,to,JSON.stringify(runSports))
        .all<{id:string,day:string,startedAt:number,durationSec:number,distanceM:number|null,climbM:number|null,treadmill:number|null,
            bestTimes:string|null,waiting:number}>()
    return results.map(({id,day,startedAt,durationSec,distanceM,climbM,treadmill,bestTimes,waiting}) => ({id,day,startedAt,durationSec,
        distanceM:distanceM ?? undefined, climbM:climbM ?? undefined, treadmill:!!treadmill, waiting:!!waiting,
        ...(bestTimes ? {bestTimes:JSON.parse(bestTimes) as Run['bestTimes']} : {})}))
}

const earliest = (list:{target:Target}[]) => list.reduce((day,{target}) => target.start < day ? target.start : day,'9999-12-31')
const counted = (row:Stored, runs:Counted[], today:string) =>
    standing(row.target,runs.filter(run => !row.excluded.has(run.id)),today)

/** The saved win, unless the runs now show an earlier one. What the owner marked stands. */
function winOf(row:Stored, live:ReturnType<typeof standing>) {
    if (row.reached !== null && (row.marked || !live.win || row.reached <= live.win.day))
        return {day:row.reached, value:row.value, run:row.run, marked:!!row.marked}
    return live.win && {...live.win, marked:false}
}

function statusOf(row:Stored, runs:Counted[], today:string):TargetStatus {
    const {target} = row, live = counted(row,runs,today), win = winOf(row,live)
    return {
        id:row.id, target, current:live.current, week:live.week ?? null,
        streak:target.kind === 'habit' ? Math.max(row.streak,live.bestStreak ?? 0) : null,
        reached:win && {day:win.day, value:win.value, marked:win.marked},
        checking:target.kind === 'speed' && runs.some(run => run.waiting && run.day >= target.start && (!target.end || run.day <= target.end)),
        seen:!!row.seen,
    }
}

/** An athlete's local day can be a day ahead. A date further on is a mistake of the watch. */
const runsFor = (db:D1Database, owner:string, list:{target:Target}[], today:string) =>
    list.length ? runsOf(db,owner,earliest(list),shift(today,1)) : []

/** Saves wins and best streaks. The pages work out their own, so nothing waits for this. */
export async function recordTargets(db:D1Database, now = new Date(), only?:string):Promise<number> {
    // A day ahead, so that a run dated tomorrow somewhere counts. A week missed a day early makes no win.
    const today = shift(todayIn(undefined,now),1)
    const byOwner = new Map<string,Stored[]>()
    for (const row of await (only === undefined ? stored(db,'t.marked=0') : stored(db,'t.marked=0 AND t.owner=?',only))) byOwner.set(row.owner,[...byOwner.get(row.owner) ?? [],row])
    let saved = 0
    for (const [owner,list] of byOwner) {
        const runs = await runsFor(db,owner,list,today)
        const changes = list.flatMap(row => {
            const {win,bestStreak = 0} = counted(row,runs,today)
            return [
                ...(win && (row.reached === null || win.day < row.reached) ? [db.prepare(`UPDATE targets SET reached=?2,value=?3,run=?4
                    WHERE id=?1 AND marked=0 AND (reached IS NULL OR reached>?2)
                    AND NOT EXISTS(SELECT 1 FROM target_exclusions WHERE target=?1 AND run=?4)`)
                    .bind(row.id,win.day,win.value,win.run)] : []),
                ...(bestStreak > row.streak ? [db.prepare('UPDATE targets SET streak=max(streak,?) WHERE id=?')
                    .bind(bestStreak,row.id)] : []),
            ]
        })
        if (changes.length) saved += (await db.batch(changes)).reduce((sum,result) => sum+result.meta.changes,0)
    }
    return saved
}

export const targetReads = new Hono<ContextEnv>()

targetReads.get('/targets', async c => {
    const viewer = c.var.athleteId, db = c.env.DB, athlete = c.req.query('athlete') ?? viewer
    const scope = await roster(db,viewer,c.req.query('group'))
    const member = scope?.members.find(m => m.id === athlete)
    if (!member || (!member.access.own && member.visibility !== 'group')) return c.json(missing,404)
    const today = todayIn(c.req.header('X-Split-Zone'))
    const list = await stored(db,'t.owner=?',athlete), runs = await runsFor(db,athlete,list,today)
    return c.json({
        targets:shareTargets(list.map(row => statusOf(row,runs,today)),member.access),
        standing:member.access.trends.has('workouts'),
    })
})

/** JSON changes, mounted behind the same Origin, viewer and content type checks as account changes. */
export const targetWrites = new Hono<ContextEnv>()
const empty = z.strictObject({})

targetWrites.post('/targets', async c => {
    const body = TargetSchema.safeParse(c.var.input)
    if (!body.success) return c.json(invalid,400)
    const target = body.data, db = c.env.DB, owner = c.var.athleteId, today = todayIn(c.req.header('X-Split-Zone'))
    const end = target.kind === 'habit' ? undefined : target.end
    if (target.start < shift(today,-startDays.back) || target.start > shift(today,startDays.ahead)
        || end && (end < target.start || end < today)) return c.json(invalid,400)
    // A goal that is already met is not a win. The form offers to count from today instead.
    const {win} = standing(target,await runsFor(db,owner,[{target}],today),today)
    if (win) return c.json({met:{day:win.day,value:win.value}})
    // A win that is not saved yet must not take up one of the places.
    await recordTargets(db,undefined,owner)
    const id = crypto.randomUUID()
    const added = await db.prepare(`INSERT INTO targets(id,owner,data,created) SELECT ?1,?2,?3,?4
        WHERE (SELECT count(*) FROM targets WHERE owner=?2 AND reached IS NULL)<${targetLimit}`)
        .bind(id,owner,JSON.stringify(target),Date.now()).run()
    return added.meta.changes ? c.json({id},201) : c.json({error:'Too many goals'},409)
})

targetWrites.post('/targets/:id/mark', async c => {
    const body = z.strictObject({day:z.iso.date()}).safeParse(c.var.input)
    if (!body.success || body.data.day > todayIn(c.req.header('X-Split-Zone'))) return c.json(invalid,400)
    const change = await c.env.DB.prepare(`UPDATE targets SET reached=?3,value=NULL,run=NULL,marked=1,seen=1
        WHERE id=?1 AND owner=?2 AND reached IS NULL AND json_extract(data,'$.kind')='speed'
        AND ?3>=json_extract(data,'$.start') AND ?3<=coalesce(json_extract(data,'$.end'),?3)`)
        .bind(c.req.param('id'),c.var.athleteId,body.data.day).run()
    return change.meta.changes ? c.json({ok:true}) : c.json(invalid,400)
})

/** One of the athlete's own goals and its win as it is now. */
async function current(db:D1Database, owner:string, id:string, today:string) {
    const [row] = await stored(db,'t.owner=? AND t.id=?',owner,id)
    return row && {row, win:winOf(row,counted(row,await runsFor(db,owner,[row],today),today))}
}
const changed = {error:'Changed'}

targetWrites.post('/targets/:id/undo', async c => {
    // The win as it was shown, so that nobody takes back one that arrived since.
    const body = z.strictObject({day:z.iso.date(),value:z.number().nullable()}).safeParse(c.var.input)
    if (!body.success) return c.json(invalid,400)
    const db = c.env.DB, owner = c.var.athleteId, today = todayIn(c.req.header('X-Split-Zone'))
    const read = () => current(db,owner,c.req.param('id'),today)
    const before = await read()
    if (!before) return c.json(missing,404)
    const {row,win} = before, {kind} = row.target
    if (win?.day !== body.data.day || win.value !== body.data.value) return c.json(changed,409)
    await db.batch([
        // A goal that one run reaches: that run no longer counts for it. A total is simply counted again.
        ...(win.run && (kind === 'speed' || kind === 'single') ? [db.prepare(`INSERT OR IGNORE INTO target_exclusions
            SELECT ?1,id FROM activities WHERE id=?2 AND owner=?3`).bind(row.id,win.run,owner)] : []),
        db.prepare('UPDATE targets SET reached=NULL,value=NULL,run=NULL,marked=0,seen=0,streak=0 WHERE id=?').bind(row.id),
    ])
    return c.json({reached:!!(await read())?.win})
})

targetWrites.post('/targets/:id/seen', async c => {
    if (!empty.safeParse(c.var.input).success) return c.json(invalid,400)
    const db = c.env.DB, found = await current(db,c.var.athleteId,c.req.param('id'),todayIn(c.req.header('X-Split-Zone')))
    if (!found) return c.json(missing,404)
    const {row,win} = found
    if (!win) return c.json(changed,409)
    // Someone who has been told of a win keeps it, even if the job that saves them has not run yet.
    await db.prepare(`UPDATE targets SET seen=1,reached=?2,value=?3,run=?4 WHERE id=?1
        AND NOT EXISTS(SELECT 1 FROM target_exclusions WHERE target=?1 AND run=?4)`).bind(row.id,win.day,win.value,win.run).run()
    return c.json({ok:true})
})

targetWrites.post('/targets/:id/delete', async c => {
    if (!empty.safeParse(c.var.input).success) return c.json(invalid,400)
    const change = await c.env.DB.prepare('DELETE FROM targets WHERE id=? AND owner=?')
        .bind(c.req.param('id'),c.var.athleteId).run()
    return change.meta.changes ? c.json({ok:true}) : c.json(missing,404)
})
