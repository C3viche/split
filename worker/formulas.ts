/** Which published constants an athlete's numbers use. Only they may read or change it. */
import { Hono } from 'hono'
import { FormulasInputSchema, type FormulaSet } from '../src/analysis/formulas'
import type { ContextEnv } from './app'

/** What the athlete chose, or null while it is not set. */
export async function formulasOf(db: D1Database, owner: string) {
    return db.prepare('SELECT formulas FROM users WHERE athlete_id=?').bind(owner).first<FormulaSet>('formulas')
}

/** A JSON change, mounted behind the same Origin, viewer and content type checks as account changes. */
export const formulaWrites = new Hono<ContextEnv>()

formulaWrites.post('/formulas', async c => {
    const body = FormulasInputSchema.safeParse(c.var.input)
    if (!body.success) return c.json({ error: 'Invalid request' }, 400)
    await c.env.DB.prepare('UPDATE users SET formulas=? WHERE athlete_id=?').bind(body.data.formulas, c.var.athleteId).run()
    return c.json({ ok: true })
})
