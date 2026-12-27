/** Builds all that stands around the lanes and on the field. Sizes are true, in metres. */
import type { Vector3 } from 'three'
import { grid, p3, workshop, type Shop } from './kit'
import { back, backY, backZ, club, fenceOut, main, mainY, mainZ, ring, ringM } from './stands'

const { cos, sin, PI, max, min, floor } = Math
const ends = [-1, 1] as const
const add = (p: Vector3, y: number) => p.clone().setY(p.y + y)

/** Twelve rows with an aisle every ten metres. */
function mainStand({ big, small, ...kit }: Shop) {
    const { x0, x1, front, deck, walk, rows, deep } = main
    const wide = x1 - x0,
        mid = (x0 + x1) / 2,
        first = front + walk,
        rear = mainZ(rows),
        top = mainY(rows - 1)
    const below = (row: number) => (row ? mainY(row - 1) : deck)
    // The folded plate, seen from below as well.
    kit.paint('concrete')
    big.slab(
        [
            [front, 0],
            [front, deck],
            [first, deck],
            [first, deck - 0.2],
            [front + 0.2, deck - 0.2],
            [front + 0.2, 0],
        ],
        x0,
        x1,
    )
    for (let i = 0; i < rows; i++) {
        const y = mainY(i),
            z = mainZ(i)
        kit.paint('concrete')
        big.box(wide, y - below(i) + 0.16, 0.14, mid, below(i) - 0.16, z + 0.07, 0, 'd')
        kit.paint('tread')
        big.box(wide, 0.16, deep, mid, y - 0.16, z + deep / 2 + 0.001, 0, 'f')
    }
    // Raking beams and their columns.
    kit.paint('concrete')
    for (let i = 0; i <= 7; i++) {
        const x = min(x1 - 0.2, max(x0 + 0.2, x0 + i * 10))
        big.slab(
            [
                [first, deck - 0.2],
                [rear, top - 0.16],
                [rear, top - 0.75],
                [first + 0.7, 0],
                [first, 0],
            ],
            x - 0.19,
            x + 0.19,
        )
        for (const z of [first + 5.2, rear - 0.3]) big.box(0.38, top - (rear - z) * 0.5 - 0.6, 0.42, x, 0, z, 0, 'd')
    }
    big.box(wide, 1.05, 0.14, mid, top - 0.16, rear + 0.07)
    big.box(wide, 0.5, 0.16, mid, top - 0.66, rear + 0.07)

    // Half steps in the aisles, and seats between them.
    const aisles = Array.from({ length: 8 }, (_, i) => x0 + i * 10),
        blocks = aisles.slice(0, -1)
    for (let i = 0; i < rows; i++) {
        const y = mainY(i),
            z = mainZ(i)
        kit.paint('white')
        for (const x of aisles) {
            const last = x === x0 || x === x1,
                middle = x === x0 ? x + 0.4 : x === x1 ? x - 0.4 : x
            small.box(last ? 0.75 : 1.2, (y - below(i)) / 2, 0.36, middle, below(i), z - 0.18, 0, 'db')
        }
        kit.paint('seat')
        for (const x of blocks) {
            const h = y + 0.4,
                s = z + 0.34
            // A pan that rises a little to the front, and a back that leans.
            small.slab(
                [
                    [s, h + 0.075],
                    [s + 0.36, h + 0.045],
                    [s + 0.43, h + 0.38],
                    [s + 0.47, h + 0.37],
                    [s + 0.4, h],
                    [s, h + 0.03],
                ],
                x + 0.85,
                x + 9.15,
            )
        }
        kit.paint('steel')
        for (const x of blocks) for (let n = 0; n < 5; n++) small.box(0.05, 0.42, 0.1, x + 1.2 + n * 1.9, y, z + 0.6, 0, 'ud')
    }

    // Rails along the front, down the aisles, at the ends and behind.
    const rail = (a: Vector3, b: Vector3, posts: number) => {
        kit.rod(add(a, 1.05), add(b, 1.05), 0.024, 5)
        kit.rod(add(a, 0.546), add(b, 0.546), 0.0144)
        for (let i = 0; i <= posts; i++) {
            const foot = a.clone().lerp(b, i / posts)
            kit.rod(foot, add(foot, 1.05), 0.0228)
        }
    }
    rail(p3(x0, deck, front + 0.1), p3(x1, deck, front + 0.1), 35)
    for (const x of [x0 + 0.04, x1 - 0.04]) {
        rail(p3(x, deck, front + 0.1), p3(x, deck, first), 1)
        rail(p3(x, mainY(0), first + 0.1), p3(x, top, rear), 9)
    }
    for (const x of aisles.slice(1, -1))
        for (const i of [0, 4, 8]) {
            const a = p3(x, mainY(i), mainZ(i) + 0.3),
                b = p3(x, mainY(i + 2), mainZ(i + 2) + 0.3)
            kit.rod(add(a, 0.95), add(b, 0.95), 0.024, 5)
            for (const foot of [a, b]) kit.rod(foot, add(foot, 0.95), 0.022)
        }
    // Stairs at both ends, up to the walk.
    for (const s of ends) {
        const x = s < 0 ? x0 : x1,
            n = 6
        kit.paint('concrete')
        for (let i = 0; i < n; i++)
            big.box(0.31, (deck * (n - i)) / n - 0.02, walk - 0.1, x + s * (0.155 + i * 0.31), 0, front + walk / 2, 0, 'd')
        kit.paint('steel')
        for (const z of [front + 0.1, first - 0.1]) {
            const a = p3(x, deck + 1, z),
                b = p3(x + s * n * 0.31, 1, z)
            kit.rod(a, b, 0.024, 5)
            kit.rod(b, p3(b.x, 0, z), 0.024)
            kit.rod(a, p3(a.x, deck, z), 0.024)
        }
    }
}
/** A pale pane over the middle of the main stand, on six ribs that reach forward from columns behind it. */
function mainRoof({ big, ...kit }: Shop) {
    const x0 = main.x0 + 10,
        x1 = main.x1 - 10,
        mid = (x0 + x1) / 2,
        wide = x1 - x0 + 1.6,
        base = mainZ(main.rows) + 0.75,
        tip = main.front + 0.4,
        end = base + 0.5,
        high = (z: number) => 9.1 + (base - z) * 0.115
    kit.paint('white')
    for (let x = x0; x <= x1 + 0.1; x += 10) {
        big.slab(
            [
                [tip, high(tip)],
                [end, high(end)],
                [end, high(base) - 0.62],
                [base - 0.4, high(base) - 0.62],
                [tip, high(tip) - 0.16],
            ],
            x - 0.09,
            x + 0.09,
        )
        big.box(0.3, high(base) - 0.5, 0.42, x, 0, base + 0.1, 0, 'd')
        // A strut from the column takes the load.
        big.tube(p3(x, high(base) - 3, base - 0.1), p3(x, high(base - 4.2) - 0.42, base - 4.2), 0.075)
    }
    big.box(wide, 0.26, 0.1, mid, high(tip) - 0.12, tip - 0.05)
    big.box(wide, 0.2, 0.1, mid, high(end) - 0.16, end)
    for (let i = 1; i < 8; i++) {
        const z = tip + ((end - tip) * i) / 8
        kit.rod(p3(x0 - 0.8, high(z) + 0.03, z), p3(x1 + 0.8, high(z) + 0.03, z), 0.045)
    }
    kit.paint('glass')
    const pane = grid(1, 1, (v, u) => {
        const z = tip + v * (end - tip)
        return p3(x0 - 0.8 + u * wide, high(z) + 0.09, z)
    })
    kit.sheet(pane, 1, 0, 0.26)
}

