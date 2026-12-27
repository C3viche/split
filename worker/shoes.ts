/** The viewer's shoes. What each pair has run is counted fresh every time, so a run that changes or goes needs no upkeep. */
import { Hono } from 'hono'
import { z } from 'zod'
import { SportSchema } from '../src/data'
import { isRun, todayIn } from '../src/metrics'
import { ShoeInputSchema, ShoeRackSchema, type Shoe, type ShoeRack } from '../src/shoeData'
import type { ContextEnv } from './app'

const missing = { error: 'Not found' },
    invalid = { error: 'Invalid request' }
const runSports = JSON.stringify(SportSchema.options.filter(isRun))

interface Stored {
    /** In the order they were added. */
    shoes: Pick<Shoe, 'id' | 'name' | 'startM' | 'limitM' | 'retired'>[]
    /** Which pair is usual from a day on, oldest first. */
    usual: { day: string; shoe: string }[]
    /** Recorded runs, oldest first. `chosen` is 1 for one with a choice of its own, which may be no pair. */
    runs: { id: string; day: string; distanceM: number | null; chosen: number; shoe: string | null }[]
    /** Typed runs. */
    typed: { day: string; distanceM: number; shoe: string | null }[]
}

/** Every pair with all it has run, and which pair each run was worn on. */
export function rackOf({ shoes, usual, runs, typed }: Stored, today: string): ShoeRack {
    const retired = new Map(shoes.map(shoe => [shoe.id, shoe.retired]))
    /** A usual pair is worn through the day it is put away. From then on there is none until another is chosen. */
    const usualOn = (day: string) => {
        const shoe = usual.findLast(from => from.day <= day)?.shoe
        const last = shoe && retired.get(shoe)
        return last && day > last ? null : shoe
    }
    /** The pair written down for a day whose run was recorded as well: of several, that of the typed run closest in length. */
    const noted = (day: string, distanceM: number) => {
        const gap = (run: Stored['typed'][number]) => Math.abs(run.distanceM - distanceM)
        return typed.filter(run => run.day === day && run.shoe && retired.has(run.shoe)).sort((a, b) => gap(a) - gap(b))[0]?.shoe
    }
    const recorded = new Set(runs.map(run => run.day))
    const worn = [
        ...runs.map(run => ({
            ...run,
            activity: run.id,
            shoe: run.chosen ? run.shoe : (noted(run.day, run.distanceM ?? 0) ?? usualOn(run.day)),
        })),
        // The same rule as actuals() in plan.ts: what was recorded takes the place of what was typed that day.
        ...typed
            .filter(({ day }) => !recorded.has(day))
            .map(run => ({ ...run, activity: null as string | null, shoe: run.shoe ?? usualOn(run.day) })),
    ]
        .flatMap(({ day, activity, shoe, distanceM }) =>
            // A typed run may name a pair that is not theirs, and that counts for none.
            shoe && retired.has(shoe) ? [{ day, activity, shoe, distanceM: distanceM ?? 0 }] : [],
        )
        .sort((a, b) => a.day.localeCompare(b.day))
    const sums = new Map<string, { distanceM: number; runs: number }>()
    for (const { shoe, distanceM } of worn) {
        const sum = sums.get(shoe)
        sums.set(shoe, { distanceM: (sum?.distanceM ?? 0) + distanceM, runs: (sum?.runs ?? 0) + 1 })
    }
    const now = usual.findLast(from => from.day <= today)?.shoe
    return {
        shoes: shoes.map(shoe => {
            const { distanceM = 0, runs = 0 } = sums.get(shoe.id) ?? {}
            return { ...shoe, usual: shoe.id === now && !shoe.retired, distanceM: shoe.startM + distanceM, runs }
        }),
        worn,
    }
}

async function rack(db: D1Database, owner: string, today: string): Promise<ShoeRack> {
    const [shoes, usual, runs, typed] = await db.batch([
        db.prepare('SELECT id,name,start_m startM,limit_m limitM,retired FROM shoes WHERE owner=? ORDER BY created,rowid').bind(owner),
        db.prepare('SELECT day,shoe FROM shoe_defaults WHERE owner=? ORDER BY day').bind(owner),
        // Without a pair there is nothing to count.
        db
            .prepare(
                `SELECT a.id,a.day,json_extract(a.summary,'$.distanceM') distanceM,r.activity IS NOT NULL chosen,r.shoe
                FROM activities a LEFT JOIN run_shoes r ON r.owner=a.owner AND r.activity=a.id
                WHERE a.owner=?1 AND a.pending=0 AND a.sport IN (SELECT value FROM json_each(?2))
                AND EXISTS(SELECT 1 FROM shoes WHERE owner=?1) ORDER BY a.day,a.start,a.id`,
            )
            .bind(owner, runSports),
        db
            .prepare(
                `SELECT l.day,item.value->>'distanceM' distanceM,item.value->>'shoe' shoe
                FROM day_logs l,json_each(l.data,'$.logged') item WHERE l.owner=? AND item.value->>'sport'='run' ORDER BY l.day,item.key`,
            )
            .bind(owner),
    ])
    const rows = <T>(answer: D1Result | undefined) => (answer?.results ?? []) as T[]
    return rackOf({ shoes: rows(shoes), usual: rows(usual), runs: rows(runs), typed: rows(typed) }, today)
}

export const shoeReads = new Hono<ContextEnv>()

const window = z.object({ from: z.iso.date(), to: z.iso.date() }).refine(({ from, to }) => from <= to)

