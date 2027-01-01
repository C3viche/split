/** Heights from Mapterhorn tiles, which hold them as colors in the Terrarium way. Pure, so that anything can reuse it. */

/** Pixels across a height tile. */
export const heightPx = 512
/** The file goes no closer than this. */
export const heightZoom = 11

/** Meters from the three color values of a pixel. Eight bits of fraction in the blue one. */
export const terrarium = (r: number, g: number, b: number) => r * 256 + g + b / 256 - 32768

/** A whole tile as meters, from its pixels as RGBA bytes exactly as stored. */
export function decodeTerrarium(rgba: ArrayLike<number>): Float32Array {
    const meters = new Float32Array(rgba.length / 4)
    for (let i = 0; i < meters.length; i++) meters[i] = terrarium(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!)
    return meters
}

/** The pixels of the check picture. A browser that guards against tracking may change what a canvas gives back. */
export const checkSize = 24
export function checkPixels() {
    const rgba = new Uint8ClampedArray(checkSize * checkSize * 4)
    for (let y = 0; y < checkSize; y++)
        for (let x = 0; x < checkSize; x++)
            rgba.set(
                [(x * 53 + y * 97 + 13) & 255, (x * 29 + y * 7 + x * y * 3) & 255, (x * y * 41 + 200) & 255, 255],
                (y * checkSize + x) * 4,
            )
    return rgba
}
/** True only if every value came back as it was put in. */
export const isExact = (rgba: ArrayLike<number>) => {
    const expected = checkPixels()
    return rgba.length === expected.length && expected.every((value, i) => rgba[i] === value)
}

/** Where a place is on the pixel grid of the whole world at a zoom, in pixels, as a fraction. */
export function worldPixel(lat: number, lng: number, z: number) {
    const across = 2 ** z * heightPx
    const sin = Math.sin((Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180)
    return { x: ((lng + 180) / 360) * across, y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * across }
}

/** Meters per pixel of a height tile at this latitude. */
export const metersPerPixel = (lat: number, z: number) => (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (2 ** z * heightPx)

/** The tile that holds a place, for a loader. `x` is brought into the world. */
export function heightTileOf(lat: number, lng: number, z: number) {
    const { x, y } = worldPixel(lat, lng, z)
    return { z, x: Math.floor(x / heightPx), y: Math.floor(y / heightPx) }
}

/** The tiles `heightAt` needs for a place: its own, and those next to it where it lies near an edge. */
export function heightTilesFor(lat: number, lng: number, z = heightZoom) {
    const { x, y } = worldPixel(lat, lng, z)
    const [left, right, top, bottom] = [x - 0.5, x + 0.5, y - 0.5, y + 0.5].map(v => Math.floor(v / heightPx))
    const across = 2 ** z
    const found: { z: number; x: number; y: number }[] = []
    for (let row = top!; row <= bottom!; row++)
        for (let column = left!; column <= right!; column++)
            if (row >= 0 && row < across) found.push({ z, x: ((column % across) + across) % across, y: row })
    return found
}

/** Looks up the tiles of the world: undefined where one is not there. */
export type HeightLookup = (z: number, x: number, y: number) => Float32Array | undefined

/**
 * Meters above sea level at a place, between the four pixels around it. Undefined where a tile is missing, never a guess.
 * Pixel centers sit half a pixel in, so a place on a tile's edge reads from both tiles.
 */
export function heightAt(lat: number, lng: number, lookup: HeightLookup, z = heightZoom): number | undefined {
    const { x, y } = worldPixel(lat, lng, z)
    const across = 2 ** z,
        wide = across * heightPx
    const [fx, fy] = [x - 0.5, y - 0.5]
    const [x0, y0] = [Math.floor(fx), Math.floor(fy)]
    const [tx, ty] = [fx - x0, fy - y0]
    const pixel = (px: number, py: number) => {
        const row = Math.min(wide - 1, Math.max(0, py)),
            column = ((px % wide) + wide) % wide
        return lookup(z, Math.floor(column / heightPx), Math.floor(row / heightPx))?.[(row % heightPx) * heightPx + (column % heightPx)]
    }
    const [a, b, c, d] = [pixel(x0, y0), pixel(x0 + 1, y0), pixel(x0, y0 + 1), pixel(x0 + 1, y0 + 1)]
    if (a === undefined || b === undefined || c === undefined || d === undefined) return undefined
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty
}
