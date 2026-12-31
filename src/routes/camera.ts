/** Where a map is looking, and how a place on the ground becomes a place on the card. Pure, no I/O. */
import { unworld, world, type LatLng } from './geo'

export interface Camera {
    /** The middle of the card in whole-world coordinates, from 0 to 1. */
    x: number
    y: number
    /** Zoom as map tiles count it: the world is 512 × 2^zoom pixels across. */
    zoom: number
}
export interface Size {
    width: number
    height: number
}
export const leastZoom = 3,
    mostZoom = 19

const pixels = (zoom: number) => 512 * 2 ** zoom
export const clampZoom = (zoom: number) => Math.max(leastZoom, Math.min(mostZoom, zoom))

export const cameraAt = (at: LatLng, zoom: number): Camera => ({ ...world(at.lat, at.lng), zoom })

export function toScreen(camera: Camera, size: Size, at: LatLng): { x: number; y: number } {
    const [p, k] = [world(at.lat, at.lng), pixels(camera.zoom)]
    return { x: size.width / 2 + (p.x - camera.x) * k, y: size.height / 2 + (p.y - camera.y) * k }
}
export function toGround(camera: Camera, size: Size, x: number, y: number): LatLng {
    const k = pixels(camera.zoom)
    return unworld(camera.x + (x - size.width / 2) / k, camera.y + (y - size.height / 2) / k)
}
/** Moves the view by pixels, as a hand dragging the map does. */
export function pan(camera: Camera, dx: number, dy: number): Camera {
    const k = pixels(camera.zoom)
    return { ...camera, x: camera.x - dx / k, y: Math.max(0.001, Math.min(0.999, camera.y - dy / k)) }
}
/** Changes the zoom and keeps the place under (x, y) where it is. */
export function zoomAt(camera: Camera, size: Size, x: number, y: number, zoom: number): Camera {
    const next = clampZoom(zoom)
    const ground = toGround(camera, size, x, y)
    const moved = { ...camera, zoom: next }
    const after = toScreen(moved, size, ground)
    return pan(moved, x - after.x, y - after.y)
}
/** The camera that shows all of the points, with room round them. */
export function fitting(points: readonly LatLng[], size: Size, room = 56): Camera | undefined {
    if (!points.length) return undefined
    const projected = points.map(({ lat, lng }) => world(lat, lng))
    const xs = projected.map(p => p.x),
        ys = projected.map(p => p.y)
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    const across = Math.max((x1 - x0) * 1, 1e-9),
        down = Math.max(y1 - y0, 1e-9)
    const zoom = Math.log2(Math.min((size.width - 2 * room) / across, (size.height - 2 * room) / down) / 512)
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, zoom: clampZoom(Math.min(zoom, 16)) }
}
