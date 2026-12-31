/** Loads height tiles as meters. Runs on the page and in a Worker alike: no document, only fetch and canvas that work in both. */
import { checkSize, decodeTerrarium, heightAt, heightPx, heightTilesFor, heightZoom, isExact, type HeightLookup } from './analysis/heights'
import { tilePath, type TileId } from './analysis/basemap'

/** A lossless picture of `checkPixels()`. What a canvas gives back for it must match to the last value. */
const check =
    'UklGRhwDAABXRUJQVlA4TBADAAAvF8AFALkyRPQ/dhHR/4AsSbZN27oRuePOfW3btm3r2bZtm5+v068JcmVtGyHpVA1Zk9EZnTHRslV7QV8tWZM1WeuMyZgrlrNt2/k3T5zRtnPGSe12tT3Hmn9TrW/wX5O59jew3e0/1jaOIzIju1H3L/43IgA5WAHpXQc+AA/wIwUb3+AX4K+IkGLSDJBLaF93A+6b4AO1zD+wzA8w4PtQEX5FhBFYKr1EvxmtkIO1EAnuhw7wSfjKjId8/DhtH08jAtBfMu7hX4nZmRTMGOBJVp4MqbFiiHx36Pw4BCs80hyNCC24+vnHLT0jBvgvlUqNzAA5FK7DuIk7+IxUEhEOgHa2nNULoJ8xGgBSrDCr0bGlTl4Ca2T6gat3EQE1Wh0ALbgAekZo5HAKZqhmJ98Oq4iAbTfyWKoH4IBytlukXdDA0Z4R0Jk2nMMMrIkIQAm2/8xADY55oKSydYALWDvYuzkCClN8jAgZWDAAJTRsTpvHHfVIjlg7sIB72rFhmfcuQH3v1AgRYcKmVOFa9oSUBUgrMWLDO86psbD/+HUX9mu1c/W6DjZGBCRgSoDazDksJUSjd5fKl7Bp5ZqTaug83ALagl7/IkLHANRIwARIMhvOWaCUkyUqbFq5iRpGDy+diggncEjHIM+Ko0jAtACQoccyjmoulWAzzjvUIgIacA4BOgYJe+5JFqJ38tw4srMlR7HkYpi35XLmCjcRgZzdSQn5GnQ4Aboxw688J0+rkGCJ6QZ7eNWZJc+wpAo461pEgGWqr0j34ZPqoMFaZyagY9DJS3skhZXcnCDlZIbRiFCA9wygKkHF7jYobPZfwSmLs3J1rwyOOQ0JtplQFhFeAAV4Aw0qsAM04EwAnfnBP7CYiAi4DcALCAV4Cy6iUsydHep43kDn6RMY6fwdRAQ8DyGx4uINPypf258CBa57A1TLSdnl2nYTjUZjb0+ICMDXPtKeI4AbeEGBgvsF9L7n/gAVxO46bGhtHkVEwvU//H/KUfgCzzWlPj7HbSP/vE4BimutRr+/ywCVfI8e7ocA'

/** The exact colors of a picture: no color conversion, no premultiplied alpha, no smoothing. */
async function pixelsOf(picture: Blob, size: number) {
    const bitmap = await createImageBitmap(picture, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
    try {
        const canvas = new OffscreenCanvas(size, size)
        const context = canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' })
        if (!context) throw Error('No canvas')
        context.imageSmoothingEnabled = false
        context.drawImage(bitmap, 0, 0)
        return context.getImageData(0, 0, size, size).data
    } finally {
        bitmap.close()
    }
}

let exact: Promise<boolean> | undefined
/**
 * Whether this browser gives back the colors it was given. Some add noise to what a canvas reads, to stop tracking.
 * Heights would then be wrong by meters, so none are shown. Asked once.
 */
export const readsExactly = () =>
    (exact ??= (async () => {
        try {
            // Not fetched from a data address, which the page's policy forbids.
            const picture = new Blob([Uint8Array.from(atob(check), letter => letter.charCodeAt(0))], { type: 'image/webp' })
            return isExact(await pixelsOf(picture, checkSize))
        } catch {
            return false
        }
    })())

/** Enough for a few screens of a map and what lies around them. Each is a megabyte. */
const mostKept = 40
const kept = new Map<string, Float32Array | null>()
const asked = new Map<string, Promise<Float32Array | null>>()
const keyOf = ({ z, x, y }: TileId) => tilePath({ z, x, y })
/** The tile as already held. Undefined if it has not been asked for, null if there are no heights there. */
export const knownHeightTile = (id: TileId) => kept.get(keyOf(id))
/** What `heightAt` needs, from what is held. */
export const knownHeights: HeightLookup = (z, x, y) => kept.get(keyOf({ z, x, y })) ?? undefined

/** One tile as meters, row by row. Null where there is no height file, no tile, or a browser that cannot be trusted to read it. */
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
            const tile =
                response.status === 200 && (await readsExactly()) ? decodeTerrarium(await pixelsOf(await response.blob(), heightPx)) : null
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