function backStand({ big, small, ...kit }: Shop) {
    const { x0, x1, front, rows } = back,
        wide = x1 - x0
    for (let i = 0; i < rows; i++) {
        const y = backY(i),
            z = backZ(i),
            low = i ? backY(i - 1) : 0
        kit.paint('plank')
        for (const d of [0.12, 0.4]) big.box(wide, 0.045, 0.25, 0, y, z + d - 0.4, 0, 'd')
        big.box(wide, 0.05, 0.3, 0, y + 0.42, z - 0.5)
        kit.paint('steel')
        small.box(wide, y - low - 0.12, 0.02, 0, (low || 0.02) + 0.09, z + 0.13, 0, 'ud')
    }
    const rear = backZ(rows - 1) - 0.75,
        top = backY(rows - 1)
    for (let b = 0; b <= 8; b++) {
        const x = x0 + 0.1 + (b * (wide - 0.2)) / 8
        kit.rod(p3(x, 0.25, front), p3(x, top - 0.08, rear), 0.045)
        for (let i = 1; i < rows; i += 2) kit.rod(p3(x, 0, backZ(i) - 0.5), p3(x, backY(i) + 0.42, backZ(i) - 0.5), 0.03)
        kit.rod(p3(x, 0, rear), p3(x, top + 1.1, rear), 0.035)
        if (b % 2 === 0 && b < 8) kit.rod(p3(x, 0.1, rear), p3(x + wide / 8, top, rear), 0.018)
    }
    for (const h of [0.4, 0.75, 1.1]) kit.rod(p3(x0 + 0.1, top + h, rear), p3(x1 - 0.1, top + h, rear), h > 1 ? 0.026 : 0.014)
    for (const x of [x0 + 0.05, x1 - 0.05]) {
        for (const h of [0.55, 1.1]) kit.rod(p3(x, backY(0) + h, front - 0.2), p3(x, top + h, rear), h > 1 ? 0.026 : 0.014)
        for (const i of [0, 2, 4]) kit.rod(p3(x, backY(i), backZ(i) - 0.2), p3(x, backY(i) + 1.12, backZ(i) - 0.2), 0.022)
    }
}

