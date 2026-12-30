/** Turns the shapes of a map tile, which are written as paths, into triangles for the graphics card. Pure, no I/O. */
import { ShapeUtils, Vector2 } from 'three'
import type { Layer } from '../analysis/basemap'

/** The lines of a path: x and y in turn, in steps of the tile's grid. Reads only what `basemap.ts` writes: `M4 5l3 -2 0 7z`. */
export function readPath(path: string): number[][] {
    const lines: number[][] = []
    let line: number[] = [],
        at = 0
    const number = () => {
        while (path.charCodeAt(at) === 32) at++
        const minus = path.charCodeAt(at) === 45
        if (minus) at++
        let value = 0
        for (let digit = path.charCodeAt(at) - 48; digit >= 0 && digit <= 9; digit = path.charCodeAt(++at) - 48) value = value * 10 + digit
        return minus ? -value : value
    }
    let x = 0,
        y = 0
    while (at < path.length) {
        const letter = path[at]
        if (letter === 'M') {
            at++
            lines.push((line = [(x = number()), (y = number())]))
        } else if (letter === 'z' || letter === 'l') at++
        else line.push((x += number()), (y += number()))
    }
    return lines
}

export interface Mesh {
    /** For fills x and y. For lines x, y and what kind of line it is, and one number unused. */
    spot: Int16Array
    /** For lines: where this side of the line lies from its middle, in halves of its width. */
    side?: Int16Array
    index: Uint32Array
}

/** Twice the area, with a sign for which way round the ring goes. */
function area(ring: number[]) {
    let sum = 0
    for (let i = 0, before = ring.length - 2; i < ring.length; before = i, i += 2)
        sum += ring[before]! * ring[i + 1]! - ring[i]! * ring[before + 1]!
    return sum
}

/** Areas as triangles. In a map tile a ring that goes the other way round is a hole in the one before it. */
export function fillOf(path: string): Mesh | undefined {
    const spots: number[] = [],
        index: number[] = []
    let outer: number[] | undefined,
        holes: number[][] = []
    const corners = (ring: number[]) => Array.from({ length: ring.length / 2 }, (_, i) => new Vector2(ring[2 * i], ring[2 * i + 1]))
    function finish() {
        if (!outer) return
        const first = spots.length / 2,
            shape = corners(outer),
            cut = holes.map(corners)
        for (const face of ShapeUtils.triangulateShape(shape, cut)) for (const corner of face) index.push(first + corner)
        for (const { x, y } of [shape, ...cut].flat()) spots.push(x, y)
    }
    for (const ring of readPath(path)) {
        if (ring.length < 6) continue
        if (area(ring) > 0 || !outer) {
            finish()
            outer = ring
            holes = []
        } else holes.push(ring)
    }
    finish()
    return index.length ? { spot: Int16Array.from(spots), index: Uint32Array.from(index) } : undefined
}

/** Bottom to top. The number of a line's kind is its place here. */
export const lineLayers = ['stream', 'path', 'minor', 'major'] as const satisfies Layer[]
/** The sides of a line are stored as shares of this, which no corner exceeds. */
export const mostSide = 2
/** A sharper turn than this is drawn as two ends that meet. The cosine of the angle turned. */
const sharpest = -0.2

/** Lines as bands of triangles. How wide they are is decided while drawing. */
export function linesOf(shapes: Record<Layer, string>): Mesh | undefined {
    const spots: number[] = [],
        sides: number[] = [],
        index: number[] = []
    const unit = 32767 / mostSide
    lineLayers.forEach((layer, kind) => {
        for (const line of readPath(shapes[layer])) {
            const count = line.length / 2
            if (count < 2) continue
            const add = (i: number, acrossX: number, acrossY: number, alongX: number, alongY: number) => {
                const x = line[2 * i]!,
                    y = line[2 * i + 1]!
                spots.push(x, y, kind, 0, x, y, kind, 0)
                sides.push((acrossX + alongX) * unit, (acrossY + alongY) * unit, (alongX - acrossX) * unit, (alongY - acrossY) * unit)
            }
            const band = () => {
                const next = spots.length / 4
                index.push(next - 4, next - 3, next - 2, next - 3, next - 1, next - 2)
            }
            let beforeX = 0,
                beforeY = 0
            for (let i = 0; i < count - 1; i++) {
                let x = line[2 * i + 2]! - line[2 * i]!,
                    y = line[2 * i + 3]! - line[2 * i + 1]!
                const length = Math.hypot(x, y) || 1
                x /= length
                y /= length
                if (i === 0) add(0, -y, x, -x, -y)
                else {
                    const same = beforeX * x + beforeY * y
                    if (same > sharpest) {
                        // The corner lies on the line that halves the turn, further out the sharper it is.
                        const share = 1 / (1 + same)
                        add(i, -(beforeY + y) * share, (beforeX + x) * share, 0, 0)
                        band()
                    } else {
                        add(i, -beforeY, beforeX, beforeX, beforeY)
                        band()
                        add(i, -y, x, -x, -y)
                    }
                }
                beforeX = x
                beforeY = y
            }
            // Ends reach half a width further, so that two streets that meet leave no gap.
            add(count - 1, -beforeY, beforeX, beforeX, beforeY)
            band()
        }
    })
    return index.length ? { spot: Int16Array.from(spots), side: Int16Array.from(sides), index: Uint32Array.from(index) } : undefined
}
