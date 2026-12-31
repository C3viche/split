/** Finds workouts by what they were. Pure: the page holds every row, and each change of the search asks here again. */
import { looksTooHigh } from '../climb'
import { needsDistance, type Sport } from '../data'
import { averageSecPerKm, coversGround, distance, type Unit } from '../metrics'
import { paceScale } from '../analysis/align'
import { disciplineOf, profiles, type Discipline } from '../analysis/sports'
import { gain, lengthText } from '../ui'
import type { WorkoutRow } from './rows'

export const measures = ['distance', 'pace', 'time', 'climb', 'heartRate', 'hour'] as const
export type Measure = (typeof measures)[number]
/**
 * What is displayed, in the viewer's unit. Null is open. Both ends count. Time is in seconds and the time of day in hours.
 * A pace is in seconds, so its fast end is `most`, and a speed is per hour, so its fast end is `least`.
 * An end that changed its unit keeps its decimals and is rounded when it is compared. Show it with `endText`.
 */
export interface Range {
    least: number | null
    most: number | null
}
export type Kind = 'all' | 'run' | 'ride' | 'swim' | Sport
export interface Search {
    kind: Kind
    ranges: Partial<Record<Measure, Range>>
    /** Index into places, or 'none' for workouts without a route. */
    place: number | 'none' | null
    from: string | null
    to: string | null
    /** Only these workouts, for "more on this route". */
    ids: string[] | null
    /** Only runs whose climb looks too high, and that nobody has looked at. */
    check?: true
}
export type Filter = Measure | 'kind' | 'place' | 'dates' | 'ids' | 'check'

/** Every run of a year, or of all years. */
export const emptySearch = (year: number | null): Search => ({
    kind: 'run',
    ranges: {},
    place: null,
    from: year === null ? null : year + '-01-01',
    to: year === null ? null : year + '-12-31',
    ids: null,
})

const isGroup = (kind: Kind) => kind === 'all' || kind === 'run' || kind === 'ride' || kind === 'swim'

/** The discipline whose pace or speed a kind is read in. Null where there is none to compare. */
export function paceOf(kind: Kind): Exclude<Discipline, 'other'> | null {
    if (kind === 'all') return null
    const discipline = isGroup(kind) ? kind : disciplineOf[kind]
    return discipline === 'other' ? null : discipline
}

/** Sports whose watch records how far they went, beside those that always need a distance. */
const travelling: Sport[] = [
    'walking',
    'mountaineering',
    'skiing',
    'cross_country_skiing',
    'snowboarding',
    'snowshoeing',
    'skating',
    'rowing',
    'paddling',
    'surfing',
    'sailing',
    'elliptical',
    'multisport',
    'wheelchair',
    'horse_riding',
    'flying',
    'motor_sport',
]
/** Whether it makes sense to ask how far a kind went. */
export const hasDistance = (kind: Kind) => isGroup(kind) || needsDistance(kind) || travelling.includes(kind)

export const scaleOf = (discipline: Discipline, unit: Unit) => paceScale(profiles[discipline].paceUnit, unit)

/** A number as it is displayed, so that a range decides by what can be read. */
function rounded(value: number, measure: Measure, speed: boolean) {
    if (measure === 'distance' || (measure === 'pace' && speed)) return Number(value.toFixed(1))
    // To the minute. A sixtieth is not exact, so both sides of a comparison have to come from here.
    if (measure === 'hour') return Math.round(value * 60) / 60
    return measure === 'heartRate' ? value : Math.round(value)
}

