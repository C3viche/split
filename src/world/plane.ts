/**
 * The ground of the streets as a flat plane, and the camera above it. Pure, no I/O.
 *
 * The plane is Web Mercator, as the map tiles are, moved to the place that is open and measured in meters there: `x` grows
 * to the east and `z` to the south. Far from that place a meter is no longer quite a meter, which no picture of a town shows.
 */
import { mercator } from '../analysis/routeView'
import { usualMaxZoom, type TileId } from '../analysis/basemap'
import type { Position } from '../analysis/route'

export interface Plane {
    /** The place that is open, in world coordinates: 0 to 1 from the date line and from the top. */
    x: number
    y: number
    /** Meters that the whole world is wide here. */
    scale: number
}
export interface Ground {
    x: number
    z: number
}
/** What the camera looks at, and from how many meters away. */
export interface Look extends Ground {
    d: number
}
/** A town on the globe, and how many workouts were there. */
export interface Spot {
    name: string
    lat: number
    lng: number
    count: number
}
/** Pixels at each side that words cover. */
export interface Room {
    left: number
    top: number
    right: number
    bottom: number
}
export interface Size {
    width: number
    height: number
}

const radians = Math.PI / 180
const equatorM = 40_075_016.686
/** The camera looks down this steeply, from a little west of south, and sees this much from top to bottom. */
export const tilt = 50 * radians,
    turn = -10 * radians,
    /** In degrees, as three.js has it. */
    sight = 32
const [sinTilt, cosTilt, sinTurn, cosTurn] = [Math.sin(tilt), Math.cos(tilt), Math.sin(turn), Math.cos(turn)]

export function planeAt({ lat, lng }: Position): Plane {
    return { ...mercator(lat, lng), scale: equatorM * Math.cos(lat * radians) }
}
/** The short way round the world, also across the date line. */
export function toPlane(plane: Plane, { lat, lng }: Position): Ground {
    const { x, y } = mercator(lat, lng),
        east = x - plane.x
    return { x: (east - Math.round(east)) * plane.scale, z: (y - plane.y) * plane.scale }
}
/** Meters around the place that is open beyond which nothing is drawn. */
const reachM = 400_000
export const isNear = ({ x, z }: Ground) => Math.hypot(x, z) < reachM
export function toEarth(plane: Plane, { x, z }: Ground): Position {
    const across = plane.x + x / plane.scale,
        down = plane.y + z / plane.scale
    return {
        lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * down))) / radians,
        lng: (across - Math.floor(across)) * 360 - 180,
    }
}

/** The camera for a look, with the middle of its picture moved to the middle of what is free. */
export interface Eye extends Look, Size {
    /** Where the place that is looked at lands, in pixels. */
    middleX: number
    middleY: number
    /** Pixels that a meter takes one meter away. */
    focus: number
}
export function eyeOf({ x, z, d }: Look, { width, height }: Size, room: Room): Eye {
    return {
        x,
        z,
        d,
        width,
        height,
        middleX: (width + room.left - room.right) / 2,
        middleY: (height + room.top - room.bottom) / 2,
        focus: height / 2 / Math.tan((sight / 2) * radians),
    }
}
/** Where the camera stands. */
export const standing = ({ x, z, d }: Look) => ({ x: x + sinTurn * cosTilt * d, y: sinTilt * d, z: z + cosTurn * cosTilt * d })

/** Where a place of the ground lands in the picture, in pixels from the top left. `away` is how far it is into the picture. */
export function project(eye: Eye, x: number, z: number) {
    const east = x - eye.x,
        south = z - eye.z
    const across = east * cosTurn - south * sinTurn,
        near = east * sinTurn + south * cosTurn
    const away = eye.d - near * cosTilt,
        scale = eye.focus / away
    return { x: eye.middleX + across * scale, y: eye.middleY + near * sinTilt * scale, away }
}
/** The place of the ground under a pixel. Undefined above the horizon. */
export function groundAt(eye: Eye, x: number, y: number): Ground | undefined {
    const right = (x - eye.middleX) / eye.focus,
        down = (y - eye.middleY) / eye.focus
    const fall = sinTilt + down * cosTilt
    if (fall < 0.05) return undefined
    const far = (eye.d * sinTilt) / fall,
        across = right * far,
        near = (down * far) / sinTilt
    return { x: eye.x + across * cosTurn + near * sinTurn, z: eye.z - across * sinTurn + near * cosTurn }
}

/** The look from which all of these places fit into the room that is left, with a margin in pixels. */
export function frame(points: Ground[], size: Size, room: Room, margin: number, least: number): Look | undefined {
    if (!points.length) return undefined
    const ends = (values: number[]) =>
        values.reduce<[number, number]>(([a, b], value) => [Math.min(a, value), Math.max(b, value)], [Infinity, -Infinity])
    const [west, east] = ends(points.map(({ x }) => x)),
        [north, south] = ends(points.map(({ z }) => z))
    let look: Look = { x: (west + east) / 2, z: (north + south) / 2, d: Math.max(least, 2 * Math.hypot(east - west, south - north)) }
    const wide = Math.max(80, size.width - room.left - room.right - 2 * margin),
        high = Math.max(80, size.height - room.top - room.bottom - 2 * margin)
    // What is nearer looks larger, so the middle and the distance are found step by step.
    for (let pass = 0; pass < 8; pass++) {
        const eye = eyeOf(look, size, room),
            seen = points.map(({ x, z }) => project(eye, x, z)),
            [left, right] = ends(seen.map(({ x }) => x)),
            [top, bottom] = ends(seen.map(({ y }) => y))
        const middle = groundAt(eye, (left + right) / 2, (top + bottom) / 2) ?? look
        look = { ...middle, d: Math.max(least, look.d * Math.max((right - left) / wide, (bottom - top) / high)) }
    }
    return look
}

