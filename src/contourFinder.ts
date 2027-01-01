/** Asks for the contour lines of a tile, in a Worker where the browser has them, and on the page where not. */
import type { TileId } from './analysis/basemap'
import type { ContourTile } from './analysis/contours'
import { contourTile } from './contourTiles'
import type { Answer, Ask } from './contourWorker'

type Finder = (tile: TileId, step: number, feet: boolean) => Promise<ContourTile | null>

function inWorker(): Finder | undefined {
    if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return undefined
    const worker = new Worker(new URL('./contourWorker.ts', import.meta.url), { type: 'module' })
    const waiting = new Map<number, { done: (tile: ContourTile | null) => void; fail: () => void }>()
    let next = 0
    worker.onmessage = ({ data }: MessageEvent<Answer>) => {
        const asked = waiting.get(data.id)
        waiting.delete(data.id)
        if (data.result === undefined) asked?.fail()
        else asked?.done(data.result)
    }
    worker.onerror = () => {
        for (const { fail } of waiting.values()) fail()
        waiting.clear()
    }
    return (tile, step, feet) =>
        new Promise((done, reject) => {
            const id = next++
            waiting.set(id, { done, fail: () => reject(Error('No contours')) })
            worker.postMessage({ id, tile, step, feet } satisfies Ask)
        })
}

let shared: Finder | undefined
/** Enough to go back to what was just looked at. */
const mostKept = 60
const kept = new Map<string, Promise<ContourTile | null>>()
const keyOf = ({ z, x, y }: TileId, step: number, feet: boolean) => `${z}/${x}/${y}/${step}${feet ? 'ft' : 'm'}`

/** The lines of one tile, null where there are no heights. Rejects when they could not be had, so they are asked for again. */
export function contoursFor(tile: TileId, step: number, feet: boolean) {
    const key = keyOf(tile, step, feet)
    let found = kept.get(key)
    if (!found) {
        shared ??= inWorker() ?? contourTile
        found = shared(tile, step, feet)
        kept.set(key, found)
        found.catch(() => kept.delete(key))
        // The oldest first. A tile that is read again is not moved up.
        if (kept.size > mostKept) kept.delete(kept.keys().next().value!)
    }
    return found
}
