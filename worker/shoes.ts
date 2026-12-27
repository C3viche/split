/** The viewer's shoes. What each pair has run is counted fresh every time, so a run that changes or goes needs no upkeep. */
import { Hono } from 'hono'
import { z } from 'zod'
import { SportSchema } from '../src/data'
import { isRun, todayIn } from '../src/metrics'
import { readPlan } from '../src/races'
import { ShoeInputSchema, ShoeLabelSchema, ShoeRackSchema, ShoeSchema, type Shoe, type ShoeRack } from '../src/shoeData'
import { labelKey, labelsOfRuns, type PlannedRun } from '../src/shoeLabels'
import type { ContextEnv } from './app'

const missing = { error: 'Not found' },
    invalid = { error: 'Invalid request' }
const runSports = JSON.stringify(SportSchema.options.filter(isRun))

interface Stored {
    /** In the order they were added. */
    shoes: Pick<Shoe, 'id' | 'name' | 'startM' | 'limitM' | 'retired' | 'labels'>[]
    /** Which pair is usual from a day on, oldest first. It is the usual one for Training. */
    usual: { day: string; shoe: string }[]
    /** The same for every other label, by its key. Without a shoe, none is usual for it from that day on. */
    labelled: { label: string; day: string; shoe: string | null }[]
    /** Recorded runs, oldest first. `chosen` is 1 for one with a choice of its own, which may be no pair. */
    runs: { id: string; day: string; distanceM: number | null; chosen: number; shoe: string | null }[]
    /** Typed runs. */
    typed: { day: string; distanceM: number; shoe: string | null }[]
    /** Days with a race that is run, from the list of races. */
    raceDays: Set<string>
    /** The runs planned for a day inside a plan. */
    planned: Map<string, PlannedRun[]>
}

/** Every pair with all it has run, and which pair each run was worn on. */
export function rackOf({ shoes, usual, labelled, runs, typed, raceDays, planned }: Stored, today: string): ShoeRack {
    const retired = new Map(shoes.map(shoe => [shoe.id, shoe.retired]))
    const turns = new Map<string, { day: string; shoe: string | null }[]>([['training', usual]])
    for (const { label, ...turn } of labelled) turns.set(label, [...(turns.get(label) ?? []), turn])
    /** A usual pair is worn through the day it is put away. From then on there is none until another is chosen. */
    const usualOn = (day: string, key: string) => {
        const shoe = turns.get(key)?.findLast(from => from.day <= day)?.shoe
        const last = shoe && retired.get(shoe)
        return last && day > last ? null : shoe
    }
    /** The pair written down for a day whose run was recorded as well: of several, that of the typed run closest in length. */
    const noted = (day: string, distanceM: number) => {
        const gap = (run: Stored['typed'][number]) => Math.abs(run.distanceM - distanceM)
        return typed.filter(run => run.day === day && run.shoe && retired.has(run.shoe)).sort((a, b) => gap(a) - gap(b))[0]?.shoe
    }
    const recorded = new Set(runs.map(run => run.day))
    /** `own` is the pair chosen or typed for a run, or null for no pair. Undefined leaves it to the usual ones. */
    const counted: { day: string; activity: string | null; distanceM: number; own?: string | null }[] = [
        ...runs.map(({ id, day, distanceM, chosen, shoe }) => ({
            ...{ day, activity: id, distanceM: distanceM ?? 0 },
            own: chosen ? shoe : (noted(day, distanceM ?? 0) ?? undefined),
        })),
        // The same rule as actuals() in plan.ts: what was recorded takes the place of what was typed that day.
        ...typed
            .filter(({ day }) => !recorded.has(day))
            .map(({ day, distanceM, shoe }) => ({ day, activity: null, distanceM, own: shoe ?? undefined })),
    ]
    const days = new Map<string, typeof counted>()
    for (const run of counted) {
        const others = days.get(run.day)
        if (others) others.push(run)
        else days.set(run.day, [run])
    }
    const worn = [...days]
        .sort(([a], [b]) => a.localeCompare(b))
        .flatMap(([day, ofDay]) => {
            const kinds = labelsOfRuns(
                ofDay.map(run => run.distanceM),
                planned.get(day) ?? [],
                raceDays.has(day),
            )
            return ofDay.flatMap(({ activity, distanceM, own }, i) => {
                const pairs = own === undefined ? [...kinds[i]!, 'training'].map(key => usualOn(day, key)) : [own]
                const shoe = pairs.find(Boolean)
                // A typed run may name a pair that is not theirs, and that counts for none.
                return shoe && retired.has(shoe) ? [{ day, activity, shoe, distanceM }] : []
            })
        })
    const sums = new Map<string, { distanceM: number; runs: number }>()
    for (const { shoe, distanceM } of worn) {
        const sum = sums.get(shoe)
        sums.set(shoe, { distanceM: (sum?.distanceM ?? 0) + distanceM, runs: (sum?.runs ?? 0) + 1 })
    }
    return {
        shoes: shoes.map(shoe => {
            const { distanceM = 0, runs = 0 } = sums.get(shoe.id) ?? {}
            const isUsual = (label: string) => !shoe.retired && usualOn(today, labelKey(label)) === shoe.id
            return {
                ...shoe,
                ...{ usual: isUsual('Training'), usualFor: shoe.labels.filter(isUsual) },
                ...{ distanceM: shoe.startM + distanceM, runs },
            }
        }),
        worn,
    }
}

