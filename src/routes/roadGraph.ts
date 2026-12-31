/**
 * A network of ways joined where they meet, and the cheapest way along it between two places. Pure, no I/O.
 *
 * Tiles of a map are simplified, and cut at their edges, so lines do not always share a point where they meet.
 * A line that ends on another is joined to it, two lines that cross on the level are joined where they cross, and the ends
 * made by cutting at the edge of a tile are joined to the cut ends of the next tile.
 */
import { worldUnits, type Way } from './roadTile'

/** Positions closer than this, in world units (about 1.2 m at the equator), are one point. */
const same = 1.5
/** How near a line has to come to the end of another one for the two to be joined. */
const touch = 4,
    touchCut = 7
/** Cells of the indexes, in world units. */
const segCell = 40,
    edgeCell = 64
const equatorM = 40_075_016.686

const key = (cx: number, cy: number) => cx * 16_777_216 + cy

export interface Graph {
    nx: Float64Array
    ny: Float64Array
    /** Edges as two points, the length in meters and what that counts for in a search. */
    eu: Int32Array
    ev: Int32Array
    elen: Float32Array
    ecost: Float32Array
    /** Which edges are in a tunnel. */
    eunder: Uint8Array
    /** For each point, the edges at it as a run of `adjacent`. */
    start: Int32Array
    adjacent: Int32Array
    /** Meters in a world unit here. */
    meters: number
    /** Edges by place, for finding the nearest. */
    index: Map<number, number[]>
    /** How many points are joined to each point, directly or not. Short bits of path that reach nothing else are small. */
    joined: Int32Array
}
/** A part of the network with fewer points than this is a stray bit of path, and a place is put on it only when nothing else is near. */
const stray = 150
/** How near a place has to be to a stray bit of path to be put on it, in meters. */
const strayM = 25
/** How much nearer a tunnel has to be than the street above it, in meters. */
const underM = 10

class Points {
    nx: number[] = []
    ny: number[] = []
    private cells = new Map<number, number[]>()
    /** The point at this place: one that is already there, or a new one. */
    at(x: number, y: number): number {
        const [cx, cy] = [Math.floor(x / segCell), Math.floor(y / segCell)]
        let best = -1,
            far = same
        for (let i = cx - 1; i <= cx + 1; i++)
            for (let j = cy - 1; j <= cy + 1; j++)
                for (const id of this.cells.get(key(i, j)) ?? []) {
                    const away = Math.hypot(this.nx[id]! - x, this.ny[id]! - y)
                    if (away <= far) [best, far] = [id, away]
                }
        if (best >= 0) return best
        const id = this.nx.length
        this.nx.push(x)
        this.ny.push(y)
        const list = this.cells.get(key(cx, cy))
        if (list) list.push(id)
        else this.cells.set(key(cx, cy), [id])
        return id
    }
}

interface Segment {
    way: number
    a: number
    b: number
}

/** How far along a segment a point is, from 0 to 1, and how far from it. */
function project(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
    const [dx, dy] = [bx - ax, by - ay]
    const t = dx === 0 && dy === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return { t, away: Math.hypot(ax + dx * t - px, ay + dy * t - py) }
}

const cellsOf = (x0: number, x1: number, y0: number, y1: number, size: number, add: (cell: number) => void) => {
    for (let i = Math.floor(x0 / size); i <= Math.floor(x1 / size); i++)
        for (let j = Math.floor(y0 / size); j <= Math.floor(y1 / size); j++) add(key(i, j))
}
const put = (map: Map<number, number[]>, cell: number, item: number) => {
    const list = map.get(cell)
    if (list) list.push(item)
    else map.set(cell, [item])
}

