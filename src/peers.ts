/** Group members' series, held only while they may be shown. */
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { Progress } from './analysis/progress'
import type { Discipline } from './analysis/sports'
import type { loadProgress } from './client'

export type PeerEntry = Progress | 'loading' | 'failed'

/**
 * One store serves one viewer, group and sport, so nothing is carried between them.
 * It holds only the peers it was last asked for, and loads a few at a time.
 */
export function peerStore(load: (id: string) => Promise<Progress>, limit = 3) {
    let entries: ReadonlyMap<string, PeerEntry> = new Map()
    const listeners = new Set<() => void>()
    /** The request whose reply still counts, per peer. */
    const tickets = new Map<string, symbol>()
    let queue: string[] = []
    let running = 0

    function publish(change: (next: Map<string, PeerEntry>) => void) {
        const next = new Map(entries)
        change(next)
        entries = next
        listeners.forEach(listener => listener())
    }

    function pump() {
        while (running < limit && queue.length) {
            const id = queue.shift()!
            const ticket = Symbol()
            tickets.set(id, ticket)
            running++
            const settle = (entry: PeerEntry) => {
                running--
                if (tickets.get(id) === ticket) publish(next => next.set(id, entry))
                pump()
            }
            // A failed load drops the data: access may have been withdrawn.
            load(id).then(settle, () => settle('failed'))
        }
    }

    function ask(ids: string[]) {
        queue.push(...ids.filter(id => !queue.includes(id)))
        pump()
    }

    return {
        subscribe: (listener: () => void) => {
            listeners.add(listener)
            return () => {
                listeners.delete(listener)
            }
        },
        snapshot: () => entries,
        want: (ids: string[]) => {
            const gone = [...entries.keys()].filter(id => !ids.includes(id))
            const added = ids.filter(id => !entries.has(id))
            if (!gone.length && !added.length) return
            gone.forEach(id => tickets.delete(id))
            queue = queue.filter(id => ids.includes(id))
            publish(next => {
                gone.forEach(id => next.delete(id))
                added.forEach(id => next.set(id, 'loading'))
            })
            ask(added)
        },
        /** Asks again for everyone held, showing what is here until the reply. */
        refresh: () => {
            ask([...entries.keys()])
        },
        retry: () => {
            const failed = [...entries].flatMap(([id, entry]) => (entry === 'failed' ? [id] : []))
            publish(next => failed.forEach(id => next.set(id, 'loading')))
            ask(failed)
        },
        clear: () => {
            tickets.clear()
            queue = []
            if (entries.size) publish(next => next.clear())
        },
    }
}

/**
 * Trends of the members `ids` for one sport, each loading, failed or in. They are asked again when the window gets focus or
 * a refresh is announced, and nothing is held once the page is left.
 */
export function usePeers(
    load: typeof loadProgress | undefined,
    viewer: string,
    group: string | undefined,
    sport: Discipline,
    ids: string[],
    all?: boolean,
) {
    const store = useMemo(
        () => peerStore(id => (load ? load(viewer, id, group, sport, all) : Promise.reject(Error('No source')))),
        [load, viewer, group, sport, all],
    )
    const wanted = JSON.stringify(ids)
    useEffect(() => {
        store.want(JSON.parse(wanted) as string[])
    }, [store, wanted])
    useEffect(() => {
        window.addEventListener('focus', store.refresh)
        window.addEventListener('split-refresh', store.refresh)
        return () => {
            window.removeEventListener('focus', store.refresh)
            window.removeEventListener('split-refresh', store.refresh)
            store.clear()
        }
    }, [store])
    return { entries: useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot), retry: store.retry }
}

/** How many peers one chart can carry and stay readable. */
export const compareLimit = 3

/** A chosen peer keeps their place, and so their marker, until turned off. */
export function toggleSlot(slots: (string | null)[], id: string): (string | null)[] {
    const at = slots.indexOf(id)
    const to = at >= 0 ? at : slots.indexOf(null)
    return slots.map((held, i) => (i !== to ? held : at >= 0 ? null : id))
}
