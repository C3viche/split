/** The races and weekly distance a member is after, kept together in users.goal. */
import { Hono, type Context } from 'hono'
import { z } from 'zod'
import {
    CourseInputSchema,
    FigureInputSchema,
    FuelInputSchema,
    RacedInputSchema,
    RaceInputSchema,
    raceLimit,
    raceSports,
    RunnerInputSchema,
    WeeklyInputSchema,
    type Sport,
} from '../src/data'
import { disciplineOf } from '../src/analysis/sports'
import { todayIn } from '../src/metrics'
import {
    fitting,
    isAhead,
    linkedOnly,
    readPlan,
    withMain,
    withoutRace,
    withoutWorkout,
    writePlan,
    type Plan,
    type Race,
} from '../src/races'
import type { ContextEnv } from './app'

/** JSON changes, mounted behind the same Origin, viewer and content type checks as account changes. */
export const raceWrites = new Hono<ContextEnv>()
const invalid = { error: 'Invalid request' },
    missing = { error: 'Not found' }
const empty = z.strictObject({})

/** The member's plan. A race whose workout is gone has none. */
export async function planOf(db: D1Database, owner: string, goal: string | null): Promise<Plan> {
    const plan = readPlan(goal),
        linked = plan.races.flatMap(race => race.activity ?? [])
    if (!linked.length) return plan
    const { results } = await db
        .prepare('SELECT id FROM activities WHERE owner=? AND pending=0 AND id IN (SELECT value FROM json_each(?))')
        .bind(owner, JSON.stringify(linked))
        .all<{ id: string }>()
    return { ...plan, races: linkedOnly(plan.races, new Set(results.map(({ id }) => id))) }
}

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
    const next = body.data.race
    // The form replaces the race itself. What was chosen on its course stays, and so does its workout while it fits.
    return changeRace(c, (races, id) =>
        races.map(race => {
            if (race.id !== id) return race
            const { course, fuel, activity, afterwards } = race
            const fits = race.date === next.date && (race.sport ?? 'run') === (next.sport ?? 'run')
            return {
                ...next,
                id,
                ...(course ? { course } : {}),
                ...(fuel ? { fuel } : {}),
                ...(fits && activity ? { activity } : {}),
                ...(fits && afterwards ? { afterwards } : {}),
            }
        }),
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

raceWrites.post('/activities/:id/race', async c => {
    const body = RacedInputSchema.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const activity = c.req.param('id'),
        owner = c.var.athleteId,
        db = c.env.DB
    const workout = await db
        .prepare('SELECT day,sport FROM activities WHERE id=? AND owner=? AND pending=0')
        .bind(activity, owner)
        .first<{ day: string; sport: Sport }>()
    const sport = workout && raceSports.find(sport => sport === disciplineOf[workout.sport])
    if (!sport) return c.json(missing, 404)
    const { day } = workout,
        input = body.data
    const others = await db
        .prepare('SELECT id FROM activities WHERE owner=? AND day=? AND pending=0')
        .bind(owner, day)
        .all<{ id: string }>()
    const stored = new Set(others.results.map(({ id }) => id))
    const made: { id: string; added: boolean } = { id: crypto.randomUUID(), added: false }
    const refused = await change(c, plan => {
        const known = plan.races.find(race => race.activity === activity)
        made.added = !known && !('race' in input)
        if (known) {
            made.id = known.id
            return plan
        }
        if ('race' in input) {
            made.id = input.race
            // A race whose workout is gone waits for another one.
            if (!fitting(linkedOnly(plan.races, stored), day, sport).some(race => race.id === made.id)) return c.json(missing, 404)
            return { ...plan, races: plan.races.map(race => (race.id === made.id ? { ...race, activity } : race)) }
        }
        if (plan.races.length >= raceLimit) return c.json({ error: 'Too many races' }, 409)
        const race: Race = { ...input, id: made.id, date: day, ...(sport === 'run' ? {} : { sport }), activity, afterwards: true }
        return { ...plan, races: [...plan.races, race] }
    })
    return refused ?? c.json({ id: made.id }, made.added ? 201 : 200)
})

raceWrites.post('/activities/:id/race/undo', async c => {
    if (!empty.safeParse(c.var.input).success) return c.json(invalid, 400)
    const activity = c.req.param('id')
    return (
        (await change(c, plan =>
            plan.races.some(race => race.activity === activity)
                ? { ...plan, races: withoutWorkout(plan.races, activity) }
                : c.json(missing, 404),
        )) ?? c.json({ ok: true })
    )
})
