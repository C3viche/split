/** What was searched for, kept while this tab is open. Never in the address, which would then hold a place. */
import { z } from 'zod'
import { SportSchema } from '../data'
import type { Unit } from '../metrics'
import { disciplineOf, type Discipline } from '../analysis/sports'
import { yearIn } from './days'
import type { Place, WorkoutList, WorkoutRow } from './rows'
import { emptySearch, inUnit, type Order, type Search } from './search'

/** Where the map is. A route whose town has no name yet has a position all the same. */
const SpotSchema = z.object({ name: z.string(), lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) })
export type At = z.infer<typeof SpotSchema>
const RangeSchema = z.object({ least: z.number().nullable(), most: z.number().nullable() }).optional()
const day = z.iso.date().nullable()

const KeptSchema = z.object({
    search: z.object({
        kind: z.union([z.enum(['all', 'run', 'ride', 'swim']), SportSchema]),
        ranges: z.object({
            distance: RangeSchema,
            pace: RangeSchema,
            time: RangeSchema,
            climb: RangeSchema,
            heartRate: RangeSchema,
            hour: RangeSchema,
        }),
        from: day,
        to: day,
        ids: z.array(z.string()).nullable(),
        check: z.literal(true).optional(),
    }),
    /** By name and position, because the places are counted anew whenever workouts are added. */
    place: z.union([SpotSchema, z.literal('none')]).nullable(),
    /** The unit of the ranges. */
    unit: z.enum(['mi', 'km']),
    order: z.enum(['newest', 'oldest', 'longest', 'fastest', 'climb']),
    /** Whether the days along the bottom go over all years, also while a part of them is chosen. */
    whole: z.boolean(),
    at: SpotSchema.nullable(),
    /** Whether only the workouts around `at` are listed, because that place was chosen on the map. */
    around: z.literal(true).optional(),
})
export interface Kept {
    search: Omit<Search, 'place'>
    place: At | 'none' | null
    unit: Unit
    order: Order
    whole: boolean
    at: At | null
    around?: true
}

/** The place is kept beside the rest. */
export const withoutPlace = ({ kind, ranges, from, to, ids, check }: Search): Kept['search'] => ({
    ...{ kind, ranges, from, to, ids },
    ...(check && { check }),
})

/** Everything of this year, or of the last one with workouts. Only the runs for someone who mostly runs. */
export function startOf({ rows, today }: Pick<WorkoutList, 'rows' | 'today'>, unit: Unit): Kept {
    const now = yearIn(today),
        years = rows.map(row => yearIn(row.day)),
        year = years.includes(now) || !years.length ? now : Math.max(...years)
    const counts: Record<Discipline, number> = { run: 0, ride: 0, swim: 0, other: 0 }
    rows.forEach((row, i) => {
        if (years[i] === year) counts[disciplineOf[row.sport]]++
    })
    const runs = counts.run > 0 && counts.run >= Math.max(...Object.values(counts))
    return {
        search: withoutPlace({ ...emptySearch(year), kind: runs ? 'run' : 'all' }),
        place: null,
        unit,
        order: 'newest',
        whole: false,
        at: null,
    }
}

const samePlace = (a: At, b: At) => a.name === b.name && Math.abs(a.lat - b.lat) < 0.1 && Math.abs(a.lng - b.lng) < 0.1
/** The places of two people in one list, each town once. `index` says where each of `more` is in it. */
export function joinPlaces(places: Place[], more: Place[]): { places: Place[]; index: number[] } {
    const all = [...places]
    const index = more.map(place => {
        const known = indexOf(place, all)
        return known ?? all.push(place) - 1
    })
    return { places: all, index }
}
/** Which of the places it is now. One that is gone filters nothing any more. */
export function indexOf(place: At, places: Place[]): number | null {
    const found = places.findIndex(other => samePlace(place, other))
    return found < 0 ? null : found
}
/** The search as it is now, with the places of now and in the unit that is read. */
export const searchOf = ({ search, place, unit: was }: Kept, places: Place[], unit: Unit): Search =>
    inUnit({ ...search, place: place === null || place === 'none' ? place : indexOf(place, places) }, was, unit)

/** Whether nothing was changed that "Start over" would undo. */
export const isStart = ({ search, place }: Kept, start: Kept) =>
    place === null && !search.ids && !search.check && JSON.stringify(tidy(search)) === JSON.stringify(tidy(start.search))
const tidy = ({ kind, ranges, from, to }: Kept['search']) => [kind, from, to, Object.values(ranges).some(Boolean)]

/** Every workout over the same route as this one, and the map where it is. */
export const routeSearch = (kept: Kept, { id, sport }: Pick<WorkoutRow, 'id' | 'sport'>, others: string[]): Kept => ({
    ...kept,
    search: {
        kind: disciplineOf[sport] === 'other' ? 'all' : disciplineOf[sport],
        ranges: {},
        from: null,
        to: null,
        ids: [id, ...others],
    },
    place: null,
    around: undefined,
    whole: true,
})

/** Every run in every year whose climb looks too high, and the map where it is. */
export const checkSearch = (kept: Kept): Kept => ({
    ...kept,
    search: { kind: 'run', ranges: {}, from: null, to: null, ids: null, check: true },
    place: null,
    around: undefined,
    whole: true,
})

const keyOf = (viewer: string) => 'split-workouts-' + viewer
export function readKept(viewer: string): Kept | null {
    try {
        const { data } = KeptSchema.safeParse(JSON.parse(sessionStorage.getItem(keyOf(viewer)) ?? 'null'))
        return data ?? null
    } catch {
        // Private browsing, or something else wrote there.
        return null
    }
}
export function writeKept(viewer: string, kept: Kept) {
    try {
        sessionStorage.setItem(keyOf(viewer), JSON.stringify(kept))
    } catch {
        /* Private browsing: until the page is left. */
    }
}
