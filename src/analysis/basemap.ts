/**
 * Turns the background map's vector tiles into a few plain shapes and names. Pure, no I/O.
 *
 * A tile is a square of the world plane of routeView.ts, cut into 2^z by 2^z. What is inside is
 * placed on its own grid of `grid` by `grid`, so that a tile is read once for every route it lies under.
 */
import { VectorTile, type VectorTileFeature } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import type { Track } from './routeView'
import { pairs, ringPairs } from '../pairs'

export interface TileId {
    z: number
    x: number
    y: number
}
/** Bottom to top. */
export const layers = ['green', 'water', 'stream', 'path', 'steps', 'minor', 'major'] as const
export type Layer = (typeof layers)[number]
/** Most important first: water, parks and beaches, parts of a town, then main roads. */
export const nameKinds = ['water', 'green', 'place', 'peak', 'road', 'trail', 'contour'] as const
export type NameKind = (typeof nameKinds)[number]
export interface Name {
    text: string
    kind: NameKind
    x: number
    y: number
    /** Degrees from level, never upside down. */
    angle: number
    /** How much of a road is straight here. Infinity where there is nothing to follow. */
    room: number
    /** For a peak: how high it is, in meters. */
    meters?: number
}
export interface MapTile {
    shapes: Record<Layer, string>
    names: Name[]
}

export const grid = 4096
/** How closely the map is drawn when the file has not said yet. */
export const usualMaxZoom = 13
/** Pixels across which a tile looks right. */
const tilePx = 512
/** More than a card ever shows at the size above. */
export const mostTiles = 12

/** A part of the plane in local units, as routeView.ts has them. */
export interface Area {
    left: number
    right: number
    top: number
    bottom: number
}

/** The tiles that cover an area where a local unit takes `scale` pixels. `x` runs on past the date line. */
export function tilesFor({ frame }: Track, area: Area, scale: number, maxZoom = usualMaxZoom): TileId[] {
    const ideal = Math.round(Math.log2((frame.scale * scale) / tilePx))
    for (let z = Math.max(0, Math.min(maxZoom, ideal)); ; z--) {
        const across = 2 ** z
        const at = (middle: number, local: number) => Math.floor((middle + local / frame.scale) * across)
        const [left, right] = [at(frame.x, area.left), at(frame.x, area.right)]
        const top = Math.max(0, at(frame.y, area.top)),
            bottom = Math.min(across - 1, at(frame.y, area.bottom))
        if (z > 0 && (right - left + 1) * (bottom - top + 1) > mostTiles) continue
        const found: TileId[] = []
        for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) found.push({ z, x, y })
        // From the middle out, because that is where the route is.
        const away = ({ x, y }: TileId) => Math.hypot(x - (left + right) / 2, y - (top + bottom) / 2)
        return found.sort((a, b) => away(a) - away(b)).slice(0, mostTiles)
    }
}

/** The path of a tile on the server. The same place is one tile, however many times round the world. */
export const tilePath = ({ z, x, y }: TileId) => `${z}/${((x % 2 ** z) + 2 ** z) % 2 ** z}/${y}`

/** Where the corner of a tile is in local units, and how many of them a step of its grid takes. */
export function placeTile({ frame }: Track, { z, x, y }: TileId) {
    const across = 2 ** z
    return { x: (x / across - frame.x) * frame.scale, y: (y / across - frame.y) * frame.scale, scale: frame.scale / across / grid }
}

const greens = new Set([
    'park',
    'nature_reserve',
    'national_park',
    'protected_area',
    'forest',
    'wood',
    'grass',
    'grassland',
    'meadow',
    'scrub',
    'golf_course',
    'garden',
    'recreation_ground',
    'village_green',
    'cemetery',
])
const greenNames = new Set(['park', 'nature_reserve', 'national_park', 'forest', 'beach', 'garden', 'golf_course'])
/** Ways that are neither for running along nor part of the shape of a town. */
const clutter = new Set(['service', 'alley', 'driveway', 'parking_aisle', 'pier', 'steps', 'corridor', 'crossing', 'sidewalk'])