const labelsIn = (json: string) => z.array(z.string()).parse(JSON.parse(json))

async function rack(db: D1Database, owner: string, today: string): Promise<ShoeRack> {
    const [shoes, usual, labelled, runs, typed, goal, plans] = await db.batch([
        db
            .prepare('SELECT id,name,start_m startM,limit_m limitM,retired,labels FROM shoes WHERE owner=? ORDER BY created,rowid')
            .bind(owner),
        db.prepare('SELECT day,shoe FROM shoe_defaults WHERE owner=? ORDER BY day').bind(owner),
        db.prepare('SELECT label,day,shoe FROM shoe_label_defaults WHERE owner=? ORDER BY day').bind(owner),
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
        db.prepare('SELECT goal FROM users WHERE athlete_id=?').bind(owner),
        db
            .prepare(
                `SELECT p.day,item.value->>'type' type,item.value->>'$.distanceM.min' min,item.value->>'$.distanceM.max' max
                FROM plan_days p,json_each(p.data,'$.sessions') item WHERE p.owner=?1 AND item.value->>'sport'='run'
                AND EXISTS(SELECT 1 FROM blocks b WHERE b.owner=?1 AND p.day BETWEEN b.start_day AND b.end_day) ORDER BY p.day,item.key`,
            )
            .bind(owner),
    ])
    const rows = <T>(answer: D1Result | undefined) => (answer?.results ?? []) as T[]
    const { races } = readPlan(rows<{ goal: string | null }>(goal)[0]?.goal ?? null)
    const planned = new Map<string, PlannedRun[]>()
    for (const { day, type, min, max } of rows<{ day: string; type: string | null; min: number | null; max: number | null }>(plans)) {
        const run = { ...(type && { type }), ...(min !== null && max !== null && { distanceM: { min, max } }) }
        planned.set(day, [...(planned.get(day) ?? []), run])
    }
    return rackOf(
        {
            shoes: rows<Omit<Shoe, 'labels'> & { labels: string }>(shoes).map(shoe => ({ ...shoe, labels: labelsIn(shoe.labels) })),
            ...{ usual: rows(usual), labelled: rows(labelled), runs: rows(runs), typed: rows(typed), planned },
            raceDays: new Set(races.flatMap(({ date, sport = 'run' }) => (date && sport === 'run' ? [date] : []))),
        },
        today,
    )
}

export const shoeReads = new Hono<ContextEnv>()

const UnlabelledSchema = ShoeSchema.omit({ labels: true, usualFor: true })
const window = z.object({ from: z.iso.date(), to: z.iso.date() }).refine(({ from, to }) => from <= to)

/**
 * All of the viewer's pairs, and the runs from `from` through `to` each was worn on. It takes no athlete. A page from before
 * the labels refuses fields it does not know, so they are only sent to one that asks for them.
 */
shoeReads.get('/shoes', async c => {
    const query = window.safeParse(c.req.query())
    if (!query.success) return c.json(invalid, 400)
    const { from, to } = query.data
    const { shoes, worn } = await rack(c.env.DB, c.var.athleteId, todayIn(c.req.header('X-Split-Zone')))
    const answer = ShoeRackSchema.parse({ shoes, worn: worn.filter(({ day }) => day >= from && day <= to) })
    if (c.req.query('labels')) return c.json(answer)
    return c.json({ ...answer, shoes: answer.shoes.map(shoe => UnlabelledSchema.parse(shoe)) })
})

