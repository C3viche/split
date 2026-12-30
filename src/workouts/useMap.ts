/** What the map of a page shows, and where it is sent. The Workouts and Year pages share it. */
import { useCallback, useMemo, useState } from 'react'
import type { Position } from '../analysis/route'
import { disciplineOf } from '../analysis/sports'
import { indexOf, type At } from './kept'
import { unpackLine } from './line'
import type { Route } from './network'
import type { Goal } from './Picture'
import type { Place, WorkoutRow } from './rows'
import { useStretches } from './useLog'

/** Towns this near are on the same map. */
const sameMapM = 60_000
const metersBetween = (a: Position, b: Position) =>
    111_320 * Math.hypot(a.lat - b.lat, (((a.lng - b.lng + 540) % 360) - 180) * Math.cos((a.lat * Math.PI) / 180))
/** Whether two places are one town. */
export const isTown = (a: At, b: At) => a.name === b.name && metersBetween(a, b) < 5000

export interface Town extends Place {
    index: number
    count: number
}
type LineOf = (id: string) => string | undefined

/** Where a workout was: its town, or where its route begins while the town has no name yet. */
export function whereOf({ id, route, place }: WorkoutRow, places: Place[], lineOf: LineOf): At | null {
    if (!route) return null
    const town = place === undefined ? undefined : places[place],
        line = town ? undefined : lineOf(id),
        first = line === undefined ? undefined : unpackLine(line)[0]?.[0]
    return town ?? (first ? { name: '', ...first } : null)
}

/** The towns of some workouts, the most used first. */
function townsOf(rows: WorkoutRow[], places: Place[]): Town[] {
    const counts = new Map<number, number>()
    for (const { place } of rows) if (place !== undefined) counts.set(place, (counts.get(place) ?? 0) + 1)
    return [...counts].sort(([, a], [, b]) => b - a).map(([index, count]) => ({ index, count, ...places[index]! }))
}

export function useMap({
    found,
    all = found,
    places,
    at,
    picked,
    lineOf,
}: {
    /** The workouts to show. */
    found: WorkoutRow[]
    /** Those that the buttons for places stand for, when there are more of them. */
    all?: WorkoutRow[]
    places: Place[]
    /** The place that is open, or null for the whole globe. */
    at: At | null
    picked: string | null
    lineOf: LineOf
}) {
    /** Counts up whenever the map is sent somewhere, also to where it already is. `route` is what it goes there for. */
    const [trip, setTrip] = useState<{ count: number; route: string | null }>({ count: 0, route: null })
    const travel = useCallback((route: string | null) => setTrip(({ count }) => ({ count: count + 1, route })), [])

    const towns = useMemo(() => townsOf(found, places), [found, places]),
        few = useMemo(() => townsOf(all, places).slice(0, 4), [all, places])
    const near = useMemo<Route[]>(() => {
        if (!at) return []
        const here = new Set(places.flatMap((place, i) => (metersBetween(place, at) < sameMapM ? [i] : [])))
        return found.flatMap(({ id, sport, route, place }) => {
            // One without a town yet may be here. The map leaves out what is far away.
            const line = route && (place === undefined || here.has(place)) ? lineOf(id) : undefined
            return line ? [{ id, discipline: disciplineOf[sport], line }] : []
        })
    }, [found, at, places, lineOf])
    const stretches = useStretches(near)
    const line = picked === null ? undefined : lineOf(picked)
    const route = useMemo(() => (line ? unpackLine(line) : null), [line])

    const aimed = trip.route === null ? near.length > 0 : lineOf(trip.route) !== undefined
    const goal: Goal | null = at && { at, trip: `${trip.count} ${Number(aimed)}` }
    function fit(): Position[] {
        const line = trip.route === null ? undefined : lineOf(trip.route)
        if (line) return unpackLine(line).flat()
        // Runs say more about a town than one long ride out of it.
        const runs = near.filter(route => route.discipline === 'run'),
            shown = runs.length ? runs : near,
            every = Math.max(1, Math.floor(shown.length / 60))
        return shown
            .filter((_, i) => i % every === 0)
            .flatMap(route => {
                const points = unpackLine(route.line).flat(),
                    step = Math.max(1, Math.floor(points.length / 24))
                return points.filter((_, i) => i % step === 0)
            })
    }

    // The town that is open keeps its button, also when nothing there fits.
    const buttons =
        at?.name && !few.some(town => isTown(town, at)) ? [...few.slice(0, 3), { count: 0, index: indexOf(at, places) ?? -1, ...at }] : few
    return { at, towns, few: buttons, stretches, route, goal, fit, travel }
}
export type MapState = ReturnType<typeof useMap>