/** Posts, a rail to lean on, and panes below it. Along the finish straight they are boards. */
function fence({ small, ...kit }: Shop) {
    const n = Math.round(ringM(fenceOut) / 2.4)
    const foot = (i: number) => {
        const { x, z } = ring(i / n, fenceOut)
        return p3(x, 0, z)
    }
    for (let i = 0; i < n; i++) {
        const a = foot(i),
            b = foot(i + 1)
        kit.paint('steel')
        kit.rod(a, add(a, 1.05), 0.03)
        kit.rod(add(a, 1.06), add(b, 1.06), 0.03, 5)
        if (a.z > 40 && b.z > 40 && min(a.x, b.x) > -44 && max(a.x, b.x) < 46) {
            kit.paint(floor(i / 3) % 2 ? 'board' : 'concrete')
            const turn = Math.atan2(a.z - b.z, b.x - a.x)
            small.box(a.distanceTo(b) - 0.05, 0.88, 0.04, (a.x + b.x) / 2, 0.04, (a.z + b.z) / 2, turn, 'd')
        } else {
            kit.rod(add(a, 0.12), add(b, 0.12), 0.016)
            kit.paint('fence')
            const pane = [
                [add(a, 0.12), add(b, 0.12)],
                [add(a, 1.02), add(b, 1.02)],
            ]
            kit.sheet(pane, 0.055, 0.004)
        }
    }
}

