/** Saved track workouts as the API sends and takes them. Only ever the viewer's own. */
import { z } from 'zod'
import { text } from '../data'
import { TrackPlanSchema } from './model'
import type { SavedWorkout } from './types'

/** The most one member can save. */
export const savedLimit = 50

/** `POST /api/track/workouts`, which answers 201 `{id, changed}`. */
export const TrackWorkoutInputSchema = z.strictObject({ name: text(60).min(1), plan: TrackPlanSchema })
export type TrackWorkoutInput = z.infer<typeof TrackWorkoutInputSchema>

/** `POST /api/track/workouts/:id`, which answers `{ok, changed}`. `was` is the `changed` that it was read with. */
export const TrackWorkoutChangeSchema = TrackWorkoutInputSchema.extend({ was: z.int() })

export const SavedWorkoutSchema = z.strictObject({
    id: z.uuid(),
    name: TrackWorkoutInputSchema.shape.name,
    plan: TrackPlanSchema,
    changed: z.int(),
} satisfies { [Key in keyof SavedWorkout]: z.ZodType<SavedWorkout[Key]> })

/** `GET /api/track/workouts`, the newest change first. */
export const SavedWorkoutsSchema = z.array(SavedWorkoutSchema)
