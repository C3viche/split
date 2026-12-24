/** How the athlete arranged the overview and Progress. Only they are ever sent it. */
import { Hono } from 'hono'
import { z } from 'zod'
import { LayoutSchema, type Layout } from '../src/layout'
import type { ContextEnv } from './app'

/** What is stored, or null for the standard layout. Text that cannot be read counts as none. */
export function readLayout(text: string | null): Layout | null {
    if (!text) return null
    try {
        return LayoutSchema.safeParse(JSON.parse(text)).data ?? null
    } catch {
        return null
    }
}

/** A JSON change, mounted behind the same Origin, viewer and content type checks as account changes. */
export const layoutWrites = new Hono<ContextEnv>()

layoutWrites.post('/layout', async c => {
    // A page from before Progress could be arranged names none, and means the overview.
    const body = z
        .strictObject({ page: z.enum(['overview', 'progress']).default('overview'), layout: LayoutSchema.nullable() })
        .safeParse(c.var.input)
    if (!body.success) return c.json({ error: 'Invalid request' }, 400)
    const { page, layout } = body.data
    await c.env.DB.prepare(`UPDATE users SET ${page === 'progress' ? 'progress_layout' : 'layout'}=? WHERE athlete_id=?`)
        .bind(layout && JSON.stringify(layout), c.var.athleteId)
        .run()
    return c.json({ ok: true })
})
