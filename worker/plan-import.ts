/** Notes and training of many days at once, brought from a spreadsheet. */
import { Hono } from 'hono'
import { z } from 'zod'
import { DayLogSchema, planSpan } from '../src/plan'
import type { ContextEnv } from './app'

const LogsInputSchema = z.strictObject({
    days: z
        .array(z.strictObject({ day: z.iso.date(), log: DayLogSchema.refine(log => Object.keys(log).length > 0) }))
        .min(1)
        .max(planSpan)
        .refine(days => new Set(days.map(({ day }) => day)).size === days.length),
    /** Without it, a day that already has something written keeps it. */
    replace: z.boolean().default(false),
})

/** JSON changes, mounted behind the same Origin, viewer and content type checks as account changes. */
export const planImport = new Hono<ContextEnv>()

/** Only ever the viewer's own days. All of them or none. */
planImport.post('/plan/logs', async c => {
    const body = LogsInputSchema.safeParse(c.var.input)
    if (!body.success) return c.json({ error: 'Invalid request' }, 400)
    const { days, replace } = body.data
    // "WHERE true" keeps SQLite from reading ON CONFLICT as part of a join.
    const { meta } = await c.env.DB.prepare(
        `INSERT INTO day_logs(owner,day,data) SELECT ?1,value->>'day',value->>'data' FROM json_each(?2) WHERE true
        ON CONFLICT(owner,day) DO ${replace ? 'UPDATE SET data=excluded.data' : 'NOTHING'}`,
    )
        .bind(c.var.athleteId, JSON.stringify(days.map(({ day, log }) => ({ day, data: JSON.stringify(log) }))))
        .run()
    return c.json({ written: meta.changes })
})
