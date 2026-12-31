/** What a member shares with each of their groups, as the server sends it. */
import { z } from 'zod'
import { kinds, SharingSchema } from '../data'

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
