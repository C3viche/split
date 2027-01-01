/** Contour lines from the heights of a tile. Pure: the Worker and the tests both call it. */
import { grid, type Name } from './basemap'
import { heightPx } from './heights'

/** Pixels of data kept around a tile, so that lines meet across its edges: two for the smoothing, one for the cells. */
export const margin = 3
const side = heightPx + 2 * margin
const feetPerMeter = 3.28084

/** Spacing between lines, in feet or meters, for the zoom a map is looked at. Every fifth line is an index line. */
const spacings = {
    // From close to far. Nothing closer than the data can tell apart: a pixel is about thirty meters.
    feet: [40, 100, 200, 500, 1000, 2000],
    meters: [10, 20, 50, 100, 200, 500],
}
export function contourStep(zoom: number, feet: boolean) {
    const list = spacings[feet ? 'feet' : 'meters']
    return list[Math.max(0, Math.min(list.length - 1, Math.ceil(13 - zoom)))]!
}

/** Smoothing is by a bell curve one pixel wide, which keeps hills and removes the stair steps of whole meters. */
const kernel = [1, 4, 6, 4, 1].map(weight => weight / 16)
function smooth(field: Float32Array) {
    const across = new Float32Array(field.length)
    for (let y = 0; y < side; y++)
        for (let x = 0; x < side; x++) {
            let sum = 0
            for (let k = -2; k <= 2; k++) sum += field[y * side + Math.min(side - 1, Math.max(0, x + k))]! * kernel[k + 2]!
            across[y * side + x] = sum
        }
    const down = new Float32Array(field.length)
    for (let y = 0; y < side; y++)
        for (let x = 0; x < side; x++) {
            let sum = 0
            for (let k = -2; k <= 2; k++) sum += across[Math.min(side - 1, Math.max(0, y + k)) * side + x]! * kernel[k + 2]!
            down[y * side + x] = sum
        }
    return down
}

/** A tile and the margin around it, taken from the tiles next to it. Where one is missing the edge carries on. */
export function padded(center: Float32Array, around: (dx: number, dy: number) => Float32Array | undefined) {
    const out = new Float32Array(side * side)
    const clamp = (v: number) => Math.min(heightPx - 1, Math.max(0, v))
    for (let py = 0; py < side; py++)
        for (let px = 0; px < side; px++) {
            const [gx, gy] = [px - margin, py - margin]
            const [dx, dy] = [gx < 0 ? -1 : gx >= heightPx ? 1 : 0, gy < 0 ? -1 : gy >= heightPx ? 1 : 0]
            const other = dx || dy ? around(dx, dy) : center
            out[py * side + px] = other
                ? other[(gy - dy * heightPx) * heightPx + (gx - dx * heightPx)]!
                : center[clamp(gy) * heightPx + clamp(gx)]!
        }
    return out
}

type Point = [x: number, y: number]
/** Pixels across a block, for the ground's relief. */
const block = 8
const blocks = Math.ceil(side / block)
/** How much the ground rises and falls within about a dozen pixels of each block. */
function reliefOf(field: Float32Array) {
    const high = new Float32Array(blocks * blocks).fill(-Infinity),
        low = new Float32Array(blocks * blocks).fill(Infinity)
    for (let y = 0; y < side; y++)
        for (let x = 0; x < side; x++) {
            const at = ((y / block) | 0) * blocks + ((x / block) | 0)
            high[at] = Math.max(high[at]!, field[y * side + x]!)
            low[at] = Math.min(low[at]!, field[y * side + x]!)
        }
    return Float32Array.from({ length: blocks * blocks }, (_, i) => {
        let [top, bottom] = [-Infinity, Infinity]
        for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) {
                const [x, y] = [(i % blocks) + dx, Math.floor(i / blocks) + dy]
                if (x < 0 || y < 0 || x >= blocks || y >= blocks) continue
                top = Math.max(top, high[y * blocks + x]!)
                bottom = Math.min(bottom, low[y * blocks + x]!)
            }
        return top - bottom
    })
}
interface Level {
    /** The points where a line crosses a cell edge, which are shared by the two cells on either side. */
    at: Map<number, [x: number, y: number, relief: number]>
    next: Map<number, number[]>
}

/** Pairs of the edges of a cell that a line joins: 0 top, 1 right, 2 bottom, 3 left. */
function joins(a: boolean, b: boolean, c: boolean, d: boolean, middle: boolean): [number, number][] {
    const crossed = [a !== b, b !== c, d !== c, a !== d].flatMap((yes, edge) => (yes ? [edge] : []))
    if (crossed.length === 2) return [[crossed[0]!, crossed[1]!]]
    if (crossed.length < 4) return []
    // A saddle: the middle says which two corners are joined.
    return a === middle
        ? [
              [0, 1],
              [2, 3],
          ]
        : [
              [0, 3],
              [1, 2],
          ]
}