export function buildGraph(ways: Way[]): Graph {
    const points = new Points()
    const segments: Segment[] = []
    const ends: { point: number; cut: boolean }[] = []
    ways.forEach((way, w) => {
        let before = -1,
            first = -1
        for (let i = 0; i < way.xs.length; i++) {
            const point = points.at(way.xs[i]!, way.ys[i]!)
            if (point === before) continue
            if (before >= 0) segments.push({ way: w, a: before, b: point })
            else first = point
            before = point
        }
        if (first >= 0 && before >= 0 && first !== before) ends.push({ point: first, cut: way.cut[0] }, { point: before, cut: way.cut[1] })
    })
    const { nx, ny } = points
    const where = new Map<number, number[]>()
    segments.forEach(({ a, b }, s) => {
        cellsOf(Math.min(nx[a]!, nx[b]!), Math.max(nx[a]!, nx[b]!), Math.min(ny[a]!, ny[b]!), Math.max(ny[a]!, ny[b]!), segCell, cell =>
            put(where, cell, s),
        )
    })

    const splits = new Map<number, { t: number; point: number }[]>()
    const split = (s: number, t: number, point: number) => {
        const list = splits.get(s)
        if (list) list.push({ t, point })
        else splits.set(s, [{ t, point }])
    }
    const links: [number, number][] = []
    // The end of a line that stops short of another one, or on it.
    for (const { point, cut } of ends) {
        const [x, y] = [nx[point]!, ny[point]!],
            reach = cut ? touchCut : touch
        let best: { s: number; t: number } | undefined,
            far = reach
        cellsOf(x - reach, x + reach, y - reach, y + reach, segCell, cell => {
            for (const s of where.get(cell) ?? []) {
                const { a, b } = segments[s]!
                if (a === point || b === point) continue
                const { t, away } = project(x, y, nx[a]!, ny[a]!, nx[b]!, ny[b]!)
                if (away < far) [best, far] = [{ s, t }, away]
            }
        })
        if (!best) continue
        const { a, b } = segments[best.s]!
        if (best.t > 0 && best.t < 1) split(best.s, best.t, point)
        else links.push([point, best.t === 0 ? a : b])
    }
    // Lines that cross on the level.
    const seen = new Set<number>()
    for (const list of where.values())
        for (let i = 0; i < list.length; i++)
            for (let j = i + 1; j < list.length; j++) {
                const [s, u] = [list[i]!, list[j]!]
                const [p, q] = [segments[s]!, segments[u]!]
                if (p.way === q.way || p.a === q.a || p.a === q.b || p.b === q.a || p.b === q.b) continue
                if (ways[p.way]!.level || ways[q.way]!.level) continue
                const pair = Math.min(s, u) * segments.length + Math.max(s, u)
                if (seen.has(pair)) continue
                seen.add(pair)
                const [x1, y1, x2, y2] = [nx[p.a]!, ny[p.a]!, nx[p.b]!, ny[p.b]!]
                const [x3, y3, x4, y4] = [nx[q.a]!, ny[q.a]!, nx[q.b]!, ny[q.b]!]
                const d = (x2 - x1) * (y4 - y3) - (y2 - y1) * (x4 - x3)
                if (d === 0) continue
                const t = ((x3 - x1) * (y4 - y3) - (y3 - y1) * (x4 - x3)) / d,
                    v = ((x3 - x1) * (y2 - y1) - (y3 - y1) * (x2 - x1)) / d
                if (t <= 0 || t >= 1 || v <= 0 || v >= 1) continue
                const point = points.at(x1 + t * (x2 - x1), y1 + t * (y2 - y1))
                split(s, t, point)
                split(u, v, point)
            }

    reach(points, segments, ways, where, links, splits, split)
    const mPerUnit =
        (equatorM * Math.cos(Math.atan(Math.sinh(Math.PI - (2 * Math.PI * (ny[0] ?? worldUnits / 2)) / worldUnits)))) / worldUnits
    const edges = new Map<string, { u: number; v: number; len: number; cost: number; under: boolean }>()
    const join = (u: number, v: number, cost: number, under = false) => {
        if (u === v) return
        const [lo, hi] = u < v ? [u, v] : [v, u]
        const id = lo + ' ' + hi
        const len = Math.hypot(nx[u]! - nx[v]!, ny[u]! - ny[v]!) * mPerUnit
        const old = edges.get(id)
        if (!old || cost < old.cost) edges.set(id, { u: lo, v: hi, len, cost, under })
    }
    segments.forEach(({ way, a, b }, s) => {
        let before = a
        for (const { point } of (splits.get(s) ?? []).sort((m, n) => m.t - n.t)) {
            join(before, point, ways[way]!.cost, ways[way]!.under)
            before = point
        }
        join(before, b, ways[way]!.cost, ways[way]!.under)
    })
    for (const [u, v] of links) join(u, v, 1)
    return finish(nx, ny, [...edges.values()], mPerUnit)
}