function pavilion({ big, small, ...kit }: Shop) {
    const { x0, x1, front, back: rear, balcony, tip, floor: high, top } = club,
        wide = x1 - x0,
        mid = (x0 + x1) / 2,
        deep = rear - front,
        bays = 6,
        bay = wide / bays,
        middle = (front + rear) / 2
    // A low step all around, two storeys of glass between closed ends, and the floor between them.
    kit.paint('concrete')
    big.box(wide + 1.2, 0.16, rear - balcony + 0.8, mid, 0, (balcony + rear) / 2, 0, 'd')
    kit.paint('pane')
    big.box(wide - 0.2, top - 0.2, deep - 0.2, mid, 0.16, middle, 0, 'ud')
    kit.paint('white')
    for (const x of [x0 + 0.12, x1 - 0.12]) big.box(0.24, top - 0.16, deep, x, 0.16, middle, 0, 'd')
    big.box(wide, 1.1, 0.2, mid, 0.16, rear, 0, 'd')
    big.box(wide, 1.3, 0.2, mid, 2.7, rear)
    big.box(wide, 0.7, 0.2, mid, top - 0.7, rear)
    kit.paint('concrete')
    big.box(wide + 0.3, 0.26, rear - balcony, mid, high - 0.26, (balcony + rear) / 2)
    // Frames of the panes, and a rail across them at the height of a door.
    kit.paint('white')
    for (let i = 0; i <= bays * 2; i++) {
        const x = x0 + 0.12 + (i * (wide - 0.24)) / (bays * 2),
            strong = i % 2 ? 0.06 : 0.12
        for (const [y, h] of [
            [0.16, high - 0.42],
            [high, top - high],
        ] as const)
            small.box(strong, h, 0.12, x, y, front + 0.06, 0, 'ud')
    }
    for (const y of [2.45, high + 2.35]) small.box(wide - 0.3, 0.07, 0.1, mid, y, front + 0.05)
    // Slim columns carry the balcony and the roof.
    for (let i = 0; i <= bays; i++) big.box(0.16, top - 0.16, 0.16, x0 + 0.1 + i * (bay - 0.2 / bays), 0.16, balcony + 0.2, 0, 'ud')
    // The roof is thin, a little raised at its front edge, and larger than the house.
    kit.paint('concrete')
    const over = 1,
        slope = (z: number) => top + 0.02 + (rear + 0.6 - z) * 0.022
    big.slab(
        [
            [tip, slope(tip) + 0.24],
            [rear + 0.6, slope(rear + 0.6) + 0.24],
            [rear + 0.6, slope(rear + 0.6)],
            [front, slope(front)],
            [tip, slope(tip) + 0.1],
        ],
        x0 - over,
        x1 + over,
    )
    // The railing of the balcony.
    kit.paint('steel')
    const corners = [p3(x0, high, front), p3(x0, high, balcony + 0.06), p3(x1, high, balcony + 0.06)]
    for (let i = 1; i < corners.length; i++) {
        const a = corners[i - 1]!,
            b = corners[i]!,
            posts = Math.max(1, Math.round(a.distanceTo(b) / 1.22))
        kit.rod(add(a, 1.05), add(b, 1.05), 0.026, 5)
        for (const h of [0.25, 0.5, 0.75]) kit.rod(add(a, h), add(b, h), 0.009)
        for (let n = 0; n <= posts; n++) {
            const foot = a.clone().lerp(b, n / posts)
            kit.rod(foot, add(foot, 1.05), 0.018)
        }
    }
    // A stair at the end beside the stand, from behind up to the balcony.
    const steps = 18,
        run = 6,
        x = x1 + 0.75,
        low = front + run
    kit.paint('concrete')
    for (let i = 1; i < steps; i++) big.box(1.1, 0.06, 0.34, x, (high * i) / steps - 0.06, low - (run * i) / steps)
    big.box(1.25, 0.16, front - balcony, x, high - 0.16, (front + balcony) / 2)
    kit.paint('steel')
    for (const e of [x - 0.56, x + 0.56]) {
        kit.rod(p3(e, 0, low), p3(e, high - 0.1, front), 0.05)
        kit.rod(p3(e, 1, low), p3(e, high + 1.05, front), 0.024, 5)
        kit.rod(p3(e, 0, low), p3(e, 1, low), 0.024)
    }
    const side = x + 0.62
    kit.rod(p3(side, high + 1.05, front), p3(side, high + 1.05, balcony + 0.06), 0.026, 5)
    kit.rod(p3(side, high + 1.05, balcony + 0.06), p3(x1, high + 1.05, balcony + 0.06), 0.026, 5)
    for (const z of [front, balcony + 0.06]) kit.rod(p3(side, 0, z), p3(side, high + 1.05, z), 0.035)
}

/** The box for the finish cameras, level with the line. */
function finishBox({ big, small, ...kit }: Shop) {
    const x = 47.6,
        z = 54.4,
        w = 3.6,
        d = 2.8,
        f = 2.7
    kit.paint('steel')
    for (const i of ends) for (const j of ends) big.box(0.14, f, 0.14, x + i * (w / 2 - 0.15), 0, z + j * (d / 2 - 0.15), 0, 'ud')
    kit.paint('white')
    big.box(w, 0.18, d, x, f, z)
    big.box(w, 0.85, d, x, f + 0.18, z, 0, 'ud')
    big.box(w + 0.5, 0.16, d + 0.7, x, f + 2.42, z - 0.1)
    kit.paint('window')
    big.box(w - 0.1, 1.42, d - 0.1, x, f + 1.02, z, 0, 'ud')
    kit.paint('white')
    for (const i of [-1, -0.33, 0.33, 1]) small.box(0.07, 1.4, 0.07, x + i * (w / 2 - 0.05), f + 1.02, z - d / 2 + 0.04, 0, 'ud')
    for (const i of ends) small.box(0.07, 1.4, 0.07, x + i * (w / 2 - 0.05), f + 1.02, z + d / 2 - 0.04, 0, 'ud')
    // Stairs up to it.
    const stair = x + w / 2 + 0.5
    kit.paint('steel')
    for (const i of [-0.4, 0.4]) {
        kit.rod(p3(stair + i, 0, z + 3), p3(stair + i, f + 0.1, z - 0.4), 0.05)
        kit.rod(p3(stair + i, 1, z + 3), p3(stair + i, f + 1.1, z - 0.4), 0.024)
    }
    for (let i = 1; i < 12; i++) small.box(0.8, 0.04, 0.26, stair, (f * i) / 12, z + 3 - (3.4 * i) / 12)
    small.box(1, 0.1, 1.1, stair, f + 0.05, z - 0.85)
    // A camera on its arm looks along the line.
    kit.rod(p3(42.2, 0, 50.6), p3(42.2, 4.4, 50.6), 0.06, 6)
    kit.rod(p3(42.2, 4.3, 50.6), p3(42.2, 4.3, 49.7), 0.035)
    kit.paint('window')
    small.box(0.2, 0.22, 0.42, 42.2, 4.16, 49.6)
}

