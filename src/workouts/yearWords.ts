/** The words of the Year page. Pure, no I/O. */
import { distance, duration, pace, type Unit } from '../metrics'
import { formatDay, lengthText, sportInfo } from '../ui'
import type { Place, WorkoutRow } from './rows'
import { countText, whereText, whole } from './words'
import type { Moment, YearKind, YearSum } from './year'

const number = (value: number) => Math.round(value).toLocaleString('en-US')

export function hoursText(seconds: number) {
    const hours = whole(seconds / 3600)
    return hours + (hours === '1' ? ' hour' : ' hours')
}
export const daysText = ({ daysTrained, daysSoFar }: Pick<YearSum, 'daysTrained' | 'daysSoFar'>) =>
    `on ${daysTrained} of ${daysSoFar} ${daysSoFar === 1 ? 'day' : 'days'}`

/** Hours more than the year before, or null without one. Less than half an hour is no difference. */
function moreHours({ durationSec, before }: YearSum): number | null {
    if (!before) return null
    const hours = (durationSec - before.durationSec) / 3600
    return Math.abs(hours) < 0.5 ? 0 : hours
}
/** Up to a date in the middle, "more than 2025" would sound like the whole of it. */
export function againstText(sum: YearSum, year: number, over: boolean): string | null {
    const hours = moreHours(sum)
    if (hours === null) return null
    if (!hours) return `level with ${year - 1}`
    const [more, less] = over ? ['more than', 'less than'] : ['ahead of', 'behind']
    return `${whole(Math.abs(hours))} h ${hours > 0 ? more : less} ${year - 1}`
}
export function yearSpoken(sum: YearSum, year: number, over: boolean): string {
    const hours = moreHours(sum),
        than = `${hours && hours < 0 ? 'less' : 'more'} than ${over ? '' : 'by the same date in '}${year - 1}`
    return (
        hoursText(sum.durationSec) +
        ' ' +
        daysText(sum) +
        (hours === null ? '' : hours ? `, ${hoursText(Math.abs(hours) * 3600)} ${than}` : `, level with ${year - 1}`)
    )
}

const groups = { run: 'Run', ride: 'Ride', swim: 'Swim' }
export const kindTitle = (kind: YearKind) =>
    kind in groups ? groups[kind as keyof typeof groups] : sportInfo[kind as keyof typeof sportInfo][0]
/** What a sport is called, and its distance. One that covers no ground is counted. */
export function kindText({ kind, count, distanceM }: YearSum['kinds'][number], unit: Unit): [name: string, amount: string] {
    const length = distance(distanceM, unit),
        // The same number of digits all the time, so that nothing jumps while the year plays.
        digits = length < 100 ? 1 : 0
    return [
        kindTitle(kind),
        distanceM
            ? length.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }) + ' ' + unit
            : `${number(count)} ${count === 1 ? 'session' : 'sessions'}`,
    ]
}
/** Which workouts the distances do not hold, for sports that have one otherwise. Null when it is all of them. */
export function lackingText({ kinds }: YearSum): string | null {
    const parts = kinds
        .filter(({ distanceM, withoutDistance }) => distanceM && withoutDistance)
        .map(({ kind, withoutDistance }) => countText(withoutDistance, kind).join(' '))
    return parts.length ? 'Without a distance: ' + parts.join(', ') : null
}
export const climbText = (meters: number, unit: Unit) => (unit === 'mi' ? number(meters / 0.3048) + ' ft' : number(meters) + ' m')
export const rangeOfDays = (from: string, to: string) => (from === to ? formatDay(from) : `${formatDay(from)} to ${formatDay(to)}`)

/** A moment as a line of the list: what it was, how much, and when and where. `row` is the workout, or its first one. */
export function momentText(
    { kind, name = '', value, from, to }: Moment,
    row: WorkoutRow,
    places: Place[],
    unit: Unit,
): [title: string, value: string, about: string] {
    const about = [formatDay(from, { weekday: 'short', month: 'short', day: 'numeric' }), whereText(row, places)].filter(Boolean).join(', ')
    switch (kind) {
        case 'race':
            return [name, duration(value), about]
        case 'week':
            return ['Biggest running week', lengthText(value, unit), rangeOfDays(from, to)]
        case 'longestRun':
            return ['Longest training run', lengthText(value, unit), about]
        case 'mostClimb':
            return ['Most climbing', climbText(value, unit), about]
        case 'fastestRun':
            return ['Fastest training run', `${pace(value, unit)} /${unit}`, `${lengthText(row.distanceM, unit)} on ${about}`]
        case 'longestRide':
            return ['Longest ride', lengthText(value, unit), about]
        case 'longestSwim':
            return ['Longest swim', lengthText(value, unit), about]
        case 'farthest':
            return ['Farthest from home', `${number(distance(value, unit))} ${unit} away`, `${name}, ${rangeOfDays(from, to)}`]
    }
}
