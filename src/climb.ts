/** Which climbs look wrong, and what a member may type to put one right. Pure, shared by the page and the Worker. */
import { z } from 'zod'
import type { NormalizedActivity } from './data'
import type { Unit } from './metrics'

const metersPerFoot = 0.3048
/** The most a member can type: 30,000 ft, which is more than any run has climbed. */
export const mostClimbM = 30_000 * metersPerFoot
/** More than this a kilometer, 200 ft a mile, is steeper than any road a marathon is run on. */
export const steepM = 38
/** On shorter runs a watch's bounce hides what the road does. */
export const shortestM = 3000

/** What is sent to save a climb: a number, nothing to go back to the recorded one, or that the recorded one is right. */
export const ClimbInputSchema = z.union([
    z.strictObject({ climbM: z.number().min(0).max(mostClimbM) }),
    z.strictObject({ climbM: z.null() }),
    z.strictObject({ confirm: z.literal(true) }),
])
export type ClimbInput = z.infer<typeof ClimbInputSchema>

type Climbing = Pick<NormalizedActivity, 'sport' | 'treadmill' | 'distanceM' | 'elevationGainM' | 'climbAdjusted' | 'climbChecked'> & {
    /** Split corrected the climb from the ground heights. */
    climbFixed?: true
}
/** A row of the list says that there is a suggestion, and a whole workout says which number. */
type Looked = Climbing & { climbSuggested?: true; climbSuggestedM?: number }

/** Only a road run outdoors is judged. Trails, hikes and rides climb as they please. */
export function looksTooHigh({ sport, treadmill, distanceM, elevationGainM, climbAdjusted, climbChecked, climbFixed }: Climbing): boolean {
    if (sport !== 'road_run' || treadmill || climbAdjusted || climbChecked || climbFixed) return false
    if (distanceM === undefined || elevationGainM === undefined || distanceM < shortestM) return false
    return elevationGainM > (distanceM / 1000) * steepM
}

/** A climb for its owner to look at: one that Split suggests another for, or one that looks too high. Never one that was put right. */
export function looksWrong(item: Looked): boolean {
    if (item.climbAdjusted || item.climbChecked || item.climbFixed) return false
    return !!item.climbSuggested || item.climbSuggestedM !== undefined || looksTooHigh(item)
}

/** The typed text as meters, or what is wrong with it, in the unit the member reads. */
export function readClimb(text: string, unit: Unit): { meters: number } | { problem: string } {
    const cleaned = text.trim().replaceAll(',', '')
    if (!/^\d+(\.\d+)?$/.test(cleaned)) return { problem: 'Type the climb as a number, such as 140. It cannot be negative.' }
    const typed = Number(cleaned),
        meters = unit === 'mi' ? typed * metersPerFoot : typed
    if (meters > mostClimbM + 1e-9) return { problem: `That is too much. The most is ${unit === 'mi' ? '30,000 ft' : '9,144 m'}.` }
    return { meters }
}

/** A climb as it is read, with a thousands comma: "6,627 ft" with miles and "2,020 m" with kilometers. */
export function climbText(meters: number, unit: Unit): string {
    const shown = unit === 'mi' ? Math.round(meters / metersPerFoot) : Math.round(meters)
    return shown.toLocaleString('en-US') + (unit === 'mi' ? ' ft' : ' m')
}

/** Who recorded a climb, for "Garmin recorded 6,627 ft". */
export const recorders: Record<NormalizedActivity['source'], string> = {
    garmin: 'Garmin',
    coros: 'COROS',
    apple_health: 'Apple Health',
    gpx_upload: 'The file',
    fit_upload: 'The file',
    mock: 'The watch',
}
