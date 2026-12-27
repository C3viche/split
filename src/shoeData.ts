/** Shoes as the shoe API sends and takes them. Metres throughout. Only ever the viewer's own. */
import { z } from 'zod'
import { text } from './data'
import { cleanLabels } from './shoeLabels'

/** The most labels on one pair, and the longest of them. */
export const labelLimit = 8
export const labelLength = 24
export const ShoeLabelSchema = text(labelLength).min(1)

/** `POST /api/shoes`, which answers 201 `{id}`, and `POST /api/shoes/:id`. */
export const ShoeInputSchema = z.strictObject({
    name: text(60).min(1),
    /** What the pair had run before Split counted. */
    startM: z.number().nonnegative().max(5_000_000),
    /** When to say that the pair is near its end. */
    limitM: z.number().positive().max(5_000_000).nullable(),
    /** What the pair is for. Left out, a new pair is for training and a changed one keeps its own. */
    labels: z.array(ShoeLabelSchema).max(labelLimit).transform(cleanLabels).optional(),
})
export type ShoeInput = z.infer<typeof ShoeInputSchema>

const day = z.iso.date()
/** Not strict, so that a page that is open keeps working when a later version sends more. */
export const ShoeSchema = z.object({
    ...ShoeInputSchema.shape,
    id: z.uuid(),
    labels: z.array(z.string()),
    /** The day it was put away. */
    retired: day.nullable(),
    /** Worn when a run has no pair of its own and none for its kind, as of today. */
    usual: z.boolean(),
    /** Those of its labels it is the usual pair for, as of today. */
    usualFor: z.array(z.string()),
    /** All of it: the start, recorded runs and typed ones. */
    distanceM: z.number().nonnegative(),
    runs: z.int().nonnegative(),
})
export type Shoe = z.infer<typeof ShoeSchema>

/** `GET /api/shoes?from=&to=&labels=1` */
export const ShoeRackSchema = z.object({
    shoes: z.array(ShoeSchema),
    /** The pairs of each run between the two days. `activity` is null for a typed one. */
    worn: z.array(z.object({ day, activity: z.string().nullable(), shoe: z.uuid(), distanceM: z.number().nonnegative() })),
})
export type ShoeRack = z.infer<typeof ShoeRackSchema>