type Properties = Record<string, unknown>
/** 2 is a line and 3 an area, as the format has them. Undefined for whatever is left out. */
export function layerOf(source: string, type: number, { kind, kind_detail: detail }: Properties, trails = false): Layer | undefined {
    if (source === 'water' && kind !== 'swimming_pool' && kind !== 'fountain' && kind !== 'reef')
        return type === 3 ? 'water' : type === 2 ? 'stream' : undefined
    if (source === 'landuse' && type === 3 && greens.has(String(kind))) return 'green'
    if (source !== 'roads' || type !== 2) return undefined
    // Steps are for a route maker, where a runner needs to know of them.
    if (trails && kind === 'path' && detail === 'steps') return 'steps'
    if (clutter.has(String(detail))) return undefined
    return kind === 'highway' || kind === 'major_road' ? 'major' : kind === 'minor_road' ? 'minor' : kind === 'path' ? 'path' : undefined
}

export function nameKindOf(source: string, type: number, { kind, kind_detail: detail }: Properties, trails = false): NameKind | undefined {
    if (type === 3) return undefined
    if (trails) {
        if (source === 'pois' && type === 1 && kind === 'peak') return 'peak'
        // Where the file has them, side streets and trails are named too.
        if (source === 'roads' && type === 2 && !clutter.has(String(detail))) {
            if (kind === 'path') return 'trail'
            if (kind === 'minor_road') return 'road'
        }
    }
    if (source === 'water' || (source === 'pois' && type === 1 && kind === 'water')) return 'water'
    if (source === 'pois' && greenNames.has(String(kind))) return 'green'
    if (source === 'places' && ['locality', 'macrohood', 'neighbourhood'].includes(String(kind))) return 'place'
    if (source === 'roads' && (kind === 'highway' || kind === 'major_road') && !String(detail).endsWith('_link')) return 'road'
    return undefined
}

interface Spot {
    x: number
    y: number
}
/** Tiles repeat a little of their neighbors. Keeping a hair of it hides the seam between two shapes of one color. */
const lip = 4
const low = -lip,
    high = grid + lip

/** The pieces of a line inside the tile. */
export function clipLine(line: Spot[]): Spot[][] {
    const pieces: Spot[][] = []
    let piece: Spot[] | undefined
    for (const [a, b] of pairs(line)) {
        const dx = b.x - a.x,
            dy = b.y - a.y
        let from = 0,
            to = 1
        const edges: [step: number, room: number][] = [
            [-dx, a.x - low],
            [dx, high - a.x],
            [-dy, a.y - low],
            [dy, high - a.y],
        ]
        for (const [step, room] of edges) {
            if (step === 0) {
                if (room < 0) to = -1
            } else if (step < 0) from = Math.max(from, room / step)
            else to = Math.min(to, room / step)
        }
        if (from > to) {
            piece = undefined
            continue
        }
        if (!piece || from > 0) pieces.push((piece = [from > 0 ? { x: a.x + from * dx, y: a.y + from * dy } : a]))
        piece.push(to < 1 ? { x: a.x + to * dx, y: a.y + to * dy } : b)
        if (to < 1) piece = undefined
    }
    return pieces
}

/** The part of a closed ring inside the tile. Empty when there is none. */
export function clipRing(ring: Spot[]): Spot[] {
    for (const [axis, edge, side] of [
        ['x', low, 1],
        ['x', high, -1],
        ['y', low, 1],
        ['y', high, -1],
    ] as const) {
        const inside = (spot: Spot) => (spot[axis] - edge) * side >= 0
        if (ring.every(inside)) continue
        const kept: Spot[] = []
        for (const [a, b] of ringPairs(ring)) {
            if (inside(a) !== inside(b)) {
                const share = (edge - a[axis]) / (b[axis] - a[axis])
                kept.push({ x: a.x + share * (b.x - a.x), y: a.y + share * (b.y - a.y) })
            }
            if (inside(b)) kept.push(b)
        }
        ring = kept
    }
    return ring
}

/** Path data in whole steps of the grid, which is finer than a pixel. */
function draw(line: Spot[], closed: boolean) {
    const [first, ...rest] = line
    if (!first) return ''
    let [x, y] = [Math.round(first.x), Math.round(first.y)]
    let path = `M${x} ${y}`,
        drawn = false
    for (const spot of rest) {
        const [nextX, nextY] = [Math.round(spot.x), Math.round(spot.y)]
        if (nextX === x && nextY === y) continue
        path += `${drawn ? ' ' : 'l'}${nextX - x} ${nextY - y}`
        drawn = true
        ;[x, y] = [nextX, nextY]
    }
    return drawn ? path + (closed ? 'z' : '') : ''
}

const size = (ring: Spot[]) => Math.abs(ringPairs(ring).reduce((sum, [a, b]) => sum + a.x * b.y - b.x * a.y, 0) / 2)
/** Smaller areas are specks: a verge, a pond in a garden. */
const speck = 40 * 40
/** Shorter paths are the walks between buildings. */
const shortWalk = 160
const length = (line: Spot[]) => pairs(line).reduce((sum, [a, b]) => sum + Math.hypot(b.x - a.x, b.y - a.y), 0)