/** How far a line that stops short is carried on to another part of the network, and how near two lines must run to be joined. */
const gap = 18,
    nearby = 3

/**
 * Lines that stop short of the street they were meant to meet, once the map has been simplified. A loose end is joined to the
 * nearest line of another part of the network when that is within a few steps, and so are two lines that run side by side
 * so closely that they cannot be told apart. Never to a line that crosses over or under, and never to its own part.
 */
function reach(
    points: Points,
    segments: Segment[],
    ways: Way[],
    where: Map<number, number[]>,
    links: [number, number][],
    splits: Map<number, { t: number; point: number }[]>,
    split: (s: number, t: number, point: number) => void,
) {
    const n = points.nx.length
    const parent = Int32Array.from({ length: n }, (_, i) => i)
    const root = (a: number): number => {
        while (parent[a] !== a) a = parent[a] = parent[parent[a]!]!
        return a
    }
    const degree = new Int32Array(n)
    const unite = (a: number, b: number) => (parent[root(a)] = root(b))
    segments.forEach(({ a, b }, s) => {
        degree[a]!++
        degree[b]!++
        unite(a, b)
        for (const { point } of splits.get(s) ?? []) {
            degree[point]! += 2
            unite(a, point)
        }
    })
    for (const [a, b] of links) {
        degree[a]!++
        degree[b]!++
        unite(a, b)
    }
    const { nx, ny } = points
    const wanted: { point: number; far: number }[] = []
    for (let point = 0; point < n; point++) {
        if (degree[point] === 1) wanted.push({ point, far: gap })
    }
    const asked = new Set(wanted.map(w => w.point))
    segments.forEach(({ way, a, b }) => {
        if (ways[way]!.level) return
        for (const point of [a, b]) {
            if (asked.has(point) || degree[point]! <= 1) continue
            wanted.push({ point, far: nearby })
            asked.add(point)
        }
    })
    const joined: [number, number, number][] = []
    for (const { point, far: reachOf } of wanted) {
        const [x, y] = [nx[point]!, ny[point]!]
        let best: { s: number; t: number } | undefined,
            far = reachOf
        cellsOf(x - reachOf, x + reachOf, y - reachOf, y + reachOf, segCell, cell => {
            for (const s of where.get(cell) ?? []) {
                const { a, b, way } = segments[s]!
                if (a === point || b === point || ways[way]!.level || root(a) === root(point)) continue
                const { t, away } = project(x, y, nx[a]!, ny[a]!, nx[b]!, ny[b]!)
                if (away < far) [best, far] = [{ s, t }, away]
            }
        })
        if (best) joined.push([point, best.s, best.t])
    }
    for (const [point, s, t] of joined) {
        const { a, b } = segments[s]!
        if (root(a) === root(point)) continue
        unite(point, a)
        if (t > 0 && t < 1) split(s, t, point)
        else links.push([point, t === 0 ? a : b])
    }
}