/** What a workout reads for a measure. Null when it was not recorded. */
export function valueOf(row: WorkoutRow, measure: Measure, unit: Unit): number | null {
    const discipline = disciplineOf[row.sport]
    switch (measure) {
        case 'distance':
            // Read back from what the list says, so that the two cannot disagree.
            return row.distanceM === undefined || !coversGround(row) ? null : parseFloat(lengthText(row.distanceM, unit))
        case 'pace': {
            const seconds = averageSecPerKm(row)
            if (seconds === null || discipline === 'other') return null
            return rounded(scaleOf(discipline, unit).value(seconds), measure, discipline === 'ride')
        }
        case 'time':
            return rounded(row.durationSec, measure, false)
        case 'climb':
            return row.elevationGainM === undefined ? null : parseFloat(gain(row.elevationGainM, unit))
        case 'heartRate':
            return row.avgHr ?? null
        case 'hour':
            return rounded(row.minute / 60, measure, false)
    }
}

/** The ranges that leave something out. A pace that the kind does not have is no filter, and the sentence does not say it. */
function rangesOf(search: Search): { measure: Measure; least: number; most: number }[] {
    const speed = paceOf(search.kind) === 'ride'
    return measures.flatMap(measure => {
        const range = search.ranges[measure]
        if (!range || (range.least === null && range.most === null)) return []
        if (measure === 'pace' && !paceOf(search.kind)) return []
        const end = (value: number | null, open: number) => (value === null ? open : rounded(value, measure, speed))
        return [{ measure, least: end(range.least, -Infinity), most: end(range.most, Infinity) }]
    })
}

/** A time of day may run past midnight, such as 22 to 5. */
const within = (value: number, { measure, least, most }: { measure: Measure; least: number; most: number }) =>
    measure === 'hour' && least > most ? value >= least || value <= most : value >= least && value <= most

const isKind = (row: WorkoutRow, kind: Kind) => kind === 'all' || row.sport === kind || disciplineOf[row.sport] === kind

/** The filters of a search as questions about one workout. A null answer is a measurement that is missing. */
function filtersOf(search: Search, unit: Unit): [Filter, (row: WorkoutRow) => boolean | null][] {
    const { kind, place, from, to } = search
    const filters: [Filter, (row: WorkoutRow) => boolean | null][] = []
    if (kind !== 'all') filters.push(['kind', row => isKind(row, kind)])
    for (const range of rangesOf(search))
        filters.push([
            range.measure,
            row => {
                const value = valueOf(row, range.measure, unit)
                return value === null ? null : within(value, range)
            },
        ])
    if (place !== null) filters.push(['place', row => (place === 'none' ? !row.route : row.place === place)])
    if (from !== null || to !== null) filters.push(['dates', row => (from === null || row.day >= from) && (to === null || row.day <= to)])
    if (search.check) filters.push(['check', looksTooHigh])
    if (search.ids) {
        const ids = new Set(search.ids)
        filters.push(['ids', row => ids.has(row.id)])
    }
    return filters
}

const isMeasure = (filter: Filter): filter is Measure => measures.some(measure => measure === filter)

/** The workouts that fit, in their order, and for each measure how many were left out only because they lack one. */
export function find(rows: WorkoutRow[], search: Search, unit: Unit): { found: WorkoutRow[]; without: Partial<Record<Measure, number>> } {
    const filters = filtersOf(search, unit),
        found: WorkoutRow[] = [],
        without: Partial<Record<Measure, number>> = {}
    rows: for (const row of rows) {
        const missing: Measure[] = []
        for (const [filter, fits] of filters) {
            const answer = fits(row)
            if (answer === false) continue rows
            if (answer === null && isMeasure(filter)) missing.push(filter)
        }
        if (!missing.length) found.push(row)
        for (const measure of missing) without[measure] = (without[measure] ?? 0) + 1
    }
    return { found, without }
}

export type Order = 'newest' | 'oldest' | 'longest' | 'fastest' | 'climb'
/** Orders by the time they began. */
export const older = (a: WorkoutRow, b: WorkoutRow) => a.day.localeCompare(b.day) || a.minute - b.minute || a.id.localeCompare(b.id)

