/**
 * Loads height tiles as meters. Runs on the page and in a Worker alike, with only fetch. The pictures are not read through a
 * canvas, because browsers that guard against tracking change what a canvas gives back, and heights would be wrong by meters.
 */
import { decodeTerrarium, heightAt, heightTilesFor, heightZoom, type HeightLookup } from './analysis/heights'
import { tilePath, type TileId } from './analysis/basemap'
import { decodeWebp } from './analysis/webp'

/** Enough for a few screens of a map and what lies around them. Each is a megabyte. */
const mostKept = 40
const kept = new Map<string, Float32Array | null>()
const asked = new Map<string, Promise<Float32Array | null>>()
const keyOf = ({ z, x, y }: TileId) => tilePath({ z, x, y })
/** The tile as already held. Undefined if it has not been asked for, null if there are no heights there. */
export const knownHeightTile = (id: TileId) => kept.get(keyOf(id))
/** What `heightAt` needs, from what is held. */
export const knownHeights: HeightLookup = (z, x, y) => kept.get(keyOf({ z, x, y })) ?? undefined

/** One tile as meters, row by row. Null where there is no height file or no tile. */
export function loadHeightTile(id: TileId, signal?: AbortSignal): Promise<Float32Array | null> {
    const path = keyOf(id)
    const found = kept.get(path)
    if (found !== undefined) return Promise.resolve(found)
    let pending = asked.get(path)
    if (!pending) {
        pending = (async () => {
            const response = await fetch('/api/map/heights/' + path, {
                credentials: 'same-origin',
                mode: 'same-origin',
                redirect: 'error',
                referrerPolicy: 'no-referrer',
            })
            if (!response.ok) throw Error('Request failed')
            const tile = response.status === 200 ? decodeTerrarium(decodeWebp(new Uint8Array(await response.arrayBuffer())).rgba) : null
            kept.set(path, tile)
            // The oldest first. A tile that is read again is not moved up.
            if (kept.size > mostKept) kept.delete(kept.keys().next().value!)
            return tile
        })().finally(() => asked.delete(path))
        asked.set(path, pending)
    }
    // One caller giving up must not cancel what another waits for, so the signal only ends the wait.
    return signal
        ? new Promise((resolve, reject) => {
              signal.throwIfAborted()
              signal.addEventListener('abort', () => reject(signal.reason instanceof Error ? signal.reason : Error('Cancelled')), {
                  once: true,
              })
              pending.then(resolve, reject)
          })
        : pending
}

/** Meters above sea level at a place, or undefined where there are no heights. For work that needs a few places, such as a climb. */
export async function heightOfPlace(lat: number, lng: number, signal?: AbortSignal) {
    const tiles = await Promise.all(heightTilesFor(lat, lng).map(id => loadHeightTile(id, signal)))
    return tiles.every(Boolean) ? heightAt(lat, lng, knownHeights, heightZoom) : undefined
}
