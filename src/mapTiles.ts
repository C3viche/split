import { readTile, tilePath, usualMaxZoom, type MapTile, type TileId } from './analysis/basemap'

/** Enough to go back to what was just looked at without reading it again. */
const mostKept = 48
/** What the server had for a place: nothing is an answer too. */
const kept = new Map<string, MapTile | null>()
/** How close the stored map goes. The server says so with every answer. */
let maxZoom = usualMaxZoom
export const closestZoom = () => maxZoom

/** The tile as already held. Undefined if it has not been asked for, null if the server had none. */
/** Tiles for a route maker keep steps, peaks and the names of trails, so they are kept apart. */
const pathOf = (id: TileId, trails: boolean) => (trails ? 't/' : '') + tilePath(id)
export const known = (id: TileId, trails = false) => kept.get(pathOf(id, trails))

/** One tile, or null where the map has none. Rejects when it could not be asked for, so it is asked for again. */
export async function loadTile(id: TileId, signal: AbortSignal, trails = false): Promise<MapTile | null> {
    const path = tilePath(id)
    const found = kept.get(pathOf(id, trails))
    if (found !== undefined) return found
    // Unlike an athlete's data, tiles may stay in the browser's cache.
    const response = await fetch('/api/map/' + path, {
        signal,
        credentials: 'same-origin',
        mode: 'same-origin',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
    })
    if (!response.ok) throw Error('Request failed')
    const says = Number(response.headers.get('X-Map-Max-Zoom') ?? NaN)
    if (Number.isInteger(says)) maxZoom = says
    // The Worker sends tiles gzipped as plain data, not as a content encoding, so the browser leaves them packed.
    const tile =
        response.status === 200 && response.body
            ? readTile(new Uint8Array(await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()), trails)
            : null
    signal.throwIfAborted()
    kept.set(pathOf(id, trails), tile)
    // The oldest first. A tile that is read again is not moved up.
    if (kept.size > mostKept) kept.delete(kept.keys().next().value!)
    return tile
}