/** Four masts with three rows of lamps, which look down at the field. */
function masts({ big, ...kit }: Shop) {
    const high = 25
    for (const sx of ends)
        for (const sz of ends) {
            const x = sx * 56,
                z = sz * 56,
                turn = Math.atan2(-x * 0.62, -z),
                across = p3(cos(turn), 0, -sin(turn)),
                ahead = p3(sin(turn), 0, cos(turn))
            kit.paint('concrete')
            big.tube(p3(x, 0, z), p3(x, 0.5, z), 0.62, 0.62, 10)
            kit.paint('steel')
            big.tube(p3(x, 0.5, z), p3(x, high, z), 0.3, 0.14, 10)
            big.box(1.1, 0.06, 0.7, x - ahead.x * 0.1, high - 1.7, z - ahead.z * 0.1, turn)
            const down = p3(0, -0.62, 0).addScaledVector(ahead, 0.78).normalize(),
                rise = p3(0, 0.78, 0).addScaledVector(ahead, 0.62)
            for (let r = 0; r < 3; r++) {
                const row = p3(x, high - 0.9 + r * 0.95, z).addScaledVector(ahead, 0.3)
                kit.paint('steel')
                big.tube(row.clone().addScaledVector(across, -2.1), row.clone().addScaledVector(across, 2.1), 0.07, 0.07, 4)
                for (let i = -2; i <= 2; i++) {
                    const at = (a: number, b: number, c: number) =>
                        row
                            .clone()
                            .addScaledVector(across, i * 0.92 + a * 0.37)
                            .addScaledVector(ahead, 0.24)
                            .addScaledVector(rise, b * 0.3)
                            .addScaledVector(down, c)
                    kit.paint('steel')
                    big.quad(at(-1, -1, 0), at(-1, 1, 0), at(1, 1, 0), at(1, -1, 0))
                    big.quad(at(-1, 1, 0), at(-1, 1, 0.16), at(1, 1, 0.16), at(1, 1, 0))
                    big.quad(at(1, -1, 0), at(1, 1, 0), at(1, 1, 0.16), at(1, -1, 0.16))
                    big.quad(at(-1, 1, 0), at(-1, -1, 0), at(-1, -1, 0.16), at(-1, 1, 0.16))
                    big.quad(at(1, -1, 0), at(1, -1, 0.16), at(-1, -1, 0.16), at(-1, -1, 0))
                    kit.paint('lamp')
                    big.quad(at(-0.92, -0.9, 0.17), at(0.92, -0.9, 0.17), at(0.92, 0.9, 0.17), at(-0.92, 0.9, 0.17))
                }
            }
        }
}