/** A sorted copy. Workouts without the measurement come last, and equal ones newest first. */
export function sorted(rows: WorkoutRow[], by: Order): WorkoutRow[] {
    if (by === 'newest') return rows.toSorted((a, b) => older(b, a))
    if (by === 'oldest') return rows.toSorted(older)
    // The smaller comes first.
    const rank = (row: WorkoutRow) => {
        if (by === 'fastest') return averageSecPerKm(row) ?? Infinity
        return -((by === 'climb' ? row.elevationGainM : coversGround(row) ? row.distanceM : undefined) ?? -1)
    }
    return rows
        .map(row => ({ row, rank: rank(row) }))
        .sort((a, b) => (a.rank === b.rank ? older(b.row, a.row) : a.rank - b.rank))
        .map(({ row }) => row)
}

/**
 * The one filter to give up when nothing fits, and how many workouts that finds. Null when no single one helps.
 * With a pace set the kind is not offered: another kind has no such pace, so that would give up two.
 */
export function loosen(rows: WorkoutRow[], search: Search, unit: Unit): { drop: Filter; count: number } | null {
    const filters = filtersOf(search, unit),
        paced = filters.some(([filter]) => filter === 'pace'),
        alone = new Map<Filter, number>()
    let found = 0
    rows: for (const row of rows) {
        let barrier: Filter | undefined
        for (const [filter, fits] of filters) {
            if (fits(row)) continue
            if (barrier) continue rows
            barrier = filter
        }
        if (barrier) alone.set(barrier, (alone.get(barrier) ?? 0) + 1)
        else found++
    }
    let best: { drop: Filter; count: number } | null = null
    for (const [drop] of filters) {
        const more = alone.get(drop) ?? 0
        if (!more || (drop === 'kind' && paced)) continue
        if (!best || found + more > best.count) best = { drop, count: found + more }
    }
    return best
}

/** Widths of a bar that give round numbers. */
function widthsOf(measure: Measure, kind: Kind, unit: Unit): number[] {
    if (measure === 'pace') return scaleOf(paceOf(kind) ?? 'run', unit).steps
    return {
        distance: [0.5, 1, 2, 5, 10, 20, 50, 100],
        time: [300, 600, 900, 1800, 3600, 7200],
        climb: [10, 20, 50, 100, 200, 500, 1000, 2000],
        heartRate: [1, 2, 5, 10],
        hour: [1],
    }[measure]
}
/** The usual workouts get about this many bars, and with the unusual ones there are never more than `mostBars`. */
const usualBars = 16
const mostBars = 40

/** The part that holds all but far outliers, which lie more than three times the middle half away from it. */
function usual(values: number[]): [low: number, high: number] {
    const at = (share: number) => values[Math.round((values.length - 1) * share)]!
    const spread = 3 * (at(0.75) - at(0.25))
    const near = values.filter(value => value >= at(0.25) - spread && value <= at(0.75) + spread)
    return [near[0]!, near.at(-1)!]
}

/**
 * Bars for choosing a range of a measure, over the workouts that fit every other filter. Each but the last leaves out its
 * upper end. All are equally wide, unless an outlier would need too many: then the outermost bar reaches out to hold it.
 */
