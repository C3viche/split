/** The start and finish of routes, which a member may hide from others: the choice, and its words. */
import { z } from 'zod'
import type { Preferences } from './data'

/** Meters hidden around the start and the finish. The database keeps the same limits. */
export const endsRange = { min: 100, max: 10_000 } as const
export const RouteEndsSchema = z.strictObject({ hide: z.boolean(), radiusM: z.int().min(endsRange.min).max(endsRange.max) })
export type RouteEnds = z.infer<typeof RouteEndsSchema>

type Unit = Preferences['unit']
const metres = { km: 1000, mi: 1609.344 } as const
const names = { km: ['kilometer', 'kilometers'], mi: ['mile', 'miles'] } as const
export const unitName = (unit: Unit) => names[unit][1]

/** The distance in the member's unit, to two decimals and never more than is hidden. */
export const endsLength = (radiusM: number, unit: Unit) => Math.floor((radiusM / metres[unit]) * 100 + 1e-6) / 100

/** Whole meters for what was typed, never less than it says. What was shown and not changed stays exactly as it is. */
export function endsRadius(typed: string, unit: Unit, currentM: number): number | undefined {
    const length = Number(typed.trim().replace(',', '.'))
    if (!typed.trim() || !Number.isFinite(length)) return undefined
    if (length === endsLength(currentM, unit)) return currentM
    const radiusM = Math.ceil(length * metres[unit] - 1e-6)
    return radiusM >= endsRange.min && radiusM <= endsRange.max ? radiusM : undefined
}
/** What fits, in the member's unit, for the field and for the message about it. */
export const endsLimits = (unit: Unit) => ({
    min: Math.ceil((endsRange.min / metres[unit]) * 100) / 100,
    max: endsLength(endsRange.max, unit),
})