function finish(
    nxs: number[],
    nys: number[],
    list: { u: number; v: number; len: number; cost: number; under: boolean }[],
    meters: number,
): Graph {
    const n = nxs.length
    const start = new Int32Array(n + 1)
    for (const { u, v } of list) {
        start[u + 1]!++
        start[v + 1]!++
    }
    for (let i = 0; i < n; i++) start[i + 1]! += start[i]!
    const fill = start.slice(0, n)
    const adjacent = new Int32Array(list.length * 2)
    list.forEach(({ u, v }, e) => {
        adjacent[fill[u]!++] = e
        adjacent[fill[v]!++] = e
    })
    const index = new Map<number, number[]>()
    list.forEach(({ u, v }, e) => {
        cellsOf(
            Math.min(nxs[u]!, nxs[v]!),
            Math.max(nxs[u]!, nxs[v]!),
            Math.min(nys[u]!, nys[v]!),
            Math.max(nys[u]!, nys[v]!),
            edgeCell,
            cell => put(index, cell, e),
        )
    })
    const parent = Int32Array.from({ length: n }, (_, i) => i)
    const root = (a: number): number => {
        while (parent[a] !== a) a = parent[a] = parent[parent[a]!]!
        return a
    }
    for (const { u, v } of list) parent[root(u)] = root(v)
    const count = new Int32Array(n)
    for (let i = 0; i < n; i++) count[root(i)]!++
    return {
        joined: Int32Array.from({ length: n }, (_, i) => count[root(i)]!),
        nx: Float64Array.from(nxs),
        ny: Float64Array.from(nys),
        eu: Int32Array.from(list, e => e.u),
        ev: Int32Array.from(list, e => e.v),
        elen: Float32Array.from(list, e => e.len),
        ecost: Float32Array.from(list, e => e.cost),
        eunder: Uint8Array.from(list, e => (e.under ? 1 : 0)),
        start,
        adjacent,
        meters,
        index,
    }
}

export interface Spot {
    x: number
    y: number
}
interface Snap {
    edge: number
    t: number
    at: Spot
    away: number
}

/** The nearest point on an edge within `reachM` meters. */
export function snap(graph: Graph, spot: Spot, reachM: number): Snap | undefined {
    const reach = reachM / graph.meters
    let best: Snap | undefined, bestStray: Snap | undefined, bestUnder: Snap | undefined
    cellsOf(spot.x - reach, spot.x + reach, spot.y - reach, spot.y + reach, edgeCell, cell => {
        for (const edge of graph.index.get(cell) ?? []) {
            const [u, v] = [graph.eu[edge]!, graph.ev[edge]!]
            const { t, away } = project(spot.x, spot.y, graph.nx[u]!, graph.ny[u]!, graph.nx[v]!, graph.ny[v]!)
            if (away > reach) continue
            const under = graph.eunder[edge] === 1
            const small = graph.joined[u]! < stray
            const known = under ? bestUnder : small ? bestStray : best
            if (known && away >= known.away) continue
            const found = {
                edge,
                t,
                away,
                at: { x: graph.nx[u]! + (graph.nx[v]! - graph.nx[u]!) * t, y: graph.ny[u]! + (graph.ny[v]! - graph.ny[u]!) * t },
            }
            if (under) bestUnder = found
            else if (small) bestStray = found
            else best = found
        }
    })
    // A stray bit of path is used only when the place is right on it. Farther off, it is a lake shore or a rail yard, not a street.
    // A tunnel is chosen over a street above it only when the place is clearly nearer to it.
    if (bestUnder && (!best || bestUnder.away + underM / graph.meters < best.away))
        return { ...bestUnder, away: bestUnder.away * graph.meters }
    const chosen = best ?? (bestStray && bestStray.away <= strayM / graph.meters ? bestStray : undefined)
    return chosen && { ...chosen, away: chosen.away * graph.meters }
}

/** A queue that gives the least first. */
class Queue {
    private keys: number[] = []
    private items: number[] = []
    get size() {
        return this.keys.length
    }
    push(item: number, priority: number) {
        let i = this.keys.length
        this.keys.push(priority)
        this.items.push(item)
        while (i > 0) {
            const parent = (i - 1) >> 1
            if (this.keys[parent]! <= priority) break
            this.keys[i] = this.keys[parent]!
            this.items[i] = this.items[parent]!
            i = parent
        }
        this.keys[i] = priority
        this.items[i] = item
    }
    pop(): number {
        const top = this.items[0]!
        const [item, priority] = [this.items.pop()!, this.keys.pop()!]
        const n = this.keys.length
        if (n > 0) {
            let i = 0
            for (;;) {
                let child = 2 * i + 1
                if (child >= n) break
                if (child + 1 < n && this.keys[child + 1]! < this.keys[child]!) child++
                if (this.keys[child]! >= priority) break
                this.keys[i] = this.keys[child]!
                this.items[i] = this.items[child]!
                i = child
            }
            this.keys[i] = priority
            this.items[i] = item
        }
        return top
    }
}

