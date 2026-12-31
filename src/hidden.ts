/** The distance hidden at the start and finish of routes is stored in meters and shown in the member's own unit. */
import { distance, type Unit } from './metrics'

export const unitName: Record<Unit, string> = { km: 'kilometers', mi: 'miles' }

/** Meters as the number to show in a field, to two places. */
export const hiddenShown = (meters: number, unit: Unit) => Number(distance(meters, unit).toFixed(2))

const perUnit: Record<Unit, number> = { km: 1000, mi: 1609.344 }
/** What was typed as whole meters. Anything that is not a number stays NaN, which the schema refuses. */
export function hiddenInput(typed: FormDataEntryValue | null, unit: Unit): number {
    const text = typeof typed === 'string' ? typed.trim() : ''
    return text === '' ? NaN : Math.round(Number(text) * perUnit[unit])
}
