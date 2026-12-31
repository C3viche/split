/** What a saved route is, and the limits on it. The page and the Worker both read these, so what is sent is what is kept. */
import { z } from 'zod'
import { decodeLine, lengthOf } from './geo'

/** Routes one member may keep. */
export const savedLimit = 100
/** Points that a person places, and positions in the line between them. */
export const mostPoints = 200
export const mostLine = 6000
/** Longer than any day's run, and short enough to leave no doubt that it is a mistake. */
export const mostMeters = 1_000_000

const spot = z.strictObject({
    lat: z.number().min(-85).max(85),
    lng: z.number().min(-180).max(180),
    /** Whether the stretch that ends at this point follows streets and trails. The first point has no stretch. */
    snap: z.boolean(),
})
export type Spot = z.infer<typeof spot>
export const NameSchema = z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[^\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]*$/u)

const body = {
    name: NameSchema,
    points: z.array(spot).min(2).max(mostPoints),
    /** An encoded polyline of the whole route. */
    line: z
        .string()
        .min(2)
        .max(mostLine * 12),
}
function checked<T extends { line: string }>(value: T, context: z.RefinementCtx) {
    const line = decodeLine(value.line)
    if (!line || line.length < 2 || line.length > mostLine) return context.addIssue({ code: 'custom', message: 'line' })
    if (lengthOf(line) > mostMeters) context.addIssue({ code: 'custom', message: 'too long' })
}
export const RouteInputSchema = z.strictObject(body).superRefine(checked)
/** `was` is the `changed` that the page read, so that a change made elsewhere is not overwritten unseen. */
export const RouteChangeSchema = z.strictObject({ ...body, was: z.int() }).superRefine(checked)
export type RouteInput = z.infer<typeof RouteInputSchema>

export const RouteSummarySchema = z.object({
    id: z.uuid(),
    name: z.string(),
    distanceM: z.number(),
    changed: z.int(),
    /** A few positions of the line, for a small drawing. */
    thumb: z.string(),
})
export type RouteSummary = z.infer<typeof RouteSummarySchema>
export const RouteSchema = RouteSummarySchema.omit({ thumb: true }).extend({ points: z.array(spot), line: z.string() })
export type SavedRoute = z.infer<typeof RouteSchema>

export const UsesSchema = z.array(z.object({ day: z.iso.date(), slot: z.int().min(0).max(5), route: z.uuid() }))
export const UsesInputSchema = z.strictObject({
    day: z.iso.date(),
    uses: z.array(z.strictObject({ slot: z.int().min(0).max(5), route: z.uuid().nullable() })).max(6),
})
