/** An athlete's max heart rate: their own number, or the estimate that stands in for it. */
import { Hono } from 'hono'
import { maxHr } from '../src/analysis/estimates'
import { median } from '../src/analysis/progress'
import { MaxHrInputSchema } from '../src/data'
import { shift } from '../src/metrics'
import type { ContextEnv } from './app'

/** What the athlete set, or null while it is automatic. */
export async function setMaxHr(db: D1Database, owner: string) {
    return db.prepare('SELECT max_hr FROM users WHERE athlete_id=?').bind(owner).first<number>('max_hr')
}

/** For the athlete's own settings, which offer the estimate to confirm or correct. */
export async function maxHrOf(db: D1Database, owner: string) {
    // An athlete's local day can be a day ahead.
    const to = shift(new Date().toISOString().slice(0, 10), 1)
    const { results } = await db
        .prepare(
            `SELECT a.day,json_extract(n.data,'$.peakHr') peakHr FROM activities a
        JOIN analysis n ON n.activity=a.id WHERE a.owner=? AND a.pending=0 AND a.day BETWEEN ? AND ? AND peakHr IS NOT NULL`,
        )
        .bind(owner, shift(to, -365), to)
        .all<{ day: string; peakHr: number }>()
    return {
        set: await setMaxHr(db, owner),
        estimate:
            maxHr(
                results.map(({ day, peakHr }) => ({ day, analysis: { peakHr } })),
                to,
            ) ?? null,
    }
}

/** A JSON change, mounted behind the same Origin, viewer and content type checks as account changes. */
export const maxHrWrites = new Hono<ContextEnv>()

maxHrWrites.post('/max-hr', async c => {
    const body = MaxHrInputSchema.safeParse(c.var.input)
    if (!body.success) return c.json({ error: 'Invalid request' }, 400)
    const { maxHr: chosen } = body.data,
        db = c.env.DB,
        owner = c.var.athleteId
    if (chosen !== null) {
        const { results } = await db
            .prepare(
                `SELECT json_extract(data,'$.restingHr') resting FROM daily
            WHERE owner=? AND resting IS NOT NULL`,
            )
            .bind(owner)
            .all<{ resting: number }>()
        const resting = median(results.map(row => row.resting))
        if (resting !== null && chosen <= resting) return c.json({ error: 'Below resting heart rate' }, 400)
    }
    await db.prepare('UPDATE users SET max_hr=? WHERE athlete_id=?').bind(chosen, owner).run()
    return c.json({ ok: true })
})
