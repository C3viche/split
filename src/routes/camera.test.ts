import { describe, expect, it } from 'vitest'
import { cameraAt, fitting, pan, toGround, toScreen, zoomAt } from './camera'
import { metersBetween } from './geo'

const size = { width: 800, height: 600 }
const here = { lat: 41.9, lng: -87.65 }

describe('the camera', () => {
    it('puts the middle of the card on the place it looks at, and back', () => {
        const camera = cameraAt(here, 14)
        expect(toScreen(camera, size, here)).toEqual({ x: 400, y: 300 })
        const [x, y] = [123, 456]
        const back = toScreen(camera, size, toGround(camera, size, x, y))
        expect(back.x).toBeCloseTo(x, 3)
        expect(back.y).toBeCloseTo(y, 3)
    })
    it('moves with the hand', () => {
        const camera = cameraAt(here, 14)
        const moved = pan(camera, 100, 0)
        expect(toScreen(moved, size, here).x).toBeCloseTo(500, 3)
    })
    it('zooms about the place that is pinched', () => {
        const camera = cameraAt(here, 14)
        const ground = toGround(camera, size, 650, 120)
        const zoomed = zoomAt(camera, size, 650, 120, 16)
        expect(zoomed.zoom).toBe(16)
        const at = toScreen(zoomed, size, ground)
        expect(at.x).toBeCloseTo(650, 3)
        expect(at.y).toBeCloseTo(120, 3)
        expect(zoomAt(camera, size, 0, 0, 40).zoom).toBe(19)
    })
    it('fits a set of points on the card', () => {
        const far = { lat: 41.95, lng: -87.6 }
        const camera = fitting([here, far], size)!
        for (const point of [here, far]) {
            const { x, y } = toScreen(camera, size, point)
            expect(x).toBeGreaterThan(0)
            expect(x).toBeLessThan(800)
            expect(y).toBeGreaterThan(0)
            expect(y).toBeLessThan(600)
        }
        expect(metersBetween(here, far)).toBeGreaterThan(5000)
        expect(fitting([], size)).toBeUndefined()
    })
})
