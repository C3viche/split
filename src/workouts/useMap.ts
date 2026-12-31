/** What the map of a page shows, and where it is sent. The Workouts and Year pages share it. */
import { useCallback, useMemo, useState } from 'react'
import type { Position } from '../analysis/route'
import { disciplineOf } from '../analysis/sports'
import { indexOf, type At } from './kept'
import { unpackLine } from './line'
import type { Route } from './network'
import type { Goal } from './Picture'
import type { Place, WorkoutRow } from './rows'
import type { Stretch } from './stretch'
import { busiestSpot, nearStretches } from './heatPaths'
import { useNetworks } from './useLog'
import { together } from './together'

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
/** The people on the map when there is more than the viewer. */
export interface Company {
    /** Everyone shown, in the order that gives them their side along a street in common. The viewer is one of them. */
    lanes: string[]
    /** The viewer's own id, whose routes carry no `who`. */
    viewer: string
    /** The color of each, from 0 to 5. */
    colors: ReadonlyMap<string, number>
    /** The paths of those who share only a heatmap. */
    heat: ReadonlyMap<string, Stretch[]>
    /** What each is called on a button. */
    names: ReadonlyMap<string, string>
    /** Leaves only the streets that two or more went along. */
    onlyShared: boolean
}
const none: Stretch[] = []

/** Where a workout was: its town, or where its route begins while the town has no name yet. */
export function whereOf({ id, route, place }: WorkoutRow, places: Place[], lineOf: LineOf): At | null {
    if (!route) return null
    const town = place === undefined ? undefined : places[place],
        line = town ? undefined : lineOf(id),
        first = line === undefined ? undefined : unpackLine(line)[0]?.[0]
    return town ?? (first ? { name: '', ...first } : null)
}

/** The workouts whose routes are on the same map as `at`. One whose town has no name yet counts by where its route begins. */
export function rowsAround(rows: WorkoutRow[], at: At, places: Place[], lineOf: LineOf): WorkoutRow[] {
    const here = new Set(places.flatMap((place, i) => (metersBetween(place, at) < sameMapM ? [i] : [])))
    return rows.filter(row => {
        if (row.place !== undefined) return here.has(row.place)
        const start = whereOf(row, places, lineOf)
        return !!start && metersBetween(start, at) < sameMapM
    })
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
    company,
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
    company?: Company
}) {
    /** Counts up whenever the map is sent somewhere, also to where it already is. `route` is what it goes there for. */
    const [trip, setTrip] = useState<{ count: number; route: string | null }>({ count: 0, route: null })
    const travel = useCallback((route: string | null) => setTrip(({ count }) => ({ count: count + 1, route })), [])

    const towns = useMemo(() => townsOf(found, places), [found, places]),
        few = useMemo(() => townsOf(all, places).slice(0, 4), [all, places])
    const near = useMemo<Route[]>(() => {
        if (!at) return []
        const here = new Set(places.flatMap((place, i) => (metersBetween(place, at) < sameMapM ? [i] : [])))
        return found.flatMap(({ id, sport, route, place, who }) => {
            // One without a town yet may be here. The map leaves out what is far away.
            const line = route && (place === undefined || here.has(place)) ? lineOf(id) : undefined
            return line ? [{ id, discipline: disciplineOf[sport], line, ...(who && { who }) }] : []
        })
    }, [found, at, places, lineOf])
    const networks = useNetworks(near)
    const { stretches, commonM } = useMemo(() => {
        const own = networks.get('') ?? none
        if (!company) return { stretches: own, commonM: 0 }
        // With company everyone has a color, the viewer too, and nobody is drawn on top of somebody else along a street.
        if (!at) return { stretches: none, commonM: 0 }
        const paths = company.lanes.map(id => {
            const slot = company.colors.get(id) ?? 0,
                list =
                    id === company.viewer
                        ? own
                        : company.heat.get(id)
                          ? nearStretches(company.heat.get(id)!, at, sameMapM)
                          : (networks.get(id) ?? none)
            return list.map(stretch => ({ ...stretch, who: slot }))
        })
        return together(paths, at, company.onlyShared)
    }, [networks, company, at])
    const line = picked === null ? undefined : lineOf(picked)
    const route = useMemo(() => (line ? unpackLine(line) : null), [line])

    const aimed = trip.route === null ? near.length > 0 : lineOf(trip.route) !== undefined
    const goal: Goal | null = at && { at, trip: `${trip.count} ${Number(aimed)}` }
    function fit(): Position[] {
        const line = trip.route === null ? undefined : lineOf(trip.route)
        if (line) return unpackLine(line).flat()
        // With only heatmaps on, the busiest streets near the town are what the map fits.
        if (!near.length && at && company)
            return [...company.heat.values()].flatMap(stretches =>
                nearStretches(stretches, at, sameMapM)
                    .filter(stretch => stretch.times >= 3)
                    .flatMap(({ points }) => points.filter((_, i) => i % 8 === 0)),
            )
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
    const buttons = useMemo(
        () =>
            at?.name && !few.some(town => isTown(town, at))
                ? [...few.slice(0, 3), { count: 0, index: indexOf(at, places) ?? -1, ...at }]
                : few,
        [at, few, places],
    )
    // A heatmap has no towns, so a button for where it is busiest takes the map there, unless a town button already does.
    const heatButtons = useMemo(() => {
        if (!company) return []
        return [...company.heat].flatMap(([id, stretches]) => {
            const spot = busiestSpot(stretches)
            return spot && !buttons.some(town => metersBetween(town, spot) < sameMapM)
                ? [{ count: 0, index: -1, name: `${company.names.get(id) ?? ''}’s area`, ...spot }]
                : []
        })
    }, [company, buttons])
    return { at, towns, few: [...buttons, ...heatButtons], stretches, commonM, route, goal, fit, travel }
}
export type MapState = ReturnType<typeof useMap>
