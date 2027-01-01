import { describe, expect, it } from 'vitest'
import { checkPixels, decodeTerrarium, heightAt, heightPx, heightTilesFor, isExact, metersPerPixel, terrarium, worldPixel } from './heights'

describe('terrarium', () => {
    it('reads the three colors as meters', () => {
        expect(terrarium(128, 0, 0)).toBe(0)
        expect(terrarium(135, 120, 0)).toBe(1912)
        expect(terrarium(127, 255, 128)).toBeCloseTo(-0.5, 6)
        expect(terrarium(0, 0, 0)).toBe(-32768)
    })
    it('decodes pixels without touching them', () => {
        expect([...decodeTerrarium([128, 181, 0, 255, 135, 120, 64, 255])]).toEqual([181, 1912.25])
    })
})

describe('check picture', () => {
    it('is exact only when no value changed', () => {
        const rgba = checkPixels()
        expect(isExact(rgba)).toBe(true)
        rgba[100]! += 1
        expect(isExact(rgba)).toBe(false)
        expect(isExact(rgba.slice(4))).toBe(false)
    })
})

/** A world of one flat tile at each place, holding a slope of 1 m per pixel from west to east. */
const slope = (x: number) => Float32Array.from({ length: heightPx * heightPx }, (_, i) => x * heightPx + (i % heightPx))
const lookup = (z: number, x: number, y: number) => (z === 11 && y >= 0 ? slope(x) : undefined)

describe('heightAt', () => {
    it('lies between the pixels around a place', () => {
        const { x, y } = worldPixel(41.5, -87.5, 11)
        const here = heightAt(41.5, -87.5, lookup)!
        // The height of a pixel is its column, and its center is half a pixel in.
        expect(here).toBeCloseTo(x - 0.5, 3)
        expect(y).toBeGreaterThan(0)
    })
    it('carries on across the edge of a tile', () => {
        const edge = ((Math.floor(worldPixel(41.5, -87.5, 11).x / heightPx) + 1) * heightPx) / 2 ** 11 / heightPx
        const lng = edge * 360 - 180
        const [a, b] = [heightAt(41.5, lng - 1e-5, lookup)!, heightAt(41.5, lng + 1e-5, lookup)!]
        expect(b - a).toBeGreaterThan(0)
        expect(b - a).toBeLessThan(0.1)
    })
    it('says nothing where a tile is missing, and wraps round the date line', () => {
        expect(heightAt(41.5, -87.5, () => undefined)).toBeUndefined()
        expect(heightAt(0, 179.9999, (_z, x) => (x === 0 || x === 2047 ? slope(x) : undefined))).toBeTypeOf('number')
        expect(heightAt(86, 0, lookup)).toBeTypeOf('number')
    })
    it('names the tiles it needs', () => {
        expect(heightTilesFor(41.5, -87.5)).toHaveLength(1)
        const edge = ((2 ** 10 * heightPx) / 2 ** 11 / heightPx) * 360 - 180
        expect(heightTilesFor(41.5, edge)).toHaveLength(2)
        expect(heightTilesFor(10, 179.99999).map(t => t.x)).toEqual([2047, 0])
    })
    it('gives meters per pixel near thirty at 41 degrees', () => {
        expect(metersPerPixel(41, 11)).toBeGreaterThan(28)
        expect(metersPerPixel(41, 11)).toBeLessThan(30)
    })
})
