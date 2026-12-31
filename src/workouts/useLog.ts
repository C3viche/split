/** Loading and remembering: what the Workouts and Year pages need beside their looks. */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { Room } from '../world/world'
import { readKept, writeKept, type Kept } from './kept'
import { lineStore, type LineStore } from './lineStore'
import type { Route } from './network'
import type { WorkoutList, WorkoutRow } from './rows'
import type { Source } from './source'
import type { Stretch } from './stretch'
import { stretcher } from './stretcher'

/** The log, asked for again whenever somebody comes back to the page. One that is already shown stays when that fails. */
export function useList(source: Source) {
    const [list, setList] = useState<WorkoutList>()
    const [failed, setFailed] = useState(false)
    const [attempt, setAttempt] = useState(0)
    useEffect(() => {
        let latest = 0,
            active = true
        const refresh = () => {
            const request = ++latest,
                counts = () => active && request === latest
            source.list().then(
                next => {
                    if (!counts()) return
                    // The same answer keeps everything that was worked out from it.
                    setList(was => (was && JSON.stringify(was) === JSON.stringify(next) ? was : next))
                    setFailed(false)
                },
                () => {
                    if (counts()) setFailed(true)
                },
            )
        }
        refresh()
        window.addEventListener('focus', refresh)
        window.addEventListener('split-refresh', refresh)
        return () => {
            active = false
            window.removeEventListener('focus', refresh)
            window.removeEventListener('split-refresh', refresh)
        }
    }, [source, attempt])
    const retry = useCallback(() => {
        setFailed(false)
        setAttempt(n => n + 1)
    }, [])
    return { list, failed: failed && !list, retry }
}

/** The two pages show the same routes, so they are kept for as long as the source of the log is. */
const stores = new WeakMap<Source, LineStore>()
function storeOf(source: Source) {
    let store = stores.get(source)
    if (!store) stores.set(source, (store = lineStore(source.lines)))
    return store
}
/** The routes of some years. */
export function useRoutes(source: Source, list: WorkoutList | undefined, years: number[]) {
    const store = storeOf(source)
    const wanted = years.join(' ')
    useEffect(() => {
        if (list && wanted) store.want(wanted.split(' ').map(Number), list)
    }, [store, list, wanted])
    return { ...useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot), retry: () => store.retry() }
}

/** How long nothing may change before the paths are worked out. A handle that is held changes them many times a second. */
const settleMs = 160
const none: Stretch[] = []
const noNetworks: ReadonlyMap<string, Stretch[]> = new Map()
/**
 * The network of paths of some routes for each person, by `who` of the route, or '' for the viewer's own. Until a new one is
 * ready the last one stays. Each person has a helper of their own, so that one person's change does not wait for another's.
 */
export function useNetworks(routes: Route[]): ReadonlyMap<string, Stretch[]> {
    const [networks, setNetworks] = useState(noNetworks)
    const helpers = useRef(new Map<string, ReturnType<typeof stretcher>>())
    const groups = useMemo(() => {
        const by = new Map<string, Route[]>()
        for (const route of routes) by.set(route.who ?? '', [...(by.get(route.who ?? '') ?? []), route])
        return by
    }, [routes])
    const key = [...groups].map(([who, list]) => who + ' ' + list.map(route => route.id).join(' ')).join('|')
    const newest = useRef(groups)
    useEffect(() => {
        newest.current = groups
    })
    useEffect(() => {
        if (!key) return
        const timer = window.setTimeout(() => {
            for (const [who, list] of newest.current) {
                const helper = helpers.current.get(who) ?? stretcher(stretches => setNetworks(was => new Map(was).set(who, stretches)))
                helpers.current.set(who, helper)
                helper.ask(list)
            }
        }, settleMs)
        return () => window.clearTimeout(timer)
    }, [key])
    useEffect(
        () => () => {
            for (const helper of helpers.current.values()) helper.stop()
            helpers.current.clear()
        },
        [],
    )
    // Whoever has no routes now has no paths, and they are drawn again as soon as they have.
    return useMemo(() => (key ? new Map([...networks].filter(([who]) => groups.has(who))) : noNetworks), [networks, groups, key])
}
/** The network of paths of the viewer's own routes. */
export const useStretches = (routes: Route[]): Stretch[] => useNetworks(routes).get('') ?? none

const nobody: string[] = []
/** The workouts over the same route as one, itself left out. None until they are known. An extra, so a failure only leaves it out. */
export function useOthers(source: Source, row: WorkoutRow | undefined, rows: WorkoutRow[]) {
    const [known, setKnown] = useState<ReadonlyMap<string, string[]>>(new Map())
    const id = row?.route ? row.id : null,
        missing = id !== null && !known.has(id)
    useEffect(() => {
        if (!id || !missing) return
        let active = true
        source.similar(id).then(
            ids => {
                if (active) setKnown(was => new Map(was).set(id, ids))
            },
            () => undefined,
        )
        return () => {
            active = false
        }
    }, [source, id, missing])
    const similar = id === null ? undefined : known.get(id)
    return useMemo(() => {
        if (!similar) return nobody
        const all = new Set(rows.map(row => row.id))
        return similar.filter(other => all.has(other) && other !== id)
    }, [similar, rows, id])
}

/** What was searched for. It stays for as long as the tab is open, on its own for each person. */
export function useKept(viewer: string) {
    const [kept, setKept] = useState(() => readKept(viewer))
    const keep = useCallback(
        (next: Kept) => {
            setKept(next)
            writeKept(viewer, next)
        },
        [viewer],
    )
    return [kept, keep] as const
}

/** Hears the Escape key, unless something that lies over the page takes it. */
export function useEscape(listens: boolean, act: () => void) {
    const newest = useRef(act)
    useEffect(() => {
        newest.current = act
    })
    useEffect(() => {
        if (!listens) return
        const key = (event: KeyboardEvent) => {
            if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open], .wk-pop')) newest.current()
        }
        document.addEventListener('keydown', key)
        return () => document.removeEventListener('keydown', key)
    }, [listens])
}

export function useMedia(query: string) {
    const watch = useCallback(
        (changed: () => void) => {
            const media = matchMedia(query)
            media.addEventListener('change', changed)
            return () => media.removeEventListener('change', changed)
        },
        [query],
    )
    return useSyncExternalStore(
        watch,
        () => matchMedia(query).matches,
        () => false,
    )
}

/** The part of the page that words and days do not cover. */
export function useRoom(narrow: boolean) {
    const words = useRef<HTMLDivElement>(null),
        dock = useRef<HTMLDivElement>(null)
    const [room, setRoom] = useState<Room>({ left: 0, top: 0, right: 0, bottom: 0 })
    useEffect(() => {
        const measure = () => {
            const [above, below] = [words.current, dock.current]
            if (!above || !below) return
            // The words end with a list that has a small margin of its own.
            const next = narrow
                ? { left: 0, top: above.offsetTop + above.offsetHeight, right: 0, bottom: below.offsetHeight - 28 }
                : { left: above.offsetLeft + above.offsetWidth - 8, top: 34, right: 0, bottom: below.offsetHeight - 34 }
            setRoom(was => (JSON.stringify(was) === JSON.stringify(next) ? was : next))
        }
        measure()
        const sizes = new ResizeObserver(measure)
        if (words.current) sizes.observe(words.current)
        if (dock.current) sizes.observe(dock.current)
        return () => sizes.disconnect()
    }, [narrow])
    return { words, dock, room }
}
