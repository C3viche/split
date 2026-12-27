/** What the export and the import of plans agree on: units, and how a plan is put into the words of a spreadsheet. */
import type { Unit } from './metrics'
import type { PlanSport, Range, Session } from './plan'
import { stridesText } from './scheduleUnits'
import { formatDay } from './ui'

export type SheetUnit = Unit | 'm' | 'yd'
const metres: Record<SheetUnit, number> = { mi: 1609.344, km: 1000, m: 1, yd: 0.9144 }
export const toMetres = (amount: number, unit: SheetUnit) => amount * metres[unit]

const rounded = (value: number, decimals: number) => Number(value.toFixed(decimals))
/** Metres in a unit. Enough decimals that a goal of 9 miles comes back as 9, through kilometers too. */
export const amountIn = (distanceM: number, unit: SheetUnit, decimals = 6) => rounded(distanceM / metres[unit], decimals)
/** Swims go by the length of the pool. */
export const sheetUnit = (sport: PlanSport, unit: Unit): SheetUnit => (sport !== 'swim' ? unit : unit === 'mi' ? 'yd' : 'm')

export const sportNames: Record<PlanSport, string> = { run: 'Run', ride: 'Bike', swim: 'Swim' }

/** Such as "8 to 11". */
export const rangeText = ({ min, max }: Range, unit: SheetUnit) =>
    [...new Set([amountIn(min, unit, 3), amountIn(max, unit, 3)])].join(' to ')

const minutes = (seconds: number) => rounded(seconds / 60, 2) + ' min'

/** Goals of a day in one cell, such as "12 + 4". A session without a distance shows its time, if it has one. */
export const goalText = (sessions: Session[], unit: SheetUnit) =>
    sessions
        .map(({ distanceM, durationSec }) => (distanceM ? rangeText(distanceM, unit) : durationSec ? minutes(durationSec) : ''))
        .filter(Boolean)
        .join(' + ')

/** Such as "Endurance, 6 mi at half marathon pace". The time is in here when the goal cell already holds a distance. */
export const sessionText = ({ type, detail, strides, distanceM, durationSec }: Session) =>
    [type, detail, strides && stridesText(strides), distanceM && durationSec && minutes(durationSec)].filter(Boolean).join(', ')

/** The names at the top of a tab, with the value of each under it. */
export const labels = { plan: 'PLAN', name: 'NAME', sport: 'SPORT', first: 'FIRST DAY', last: 'LAST DAY' }

/** Such as "Jan 7, 2030 – Apr 21, 2030". */
export const spanText = ({ start, end }: { start: string; end: string }) =>
    [start, end].map(day => formatDay(day, { month: 'short', day: 'numeric', year: 'numeric' })).join(' – ')