/** 7.32 x 2.44 m inside, posts 12 cm, and nets with meshes of 12 cm that hang a little. */
function soccerGoals({ veil, ...kit }: Shop) {
    const h = 2.5,
        w = 3.72
    for (const s of ends) {
        const x = s * 50.06
        kit.paint('white', 1)
        for (const e of ends) {
            const z = e * w
            kit.post(p3(x, 0, z), p3(x, h, z), 0.06)
            kit.rod(p3(x, h, z), p3(x + s * 0.9, h - 0.08, z), 0.022)
            kit.rod(p3(x + s * 0.9, h - 0.08, z), p3(x + s * 2, 0.02, z), 0.022)
            kit.rod(p3(x, 0.03, z), p3(x + s * 2, 0.03, z), 0.024)
        }
        kit.post(p3(x, h, -w - 0.06), p3(x, h, w + 0.06), 0.06)
        kit.rod(p3(x + s * 2, 0.03, -w), p3(x + s * 2, 0.03, w), 0.024)
        kit.rod(p3(x + s * 0.9, h - 0.08, -w), p3(x + s * 0.9, h - 0.08, w), 0.016)
        kit.paint('net', 1)
        const over = grid(10, 12, (v, u) => {
            const sag = max(0, sin(u * PI)) ** 0.7 * sin(v * PI),
                t = v < 0.3 ? v / 0.3 : (v - 0.3) / 0.7,
                deep = v < 0.3 ? 0.9 * t : 0.9 + 1.1 * t,
                y = v < 0.3 ? h - 0.08 * t : (h - 0.08) * (1 - t) + 0.02
            return p3(x + s * (deep + sag * 0.06), y - sag * 0.13, (u * 2 - 1) * w)
        })
        kit.sheet(over, 0.12, 0.006)
        for (const e of ends) {
            const beside = grid(6, 5, (v, u) => {
                const y = h * (1 - v),
                    deep = y > h - 0.1 ? 0.9 : 0.9 + 1.1 * (1 - y / (h - 0.08))
                return p3(x + s * deep * u, max(0.02, y - u * 0.06), e * (w - 0.1 * sin(u * PI) * sin(v * PI)))
            })
            kit.sheet(beside, 0.12, 0.006)
        }
        // Flags at the corners.
        for (const e of ends) {
            const cx = s * 50,
                cz = e * 31,
                cloth = [0, 0, 0, 1]
            kit.paint('white', 1)
            kit.rod(p3(cx, 0, cz), p3(cx, 1.5, cz), 0.02, 6)
            kit.paint('cone', 1)
            veil.tri(p3(cx, 1.12, cz), p3(cx + 0.42, 1.35, cz + 0.12), p3(cx, 1.48, cz), [cloth, cloth, cloth])
        }
    }
}

/** Of a high school field: the bar at 10 ft, 23 ft 4 in wide, uprights 20 ft more, on one bent post. */
function footballGoals({ small, ...kit }: Shop) {
    const bar = 3.048 - 0.057,
        w = 3.556 + 0.05
    for (const s of ends) {
        const x = s * 54.864,
            foot = x + s * 1.98
        kit.paint('post', 2)
        const line = [p3(foot, 0, 0)]
        for (let i = 0; i <= 6; i++) {
            const t = ((i / 6) * PI) / 2
            line.push(p3(foot - s * 1.29 * (1 - cos(t)), 1.7 + 1.29 * sin(t), 0))
        }
        line.push(p3(x, bar, 0))
        for (let i = 1; i < line.length; i++) kit.post(line[i - 1]!, line[i]!, 0.084)
        kit.post(p3(x, bar, -w), p3(x, bar, w), 0.057)
        for (const e of ends) kit.post(p3(x, bar, e * w), p3(x, bar + 6.096, e * w), 0.05)
        kit.paint('mat', 2)
        small.tube(p3(foot, 0.02, 0), p3(foot, 1.85, 0), 0.27, 0.27, 10)
        kit.paint('cone', 2)
        for (const e of ends) for (const c of [45.72, 54.864]) small.box(0.1, 0.46, 0.1, s * (c + 0.05), 0, e * 24.44)
    }
}

