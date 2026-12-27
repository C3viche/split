/** The races and weekly distance a member is after, kept together in users.goal. */
import { Hono, type Context } from 'hono'
import { z } from 'zod'
import {
    CourseInputSchema,
    FigureInputSchema,
    FuelInputSchema,
    RaceInputSchema,
    raceLimit,
    RunnerInputSchema,
    WeeklyInputSchema,
} from '../src/data'
import { todayIn } from '../src/metrics'
import { isAhead, readPlan, withMain, withoutRace, writePlan, type Plan } from '../src/races'
import type { ContextEnv } from './app'

/** JSON changes, mounted behind the same Origin, viewer and content type checks as account changes. */
export const raceWrites = new Hono<ContextEnv>()
const invalid = { error: 'Invalid request' },
    missing = { error: 'Not found' }
const empty = z.strictObject({})

/** Changes the plan as it is now. Someone else's change in between is read and built on, never overwritten. */
async function change(c: Context<ContextEnv>, edit: (plan: Plan) => Plan | Response) {
    const db = c.env.DB,
        owner = c.var.athleteId
    for (let tries = 0; tries < 5; tries++) {
        const before = await db.prepare('SELECT goal FROM users WHERE athlete_id=?').bind(owner).first<string | null>('goal')
        const next = edit(readPlan(before))
        if (next instanceof Response) return next
        const saved = await db
            .prepare('UPDATE users SET goal=? WHERE athlete_id=? AND goal IS ?')
            .bind(writePlan(next), owner, before)
            .run()
        if (saved.meta.changes) return
    }
    return c.json({ error: 'Busy' }, 503)
}
const today = (c: Context<ContextEnv>) => todayIn(c.req.header('X-Split-Zone'))

raceWrites.post('/goal', async c => {
    const body = WeeklyInputSchema.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    return (await change(c, plan => ({ ...plan, weeklyDistanceM: body.data.weeklyDistanceM ?? undefined }))) ?? c.json({ ok: true })
})

raceWrites.post('/runner', async c => {
    const body = RunnerInputSchema.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    return (await change(c, plan => ({ ...plan, runner: body.data.runner }))) ?? c.json({ ok: true })
})

raceWrites.post('/figure', async c => {
    const body = FigureInputSchema.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    return (await change(c, plan => ({ ...plan, figure: body.data.figure }))) ?? c.json({ ok: true })
})

raceWrites.post('/races', async c => {
    const body = z.strictObject({ race: RaceInputSchema, main: z.boolean() }).safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const race = { ...body.data.race, id: crypto.randomUUID() }
    return (
        (await change(c, plan => {
            if (plan.races.length >= raceLimit) return c.json({ error: 'Too many races' }, 409)
            const races = [...plan.races, race]
            // The first race ahead is the main one, whether or not older ones are still listed.
            const main = body.data.main || !plan.races.some(other => isAhead(other, today(c)))
            return { ...plan, races: main ? withMain(races, race.id) : races }
        })) ?? c.json({ id: race.id }, 201)
    )
})

/** Changes one race, if it is still there. */
const changeRace = async (c: Context<ContextEnv>, edit: (races: Plan['races'], id: string) => Plan['races']) => {
    const id = c.req.param('id')!
    return (
        (await change(c, plan =>
            plan.races.some(race => race.id === id) ? { ...plan, races: edit(plan.races, id) } : c.json(missing, 404),
        )) ?? c.json({ ok: true })
    )
}

raceWrites.post('/races/:id', async c => {
    const body = z.strictObject({ race: RaceInputSchema }).safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    // The form replaces the race itself. What was chosen on its course stays.
    return changeRace(c, (races, id) =>
        races.map(({ course, fuel, ...race }) => ({
            ...(race.id === id ? { ...body.data.race, id } : race),
            ...(course ? { course } : {}),
            ...(fuel ? { fuel } : {}),
        })),
    )
})

raceWrites.post('/races/:id/course', async c => {
    const body = CourseInputSchema.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const course = body.data.course ?? undefined
    return changeRace(c, (races, id) => races.map(race => (race.id === id ? { ...race, course } : race)))
})

raceWrites.post('/races/:id/fuel', async c => {
    const body = FuelInputSchema.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const fuel = body.data.fuel.toSorted((a, b) => a.at - b.at)
    return changeRace(c, (races, id) => races.map(race => (race.id === id ? { ...race, fuel: fuel.length ? fuel : undefined } : race)))
})

raceWrites.post('/races/:id/main', async c => (empty.safeParse(c.var.input).success ? changeRace(c, withMain) : c.json(invalid, 400)))

raceWrites.post('/races/:id/delete', async c =>
    empty.safeParse(c.var.input).success ? changeRace(c, (races, id) => withoutRace(races, id, today(c))) : c.json(invalid, 400),
)
