/** What the Course page says, apart from how it looks. */
import { distance, type Unit } from '../metrics'
import { formatDay } from '../ui'
import { blockWeeks, easyCarbs, weekNumber, weekStart, type fuelSums } from './model'

/** Such as "3:42", or "0:19:32" with seconds for a short race. */
export function clockText(seconds: number, short = false): string {
    const two = (value: number) => String(value).padStart(2, '0')
    if (short) {
        const all = Math.round(seconds)
        return all < 3600
            ? `${Math.floor(all / 60)}:${two(all % 60)}`
            : `${Math.floor(all / 3600)}:${two(Math.floor(all / 60) % 60)}:${two(all % 60)}`
    }
    const minutes = Math.round(seconds / 60)
    return `${Math.floor(minutes / 60)}:${two(minutes % 60)}`
}
/** Below this a finish is told to the second. */
export const isShort = (finishSec: number) => finishSec < 2 * 3600

export const spotText = (place: number, raceM: number, unit: Unit) =>
    `${unit === 'mi' ? 'mile' : 'km'} ${distance(place * raceM, unit).toFixed(1)}`

/** The last part of a course that a shorter race is run on. */
export function stretchText(raceM: number, unit: Unit) {
    const long = +distance(raceM, unit).toFixed(1)
    return `the last ${long} ${unit === 'mi' ? (long === 1 ? 'mile' : 'miles') : 'km'}`
}

function gapText(seconds: number) {
    const size = Math.abs(seconds)
    return size < 90 ? `${Math.round(size)} s` : `${Math.round(size / 60)} min`
}

const dayText = (day: string) => formatDay(day, { month: 'short', day: 'numeric' })
/** Above this climb a prediction, which knows only flat running, is too fast to leave unsaid. */
const hillyM = 400

export interface BlockFacts {
    /** Left out for a race without a date. */
    raceDay?: string
    /** Weeks of the block that are over today, and at the moment that is looked at. */
    today: number
    shown: number
    place: number
    raceM: number
    unit: Unit
    /** The finish at the moment looked at, and when the block began. */
    finishSec: number | null
    startSec: number | null
    /** The finish is the member's own target, because nothing is predicted yet. */
    target: boolean
    climbM: number
}
/** The big number, the sentence under it and the time beside the play button, for the training block. */
export function blockWords({ raceDay, today, shown, place, raceM, unit, finishSec, startSec, target, climbM }: BlockFacts) {
    const at = `You are at ${spotText(place, raceM, unit)}.`
    const days = raceDay ? Math.round((blockWeeks - today) * 7) : null
    const when = !raceDay
        ? 'At the start'
        : today < 0 && shown <= 0
          ? `Starts ${dayText(weekStart(raceDay, 0))}`
          : shown >= blockWeeks
            ? 'Race day'
            : `Week ${weekNumber(shown)} of ${blockWeeks}`
    const notes: string[] = []
    if (finishSec !== null) {
        if (target) notes.push('Your target. A predicted finish takes its place after a few runs.')
        else if (shown > today + 0.05) notes.push('Your predicted finish so far.')
        else if (startSec !== null && Math.abs(startSec - finishSec) >= 30)
            notes.push(
                `Predicted finish, ${gapText(startSec - finishSec)} ${startSec > finishSec ? 'faster' : 'slower'} than when the block began.`,
            )
        else notes.push('Predicted finish.')
        if (!target && climbM > hillyM) notes.push('It does not count the climbing.')
    } else notes.push('A predicted finish shows up after a few runs.')
    if (raceDay) {
        if (today < 0 && shown <= 0)
            notes.push(`Your block starts ${blockWeeks} weeks before the race, and you wait at the start until then.`)
        else if (shown > today + 0.05)
            notes.push(
                shown >= blockWeeks
                    ? 'The race is here.'
                    : `Week ${weekNumber(shown)} starts ${dayText(weekStart(raceDay, weekNumber(shown) - 1))}.`,
            )
        else if (shown > today - 0.05) notes.push(today >= blockWeeks ? 'You made it to the finish.' : at)
    }
    const big =
        finishSec !== null
            ? clockText(finishSec, isShort(finishSec))
            : days !== null && days > 0
              ? days + (days === 1 ? ' day' : ' days')
              : 'No date yet'
    return { big, line: notes.join(' '), when }
}

export function raceWords({
    clock,
    place,
    raceM,
    unit,
    finishSec,
    target,
}: {
    clock: number
    place: number
    raceM: number
    unit: Unit
    finishSec: number
    target: boolean
}) {
    const short = isShort(finishSec),
        done = clock >= finishSec,
        spot = spotText(place, raceM, unit)
    return {
        big: done ? clockText(finishSec, short) : spot[0]!.toUpperCase() + spot.slice(1),
        line: done
            ? target
                ? 'Your target finish'
                : 'Your predicted finish'
            : target
              ? 'You run at your target pace'
              : 'Everyone runs at their predicted pace',
        when: clockText(clock, short),
    }
}

/** What a fuel plan comes to, and the one thing to say about it. */
export function fuelWords({ grams, perHour, gapMin }: ReturnType<typeof fuelSums>) {
    const many = perHour !== null && perHour > easyCarbs
    return {
        many,
        rate: perHour === null ? `${grams} g carbs` : `${perHour} g carbs an hour`,
        advice: !grams
            ? 'Pick something, then tap the hills.'
            : many
              ? `Practice more than ${easyCarbs} g an hour on long runs first.`
              : gapMin === null
                ? 'The rate shows once you have a finish time.'
                : `Longest gap: ${gapMin} min.`,
    }
}