/** Behind the goals and along the back: high jump, long jump and a throwing cage. */
function fieldEvents({ big, small, ...kit }: Shop) {
    // A mat of 6 x 4 m, posts 4 m apart, the bar at 1.80 m.
    const x = -63.4
    kit.paint('mat')
    big.box(4, 0.62, 6, x + 2, 0, 0, 0, 'd')
    kit.paint('mat2')
    big.box(4.06, 0.1, 6.06, x + 2, 0.62, 0, 0, 'd')
    kit.paint('fence')
    for (const e of ends) {
        kit.rod(p3(x - 0.22, 0, e * 2.02), p3(x - 0.22, 2.4, e * 2.02), 0.03, 6)
        small.box(0.5, 0.06, 0.4, x - 0.3, 0, e * 2.1)
    }
    kit.paint('cone')
    kit.rod(p3(x - 0.22, 1.8, -2), p3(x - 0.22, 1.8, 2), 0.015, 5)

    // A pit of 9 x 2.75 m at the end of the run-up that is drawn on the grass.
    kit.paint('sand')
    small.box(9, 0.03, 2.75, 24.5, 0, -33.9, 0, 'd')
    kit.paint('white')
    for (const e of ends) {
        small.box(9.2, 0.05, 0.08, 24.5, 0, -33.9 + e * 1.42, 0, 'd')
        small.box(0.08, 0.05, 2.9, 24.5 + e * 4.56, 0, -33.9, 0, 'd')
    }

    // A circle of 2.5 m in a cage 5 m high that opens toward the grass.
    const c = p3(64.5, 0, -12.5),
        turn = -PI / 2 - 0.12
    const put = (a: number, b: number, y = 0) => p3(c.x + cos(turn) * a + sin(turn) * b, y, c.z - sin(turn) * a + cos(turn) * b)
    const disc = (r: number, y: number) => {
        const rim = (i: number) => p3(c.x + sin((i / 28) * 2 * PI) * r, y, c.z + cos((i / 28) * 2 * PI) * r)
        for (let i = 0; i < 28; i++) small.tri(p3(c.x, y, c.z), rim(i), rim(i + 1))
    }
    kit.paint('white')
    disc(1.32, 0.02)
    kit.paint('concrete')
    disc(1.25, 0.03)
    const posts: [number, number][] = [
        [-3, 3.2],
        [-3.3, 0.6],
        [-2.7, -2],
        [-1.05, -3.3],
        [1.05, -3.3],
        [2.7, -2],
        [3.3, 0.6],
        [3, 3.2],
    ]
    kit.paint('steel')
    for (const [a, b] of posts) {
        const inward = 1 - 0.45 / Math.hypot(a, b)
        kit.rod(put(a, b), put(a, b, 5.1), 0.045, 6)
        kit.rod(put(a, b, 5.05), put(a * inward, b * inward, 5), 0.025)
    }
    kit.paint('fence')
    const net = grid(5, 28, (v, u) => {
        const i = min(6, floor(u * 7 + 1e-9)),
            f = u * 7 - i,
            [a, b] = posts[i]!,
            [d, e] = posts[i + 1]!,
            belly = sin(f * PI),
            px = a + (d - a) * f,
            pz = b + (e - b) * f,
            size = (1 - 0.45 / Math.hypot(px, pz)) * (1 - 0.06 * belly * (0.4 + v))
        return put(px * size, pz * size, 5 * (1 - v) - 0.12 * belly * (1 - v))
    })
    kit.sheet(net, 0.05, 0.004)
}

/** Put aside outside the back straight: hurdles, and benches there and in the bends. */
function putAside({ small, ...kit }: Shop) {
    for (let i = 0; i < 9; i++) {
        const x = -36.5 + i * 0.42,
            z = -48.35
        kit.paint('white')
        small.box(0.022, 0.07, 1.18, x, 0.93, z)
        kit.paint('steel')
        for (const e of [z - 0.5, z + 0.5]) {
            kit.rod(p3(x, 0.03, e), p3(x, 0.93, e), 0.017)
            kit.rod(p3(x, 0.03, e), p3(x - 0.68, 0.03, e), 0.017)
        }
        kit.rod(p3(x - 0.68, 0.03, z - 0.5), p3(x - 0.68, 0.03, z + 0.5), 0.015)
    }
    const bench = (x: number, z: number, turn: number) => {
        const c = cos(turn),
            s = sin(turn)
        kit.paint('wood')
        for (const d of [-0.13, 0, 0.13]) small.box(2.2, 0.04, 0.115, x + s * d, 0.43, z + c * d, turn)
        kit.paint('steel')
        for (const e of [-0.85, 0.85]) small.box(0.05, 0.43, 0.34, x + c * e, 0, z - s * e, turn, 'ud')
    }
    for (const x of [-27, -23.6, 21, 24.4]) bench(x, -48.5, 0)
    for (const t of [0.19, 0.205, 0.63, 0.645]) {
        const { x, z, a } = ring(t, 11.7)
        bench(x, z, a)
    }
}

const parts = [mainStand, mainRoof, backStand, pavilion, fence, finishBox, masts, soccerGoals, footballGoals, fieldEvents, putAside]
export function buildStadium(): Shop {
    const shop = workshop()
    for (const part of parts) part(shop)
    return shop
}