/** All of the viewer's pairs, and the runs from `from` through `to` each was worn on. It takes no athlete. */
shoeReads.get('/shoes', async c => {
    const query = window.safeParse(c.req.query())
    if (!query.success) return c.json(invalid, 400)
    const { from, to } = query.data
    const { shoes, worn } = await rack(c.env.DB, c.var.athleteId, todayIn(c.req.header('X-Split-Zone')))
    return c.json(ShoeRackSchema.parse({ shoes, worn: worn.filter(({ day }) => day >= from && day <= to) }))
})

/** JSON changes, mounted behind the same Origin, viewer and content type checks as account changes. */
export const shoeWrites = new Hono<ContextEnv>()
const empty = z.strictObject({})

shoeWrites.post('/shoes', async c => {
    const body = ShoeInputSchema.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const { name, startM, limitM } = body.data,
        id = crypto.randomUUID()
    await c.env.DB.prepare('INSERT INTO shoes(id,owner,name,start_m,limit_m,created) VALUES(?,?,?,?,?,?)')
        .bind(id, c.var.athleteId, name, startM, limitM, Date.now())
        .run()
    return c.json({ id }, 201)
})

/** The pair of one run: another one, none, or the usual one again. */
shoeWrites.post('/shoes/wear', async c => {
    const body = z
        .strictObject({ activity: z.string().min(1), shoe: z.union([z.uuid(), z.null(), z.literal('usual')]) })
        .safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const { activity, shoe } = body.data,
        db = c.env.DB,
        owner = c.var.athleteId
    const run = 'FROM activities WHERE owner=?1 AND id=?2 AND pending=0 AND sport IN (SELECT value FROM json_each(?3))'
    if (shoe === 'usual') {
        const [found] = await db.batch([
            db.prepare('SELECT 1 ' + run).bind(owner, activity, runSports),
            db.prepare('DELETE FROM run_shoes WHERE owner=? AND activity=?').bind(owner, activity),
        ])
        return found?.results.length ? c.json({ ok: true }) : c.json(missing, 404)
    }
    const change = await db
        .prepare(
            `INSERT INTO run_shoes(owner,activity,shoe) SELECT owner,id,?4 ${run}
            AND (?4 IS NULL OR EXISTS(SELECT 1 FROM shoes WHERE owner=?1 AND id=?4))
            ON CONFLICT(owner,activity) DO UPDATE SET shoe=excluded.shoe`,
        )
        .bind(owner, activity, runSports, shoe)
        .run()
    return change.meta.changes ? c.json({ ok: true }) : c.json(missing, 404)
})

shoeWrites.post('/shoes/:id', async c => {
    const body = ShoeInputSchema.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const { name, startM, limitM } = body.data
    const change = await c.env.DB.prepare('UPDATE shoes SET name=?,start_m=?,limit_m=? WHERE id=? AND owner=?')
        .bind(name, startM, limitM, c.req.param('id'), c.var.athleteId)
        .run()
    return change.meta.changes ? c.json({ ok: true }) : c.json(missing, 404)
})

/** Makes a pair the usual one from a day on, in place of any chosen since. Earlier runs keep the pair that was usual then. */
shoeWrites.post('/shoes/:id/usual', async c => {
    const body = z.strictObject({ from: z.iso.date() }).safeParse(c.var.input)
    if (!body.success || body.data.from > todayIn(c.req.header('X-Split-Zone'))) return c.json(invalid, 400)
    const { from } = body.data,
        db = c.env.DB,
        owner = c.var.athleteId,
        id = c.req.param('id')
    const shoe = await db.prepare('SELECT retired FROM shoes WHERE id=? AND owner=?').bind(id, owner).first<{ retired: string | null }>()
    if (!shoe) return c.json(missing, 404)
    if (shoe.retired) return c.json(invalid, 400)
    await db.batch([
        db.prepare('DELETE FROM shoe_defaults WHERE owner=? AND day>=?').bind(owner, from),
        db.prepare('INSERT INTO shoe_defaults(owner,day,shoe) VALUES(?,?,?)').bind(owner, from, id),
    ])
    return c.json({ ok: true })
})

/** Puts a pair away as of a day, or with null takes it out again as if it had never been away. */
shoeWrites.post('/shoes/:id/retire', async c => {
    const body = z.strictObject({ day: z.iso.date().nullable() }).safeParse(c.var.input)
    if (!body.success || (body.data.day && body.data.day > todayIn(c.req.header('X-Split-Zone')))) return c.json(invalid, 400)
    const change = await c.env.DB.prepare('UPDATE shoes SET retired=? WHERE id=? AND owner=?')
        .bind(body.data.day, c.req.param('id'), c.var.athleteId)
        .run()
    return change.meta.changes ? c.json({ ok: true }) : c.json(missing, 404)
})

/** Only a pair added by mistake. One that has been worn is retired, so that its runs keep it. */
shoeWrites.post('/shoes/:id/delete', async c => {
    if (!empty.safeParse(c.var.input).success) return c.json(invalid, 400)
    const db = c.env.DB,
        owner = c.var.athleteId
    const { shoes } = await rack(db, owner, todayIn(c.req.header('X-Split-Zone')))
    const shoe = shoes.find(({ id }) => id === c.req.param('id'))
    if (!shoe) return c.json(missing, 404)
    if (shoe.runs) return c.json({ error: 'Pair was worn' }, 409)
    await db.prepare('DELETE FROM shoes WHERE id=? AND owner=?').bind(shoe.id, owner).run()
    return c.json({ ok: true })
})