export type Found =
    | { status: 'ok'; line: Spot[]; meters: number }
    /** `off` is the end that no way is near: 0 for the first place, 1 for the second. */
    | { status: 'off'; off: 0 | 1 }
    | { status: 'none' }

/** The most that a search looks at, so that a wrong guess about where the roads are can never run on. */
const mostLooked = 400_000

/** The cheapest way along the network between two places, which are put on the nearest ways within `reachM` meters. */
export function findWay(graph: Graph, from: Spot, to: Spot, reachM: number): Found {
    const [a, b] = [snap(graph, from, reachM), snap(graph, to, reachM)]
    if (!a) return { status: 'off', off: 0 }
    if (!b) return { status: 'off', off: 1 }
    const n = graph.nx.length
    const virtual = [a, b]
    const extra = new Map<number, { to: number; len: number; cost: number }[]>()
    const link = (u: number, v: number, len: number, cost: number) => {
        for (const [p, q] of [
            [u, v],
            [v, u],
        ] as const) {
            const list = extra.get(p)
            if (list) list.push({ to: q, len, cost })
            else extra.set(p, [{ to: q, len, cost }])
        }
    }
    const blocked = new Set(virtual.map(one => one.edge))
    for (const edge of blocked) {
        const along = virtual
            .map((one, i) => ({ ...one, id: n + i }))
            .filter(one => one.edge === edge)
            .sort((p, q) => p.t - q.t)
        const [u, v, len, cost] = [graph.eu[edge]!, graph.ev[edge]!, graph.elen[edge]!, graph.ecost[edge]!]
        let [before, share] = [u, 0]
        for (const one of along) {
            link(before, one.id, (one.t - share) * len, cost)
            ;[before, share] = [one.id, one.t]
        }
        link(before, v, (1 - share) * len, cost)
    }
    const [origin, goal] = [n, n + 1]
    const place = (id: number): Spot => (id >= n ? virtual[id - n]!.at : { x: graph.nx[id]!, y: graph.ny[id]! })
    const target = place(goal)
    const total = n + 2
    const best = new Float64Array(total).fill(Infinity)
    const length = new Float64Array(total)
    const came = new Int32Array(total).fill(-1)
    const closed = new Uint8Array(total)
    const queue = new Queue()
    const estimate = (id: number) => {
        const p = place(id)
        return Math.hypot(p.x - target.x, p.y - target.y) * graph.meters
    }
    best[origin] = 0
    queue.push(origin, estimate(origin))
    let looked = 0
    while (queue.size) {
        const at = queue.pop()
        if (closed[at]) continue
        closed[at] = 1
        if (at === goal) {
            const ids: number[] = []
            for (let id = goal; id >= 0; id = came[id]!) ids.push(id)
            return { status: 'ok', line: ids.reverse().map(place), meters: length[goal]! }
        }
        if (++looked > mostLooked) break
        const visit = (to: number, len: number, cost: number) => {
            if (closed[to]) return
            const g = best[at]! + len * cost
            if (g < best[to]!) {
                best[to] = g
                length[to] = length[at]! + len
                came[to] = at
                queue.push(to, g + estimate(to))
            }
        }
        if (at < n)
            for (let k = graph.start[at]!; k < graph.start[at + 1]!; k++) {
                const edge = graph.adjacent[k]!
                if (!blocked.has(edge))
                    visit(graph.eu[edge] === at ? graph.ev[edge]! : graph.eu[edge]!, graph.elen[edge]!, graph.ecost[edge]!)
            }
        for (const next of extra.get(at) ?? []) visit(next.to, next.len, next.cost)
    }
    return { status: 'none' }
}
