/** What the windows for sport and place offer, with how many workouts each would find. Pure, no I/O. */
import type { Sport } from '../data'
import { disciplineOf } from '../analysis/sports'
import type { Unit } from '../metrics'
import type { WorkoutRow } from './rows'
import { find, withKind, type Kind, type Search } from './search'
import { kindName } from './sentence'

/** Everything, then the sports the person has, with the kinds of run under the runs when there are several. */
export function kindsIn(rows: WorkoutRow[], search: Search, unit: Unit): { kind: Kind; name: string; count: number }[] {
    const uses = new Map<Sport, number>()
    for (const { sport } of rows) uses.set(sport, (uses.get(sport) ?? 0) + 1)
    const sports = [...uses].sort(([, a], [, b]) => b - a).map(([sport]) => sport),
        of = (group: string) => sports.filter(sport => disciplineOf[sport] === group)
    const runs = of('run')
    const kinds: Kind[] = [
        'all',
        ...(runs.length ? (['run'] as const) : []),
        ...(runs.length > 1 ? runs : []),
        ...(of('ride').length ? (['ride'] as const) : []),
        ...(of('swim').length ? (['swim'] as const) : []),
        ...of('other'),
    ]
    // The one that is chosen stays in the list, also when no workout of it is left.
    if (!kinds.includes(search.kind)) kinds.push(search.kind)
    return kinds.map(kind => ({ kind, name: kindName(kind), count: find(rows, withKind(search, kind), unit).found.length }))
}

/** The towns with workouts that fit everything else, the most used first, and how many fit without a route. */
export function placesIn(rows: WorkoutRow[], search: Search, unit: Unit) {
    // A choice of place also gives up "one route", which lies in one place anyway.
    const fits = find(rows, { ...search, place: null, ids: null }, unit).found
    const counts = new Map<number, number>()
    if (typeof search.place === 'number') counts.set(search.place, 0)
    let none = 0
    for (const { place, route } of fits) {
        if (!route) none++
        else if (place !== undefined) counts.set(place, (counts.get(place) ?? 0) + 1)
    }
    const towns = [...counts].sort(([, a], [, b]) => b - a).map(([index, count]) => ({ index, count }))
    return { all: fits.length, towns, none }
}