/** Pulled this much further than the streets go, the picture goes back to the globe: a press of the button, or a short pull on. */
const leaveAt = 1.35
/** Comes closer or goes further away. `pulled` is how much further than it goes it was pulled before, and 1 is not at all. */
export function zoomed(d: number, by: number, { near, far }: { near: number; far: number }, pulled: number) {
    const next = Math.max(near, Math.min(far, d * by)),
        more = by > 1 ? pulled * Math.max(1, (d * by) / far) : 1
    return { d: next, pulled: more, leaves: more > leaveAt }
}

/** A tile is drawn up to about this many pixels wide. Beyond that the four closer ones in it take over. */
const tilePx = 450
/** More than a large screen needs, and few enough to load and to hold. */
export const mostInView = 28

/** The square of a tile on the plane. */
export function tileSquare(plane: Plane, { z, x, y }: TileId) {
    const across = 2 ** z
    return { x: (x / across - plane.x) * plane.scale, z: (y / across - plane.y) * plane.scale, side: plane.scale / across }
}
/** Meters at the equator that a pixel takes where this level gives way to the one before it. */
export const switchAt = (z: number) => equatorM / 2 ** (z - 1) / tilePx

/** The tiles for what is in view: near ones as fine as they come, far ones coarser. What is looked at comes first. */
export function tilesInView(eye: Eye, plane: Plane, maxZoom = usualMaxZoom): TileId[] {
    const corners = [
        [0, 0],
        [eye.width, 0],
        [eye.width, eye.height],
        [0, eye.height],
    ].flatMap(([x = 0, y = 0]) => groundAt(eye, x, y) ?? [])
    if (corners.length < 4) return []
    const west = Math.min(...corners.map(({ x }) => x)),
        east = Math.max(...corners.map(({ x }) => x)),
        north = Math.min(...corners.map(({ z }) => z)),
        south = Math.max(...corners.map(({ z }) => z))
    /** Whether a square touches what is seen: neither lies fully beyond an edge of the other. */
    const seen = ({ x, z, side }: ReturnType<typeof tileSquare>) => {
        if (x > east || x + side < west || z > south || z + side < north) return false
        return corners.every((a, i) => {
            const b = corners[(i + 1) % corners.length] ?? a
            // The inside is to the right of each edge, going round from the top left.
            const inside = (px: number, pz: number) => (b.x - a.x) * (pz - a.z) - (b.z - a.z) * (px - a.x) >= 0
            return inside(x, z) || inside(x + side, z) || inside(x, z + side) || inside(x + side, z + side)
        })
    }
    const camera = standing(eye)
    const nearest = ({ x, z, side }: ReturnType<typeof tileSquare>) =>
        Math.hypot(camera.x - Math.max(x, Math.min(x + side, camera.x)), camera.y, camera.z - Math.max(z, Math.min(z + side, camera.z)))
    const first = Math.max(0, Math.min(maxZoom, Math.floor(Math.log2(plane.scale / Math.max(east - west, south - north)))))
    const across = 2 ** first
    const column = (x: number) => Math.floor((x / plane.scale + plane.x) * across),
        row = (z: number) => Math.max(0, Math.min(across - 1, Math.floor((z / plane.scale + plane.y) * across)))
    for (let slack = 1; ; slack *= 1.25) {
        const found: { id: TileId; far: number }[] = []
        const visit = (id: TileId) => {
            const square = tileSquare(plane, id)
            if (!seen(square)) return
            if (id.z < maxZoom && (square.side * eye.focus) / nearest(square) > tilePx * slack) {
                for (const [right, down] of [
                    [0, 0],
                    [1, 0],
                    [0, 1],
                    [1, 1],
                ] as const)
                    visit({ z: id.z + 1, x: id.x * 2 + right, y: id.y * 2 + down })
                return
            }
            found.push({ id, far: Math.hypot(square.x + square.side / 2 - eye.x, square.z + square.side / 2 - eye.z) })
        }
        for (let y = row(north); y <= row(south); y++) for (let x = column(west); x <= column(east); x++) visit({ z: first, x, y })
        if (found.length <= mostInView || slack > 1e3) return found.sort((a, b) => a.far - b.far).map(({ id }) => id)
    }
}

/** The tile some levels further out that holds this one. */
export function parentOf({ z, x, y }: TileId, levels = 1): TileId {
    const up = Math.min(z, levels)
    return { z: z - up, x: Math.floor(x / 2 ** up), y: Math.floor(y / 2 ** up) }
}
/** Also apart where the same place comes again on the other side of the date line. */
export const keyOf = ({ z, x, y }: TileId) => z + '/' + x + '/' + y
