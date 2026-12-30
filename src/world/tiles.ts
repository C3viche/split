/** Which map tiles are asked for, when, and which are kept. Knows nothing of drawing. */
import { tilePath, type MapTile, type TileId } from '../analysis/basemap'
import { keyOf, parentOf } from './plane'

/** So many are asked for at once. More would only wait in the browser. */
const mostAtOnce = 8
/** A zoom passes many levels on its way. Only what is still wanted after this is asked for. In milliseconds. */
const settle = 90
/** After a failure, and twice as long after each further one. */
const again = { first: 1500, most: 30_000 }

export interface Loader {
    /** The tiles to have now, most important first. What is no longer in the list is no longer asked for. */
    want: (ids: TileId[]) => void
    /** Forgets what was loaded, so that it is asked for again once wanted. */
    forget: (key: string) => void
    /** Whether everything wanted has been answered, if only with a failure. */
    settled: () => boolean
    dispose: () => void
}

export function makeLoader(
    load: (id: TileId, signal: AbortSignal) => Promise<MapTile | null>,
    /** Called with every tile that arrives, and with null for a place that has none. */
    arrived: (id: TileId, tile: MapTile | null) => void,
): Loader {
    let wanted: TileId[] = [],
        timer: ReturnType<typeof setTimeout> | undefined,
        disposed = false
    const since = new Map<string, number>(),
        loading = new Map<string, AbortController>(),
        done = new Set<string>(),
        failed = new Map<string, { times: number; until: number }>()

    function start(id: TileId, key: string) {
        const control = new AbortController()
        loading.set(key, control)
        const over = () => {
            if (loading.get(key) === control) loading.delete(key)
            return disposed || control.signal.aborted
        }
        // The same place has one address, however many times round the world.
        const [z = 0, x = 0, y = 0] = tilePath(id).split('/').map(Number)
        load({ z, x, y }, control.signal).then(
            tile => {
                if (over()) return
                done.add(key)
                failed.delete(key)
                arrived(id, tile)
                next()
            },
            () => {
                if (over()) return
                const times = (failed.get(key)?.times ?? 0) + 1
                failed.set(key, { times, until: performance.now() + Math.min(again.most, again.first * 2 ** (times - 1)) })
                next()
            },
        )
    }
    function next() {
        clearTimeout(timer)
        if (disposed) return
        const now = performance.now()
        let wake = Infinity
        for (const id of wanted) {
            const key = keyOf(id)
            if (done.has(key) || loading.has(key)) continue
            // With nothing there yet, there is nothing to wait for.
            const ready = Math.max(failed.get(key)?.until ?? 0, done.size ? (since.get(key) ?? now) + settle : 0)
            if (ready > now) wake = Math.min(wake, ready)
            else if (loading.size < mostAtOnce) start(id, key)
        }
        if (wake < Infinity) timer = setTimeout(next, wake - now + 1)
    }
    return {
        want(ids) {
            const now = performance.now(),
                keys = new Set(ids.map(keyOf))
            wanted = ids
            for (const key of keys) if (!since.has(key)) since.set(key, now)
            for (const key of since.keys()) if (!keys.has(key)) since.delete(key)
            for (const key of failed.keys()) if (!keys.has(key)) failed.delete(key)
            for (const [key, control] of loading)
                if (!keys.has(key)) {
                    loading.delete(key)
                    control.abort()
                }
            next()
        },
        forget: key => done.delete(key),
        settled: () => wanted.every(id => done.has(keyOf(id)) || failed.has(keyOf(id))),
        dispose() {
            disposed = true
            clearTimeout(timer)
            for (const control of loading.values()) control.abort()
            loading.clear()
        },
    }
}

/** Closer tiles that are looked for in place of one that is missing, in levels. */
const deepest = 3
/**
 * What to draw for the tiles that are needed: those that are ready, and beneath them whatever else covers the ones that are not.
 * That is a coarser tile, and finer ones over it, as after zooming out. So nothing is empty that was ever loaded.
 */
export function coverOf(needed: TileId[], ready: (key: string) => boolean): { own: TileId[]; beneath: TileId[] } {
    const own: TileId[] = [],
        beneath = new Map<string, TileId>()
    const finer = (id: TileId, levels: number) => {
        for (const [right, down] of [
            [0, 0],
            [1, 0],
            [0, 1],
            [1, 1],
        ] as const) {
            const child = { z: id.z + 1, x: id.x * 2 + right, y: id.y * 2 + down }
            if (ready(keyOf(child))) beneath.set(keyOf(child), child)
            else if (levels > 1) finer(child, levels - 1)
        }
    }
    for (const id of needed) {
        if (ready(keyOf(id))) {
            own.push(id)
            continue
        }
        finer(id, deepest)
        for (let levels = 1; levels <= id.z; levels++) {
            const parent = parentOf(id, levels)
            if (!ready(keyOf(parent))) continue
            beneath.set(keyOf(parent), parent)
            break
        }
    }
    for (const id of own) beneath.delete(keyOf(id))
    return { own, beneath: [...beneath.values()] }
}