/** The least of the grid that a name could ever lie along. */
const leastRoom = 200
/** How far a road may turn and still carry a name, in degrees. */
const bend = 9
const degrees = (a: Spot, b: Spot) => (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI

/** The stretches of a line that are nearly straight and long enough for a name, each by its middle. */
export function straights(line: Spot[]) {
    const found: { x: number; y: number; angle: number; room: number }[] = []
    const headings = pairs(line).map(([a, b]) => degrees(a, b))
    let start = 0
    while (start < headings.length) {
        const first = headings[start],
            a = line[start],
            from = start
        if (first === undefined || !a) break
        const turned = headings.findIndex((heading, i) => {
            const turn = Math.abs(heading - first) % 360
            return i > from && Math.min(turn, 360 - turn) > bend
        })
        const end = turned < 0 ? headings.length : turned
        const b = line[end]
        start = end
        if (!b) break
        const room = Math.hypot(b.x - a.x, b.y - a.y)
        if (room < leastRoom) continue
        const angle = degrees(a, b)
        found.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, room, angle: angle > 90 ? angle - 180 : angle < -90 ? angle + 180 : angle })
    }
    return found
}

const inTile = ({ x, y }: Spot) => x >= 0 && x < grid && y >= 0 && y < grid

function namesOf(feature: VectorTileFeature, kind: NameKind, lines: Spot[][]): Name[] {
    const height = kind === 'peak' && typeof feature.properties.elevation === 'number' ? { meters: feature.properties.elevation } : {}
    // In English where the map has it, as the rest of Split is.
    const text = feature.properties['name:en'] ?? feature.properties.name
    if (typeof text !== 'string' || !text.trim()) return []
    return feature.type === 1
        ? (lines[0] ?? []).filter(inTile).map(({ x, y }) => ({ text, kind, x, y, angle: 0, room: Infinity, ...height }))
        : lines.flatMap(straights).map(stretch => ({ text, kind, ...stretch }))
}

/** `trails` is for a route maker: steps are drawn, peaks are named, and so are side streets and trails when the file has their names. */
export function readTile(bytes: Uint8Array, trails = false): MapTile {
    const shapes = Object.fromEntries(layers.map(layer => [layer, ''])) as Record<Layer, string>
    const names: Name[] = []
    for (const [source, layer] of Object.entries(new VectorTile(new PbfReader(bytes)).layers)) {
        for (let i = 0; i < layer.length; i++) {
            const feature = layer.feature(i)
            const shape = layerOf(source, feature.type, feature.properties, trails)
            const kind = feature.properties.name ? nameKindOf(source, feature.type, feature.properties, trails) : undefined
            if (!shape && !kind) continue
            const lines: Spot[][] = feature.loadGeometry()
            if (layer.extent !== grid)
                for (const line of lines)
                    for (const spot of line) {
                        spot.x *= grid / layer.extent
                        spot.y *= grid / layer.extent
                    }
            const pieces = feature.type === 2 ? lines.flatMap(clipLine) : lines
            if (shape)
                shapes[shape] +=
                    feature.type === 2
                        ? pieces
                              .filter(line => shape !== 'path' || length(line) > shortWalk)
                              .map(line => draw(line, false))
                              .join('')
                        : lines
                              .map(clipRing)
                              .filter(ring => ring.length > 2 && size(ring) > speck)
                              .map(ring => draw(ring, true))
                              .join('')
            if (kind) names.push(...namesOf(feature, kind, pieces))
        }
    }
    return { shapes, names }
}

/** Pixels, by kind of name. The style sheet has the same sizes. */
export const nameSize: Record<NameKind, number> = { water: 11, green: 11, place: 11, peak: 10, road: 10, trail: 10, contour: 9 }
/** A letter with its spacing, as a share of the size. Rather too wide, so that names keep apart. */
const letter: Record<NameKind, number> = { water: 0.58, green: 0.58, place: 0.68, peak: 0.6, road: 0.56, trail: 0.56, contour: 0.6 }
/** Pixels kept free around a name. */
const clearance = { name: 26, route: 9 }
/** Pixels along a road before its name comes again: about the card's own height or width, so that a part of it is named too. */
const repeat = { upright: 260, level: 600 }
/** Longer names would lie across the whole card. */
const longest = 30
export interface PlacedName extends Name {
    key: string
    /** Half of what it takes up in pixels, level and upright. */
    reachX: number
    reachY: number
}