/** Ends of every line are kept; a sharp corner is cut once, which is all a facet of thirty meters needs. */
function rounded(line: Point[]): Point[] {
    if (line.length < 3) return line
    const out: Point[] = [line[0]!]
    for (let i = 0; i < line.length - 1; i++) {
        const [p, q] = [line[i]!, line[i + 1]!]
        out.push([p[0] * 0.75 + q[0] * 0.25, p[1] * 0.75 + q[1] * 0.25], [p[0] * 0.25 + q[0] * 0.75, p[1] * 0.25 + q[1] * 0.75])
    }
    out[out.length - 1] = line[line.length - 1]!
    return out
}

/** Drops points that lie within `tolerance` of the line between their neighbors. */
function thinned(line: Point[], tolerance: number): Point[] {
    if (line.length < 3) return line
    const keep = new Uint8Array(line.length)
    keep[0] = keep[line.length - 1] = 1
    const stack: [number, number][] = [[0, line.length - 1]]
    while (stack.length) {
        const [from, to] = stack.pop()!
        const [a, b] = [line[from]!, line[to]!]
        const [dx, dy] = [b[0] - a[0], b[1] - a[1]]
        const long = Math.hypot(dx, dy) || 1
        let worst = 0,
            at = -1
        for (let i = from + 1; i < to; i++) {
            const away = Math.abs((line[i]![0] - a[0]) * dy - (line[i]![1] - a[1]) * dx) / long
            if (away > worst) [worst, at] = [away, i]
        }
        if (worst > tolerance && at > 0) {
            keep[at] = 1
            stack.push([from, at], [at, to])
        }
    }
    return line.filter((_, i) => keep[i])
}

/** A loop is thinned in two halves, because its ends are the same point and give no line to measure from. */
function tidy(line: Point[]) {
    const closed = line.length > 3 && line[0]![0] === line.at(-1)![0] && line[0]![1] === line.at(-1)![1]
    const half = line.length >> 1
    return rounded(
        closed
            ? [...thinned(line.slice(0, half + 1), tolerance), ...thinned(line.slice(half), tolerance).slice(1)]
            : thinned(line, tolerance),
    )
}
/** Pixels of data a line may stray when it is thinned. */
const tolerance = 0.25

const lengthOf = (line: Point[]) =>
    line.reduce((sum, p, i) => (i ? sum + Math.hypot(p[0] - line[i - 1]![0], p[1] - line[i - 1]![1]) : 0), 0)

/** Lines are kept where the ground around rises and falls by at least this many meters. Less is noise, or a railway bank in a flat city. */
const leastRelief = 15
/** A loop smaller than this, in pixels of data, is a bump the heights cannot really tell. */
const leastLoop = 10
/** Pixels of data between the places a name could stand along an index line. */
const labelEvery = 36

export interface ContourTile {
    /** Path data in the units of a street tile's grid, for lines and for every fifth line. */
    lines: string
    index: string
    /** Heights to write on the index lines, as names are placed. */
    labels: Name[]
}

const unit = grid / heightPx
const round = (v: number) => Math.round(v * unit)
/** The first point, then steps from point to point, which take fewer digits. */
function pathOf(line: Point[]) {
    const [first, ...rest] = line.map(([x, y]) => [round(x), round(y)] as const)
    let [x, y] = first!
    let out = `M${x} ${y}l`
    for (const [nx, ny] of rest) {
        out += `${nx - x} ${ny - y} `
        ;[x, y] = [nx, ny]
    }
    return out.trimEnd()
}

/** The place a label could go every so often along a line, turned to read left to right. */
function labelsAlong(line: Point[], text: string): Name[] {
    const out: Name[] = []
    let walked = labelEvery / 2
    for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1]!, line[i]!]
        const step = Math.hypot(b[0] - a[0], b[1] - a[1])
        walked += step
        if (walked < labelEvery) continue
        // The direction over a few points either side, so that a wiggle does not turn the text.
        const [from, to] = [line[Math.max(0, i - 4)]!, line[Math.min(line.length - 1, i + 3)]!]
        const turn = Math.atan2(to[1] - from[1], to[0] - from[0])
        const bend = Math.abs(Math.atan2(b[1] - a[1], b[0] - a[0]) - turn)
        if (Math.min(bend, 2 * Math.PI - bend) > 0.5) continue
        let angle = (turn * 180) / Math.PI
        if (angle > 90) angle -= 180
        if (angle <= -90) angle += 180
        out.push({ text, kind: 'contour', x: a[0] * unit, y: a[1] * unit, angle, room: Infinity })
        walked = 0
    }
    return out
}

