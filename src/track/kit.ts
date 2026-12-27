/** Puts shapes together from boxes, tubes and sheets. Each corner knows its color, and the field on which it is shown. */
import { BufferGeometry, Float32BufferAttribute, ShapeUtils, Vector2, Vector3 } from 'three'
import { builtNo, type Built } from './colors'

/** 0 is always there, 1 with soccer, 2 with football. */
export type On = 0 | 1 | 2
export const p3 = (x: number, y: number, z: number) => new Vector3(x, y, z)
const up = p3(0, 1, 0)

class Kit {
    tone = 0
    on: On = 0
    private at: number[] = []
    private normals: number[] = []
    private tones: number[] = []
    private more: number[] = []

    get triangles() {
        return this.at.length / 9
    }
    /** `extra` is what else each corner remembers. */
    tri(p: Vector3, q: Vector3, r: Vector3, extra?: readonly [number[], number[], number[]]) {
        const n = new Vector3().subVectors(q, p).cross(new Vector3().subVectors(r, p)).normalize()
        for (const c of [p, q, r]) {
            this.at.push(c.x, c.y, c.z)
            this.normals.push(n.x, n.y, n.z)
            this.tones.push(this.tone, this.on)
        }
        if (extra) this.more.push(...extra[0], ...extra[1], ...extra[2])
    }
    quad(p: Vector3, q: Vector3, r: Vector3, s: Vector3, extra?: readonly [number[], number[], number[], number[]]) {
        this.tri(p, q, r, extra && [extra[0], extra[1], extra[2]])
        this.tri(p, r, s, extra && [extra[0], extra[2], extra[3]])
    }
    /** A box on (x, y, z), the middle of its foot. `open` are the sides nobody ever sees: up, down, left, right, front, back. */
    box(w: number, h: number, d: number, x: number, y: number, z: number, turn = 0, open = '') {
        const c = Math.cos(turn),
            s = Math.sin(turn)
        const at = (i: number, j: number, k: number) =>
            p3(x + (c * i * w) / 2 + (s * k * d) / 2, y + j * h, z - (s * i * w) / 2 + (c * k * d) / 2)
        if (!open.includes('u')) this.quad(at(-1, 1, 1), at(1, 1, 1), at(1, 1, -1), at(-1, 1, -1))
        if (!open.includes('d')) this.quad(at(-1, 0, -1), at(1, 0, -1), at(1, 0, 1), at(-1, 0, 1))
        if (!open.includes('f')) this.quad(at(-1, 0, 1), at(1, 0, 1), at(1, 1, 1), at(-1, 1, 1))
        if (!open.includes('b')) this.quad(at(1, 0, -1), at(-1, 0, -1), at(-1, 1, -1), at(1, 1, -1))
        if (!open.includes('r')) this.quad(at(1, 0, 1), at(1, 0, -1), at(1, 1, -1), at(1, 1, 1))
        if (!open.includes('l')) this.quad(at(-1, 0, -1), at(-1, 0, 1), at(-1, 1, 1), at(-1, 1, -1))
    }
    /** A tube from p to q, which may narrow. With `core` its corners remember their middle and its ends stay open. */
    tube(p: Vector3, q: Vector3, r0: number, r1 = r0, sides = 6, core = false) {
        const way = new Vector3().subVectors(q, p).normalize(),
            side = new Vector3().crossVectors(way, Math.abs(way.y) > 0.99 ? p3(1, 0, 0) : up).normalize(),
            other = new Vector3().crossVectors(side, way)
        const ring = (c: Vector3, r: number) =>
            Array.from({ length: sides }, (_, i) => {
                const t = ((i + 0.5) / sides) * 2 * Math.PI
                return c
                    .clone()
                    .addScaledVector(side, Math.cos(t) * r)
                    .addScaledVector(other, Math.sin(t) * r)
            })
        const from = ring(p, r0),
            to = ring(q, r1),
            a = p.toArray(),
            b = q.toArray()
        for (let i = 0; i < sides; i++) {
            const j = (i + 1) % sides
            this.quad(from[j]!, from[i]!, to[i]!, to[j]!, core ? [a, a, b, b] : undefined)
        }
        if (core) return
        for (let i = 1; i < sides - 1; i++) {
            this.tri(from[0]!, from[i]!, from[i + 1]!)
            this.tri(to[0]!, to[i + 1]!, to[i]!)
        }
    }
    /** A flat outline in (z, y), pulled along x. */
    slab(outline: [z: number, y: number][], x0: number, x1: number) {
        const front = outline.map(([z, y]) => p3(x1, y, z)),
            behind = outline.map(([z, y]) => p3(x0, y, z))
        outline.forEach((_, i) => {
            const j = (i + 1) % outline.length
            this.quad(behind[i]!, behind[j]!, front[j]!, front[i]!)
        })
        const faces = ShapeUtils.triangulateShape(
            outline.map(([z, y]) => new Vector2(z, y)),
            [],
        )
        for (const [a, b, c] of faces) {
            this.tri(front[c!]!, front[b!]!, front[a!]!)
            this.tri(behind[a!]!, behind[b!]!, behind[c!]!)
        }
    }
    done(name?: string, size = 1) {
        const geometry = new BufferGeometry()
        geometry.setAttribute('position', new Float32BufferAttribute(this.at, 3))
        geometry.setAttribute('normal', new Float32BufferAttribute(this.normals, 3))
        geometry.setAttribute('tone', new Float32BufferAttribute(this.tones, 2))
        if (name) geometry.setAttribute(name, new Float32BufferAttribute(this.more, size))
        return geometry
    }
}