/** JSON changes, mounted behind the same Origin, viewer and content type checks as account changes. */
export const shoeWrites = new Hono<ContextEnv>()
const empty = z.strictObject({})

shoeWrites.post('/shoes', async c => {
    const body = ShoeInputSchema.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const { name, startM, limitM, labels = ['Training'] } = body.data,
        id = crypto.randomUUID()
    await c.env.DB.prepare('INSERT INTO shoes(id,owner,name,start_m,limit_m,labels,created) VALUES(?,?,?,?,?,?,?)')
        .bind(id, c.var.athleteId, name, startM, limitM, JSON.stringify(labels), Date.now())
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

/** A label taken off ends the pair's turn as the usual one for it from today. The usual Training pair has to keep that one. */
shoeWrites.post('/shoes/:id', async c => {
    const body = ShoeInputSchema.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const { name, startM, limitM, labels } = body.data,
        db = c.env.DB,
        owner = c.var.athleteId,
        id = c.req.param('id'),
        text = labels ? JSON.stringify(labels) : null,
        keys = labels?.map(labelKey)
    const [found, change] = await db.batch([
        db.prepare('SELECT 1 FROM shoes WHERE id=? AND owner=?').bind(id, owner),
        db
            .prepare(
                `UPDATE shoes SET name=?3,start_m=?4,limit_m=?5,labels=coalesce(?6,labels) WHERE owner=?1 AND id=?2
                AND (?7 OR ?2 IS NOT (SELECT shoe FROM shoe_defaults WHERE owner=?1 ORDER BY day DESC LIMIT 1))`,
            )
            .bind(owner, id, name, startM, limitM, text, Number(!keys || keys.includes('training'))),
        // Nothing is left out when the change above was refused, because the pair does not have these labels then.
        ...(keys
            ? [
                  db
                      .prepare(
                          `INSERT INTO shoe_label_defaults(owner,label,day,shoe)
                SELECT owner,label,max(day,?3),NULL FROM shoe_label_defaults d WHERE owner=?1 AND shoe=?2
                AND label NOT IN (SELECT value FROM json_each(?4))
                AND NOT EXISTS(SELECT 1 FROM shoe_label_defaults WHERE owner=?1 AND label=d.label AND day>d.day)
                AND EXISTS(SELECT 1 FROM shoes WHERE owner=?1 AND id=?2 AND labels=?5)
                ON CONFLICT(owner,label,day) DO UPDATE SET shoe=NULL`,
                      )
                      .bind(owner, id, todayIn(c.req.header('X-Split-Zone')), JSON.stringify(keys), text),
              ]
            : []),
    ])
    if (!found?.results.length) return c.json(missing, 404)
    return change?.meta.changes ? c.json({ ok: true }) : c.json({ error: 'Usual Training pair' }, 409)
})

/**
 * Makes a pair the usual one for one of its labels from a day on, in place of any chosen since. Earlier runs keep the pair
 * that was usual then. A page from before the labels names none, and means Training.
 */
shoeWrites.post('/shoes/:id/usual', async c => {
    const body = z.strictObject({ from: z.iso.date(), label: ShoeLabelSchema.default('Training') }).safeParse(c.var.input)
    if (!body.success || body.data.from > todayIn(c.req.header('X-Split-Zone'))) return c.json(invalid, 400)
    const { from } = body.data,
        label = labelKey(body.data.label),
        db = c.env.DB,
        owner = c.var.athleteId,
        id = c.req.param('id')
    const shoe = await db
        .prepare('SELECT retired,labels FROM shoes WHERE id=? AND owner=?')
        .bind(id, owner)
        .first<{ retired: string | null; labels: string }>()
    if (!shoe) return c.json(missing, 404)
    if (shoe.retired || !labelsIn(shoe.labels).some(own => labelKey(own) === label)) return c.json(invalid, 400)
    await db.batch(
        label === 'training'
            ? [
                  db.prepare('DELETE FROM shoe_defaults WHERE owner=? AND day>=?').bind(owner, from),
                  db.prepare('INSERT INTO shoe_defaults(owner,day,shoe) VALUES(?,?,?)').bind(owner, from, id),
              ]
            : [
                  db.prepare('DELETE FROM shoe_label_defaults WHERE owner=? AND label=? AND day>=?').bind(owner, label, from),
                  db.prepare('INSERT INTO shoe_label_defaults(owner,label,day,shoe) VALUES(?,?,?,?)').bind(owner, label, from, id),
              ],
    )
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
