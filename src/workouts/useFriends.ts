/** Loading what the members of the group share of their maps. It starts only once the viewer's own map is there, and never holds it up. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { RequestFailed } from '../client'
import type { Heat, MapPerson } from './friends'
import { lineStore, type LineStore, type Routes } from './lineStore'
import type { WorkoutList } from './rows'
import type { FriendsSource } from './source'

/** `gone` is a member who stopped sharing since the list was made, which the server answers as it answers a member who never did. */
export type Layer = { state: 'loading' | 'failed' | 'gone' } | { state: 'ready'; heat: Heat } | { state: 'ready'; list: WorkoutList }
export interface Friends {
    /** `off` where there is no group to ask about. */
    status: 'off' | 'waiting' | 'loading' | 'failed' | 'ready'
    /** The color the viewer has in this group. */
    mine: number
    people: MapPerson[]
    layers: ReadonlyMap<string, Layer>
    /** The routes of the people who share them, by workout. */
    lineOf: (id: string) => string | undefined
    /** Asks again for what failed. */
    retry: () => void
    /** Asks for the lines of some years of a person who shares routes. */
    want: (athlete: string, years: number[]) => void
    /** Whether lines are on their way, or could not be had. */
    loading: boolean
    failedLines: boolean
}

interface Loaded {
    group: string
    mine: number
    people: MapPerson[]
}
const noPeople: MapPerson[] = []
const noLayers: ReadonlyMap<string, Layer> = new Map()
const idle: Routes = { lineOf: () => undefined, loading: false, failed: false }

/** Waits for the page to be drawn before it asks, and asks when the browser has nothing else to do. */
const later = (run: () => void) => {
    if (typeof window.requestIdleCallback === 'function') {
        const id = window.requestIdleCallback(run, { timeout: 800 })
        return () => window.cancelIdleCallback(id)
    }
    const id = window.setTimeout(run, 120)
    return () => window.clearTimeout(id)
}

export function useFriends(source: FriendsSource, group: string | undefined, ready: boolean): Friends {
    const [loaded, setLoaded] = useState<Loaded>()
    const [failedMap, setFailedMap] = useState<string>()
    const [layers, setLayers] = useState<ReadonlyMap<string, Layer>>(noLayers)
    const [attempt, setAttempt] = useState(0)
    const [lines, setLines] = useState<Routes>(idle)
    // The lines of each person of each group, kept for as long as the page is open.
    const kept = useRef(new Map<string, LineStore>())

    // Who shares a map.
    useEffect(() => {
        if (!group || !ready) return
        let active = true
        const stop = later(() => {
            source.map(group).then(
                map => {
                    if (!active) return
                    setLoaded({ group, mine: map.mine, people: map.people })
                    setFailedMap(undefined)
                },
                () => active && setFailedMap(group),
            )
        })
        return () => {
            active = false
            stop()
        }
    }, [source, group, ready, attempt])

    // What each of them shares.
    const here = loaded?.group === group ? loaded : undefined,
        people = here?.people ?? noPeople
    useEffect(() => {
        if (!group) return
        let active = true
        const next = new Map<string, Layer>()
        const set = (id: string, layer: Layer) => {
            if (!active) return
            next.set(id, layer)
            setLayers(new Map(next))
        }
        const trouble = (id: string) => (error: unknown) =>
            set(id, { state: error instanceof RequestFailed && error.status === 404 ? 'gone' : 'failed' })
        for (const person of people) {
            next.set(person.id, { state: 'loading' })
            if (person.maps === 'heat')
                source.heat(group, person.id).then(heat => set(person.id, { state: 'ready', heat }), trouble(person.id))
            else source.list(group, person.id).then(list => set(person.id, { state: 'ready', list }), trouble(person.id))
        }
        setLayers(new Map(next))
        return () => {
            active = false
        }
    }, [source, group, people, attempt])

    const published = useCallback(() => {
        const all = [...kept.current.entries()].filter(([key]) => key.startsWith(group + '|')).map(([, store]) => store)
        setLines({
            lineOf: id => all.map(store => store.snapshot().lineOf(id)).find(line => line !== undefined),
            loading: all.some(store => store.snapshot().loading),
            failed: all.some(store => store.snapshot().failed),
        })
    }, [group])
    useEffect(() => {
        const stops = [...kept.current.values()].map(store => store.subscribe(published))
        return () => stops.forEach(stop => stop())
    }, [published, people])

    const want = useCallback(
        (athlete: string, years: number[]) => {
            const layer = layers.get(athlete)
            if (!group || layer?.state !== 'ready' || !('list' in layer)) return
            const key = group + '|' + athlete
            let store = kept.current.get(key)
            if (!store) {
                store = lineStore(year => source.lines(group, athlete, year))
                kept.current.set(key, store)
                store.subscribe(published)
            }
            store.want(years, layer.list)
        },
        [layers, group, source, published],
    )
    const retry = useCallback(() => {
        for (const store of kept.current.values()) store.retry()
        setAttempt(count => count + 1)
    }, [])

    const status: Friends['status'] = !group
        ? 'off'
        : failedMap === group
          ? 'failed'
          : here
            ? [...layers.values()].some(layer => layer.state === 'loading')
                ? 'loading'
                : 'ready'
            : ready
              ? 'loading'
              : 'waiting'
    return {
        status,
        mine: here?.mine ?? 0,
        people,
        layers,
        lineOf: lines.lineOf,
        retry,
        want,
        loading: lines.loading,
        failedLines: lines.failed,
    }
}