/** What the stadium is put together with: large and small solid parts, rods, nets and panes, and shapes that only cast a shadow. */
export function workshop() {
    const big = new Kit(),
        small = new Kit(),
        wire = new Kit(),
        veil = new Kit(),
        dark = new Kit()
    const rod = (p: Vector3, q: Vector3, r: number, sides = 4) => wire.tube(p, q, r, r, sides, true)
    return {
        big,
        small,
        wire,
        veil,
        dark,
        /** The color of all that follows, and the field it belongs to. */
        paint(name: Built, on: On = 0) {
            for (const kit of [big, small, wire, veil, dark]) {
                kit.tone = builtNo(name)
                kit.on = on
            }
        },
        rod,
        /** A post of a goal: it is thin, but its shadow makes it stand on the grass. */
        post(p: Vector3, q: Vector3, r: number) {
            rod(p, q, r, 8)
            dark.tube(p, q, 0.13, 0.13, 4)
        },
        /**
         * A net: rows of points. `cell` is the width of a mesh and `cord` that of its threads. Without a cord it is a pane, which
         * covers `see` of what is behind it.
         */
        sheet(rows: Vector3[][], cell: number, cord: number, see = 1) {
            // Lengths are measured along the sheet, so that its meshes keep their size.
            const across = rows.map(row => {
                let sum = 0
                return row.map((p, i) => (sum += i ? p.distanceTo(row[i - 1]!) : 0))
            })
            const down = [0]
            for (let r = 1; r < rows.length; r++) {
                const now = rows[r]!,
                    last = rows[r - 1]!
                down.push(down[r - 1]! + now[Math.floor(now.length / 2)]!.distanceTo(last[Math.floor(last.length / 2)]!))
            }
            const corner = (r: number, i: number) => (cord ? [across[r]![i]! / cell, down[r]! / cell, cord / cell, see] : [0, 0, 0, see])
            for (let r = 1; r < rows.length; r++)
                for (let i = 1; i < rows[r]!.length; i++)
                    veil.quad(rows[r - 1]![i - 1]!, rows[r - 1]![i]!, rows[r]![i]!, rows[r]![i - 1]!, [
                        corner(r - 1, i - 1),
                        corner(r - 1, i),
                        corner(r, i),
                        corner(r, i - 1),
                    ])
        },
    }
}
export type Shop = ReturnType<typeof workshop>
/** Rows of points, `down` by `across` pieces, from two numbers between 0 and 1. */
export const grid = (down: number, across: number, at: (v: number, u: number) => Vector3) =>
    Array.from({ length: down + 1 }, (_, i) => Array.from({ length: across + 1 }, (_, j) => at(i / down, j / across)))