/**
 * The lines of one tile at every `step` meters, drawn from heights in meters with their surroundings.
 * `name` writes a line's height in the unit the member reads.
 */
export function contoursOf(field: Float32Array, step: number, name: (meters: number, count: number) => string, fifth = 5): ContourTile {
    const smoothed = smooth(field)
    const levels = new Map<number, Level>()
    const at = (x: number, y: number) => smoothed[y * side + x]!
    const relief = reliefOf(smoothed)
    // The cells that cover the tile from half a pixel before the first pixel's center to half a pixel before the next tile's.
    for (let y = margin - 1; y < margin + heightPx - 1; y++)
        for (let x = margin - 1; x < margin + heightPx - 1; x++) {
            const [a, b, c, d] = [at(x, y), at(x + 1, y), at(x + 1, y + 1), at(x, y + 1)] as [number, number, number, number]
            const [low, high] = [Math.min(a, b, c, d), Math.max(a, b, c, d)]
            for (let k = Math.max(1, Math.floor(low / step) + 1); k <= Math.floor(high / step); k++) {
                const level = k * step
                const above = [a, b, c, d].map(v => v >= level) as [boolean, boolean, boolean, boolean]
                const found = joins(...above, (a + b + c + d) / 4 >= level)
                if (!found.length) continue
                let current = levels.get(k)
                if (!current) levels.set(k, (current = { at: new Map(), next: new Map() }))
                // Edges are numbered by the corner they start at, across or down, so that both cells name one the same.
                const edge = (which: number) => {
                    const [x1, y1, v1, x2, y2, v2] = [
                        [x, y, a, x + 1, y, b],
                        [x + 1, y, b, x + 1, y + 1, c],
                        [x, y + 1, d, x + 1, y + 1, c],
                        [x, y, a, x, y + 1, d],
                    ][which] as [number, number, number, number, number, number]
                    const t = (level - v1) / (v2 - v1)
                    const id = (y1 * side + x1) * 2 + (x1 === x2 ? 1 : 0)
                    current.at.set(id, [
                        x1 + (x2 - x1) * t - margin + 0.5,
                        y1 + (y2 - y1) * t - margin + 0.5,
                        relief[((y / block) | 0) * blocks + ((x / block) | 0)]!,
                    ])
                    return id
                }
                for (const [from, to] of found) {
                    const [p, q] = [edge(from), edge(to)]
                    current.next.set(p, [...(current.next.get(p) ?? []), q])
                    current.next.set(q, [...(current.next.get(q) ?? []), p])
                }
            }
        }

    const lines: string[] = [],
        index: string[] = [],
        labels: Name[] = []
    for (const [k, { at: spots, next }] of levels) {
        const seen = new Set<number>()
        const walk = (start: number) => {
            const ids = [start]
            seen.add(start)
            for (let id = start, before = -1; ;) {
                const onward = next.get(id)!.find(other => other !== before && !seen.has(other))
                if (onward === undefined) break
                ids.push(onward)
                seen.add(onward)
                ;[before, id] = [id, onward]
            }
            return ids
        }
        // Lines that run off the tile first, then the loops that remain.
        const starts = [...next].filter(([, ends]) => ends.length === 1).map(([id]) => id)
        for (const closed of [false, true])
            for (const start of closed ? [...next.keys()] : starts) {
                if (seen.has(start)) continue
                const ids = walk(start)
                const loop = closed && ids.length > 2
                // Only where the ground really rises and falls. Each point decides, so that two tiles agree about a line's edge.
                const real = ids.map(id => spots.get(id)![2] >= leastRelief)
                const runs: Point[][] = []
                let run: Point[] = []
                const whole = loop && real.every(Boolean)
                ids.forEach((id, i) => {
                    if (real[i]) run.push([spots.get(id)![0], spots.get(id)![1]])
                    else if (run.length) {
                        runs.push(run)
                        run = []
                    }
                })
                if (run.length) runs.push(run)
                if (whole) runs[0]!.push(runs[0]![0]!)
                for (const raw of runs) {
                    if (raw.length < 3 || (whole && lengthOf(raw) < leastLoop)) continue
                    const line = tidy(raw)
                    const drawn = pathOf(line)
                    if (k % fifth) lines.push(drawn)
                    else {
                        index.push(drawn)
                        labels.push(...labelsAlong(line, name(k * step, k)))
                    }
                }
            }
    }
    return { lines: lines.join(''), index: index.join(''), labels }
}

/** A height as the member reads it: whole feet or meters, with a thousands separator. */
export const contourName = (feet: boolean) => (meters: number) => Math.round(feet ? meters * feetPerMeter : meters).toLocaleString('en-US')