/** A step between zoom levels at which names are chosen again. In between they only move apart. */
export const nameStep = (zoom: number) => 2 ** (Math.floor(Math.log2(zoom) * 2 + 1e-9) / 2)

/**
 * The names there is room for, where a local unit takes `scale` pixels: off the route, and off each other.
 * `x`, `y` and `room` of the names are in local units.
 */
export function chooseNames(names: Name[], track: Track, scale: number): PlacedName[] {
    const cell = 6
    const taken = new Set<string>()
    const mark = (x: number, y: number) => taken.add(`${Math.floor(x / cell)},${Math.floor(y / cell)}`)
    for (const part of track.parts)
        for (const [a, b] of pairs(part)) {
            const pieces = Math.max(1, Math.ceil((Math.hypot(b.x - a.x, b.y - a.y) * scale) / cell))
            for (let piece = 0; piece <= pieces; piece++)
                mark((a.x + ((b.x - a.x) * piece) / pieces) * scale, (a.y + ((b.y - a.y) * piece) / pieces) * scale)
        }
    const onRoute = (x: number, y: number, reach: number) => {
        for (let i = Math.floor((x - reach) / cell); i <= Math.floor((x + reach) / cell); i++)
            for (let j = Math.floor((y - reach) / cell); j <= Math.floor((y + reach) / cell); j++) if (taken.has(`${i},${j}`)) return true
        return false
    }
    const placed: (PlacedName & { spots: Spot[]; reach: number })[] = []
    const used = new Map<string, { kind: NameKind; spots: Spot[] }>()
    const order = (name: Name) => nameKinds.indexOf(name.kind)
    const candidates = names
        .flatMap(name => {
            const turn = (name.angle * Math.PI) / 180
            const every = repeat.upright + (repeat.level - repeat.upright) * Math.cos(turn)
            const count = name.kind === 'road' || name.kind === 'trail' ? Math.max(1, Math.floor((name.room * scale) / every)) : 1
            return Array.from({ length: count }, (_, i) => {
                const along = ((i + 0.5) / count - 0.5) * name.room
                return {
                    name,
                    away: Math.abs(i - (count - 1) / 2),
                    room: name.room / count,
                    ...(count > 1 ? { x: name.x + along * Math.cos(turn), y: name.y + along * Math.sin(turn) } : { x: name.x, y: name.y }),
                }
            })
        })
        .sort(
            (a, b) =>
                order(a.name) - order(b.name) || a.away - b.away || b.name.room - a.name.room || a.name.text.length - b.name.text.length,
        )
    for (const { name, x, y, room } of candidates) {
        const { text, kind, angle } = name
        if (text.length > longest) continue
        // Heights repeat along a line and across many lines, so they keep only their distance from each other.
        const same = used.get(text)
        // A park and the neighborhood called after it need one name. A road may have it again further on.
        if (
            same &&
            (same.kind !== kind ||
                (room === Infinity && kind !== 'contour') ||
                same.spots.some(spot => Math.hypot(spot.x - x, spot.y - y) * scale < repeat.upright - 1))
        )
            continue
        const width = text.length * nameSize[kind] * letter[kind],
            reach = nameSize[kind] / 2
        if (room * scale < width + 12) continue
        // A row of circles along the text, so that a slanted name takes no more room than it needs.
        const count = Math.max(2, Math.ceil(width / nameSize[kind])),
            turn = (angle * Math.PI) / 180
        const spots = Array.from({ length: count + 1 }, (_, i) => {
            const along = (i / count - 0.5) * width
            return { x: x * scale + along * Math.cos(turn), y: y * scale + along * Math.sin(turn) }
        })
        if (spots.some(spot => onRoute(spot.x, spot.y, reach + clearance.route))) continue
        if (
            placed.some(other =>
                other.spots.some(a => spots.some(b => Math.hypot(a.x - b.x, a.y - b.y) < reach + other.reach + clearance.name)),
            )
        )
            continue
        if (same) same.spots.push({ x, y })
        else used.set(text, { kind, spots: [{ x, y }] })
        placed.push({
            ...name,
            x,
            y,
            room,
            key: [kind, text, Math.round(x), Math.round(y)].join(' '),
            spots,
            reach,
            reachX: (Math.abs(Math.cos(turn)) * width) / 2 + reach,
            reachY: (Math.abs(Math.sin(turn)) * width) / 2 + reach,
        })
    }
    return placed
}