export function bins(
    rows: WorkoutRow[],
    search: Search,
    measure: Measure,
    unit: Unit,
): { from: number; to: number; count: number; inside: boolean }[] {
    if (measure === 'pace' && !paceOf(search.kind)) return []
    const others = { ...search, ranges: { ...search.ranges, [measure]: undefined } }
    const values = find(rows, others, unit)
        .found.map(row => valueOf(row, measure, unit))
        .filter(value => value !== null)
        .sort((a, b) => a - b)
    const [least] = values,
        most = values.at(-1)
    if (least === undefined || most === undefined) return []

    const range = rangesOf(search).find(range => range.measure === measure)
    // The day is always whole, because a range may run past its end.
    const reach = measure === 'hour' ? [0, 24] : [least, most, range?.least ?? least, range?.most ?? most].filter(Number.isFinite)
    const [low, high] = measure === 'hour' ? [0, 24] : usual(values)
    const widths = widthsOf(measure, search.kind, unit),
        width = widths.find(width => (high - low) / width <= usualBars) ?? widths.at(-1)!
    // Half a millionth of a bar: a tenth is not exact, and must not open another bar.
    const down = (value: number) => Math.floor(value / width + 5e-7),
        up = (value: number) => Math.ceil(value / width - 5e-7)
    const outer = [down(Math.min(...reach)), up(Math.max(...reach))] as const
    // Leaving out its upper end, a bar that is not the last holds the usual highest value only by reaching past it.
    let first = down(low),
        end = Math.max(outer[1] > up(high) ? down(high) + 1 : up(high), first + 1)
    // Whole bars out to the farthest value on either side, as long as there is room for them.
    if (outer[1] - Math.min(first, outer[0]) <= mostBars) [first, end] = [Math.min(first, outer[0]), Math.max(end, outer[1])]
    else {
        const spare = mostBars - (end - first)
        if (first - outer[0] <= spare / 2) first = Math.min(first, outer[0])
        if (outer[1] - end <= spare / 2) end = Math.max(end, outer[1])
        // One bar more on a side where something is left over.
        if (outer[0] < first) first--
        if (outer[1] > end) end++
    }
    const round = (steps: number) => Number((steps * width).toFixed(1))
    const bars = Array.from({ length: end - first }, (_, i) => ({
        from: round(first + i),
        to: round(first + i + 1),
        count: 0,
        inside: false,
    }))
    const start = bars[0]!,
        last = bars.at(-1)!
    start.from = round(Math.min(first, outer[0]))
    last.to = round(Math.max(end, outer[1]))
    for (const value of values) bars[Math.max(0, Math.min(bars.length - 1, down(value) - first))]!.count++
    for (const bar of bars) bar.inside = !range || isInside(bar, bar === last, range)
    return bars
}

/** Whether a range holds at least half of a bar, or a bar half of the range where that is the smaller one. */
function isInside(bar: { from: number; to: number }, last: boolean, range: { measure: Measure; least: number; most: number }): boolean {
    const { measure, least, most } = range
    if (measure === 'hour' && least > most)
        return isInside(bar, last, { measure, least, most: Infinity }) || isInside(bar, last, { measure, least: -Infinity, most })
    if (least >= bar.to && !(last && least === bar.to)) return false
    const shared = Math.min(bar.to, most) - Math.max(bar.from, least)
    return shared >= Math.min(bar.to - bar.from, most - least) / 2 - 1e-9
}

/** The same search in the other unit. Its ends stay exact, so changing back gives the first search again. */
export function inUnit(search: Search, from: Unit, to: Unit): Search {
    if (from === to) return search
    // How many of the new unit one of the old one is.
    const longer = distance(1, to) / distance(1, from),
        paced = paceOf(search.kind)
    const factors: Partial<Record<Measure, number>> = {
        distance: longer,
        climb: from === 'mi' ? 0.3048 : 1 / 0.3048,
        ...(paced === 'run' ? { pace: 1 / longer } : paced === 'ride' ? { pace: longer } : {}),
    }
    const ranges: Search['ranges'] = {}
    for (const measure of measures) {
        const range = search.ranges[measure],
            factor = factors[measure] ?? 1
        if (!range) continue
        ranges[measure] = { least: range.least && range.least * factor, most: range.most && range.most * factor }
    }
    return { ...search, ranges }
}

/** The search for another kind, without a pace or distance that the new kind does not have. */
export function withKind(search: Search, kind: Kind): Search {
    const ranges = { ...search.ranges }
    if (!hasDistance(kind)) delete ranges.distance
    if (paceOf(kind) !== paceOf(search.kind)) delete ranges.pace
    return { ...search, kind, ranges }
}
