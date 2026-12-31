/**
 * The ways of a map tile that a person can travel on foot, for finding a way between two points. Pure, no I/O.
 *
 * Positions are in whole-world units: the world is 2^25 units across, which is what a tile of zoom 13 has in its own grid
 * (4096 steps). So every tile, at whatever zoom, lands on the same grid and tiles can be put side by side.
 */
import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'

export const worldUnits = 2 ** 25
const tileSteps = 4096

export interface Way {
    /** Positions along the way. */
    xs: number[]
    ys: number[]
    /** What a meter on it counts for in a search: 1 for a quiet street or a path, more for what a runner would rather leave. */
    cost: number
    /** Whether it crosses over or under others, and so is not joined to what it crosses. */
    level: boolean
    /** Whether it is a tunnel, which a place is put on only when nothing at street level is near. */
    under: boolean
    /** Whether the first and last positions were made by cutting at the edge of the tile, and so meet the next tile. */
    cut: [first: boolean, last: boolean]
}

/** Words of the map's `kind_detail` that are not for walking or running, or lead nowhere. */
const never = new Set(['parking_aisle', 'driveway', 'pier', 'corridor', 'crossing', 'sidewalk', 'bus_guideway', 'busway'])
const paths = new Set(['footway', 'cycleway', 'path', 'pedestrian', 'track', 'bridleway', 'trail', 'living_street'])

/** What a meter counts for, or undefined for what is not used: motorways, rail, ferries, tunnels for cars. */
export function costOf(kind: unknown, detail: unknown, tunnel: boolean): number | undefined {
    const word = typeof detail === 'string' ? detail : ''
    if (never.has(word)) return undefined
    if (kind === 'path') return word === 'steps' ? 1.8 : paths.has(word) || word === 'other' || word === '' ? 1 : 1.1
    // A street under another, such as a lower deck, is used, but a runner would rather be at street level.
    const under = tunnel ? 0.4 : 0
    if (kind === 'minor_road') return (word === 'service' || word === 'alley' ? 1.2 : 1) + under
    if (kind === 'major_road') {
        const base = word.replace(/_link$/, '')
        const cost = base === 'tertiary' ? 1.05 : base === 'secondary' ? 1.15 : base === 'primary' ? 1.3 : base === 'trunk' ? 3 : undefined
        // The larger roads in a tunnel are for cars, and cost much more. But a bridge's tower is tagged a tunnel too.
        return cost && cost + (tunnel && (base === 'primary' || base === 'trunk') ? 1 : under)
    }
    return undefined
}

interface Spot {
    x: number
    y: number
}

/** The pieces of a line that lie inside the tile itself. The map repeats a little of the next tile, which the next tile has too. */
function insideTile(line: Spot[]): { piece: Spot[]; cut: [boolean, boolean] }[] {
    const found: { piece: Spot[]; cut: [boolean, boolean] }[] = []
    let current: { piece: Spot[]; cut: [boolean, boolean] } | undefined
    for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1]!, line[i]!]
        const [dx, dy] = [b.x - a.x, b.y - a.y]
        let [from, to] = [0, 1]
        for (const [step, room] of [
            [-dx, a.x],
            [dx, tileSteps - a.x],
            [-dy, a.y],
            [dy, tileSteps - a.y],
        ] as const) {
            if (step === 0) {
                if (room < 0) to = -1
            } else if (step < 0) from = Math.max(from, room / step)
            else to = Math.min(to, room / step)
        }
        if (from > to) {
            current = undefined
            continue
        }
        if (!current || from > 0) {
            current = { piece: [from > 0 ? { x: a.x + from * dx, y: a.y + from * dy } : a], cut: [from > 0, false] }
            found.push(current)
        }
        current.piece.push(to < 1 ? { x: a.x + to * dx, y: a.y + to * dy } : b)
        if (to < 1) {
            current.cut[1] = true
            current = undefined
        }
    }
    return found
}

/** The ways of one tile, where `z`, `x` and `y` are its place. Empty for a tile without roads. */
export function readWays(bytes: Uint8Array, z: number, x: number, y: number): Way[] {
    const layer = new VectorTile(new PbfReader(bytes)).layers.roads
    if (!layer) return []
    const toWorld = 2 ** (13 - z)
    const ways: Way[] = []
    for (let i = 0; i < layer.length; i++) {
        const feature = layer.feature(i)
        if (feature.type !== 2) continue
        const { kind, kind_detail: detail, is_tunnel: tunnel, is_bridge: bridge } = feature.properties
        const cost = costOf(kind, detail, tunnel === true)
        if (cost === undefined) continue
        const level = tunnel === true || bridge === true
        for (const line of feature.loadGeometry()) {
            const flat = line.map(({ x: gx, y: gy }) => ({ x: (gx * tileSteps) / layer.extent, y: (gy * tileSteps) / layer.extent }))
            for (const { piece, cut } of insideTile(flat)) {
                if (piece.length < 2) continue
                ways.push({
                    xs: piece.map(spot => (x * tileSteps + spot.x) * toWorld),
                    ys: piece.map(spot => (y * tileSteps + spot.y) * toWorld),
                    cost,
                    level,
                    under: tunnel === true,
                    cut: [cut[0], cut[1]],
                })
            }
        }
    }
    return ways
}
