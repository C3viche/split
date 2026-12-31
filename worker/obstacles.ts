/** What the viewer would do at each obstacle of a race, and the pace they race with. No one else can read or change it. */
import { Hono } from 'hono'
import { AnswerInputSchema, ObstacleSchema, PaceInputSchema, SavedObstaclesSchema, type SavedObstacles } from '../src/course/spartan/data'
import type { ContextEnv } from './app'

const invalid = { error: 'Invalid request' }

export const obstacleReads = new Hono<ContextEnv>()

/** Only the viewer's own. It takes no athlete: there is no way to ask for someone else's. */
obstacleReads.get('/obstacles', async c => {
    const db = c.env.DB,
        owner = c.var.athleteId
    const [answers, pace] = await db.batch<{ obstacle: string; answer: string } & { speed_mps: number | null; loop_m: number | null }>([
        db.prepare('SELECT obstacle,answer FROM obstacle_answers WHERE owner=? ORDER BY obstacle').bind(owner),
        db.prepare('SELECT speed_mps,loop_m FROM obstacle_pace WHERE owner=?').bind(owner),
    ])
    const [own] = pace!.results
    return c.json(
        SavedObstaclesSchema.parse({
            answers: Object.fromEntries(answers!.results.map(({ obstacle, answer }) => [obstacle, answer])),
            speedMps: own?.speed_mps ?? null,
            loopM: own?.loop_m ?? null,
        }) satisfies SavedObstacles,
    )
})

/** JSON changes, mounted behind the same Origin, viewer and content type checks as account changes. */
export const obstacleWrites = new Hono<ContextEnv>()

obstacleWrites.post('/obstacles/:obstacle/answer', async c => {
    const body = AnswerInputSchema.safeParse(c.var.input),
        obstacle = ObstacleSchema.safeParse(c.req.param('obstacle'))
    if (!body.success || !obstacle.success) return c.json(invalid, 400)
    const { answer } = body.data,
        db = c.env.DB,
        owner = c.var.athleteId
    if (answer === null) await db.prepare('DELETE FROM obstacle_answers WHERE owner=? AND obstacle=?').bind(owner, obstacle.data).run()
    else
        await db
            .prepare(
                'INSERT INTO obstacle_answers(owner,obstacle,answer,changed) VALUES(?1,?2,?3,?4) ON CONFLICT(owner,obstacle) DO UPDATE SET answer=?3,changed=?4',
            )
            .bind(owner, obstacle.data, answer, Date.now())
            .run()
    return c.json({ ok: true })
})

obstacleWrites.post('/obstacles/pace', async c => {
    const body = PaceInputSchema.safeParse(c.var.input)
    if (!body.success) return c.json(invalid, 400)
    const { speedMps, loopM } = body.data,
        owner = c.var.athleteId
    // What is left out stays as it is. A row is made first, so one statement changes whichever of them was sent.
    await c.env.DB.batch([
        c.env.DB.prepare('INSERT OR IGNORE INTO obstacle_pace(owner,changed) VALUES(?,?)').bind(owner, Date.now()),
        c.env.DB.prepare(
            'UPDATE obstacle_pace SET speed_mps=CASE WHEN ?2 THEN ?3 ELSE speed_mps END,loop_m=CASE WHEN ?4 THEN ?5 ELSE loop_m END,changed=?6 WHERE owner=?1',
        ).bind(owner, speedMps !== undefined ? 1 : 0, speedMps ?? null, loopM !== undefined ? 1 : 0, loopM ?? null, Date.now()),
    ])
    return c.json({ ok: true })
})
