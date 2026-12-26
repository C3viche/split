/** Shoes as the shoe API sends and takes them. Metres throughout. Only ever the viewer's own. */
import { z } from 'zod'
import { text } from './data'

/** `POST /api/shoes`, which answers 201 `{id}`, and `POST /api/shoes/:id`. */
export const ShoeInputSchema = z.strictObject({
    name: text(60).min(1),
    /** What the pair had run before Split counted. */
    startM: z.number().nonnegative().max(5_000_000),
    /** When to say that the pair is near its end. */
    limitM: z.number().positive().max(5_000_000).nullable(),
})
export type ShoeInput = z.infer<typeof ShoeInputSchema>

const day = z.iso.date()
export const ShoeSchema = ShoeInputSchema.extend({
    id: z.uuid(),
    /** The day it was put away. */
    retired: day.nullable(),
    /** Worn when a run has no pair of its own, as of today. */
    usual: z.boolean(),
    /** All of it: the start, recorded runs and typed ones. */
    distanceM: z.number().nonnegative(),
    runs: z.int().nonnegative(),
})
export type Shoe = z.infer<typeof ShoeSchema>

/** `GET /api/shoes?from=&to=` */
export const ShoeRackSchema = z.object({
    shoes: z.array(ShoeSchema),
    /** The pairs of each run between the two days. `activity` is null for a typed one. */
    worn: z.array(z.object({ day, activity: z.string().nullable(), shoe: z.uuid(), distanceM: z.number().nonnegative() })),
})
export type ShoeRack = z.infer<typeof ShoeRackSchema>
