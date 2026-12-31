/** Where the route maker first looks: the town where the member's recent workouts were, from their own data and nowhere else. */
import { useEffect, useState } from 'react'
import { loadWorkouts } from '../client'
import type { Town } from './places'

/** The town that most of the latest runs were in, and the towns of all workouts, the most used first. */
export function ownTowns(rows: { place?: number | undefined; sport: string }[], places: Town[]): { home: Town | undefined; all: Town[] } {
    const count = (list: typeof rows) => {
        const counts = new Map<number, number>()
        for (const { place } of list) if (place !== undefined && places[place]) counts.set(place, (counts.get(place) ?? 0) + 1)
        return [...counts].sort(([, a], [, b]) => b - a).flatMap(([i]) => places[i] ?? [])
    }
    const recent = rows.slice(0, 40)
    return { home: count(recent.filter(row => row.sport.includes('run')))[0] ?? count(recent)[0], all: count(rows) }
}

export type Start = { status: 'loading' } | { status: 'ready'; home: Town | undefined; own: Town[] }

export function useStart(viewer: string, demo: boolean): Start {
    const [start, setStart] = useState<Start>({ status: 'loading' })
    useEffect(() => {
        let live = true
        if (demo) {
            setStart({ status: 'ready', home: undefined, own: [] })
            return
        }
        loadWorkouts(viewer).then(
            list => {
                if (!live) return
                const { home, all } = ownTowns(list.rows, list.places)
                setStart({ status: 'ready', home, own: all.slice(0, 6) })
            },
            () => live && setStart({ status: 'ready', home: undefined, own: [] }),
        )
        return () => {
            live = false
        }
    }, [viewer, demo])
    return start
}
