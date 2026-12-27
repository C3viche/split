/** What the Course page says, apart from how it looks. */
import type { RaceSport } from '../data'
import { distance, type Unit } from '../metrics'
import { formatDay } from '../ui'
import { easyCarbs, lengthOf, weekNumber, weekStart, type fuelSums, type TrainingBlock } from './model'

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
/** A short time in words, such as "38 seconds" and "2 minutes". */
export function lengthText(seconds: number): string {
    const [value, word] = seconds < 90 ? [Math.max(1, Math.round(seconds)), 'second'] : [Math.round(seconds / 60), 'minute']
    return `${value} ${word}${value === 1 ? '' : 's'}`
}
/** Below this a finish is told to the second. */
export const isShort = (finishSec: number) => finishSec < 2 * 3600

/** Swims are short, so a tenth of a mile is too coarse for them. */
export const spotText = (place: number, raceM: number, unit: Unit, sport: RaceSport = 'run') =>
    `${unit === 'mi' ? 'mile' : 'km'} ${distance(place * raceM, unit).toFixed(sport === 'swim' ? 2 : 1)}`

/** What each sport is called on this page. */
export const sportWords = {
    run: { athlete: 'runner', does: 'run', all: 'runs', session: 'runs' },
    ride: { athlete: 'cyclist', does: 'ride', all: 'rides', session: 'rides' },
    swim: { athlete: 'swimmer', does: 'swim', all: 'swims', session: 'swims' },
} as const satisfies Record<RaceSport, unknown>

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
    block?: TrainingBlock
    /** Weeks of the block that are over today, and at the moment that is looked at. */
    today: number
    shown: number
    place: number
    raceM: number
    unit: Unit
    sport: RaceSport
    /** The finish at the moment looked at, and when the block began. */
    finishSec: number | null
    startSec: number | null
    /** The finish is the member's own target, because nothing is predicted yet. */
    target: boolean
    climbM: number
}
/** The big number, the sentence under it and the time beside the play button, for the training block. */
export function blockWords({ block, today, shown, place, raceM, unit, sport, finishSec, startSec, target, climbM }: BlockFacts) {
    const at = `You are at ${spotText(place, raceM, unit, sport)}.`
    const long = block ? lengthOf(block) : 0,
        days = block ? Math.round((long - today) * 7) : null
    const when = !block
        ? 'At the start'
        : today < 0 && shown <= 0
          ? `Starts ${dayText(block.start)}`
          : shown >= long
            ? 'Race day'
            : `Week ${weekNumber(block, shown)} of ${block.count}`
    const notes: string[] = []
    if (finishSec !== null) {
        if (target)
            notes.push(
                sport === 'ride'
                    ? 'Your target time.'
                    : `Your target. A predicted finish takes its place after a few hard ${sportWords[sport].session}.`,
            )
        else if (shown > today + 0.05) notes.push('Your predicted finish so far.')
        else if (startSec !== null && Math.abs(startSec - finishSec) >= 30)
            notes.push(
                `Predicted finish, ${gapText(startSec - finishSec)} ${startSec > finishSec ? 'faster' : 'slower'} than when the block began.`,
            )
        else notes.push('Predicted finish.')
        if (!target && climbM > hillyM) notes.push('It does not count the climbing.')
    } else
        notes.push(
            sport === 'ride'
                ? 'Rides have no predicted time. Give the race a target such as 1:05:00 to ride it here.'
                : `A predicted finish shows up after a few hard ${sportWords[sport].session} with heart rate.`,
        )
    if (block) {
        const weeks = Math.max(1, Math.round(long))
        if (today < 0 && shown <= 0)
            notes.push(
                `Your ${block.planned ? 'plan' : 'block'} starts ${weeks} ${weeks === 1 ? 'week' : 'weeks'} before the race, and you wait at the start until then.`,
            )
        else if (shown > today + 0.05)
            notes.push(
                shown >= long
                    ? 'The race is here.'
                    : `Week ${weekNumber(block, shown)} starts ${dayText(weekStart(block, weekNumber(block, shown)))}.`,
            )
        else if (shown > today - 0.05) notes.push(today >= long ? 'You made it to the finish.' : at)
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
    sport,
    finishSec,
    target,
}: {
    clock: number
    place: number
    raceM: number
    unit: Unit
    sport: RaceSport
    finishSec: number
    target: boolean
}) {
    const short = isShort(finishSec),
        done = clock >= finishSec,
        spot = spotText(place, raceM, unit, sport),
        { does, all } = sportWords[sport]
    return {
        big: done ? clockText(finishSec, short) : spot[0]!.toUpperCase() + spot.slice(1),
        line: done
            ? target
                ? 'Your target finish'
                : 'Your predicted finish'
            : target
              ? sport === 'ride'
                  ? `Everyone ${all} at the pace of their target`
                  : `You ${does} at your target pace`
              : `Everyone ${all} at their predicted pace`,
        when: clockText(clock, short),
    }
}

/** What a fuel plan comes to, and the one thing to say about it. */
export function fuelWords({ grams, perHour, gapMin }: ReturnType<typeof fuelSums>, sport: RaceSport = 'run') {
    const many = perHour !== null && perHour > easyCarbs
    return {
        many,
        rate: perHour === null ? `${grams} g carbs` : `${perHour} g carbs an hour`,
        advice: !grams
            ? 'Pick something, then tap the hills.'
            : many
              ? `Practice more than ${easyCarbs} g an hour on long ${sportWords[sport].session} first.`
              : gapMin === null
                ? 'The rate shows once you have a finish time.'
                : `Longest gap: ${gapMin} min.`,
    }
}
