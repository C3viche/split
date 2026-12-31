/** The search as a sentence, in parts, so that the page can open a window at each choice. */
import type { Sport } from '../data'
import { deviceZone, duration, todayIn, type Unit } from '../metrics'
import { formatDay, sportInfo } from '../ui'
import type { Place } from './rows'
import { hasDistance, paceOf, scaleOf, type Filter, type Kind, type Measure, type Range, type Search } from './search'

/** Plain words, or a choice that opens a window. `set` marks one that leaves something out. */
export interface Part {
    text: string
    opens?: Filter
    set?: boolean
}

/** Sports whose name counts single workouts, so that it takes an s. */
const countable: Sport[] = ['road_run', 'track_run', 'trail_run', 'ocr', 'hiking', 'walking', 'climbing', 'horse_riding', 'flying']
const groups = {
    all: 'Everything',
    run: 'Runs',
    ride: 'Rides',
    swim: 'Swims',
    cycling: 'Rides',
    swimming: 'Swims',
    unknown: 'Other workouts',
}

/** What the workouts of a kind are called, such as "Trail runs" and "Strength". */
export function kindName(kind: Kind): string {
    if (kind in groups) return groups[kind as keyof typeof groups]
    const [name] = sportInfo[kind as Sport]
    return countable.includes(kind as Sport) ? name + 's' : name
}

/** Whether that name counts single workouts, as in "3 rides". There are no "3 strengths". */
export const isCounted = (kind: Kind) => ['run', 'ride', 'swim', 'cycling', 'swimming'].includes(kind) || countable.includes(kind as Sport)

/** A length of time without seconds that are zero: "45 min", "1:30" and "1:30:20". */
function timeText(seconds: number) {
    const text = duration(seconds)
    return text.endsWith(':00') ? text.slice(0, -3) + (seconds < 3600 ? ' min' : '') : text
}
const number = (value: number, digits = 0) => value.toLocaleString('en-US', { maximumFractionDigits: digits })

/** One end of a range as it is read and typed, and the unit that follows. */
function endOf(value: number, measure: Measure, unit: Unit, kind: Kind): [text: string, suffix: string] {
    switch (measure) {
        case 'distance':
            return [number(value, 1), ' ' + unit]
        case 'pace': {
            const scale = scaleOf(paceOf(kind) ?? 'run', unit)
            return [scale.format(value), ' ' + scale.suffix]
        }
        case 'time':
            return [timeText(Math.round(value)), '']
        case 'climb':
            return [number(value), unit === 'mi' ? ' ft' : ' m']
        case 'heartRate':
            return [number(value), ' bpm']
        case 'hour': {
            const minutes = Math.round(value * 60)
            return [[Math.floor(minutes / 60), minutes % 60].map(part => String(part).padStart(2, '0')).join(':'), '']
        }
    }
}
/** One end of a range as it stands in a field. */
export const endText = (value: number, measure: Measure, unit: Unit, kind: Kind) => endOf(value, measure, unit, kind)[0]

/** Such as "over 10 mi" and "10 to 14 mi". Null while both ends are open. */
export function rangeText({ least, most }: Range, measure: Measure, unit: Unit, kind: Kind): string | null {
    const from = least === null ? null : endOf(least, measure, unit, kind),
        to = most === null ? null : endOf(most, measure, unit, kind)
    if (from && to) {
        if (from[0] === to[0]) return from.join('')
        return measure === 'hour' ? `between ${from[0]} and ${to[0]}` : `${from[0]} to ${to.join('')}`
    }
    // A pace gets faster downward, a speed upward.
    const slowFirst = paceOf(kind) === 'ride'
    const [over, under] =
        measure === 'hour'
            ? ['after', 'before']
            : measure !== 'pace'
              ? ['over', 'under']
              : slowFirst
                ? ['faster than', 'slower than']
                : ['slower than', 'faster than']
    return from ? `${over} ${from.join('')}` : to ? `${under} ${to.join('')}` : null
}

/** What stands before a further filter. One pulse is "at", but "at over 150 bpm" is not said. */
const lead = (measure: Measure, both: boolean) =>
    ({ distance: '', pace: '', time: 'lasting ', climb: 'climbing ', heartRate: both ? 'at ' : '', hour: 'starting ' })[measure]

function dates({ from, to }: Search, thisYear: string): { before: string; text: string; set: boolean } {
    if (!from && !to) return { before: ', in ', text: 'all years', set: true }
    const year = (day: string) => day.slice(0, 4),
        full = (day: string) => formatDay(day, { month: 'short', day: 'numeric', year: 'numeric' }),
        short = (day: string) => (year(day) === thisYear ? formatDay(day) : full(day))
    if (!to) return { before: ' ', text: 'since ' + short(from!), set: true }
    if (!from) return { before: ' ', text: 'until ' + short(to), set: true }
    if (from.endsWith('-01-01') && to === year(from) + '-12-31') return { before: ' in ', text: year(from), set: year(from) !== thisYear }
    if (from === to) return { before: ' on ', text: full(from), set: true }
    const sameYear = year(from) === year(to)
    return { before: ' from ', text: `${sameYear ? formatDay(from) : full(from)} to ${sameYear ? short(to) : full(to)}`, set: true }
}

/** Where the list looks when a place was chosen on the map. One that is no town, such as "Zoe’s area", is already an area. */
const aroundText = ({ name, town }: Around) => (!name ? 'around here' : town ? 'around ' + name : 'in ' + name)
export interface Around {
    name: string
    /** Whether it is a town. */
    town: boolean
}
/** The sentence. Dates outside the year of `today` say their year. */
export function sentence(search: Search, places: Place[], unit: Unit, today = todayIn(deviceZone()), around?: Around): Part[] {
    const { kind, ranges, place, ids } = search,
        parts: Part[] = []
    const say = (before: string, opens: Filter, text: string, set: boolean) =>
        parts.push(...(before ? [{ text: before }] : []), { text, opens, set })
    const chosen = (measure: Measure) => ranges[measure] && rangeText(ranges[measure], measure, unit, kind)

    say('', 'kind', kindName(kind), kind !== 'all')
    if (hasDistance(kind)) {
        const words = chosen('distance')
        say(' of ', 'distance', words ?? 'any distance', !!words)
    }
    const discipline = paceOf(kind)
    if (discipline) {
        const words = chosen('pace'),
            both = ranges.pace?.least != null && ranges.pace.most != null
        say(words && !both ? ', ' : ' at ', 'pace', words ?? 'any ' + scaleOf(discipline, unit).name.toLowerCase(), !!words)
    }
    for (const measure of ['time', 'climb', 'heartRate', 'hour'] as const) {
        const words = chosen(measure)
        if (words) say(', ' + lead(measure, ranges[measure]?.least != null && ranges[measure].most != null), measure, words, true)
    }
    if (search.check) say(', with ', 'check', 'a climb that looks wrong', true)
    if (ids) say(' on ', 'ids', 'one route', true)
    // One route is in one place already, so there is nothing to say.
    if (place === null) {
        if (!ids) say(', ', 'place', around ? aroundText(around) : 'anywhere', !!around)
    } else if (place === 'none') say(', ', 'place', 'without a route', true)
    // A place that is gone from the list still filters, so it is still said.
    else say(', in ', 'place', places[place]?.name ?? 'an unnamed place', true)
    const when = dates(search, today.slice(0, 4))
    say(when.before, 'dates', when.text, when.set)
    return parts
}
