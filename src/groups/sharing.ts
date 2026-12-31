/** What a member shares with each of their groups, as the server sends it. */
import { z } from 'zod'
import { kinds, SharingSchema, SportSchema } from '../data'
import { SessionSchema } from '../plan'
import { HeatSchema } from '../workouts/friends'

/** The viewer's choice for one group, and what comes of it. */
export const GroupSharingSchema = z.object({
    sharing: SharingSchema,
    /** What the group really sees now, nothing while it is paused. */
    sees: z.array(z.enum(kinds)),
    paused: z.boolean(),
    /** Whether they have ever chosen. */
    chosen: z.boolean(),
    /** Goes back with a change, which is refused when the choice is no longer this one. */
    revision: z.string(),
    /** Who is in another group with the viewer that sees more, and which. */
    elsewhere: z.array(z.object({ name: z.string(), group: z.string() })),
})
export type GroupSharing = z.infer<typeof GroupSharingSchema>

const amount = z.number().nonnegative()
/** The viewer as a group sees them, from their own training. Whatever the group may not see is left out. */
export const SeenSchema = z.object({
    today: z.iso.date(),
    /** Whether anything of their training is shared at all. */
    open: z.boolean(),
    workout: z
        .object({
            sport: SportSchema,
            day: z.iso.date(),
            durationSec: amount,
            distanceM: amount.optional(),
            paceSecPerKm: amount.optional(),
            avgHr: amount.optional(),
        })
        .optional(),
    route: z.array(z.array(z.object({ lat: z.number(), lng: z.number() }))).optional(),
    /** Every street of the last 12 months, merged, as it goes to the group. */
    heat: HeatSchema.optional(),
    week: z.object({ distanceM: amount.nullable(), durationSec: amount }).optional(),
    figures: z.object({
        vo2max: amount.optional(),
        lt1SecPerKm: amount.optional(),
        lt2SecPerKm: amount.optional(),
        predictionSec: amount.optional(),
        fitness: z.number().optional(),
        restingHr: amount.optional(),
        hrvMs: amount.optional(),
        sleepSec: amount.optional(),
    }),
    goal: z.object({ event: z.string().optional(), date: z.iso.date().optional(), weeklyDistanceM: amount.optional() }).optional(),
    /** Null when nothing is planned for tomorrow, and left out when they may not see the plan. */
    tomorrow: z.array(SessionSchema).nullable().optional(),
})
export type Seen = z.infer<typeof SeenSchema>
