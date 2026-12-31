/** Walls, ladders, nets and hurdles that are climbed over. */
import { D, lanesZ, over, wall, type Model, type Step } from './build'
import type { ObstacleId } from './obstacles'

export const walls: Partial<Record<ObstacleId, Model>> = {
    // 1 Hurdles: four low timber rails on leaning legs, a few meters apart. Run and hop.
    hurdles: {
        build(b) {
            for (const x of [-4.5, -1.5, 1.5, 4.5]) {
                for (const z of [-1.9, 1.9]) {
                    b.bar('frame', [x - 0.5, 0, z], [x, 0.9, z], 0.09)
                    b.bar('frame', [x + 0.5, 0, z], [x, 0.9, z], 0.09)
                }
                b.box('frame', [x, 0.86, 0], [0.16, 0.14, 4.2])
                b.box('frame', [x, 0.5, 0], [0.12, 0.1, 4.0])
                for (const z of [-1.2, 0, 1.2]) b.box('accent', [x, 0.935, z], [0.12, 0.02, 0.5])
            }
        },
        path: () => [[-5.6, 1.0, 0, 'run'], ...[-4.5, -1.5, 1.5, 4.5].flatMap(x => over(x, 1.4)), [5.6, 1.0, 0, 'run']],
    },

    // 2 Over walls (4 ft = 1.22 m): plain plywood walls in a row, each climbed or vaulted.
    overwalls: {
        build(b) {
            for (const x of [-4, 0, 4]) wall(b, x, 0, 4.0, 1.22)
        },
        path: () => [
            [-5.2, 1.0, 0, 'run'],
            ...[-4, 0, 4]
                .flatMap((x): Step[] => [
                    [x - 0.9, 1.0, 0, 'run'],
                    [x - 0.35, 1.25, 0, 'climb'],
                    [x, 1.7, 0, 'climb'],
                    [x + 0.6, 1.1, 0, 'jump'],
                ])
                .slice(0, 12),
            [5.4, 1.0, 0, 'run'],
        ],
    },

    // 4 Bender: a pipe ladder that rises toward you, flat across the top, then down the far side. Rungs only.
    bender: {
        build(b) {
            const zs = [-1.35, 1.35]
            for (const z of zs) {
                b.pipe('metal', [-1.9, 0, z], [-0.7, 3.0, z], 0.045)
                b.pipe('metal', [-0.7, 3.0, z], [0.9, 3.0, z], 0.045)
                b.pipe('metal', [0.9, 3.0, z], [2.0, 0, z], 0.045)
                b.pipe('metal', [-1.9, 0, z], [-1.9, 0.1, z], 0.05)
            }
            // rungs: front slope from 1.7 m to the top, top, and the back
            const rung = (x: number, y: number) => b.pipe('metal', [x, y, -1.35], [x, y, 1.35], 0.025, 5)
            for (let i = 0; i < 8; i++) {
                const y = 1.7 + i * 0.185
                rung(-1.9 + (y / 3.0) * 1.2, y)
            }
            for (const x of [-0.35, 0.1, 0.55]) rung(x, 3.0)
            for (let i = 0; i < 7; i++) {
                const y = 2.8 - i * 0.4
                rung(0.9 + ((3.0 - y) / 3.0) * 1.1, y)
            }
            // feet
            for (const z of zs) {
                b.box('frame', [-1.9, 0.04, z], [0.9, 0.08, 0.1])
                b.box('frame', [2.0, 0.04, z], [0.9, 0.08, 0.1])
            }
            b.box('frame', [0.1, 3.08, 0], [1.9, 0.06, 0.08])
            b.pipe('metal', [-1.5, 0.9, -1.35], [-1.5, 0.9, 1.35], 0.02, 4)
        },
        path: () => [
            [-3.4, 1.0, 0, 'run'],
            [-2.2, 1.0, 0, 'run'],
            [-1.6, 1.8, 0, 'climb'],
            [-1.2, 2.5, 0, 'climb'],
            [-0.7, 3.3, 0, 'climb'],
            [0.1, 3.4, 0, 'climb'],
            [0.9, 3.3, 0, 'climb'],
            [1.4, 2.2, 0, 'climb'],
            [1.9, 1.2, 0, 'jump'],
            [3.2, 1.0, 0, 'run'],
        ],
    },

    // 5 Stairway to Sparta: a tall plain wall with foot cleats on the face and a step block at the foot.
    stairway: {
        build(b) {
            wall(b, 0, 0, 3.6, 2.44)
            for (const y of [0.55, 1.1, 1.65]) b.box('frame', [-0.14, y, 0], [0.18, 0.09, 3.4])
            b.box('accent', [-0.6, 0.2, 0], [0.7, 0.4, 3.4])
            b.box('frame', [-0.9, 0.1, 0], [0.7, 0.2, 3.4])
        },
        path: () => [
            [-3.2, 1.0, 0, 'run'],
            [-1.5, 1.0, 0, 'run'],
            [-0.9, 1.2, 0, 'climb'],
            [-0.5, 1.8, 0, 'climb'],
            [-0.2, 2.5, 0, 'climb'],
            [0.1, 3.0, 0, 'climb'],
            [0.7, 2.3, 0, 'climb'],
            [1.0, 1.0, 0, 'jump'],
            [2.5, 1.0, 0, 'run'],
        ],
    },

    // 19 Inverted wall: leans toward the runner (about 70 degrees), foot boards at the base, a platform at the top, steps down the back.
    invertedwall: {
        build(b) {
            const H = 2.5,
                lean = H / Math.tan(70 * D),
                len = H / Math.sin(70 * D)
            b.box('panel', [-lean / 2 + 0.0, H / 2, 0], [0.09, len, 3.6], [0, 0, 20 * D])
            for (const z of [-1.7, 0, 1.7]) {
                b.bar('frame', [-lean, H, z], [-lean + 0.05, H, z], 0.1)
                b.bar('frame', [0.1, 0, z], [-lean - 0.1, H, z], 0.1)
                b.bar('frame', [1.4, 0, z], [-lean, H + 0.1, z], 0.09)
            }
            for (const y of [0.15, 0.5]) b.box('frame', [0.06, y, 0], [0.12, 0.1, 3.4])
            b.box('frame', [-lean + 0.45, H + 0.04, 0], [1.1, 0.08, 3.6])
            for (let i = 0; i < 4; i++) b.box('frame', [-lean + 1.2 + i * 0.12, H - 0.5 - i * 0.5, 0], [0.5, 0.06, 3.4])
            b.box('accent', [0.5, 0.18, 0], [0.6, 0.36, 3.4])
        },
        path: () => [
            [-3.5, 1.0, 0, 'run'],
            [-1.8, 1.0, 0, 'run'],
            [-1.2, 1.2, 0, 'climb'],
            [-0.9, 1.9, 0, 'climb'],
            [-0.9, 2.7, 0, 'climb'],
            [-0.9, 3.2, 0, 'climb'],
            [-0.2, 3.1, 0, 'climb'],
            [0.6, 2.4, 0, 'climb'],
            [1.4, 1.2, 0, 'jump'],
            [2.8, 1.0, 0, 'run'],
        ],
    },

    // 25 7 ft wall: flat plywood, 2.1 m, braced behind, a step block in front.
    wall7: {
        build(b) {
            wall(b, 0, 0, 3.6, 2.13)
            b.box('frame', [-0.45, 0.2, 0], [0.5, 0.4, 3.4])
            for (const z of [-1.7, 1.7]) b.pipe('metal', [-0.1, 0, z], [-0.1, 2.5, z], 0.035)
            for (const z of [-1.7, 1.7]) b.box('accent', [-0.1, 2.55, z], [0.3, 0.2, 0.02])
        },
        path: () => [
            [-3.2, 1.0, 0, 'run'],
            [-1.4, 1.0, 0, 'run'],
            [-0.9, 1.0, 0, 'jump'],
            [-0.4, 1.7, 0, 'climb'],
            [0, 2.4, 0, 'climb'],
            [0.5, 1.9, 0, 'climb'],
            [1.0, 1.0, 0, 'jump'],
            [2.5, 1.0, 0, 'run'],
        ],
    },

    // 22 Vertical cargo (plus): a hanging net between two posts, a shelf on the face, a beam on top.
    verticalcargo: {
        build(b) {
            const H = 3.3,
                W = 4.2
            for (const z of [-W / 2 - 0.15, W / 2 + 0.15]) {
                b.pipe('metal', [0, 0, z], [0, H + 0.3, z], 0.07)
                b.bar('frame', [0.9, 0, z], [0, H, z], 0.09)
                b.box('frame', [0.5, 0.06, z], [1.7, 0.12, 0.18])
            }
            b.box('frame', [0, H + 0.1, 0], [0.25, 0.2, W + 0.5])
            b.box('frame', [0, 0.07, 0], [0.25, 0.14, W])
            b.box('frame', [0, 0.14, 0], [0.2, 0.08, W])
            b.net('rope', [0, 0.15, -W / 2], [0, 0, W], [0, H - 0.1, 0], 12, 9, 0.028)
            b.box('frame', [-0.35, 1.0, 0], [0.6, 0.07, 1.8])
            b.bar('frame', [-0.65, 0.6, -0.8], [-0.05, 0.98, -0.8], 0.06)
            b.bar('frame', [-0.65, 0.6, 0.8], [-0.05, 0.98, 0.8], 0.06)
        },
        path: () => [
            [-3.0, 1.0, 0, 'run'],
            [-1.4, 1.0, 0, 'run'],
            [-0.7, 1.4, 0, 'climb'],
            [-0.3, 2.1, 0, 'climb'],
            [-0.2, 2.9, 0, 'climb'],
            [0, 3.5, 0, 'climb'],
            [0.4, 2.9, 0, 'climb'],
            [0.5, 1.8, 0, 'climb'],
            [0.9, 1.0, 0, 'jump'],
            [2.5, 1.0, 0, 'run'],
        ],
    },

    // 31 A-frame cargo: two nets on a ridge beam, climbed up one side and down the other.
    aframe: {
        build(b) {
            const H = 5.6,
                run = 5.0,
                W = 4.0
            b.pipe('metal', [0, H, -W / 2 - 0.2], [0, H, W / 2 + 0.2], 0.1)
            b.box('frame', [0, H + 0.12, 0], [0.18, 0.1, W + 0.5])
            for (const z of [-W / 2 - 0.2, W / 2 + 0.2]) {
                b.pipe('metal', [-run, 0, z], [0, H, z], 0.08)
                b.pipe('metal', [run, 0, z], [0, H, z], 0.08)
                b.pipe('metal', [-run * 0.55, H * 0.45, z], [run * 0.55, H * 0.45, z], 0.05)
                b.box('frame', [-run - 0.1, 0.06, z], [0.5, 0.12, 0.25])
                b.box('frame', [run + 0.1, 0.06, z], [0.5, 0.12, 0.25])
            }
            for (const s of [-1, 1]) b.net('rope', [s * run, 0.1, -W / 2], [0, 0, W], [-s * run, H - 0.1, 0], 10, 14, 0.035)
            for (const z of [-W / 2 - 0.2, W / 2 + 0.2]) {
                b.pipe('metal', [-run, 0.2, z], [0.0, H - 0.1, z], 0.01, 4)
            }
            b.pipe('metal', [-run - 0.2, 0, -W / 2], [-run - 0.2, 0, W / 2], 0.04)
            b.pipe('metal', [run + 0.2, 0, -W / 2], [run + 0.2, 0, W / 2], 0.04)
        },
        path: () => [
            [-6.5, 1.0, 0, 'run'],
            [-5.1, 1.0, 0, 'run'],
            [-4.0, 1.5, 0, 'climb'],
            [-2.6, 2.7, 0, 'climb'],
            [-1.2, 4.0, 0, 'climb'],
            [0, 5.9, 0, 'climb'],
            [1.2, 4.0, 0, 'climb'],
            [2.6, 2.7, 0, 'climb'],
            [4.0, 1.5, 0, 'climb'],
            [5.2, 1.0, 0, 'jump'],
            [6.5, 1.0, 0, 'run'],
        ],
    },

    // 32 Slip wall: a slick ramp-wall at about 45 degrees with ropes, a ledge at the top, and a drop down the back.
    slipwall: {
        build(b) {
            const H = 3.2,
                W = 4.4,
                run = 3.0
            b.box('panel', [-run / 2 - 0.3, H / 2, 0], [Math.hypot(run, H), 0.1, W], [0, 0, Math.atan2(H, run)])
            for (const z of [-W / 2, W / 2]) {
                b.bar('frame', [-run - 0.3, 0, z], [-0.3, H, z], 0.13)
                b.pipe('metal', [-0.3, 0, z], [-0.3, H, z], 0.07)
                b.pipe('metal', [-run - 0.3, 0, z], [-0.3 - 0.0, 0.0, z], 0.05)
            }
            for (const z of [-W / 4, W / 4]) b.bar('frame', [-run - 0.3, 0, z], [-0.3, H - 0.1, z], 0.1)
            b.box('frame', [-0.15, H + 0.04, 0], [0.9, 0.1, W + 0.2])
            b.box('panel', [0.3, H / 2, 0], [0.08, H, W])
            for (const z of [-W / 4, W / 4]) b.bar('frame', [0.3, H - 0.1, z], [1.6, 0, z], 0.1)
            for (const i of [0, 1, 2, 3]) b.box('frame', [0.55 + i * 0.1, H - 0.7 - i * 0.7, 0], [0.3, 0.06, W - 0.4])
            for (const z of lanesZ(4, 1.0)) {
                b.pipe('rope', [-0.35, H, z], [-run - 0.1, 0.25, z], 0.03, 5)
                for (let i = 1; i < 5; i++) b.sph('rope', [-0.35 - ((run - 0.2) * i) / 5, H - (H * i) / 5, z], 0.06, 5, 4)
            }
            b.box('ground', [-run - 0.9, 0.02, 0], [2, 0.04, W + 0.6])
            b.box('water', [-run - 0.9, 0.05, 0], [1.8, 0.01, W + 0.3])
        },
        path: () => [
            [-5.2, 1.0, 0, 'run'],
            [-4.0, 1.0, 0, 'run'],
            [-3.2, 1.2, 0, 'climb'],
            [-2.4, 1.8, 0, 'climb'],
            [-1.6, 2.5, 0, 'climb'],
            [-0.8, 3.2, 0, 'climb'],
            [-0.1, 3.6, 0, 'climb'],
            [0.7, 2.6, 0, 'climb'],
            [1.4, 1.5, 0, 'jump'],
            [2.8, 1.0, 0, 'run'],
        ],
    },

    // 30 Hercules hoist: a tall tower with a pulley per lane, a sandbag on the far side, a low barrier to brace feet against.
    hoist: {
        build(b) {
            const H = 6.4
            for (const z of [-3.1, 3.1]) {
                b.pipe('metal', [0.7, 0, z], [0.7, H, z], 0.08)
                b.pipe('metal', [1.9, 0, z], [0.7, H, z], 0.07)
                b.box('frame', [1.2, 0.08, z], [1.8, 0.16, 0.2])
            }
            b.pipe('metal', [0.7, H, -3.2], [0.7, H, 3.2], 0.09)
            b.pipe('metal', [0.7, H - 1.2, -3.1], [0.7, H - 1.2, 3.1], 0.05)
            // barrier
            b.box('panel', [-0.6, 0.55, 0], [0.12, 1.1, 5.4])
            b.box('frame', [-0.6, 1.14, 0], [0.2, 0.08, 5.5])
            for (const z of [-2.5, 0, 2.5]) b.bar('frame', [-0.5, 1.0, z], [0.1, 0, z], 0.08)
            for (const z of lanesZ(3, 1.7)) {
                b.cyl('metal', [0.7, H - 0.3, z], 0.2, 0.06, 'z', 12)
                b.pipe('metal', [0.7, H, z], [0.7, H - 0.3, z], 0.025, 4)
                b.pipe('rope', [0.5, H - 0.3, z], [0.5, 1.25, z], 0.02, 4)
                b.sph('accent', [0.5, 5.9, z], 0.07, 5, 4)
                b.pipe('rope', [0.9, H - 0.3, z], [0.9, 0.5, z], 0.02, 4)
                b.box('rope', [0.9, 0.25, z], [0.4, 0.5, 0.4])
                b.box('accent', [0.9, 0.52, z], [0.3, 0.04, 0.3])
                b.sph('rope', [0.5, 1.2, z], 0.06, 5, 4)
                b.pipe('rope', [0.5, 1.25, z], [0.5, 0.5, z], 0.02, 4)
            }
        },
        path: () => [
            [-3.0, 1.0, 0, 'run'],
            [-1.6, 1.0, 0, 'run'],
            [-1.0, 0.95, 0, 'pull'],
            [-0.9, 0.9, 0, 'pull'],
            [-0.9, 0.85, 0, 'pull'],
            [-0.9, 0.95, 0, 'pull'],
            [-0.9, 0.85, 0, 'pull'],
            [-0.9, 0.95, 0, 'pull'],
            [-0.9, 0.9, 0, 'pull'],
            [-1.3, 1.0, 0, 'run'],
            [-2.6, 1.0, 0, 'run'],
        ],
    },
}
