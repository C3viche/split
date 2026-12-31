/** What a group shows of its members' maps: who shares one, and what the map holds. The shapes are shared by the page and the Worker. */
import { z } from 'zod'

/** The counts a piece of a heatmap may have, from the least to the most. A piece is told by the first that it reaches. */
export const heatSteps = [1, 2, 4, 10] as const
/** What the pieces of each count are drawn as. It says no more than their count did. */
export const heatTimes = [1, 3, 6, 15] as const

/**
 * The heatmap of one member: the pieces of each count, each as packed lines (see `packLine`) with a space between them.
 * It holds no workout: no id, date, time or number of days, and the pieces have no direction and no order.
 */
export const HeatSchema = z.strictObject({ levels: z.tuple([z.string(), z.string(), z.string(), z.string()]) })
export type Heat = z.infer<typeof HeatSchema>

/** What one member shares with the group: single routes, which come with a heatmap, or a heatmap alone. */
export const MapPersonSchema = z.strictObject({
    id: z.string().min(1),
    name: z.string().min(1),
    photo: z.string().startsWith('/api/photos/').optional(),
    /** Fixed by the group, so that a person keeps their color. */
    colorIndex: z.int().nonnegative(),
    maps: z.enum(['routes', 'heat']),
})
export type MapPerson = z.infer<typeof MapPersonSchema>

/** The answer of `GET /groups/:id/map`. */
export const FriendsMapSchema = z.strictObject({
    /** The viewer's own color in this group. */
    mine: z.int().nonnegative(),
    people: z.array(MapPersonSchema),
})
export type FriendsMap = z.infer<typeof FriendsMapSchema>
