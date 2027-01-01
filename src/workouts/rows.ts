import { z } from 'zod'
import { SportSchema } from '../data'

/** One of the viewer's own workouts, as short as searching needs it. What was not recorded is left out. */
export const WorkoutRowSchema = z.object({
    id: z.string().min(1),
    /** The local day it began. */
    day: z.iso.date(),
    /** Minutes after local midnight at which it began. */
    minute: z.int().min(0).max(1439),
    sport: SportSchema,
    treadmill: z.literal(true).optional(),
    durationSec: z.number().nonnegative(),
    distanceM: z.number().nonnegative().optional(),
    avgPaceSecPerKm: z.number().positive().optional(),
    elevationGainM: z.number().nonnegative().optional(),
    /** The climb was typed by the member, or the recorded one was confirmed. Neither is suggested to be fixed. */
    climbAdjusted: z.literal(true).optional(),
    climbChecked: z.literal(true).optional(),
    /** Split corrected the climb from the ground heights, or suggests another one. */
    climbFixed: z.literal(true).optional(),
    climbSuggested: z.literal(true).optional(),
    avgHr: z.number().positive().optional(),
    /** Whether there is a route to draw. */
    route: z.literal(true).optional(),
    /** Which of the places it was in. Left out without a route, or while the place has no name yet. */
    place: z.int().nonnegative().optional(),
    /** Whose it is, when it is not the viewer's. The server does not send it, and the page adds it. */
    who: z.string().optional(),
})
export type WorkoutRow = z.infer<typeof WorkoutRowSchema>

/** A town, at its own position and not at that of any workout. */
export const PlaceSchema = z.object({ name: z.string().min(1), lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) })
export type Place = z.infer<typeof PlaceSchema>

/** The answer of `GET /workouts`: every workout, newest first. */
export const WorkoutListSchema = z.object({
    today: z.iso.date(),
    rows: z.array(WorkoutRowSchema),
    places: z.array(PlaceSchema),
    /** Workouts whose recording has not been looked through for a route yet. */
    waiting: z.int().nonnegative(),
})
export type WorkoutList = z.infer<typeof WorkoutListSchema>

/** The answer of `GET /workouts/lines?year=2026`: packed lines by workout, for `unpackLine`. */
export const LinesSchema = z.object({ lines: z.record(z.string(), z.string()) })
