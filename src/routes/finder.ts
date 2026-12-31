/** Asks for the way between two positions, in a Worker where the browser has them, and on the page where not. */
import type { LatLng } from './geo'
import { RoadNet, type Way2 } from './roadNet'
import type { Answer, Ask } from './roadWorker'
import { tilesFromServer } from './tileFetch'

export type Finder = (a: LatLng, b: LatLng) => Promise<Way2>

function inPage(): Finder {
    const tiles = tilesFromServer()
    const net = new RoadNet(tiles.get)
    let learned = false
    return async (a, b) => {
        if (!learned) {
            learned = await tiles.get(0, 0, 0).then(
                () => true,
                () => false,
            )
            if (learned) net.zoom = Math.min(13, tiles.maxZoom() ?? 13)
        }
        return net.route(a, b)
    }
}

function inWorker(): Finder | undefined {
    if (typeof Worker === 'undefined') return undefined
    const worker = new Worker(new URL('./roadWorker.ts', import.meta.url), { type: 'module' })
    const waiting = new Map<number, (way: Way2) => void>()
    let next = 0
    worker.onmessage = ({ data }: MessageEvent<Answer>) => {
        waiting.get(data.id)?.(data.way)
        waiting.delete(data.id)
    }
    // A Worker that cannot start answers every question with "no map", so that the page carries on with straight lines.
    worker.onerror = () => {
        for (const answer of waiting.values()) answer({ status: 'nomap' })
        waiting.clear()
    }
    return (a, b) =>
        new Promise(answer => {
            const id = next++
            waiting.set(id, answer)
            worker.postMessage({ id, a, b } satisfies Ask)
        })
}

let shared: Finder | undefined
/** The one finder of the page, made when it is first wanted. */
export const finder: Finder = (a, b) => (shared ??= inWorker() ?? inPage())(a, b)
