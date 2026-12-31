/** Obstacles that are crossed overhead, hand over hand, or sideways along a wall. */
import { D, lanesZ, overheadFrame, step, type Model } from './build'
import type { ObstacleId } from './obstacles'

export const overhead: Partial<Record<ObstacleId, Model>> = {
    // 3 Helix: an X in cross section. Two tall slabs lean against each other (70 / 110 degrees), pegs on all four faces, a bell at the end.
    helix: {
        build(b) {
            const L = 7.0,
                H = 3.4
            for (const s of [-1, 1]) {
                b.box('panel', [0, 1.66, 0], [L, H, 0.08], [s * 20 * D, 0, 0])
                const th = s * 20 * D,
                    ca = Math.cos(th),
                    sa = Math.sin(th)
                for (const face of [-1, 1]) {
                    for (const u of [-1.3, -0.65, 0.65, 1.3]) {
                        const y = 1.66 + u * ca - face * 0.07 * sa,
                            z = u * sa + face * 0.07 * ca
                        for (let i = 0; i < 5; i++)
                            b.box(i === 3 && u > 0 ? 'accent' : 'metal', [-2.8 + i * 1.4, y, z], [1.0, 0.05, 0.05], [th, 0, 0])
                    }
                }
            }
            b.box('frame', [0, 0.06, 0], [L + 0.4, 0.12, 0.9])
            for (const x of [-3.6, 3.6]) {
                b.bar('frame', [x, 0, -0.9], [x, 3.0, 0], 0.1)
                b.bar('frame', [x, 0, 0.9], [x, 3.0, 0], 0.1)
            }
            step(b, -4.1, -0.9, 1.2, 0.45, 0.8)
            b.pipe('metal', [4.15, 0, -0.3], [4.15, 2.5, -0.3], 0.04)
            b.bell(4.15, 2.5, -0.3)
        },
        path: () => [
            [-5, 1.0, -1.2, 'run'],
            [-4.1, 1.35, -0.95, 'climb'],
            [-3, 1.5, -0.55, 'climb'],
            [-1.5, 1.6, -0.6, 'climb'],
            [0, 1.6, -0.7, 'climb'],
            [1.5, 1.6, -0.6, 'climb'],
            [3, 1.5, -0.55, 'climb'],
            [3.9, 1.5, -0.5, 'hang'],
            [4.6, 0.95, -1.2, 'run'],
        ],
    },

    // 6 Beater: overhead frame with paddle-wheel "egg beaters" that spin on the way, with fixed bars between.
    beater: {
        build(b) {
            const L = 8.4,
                top = 2.6
            const zs = overheadFrame(b, L, 2, top)
            for (const z of zs)
                for (let i = 0; i < 6; i++) {
                    const x = -2.9 + i * 1.15
                    if (i % 2 === 0) {
                        // a four-armed wheel on a cross axle
                        b.pipe('metal', [x, top, z - 0.45], [x, top, z + 0.45], 0.03, 4)
                        for (let a = 0; a < 4; a++) {
                            const ang = (a * 90 + 20) * D,
                                ex = x + Math.cos(ang) * 0.34,
                                ey = top + Math.sin(ang) * 0.34
                            b.pipe('metal', [x, top, z], [ex, ey, z], 0.02, 3)
                            b.pipe('accent', [ex, ey, z - 0.3], [ex, ey, z + 0.3], 0.025, 4)
                        }
                    } else b.pipe('metal', [x, top - 0.1, z - 0.4], [x, top - 0.1, z + 0.4], 0.03, 5)
                }
        },
        path: () => [
            [-5, 1.0, 0.65, 'run'],
            [-3.7, 1.2, 0.65, 'climb'],
            [-2.9, 1.65, 0.65, 'hang'],
            [-1.8, 1.65, 0.65, 'hang'],
            [-0.7, 1.65, 0.65, 'hang'],
            [0.4, 1.65, 0.65, 'hang'],
            [1.5, 1.65, 0.65, 'hang'],
            [2.4, 1.65, 0.65, 'hang'],
            [3.5, 1.65, 0.65, 'hang'],
            [4.1, 1.0, 0.65, 'jump'],
            [5, 1.0, 0.65, 'run'],
        ],
    },

    // 28 Monkey bars: the plain ladder overhead, fixed rungs every half meter.
    monkeybars: {
        build(b) {
            const L = 8.4,
                top = 2.5
            const zs = overheadFrame(b, L, 2, top)
            for (const z of zs) {
                for (const dz of [-0.4, 0.4])
                    b.pipe('metal', [-L / 2 + 0.9, top + 0.05, z + dz], [L / 2 - 0.9, top + 0.05, z + dz], 0.025, 5)
                for (let i = 0; i < 14; i++) b.pipe('metal', [-3.1 + i * 0.5, top, z - 0.4], [-3.1 + i * 0.5, top, z + 0.4], 0.022, 5)
            }
        },
        path: () => [
            [-5, 1.0, 0.65, 'run'],
            [-3.7, 1.2, 0.65, 'climb'],
            [-3.1, 1.55, 0.65, 'hang'],
            [-2, 1.55, 0.65, 'hang'],
            [-0.9, 1.55, 0.65, 'hang'],
            [0.2, 1.55, 0.65, 'hang'],
            [1.3, 1.55, 0.65, 'hang'],
            [2.4, 1.55, 0.65, 'hang'],
            [3.4, 1.55, 0.65, 'hang'],
            [4.1, 1.0, 0.65, 'jump'],
            [5, 1.0, 0.65, 'run'],
        ],
    },

    // 7 Multi-rig: a high beam per lane with attachments (rings, balls, grips, ropes) on short straps. Three lanes.
    multirig: {
        build(b) {
            const L = 11,
                top = 3.4
            const zs = lanesZ(3, 1.3)
            for (const z of zs) {
                b.box('frame', [0, top + 0.1, z], [L - 1.2, 0.2, 0.2])
                for (const x of [-L / 2 + 0.6, L / 2 - 0.6]) {
                    b.pipe('metal', [x, 0, z - 0.6], [x, top + 0.1, z], 0.05)
                    b.pipe('metal', [x, 0, z + 0.6], [x, top + 0.1, z], 0.05)
                }
                step(b, -L / 2 + 0.1, z, 0.8, 0.55, 0.5)
                b.bell(L / 2 - 0.25, top - 0.75, z)
                for (let i = 0; i < 7; i++) {
                    const x = -3.7 + i * 1.25,
                        kind = (i + zs.indexOf(z)) % 5,
                        drop = 0.8 + (i % 2) * 0.12
                    b.pipe('rope', [x, top, z], [x, top - drop, z], 0.012, 4)
                    const y = top - drop
                    if (kind === 0) b.ring('metal', [x, y - 0.1, z], 0.1, 0.014, [0, Math.PI / 2, 0])
                    else if (kind === 1) b.sph('accent', [x, y - 0.08, z], 0.09, 7, 5)
                    else if (kind === 2) b.pipe('metal', [x, y - 0.05, z - 0.18], [x, y - 0.05, z + 0.18], 0.022, 5)
                    else if (kind === 3) {
                        b.pipe('rope', [x, y, z], [x, y - 0.4, z], 0.02, 4)
                        b.sph('rope', [x, y - 0.4, z], 0.04, 5, 4)
                    } else b.box('accent', [x, y - 0.06, z], [0.04, 0.14, 0.2])
                }
            }
            for (const x of [-L / 2 + 0.6, L / 2 - 0.6]) b.pipe('metal', [x, top + 0.1, zs[0]! - 0.6], [x, top + 0.1, zs[2]! + 0.6], 0.05)
        },
        path: () => [
            [-6.4, 1.0, -1.3, 'run'],
            [-5.2, 1.2, -1.3, 'climb'],
            [-4.4, 2.1, -1.3, 'hang'],
            [-3.0, 2.1, -1.3, 'hang'],
            [-1.6, 2.1, -1.3, 'hang'],
            [-0.2, 2.1, -1.3, 'hang'],
            [1.2, 2.1, -1.3, 'hang'],
            [2.6, 2.1, -1.3, 'hang'],
            [4.0, 2.1, -1.3, 'hang'],
            [4.8, 1.0, -1.3, 'jump'],
            [6.2, 1.0, -1.3, 'run'],
        ],
    },

    // 24 Twister: overhead, two lanes. Handles are fixed to a rotating pole at changing angles, with short truss pieces between sets.
    twister: {
        build(b) {
            const L = 8.6,
                top = 2.95
            const zs = lanesZ(2, 1.3)
            const edge = zs[1]! + 0.75
            for (const z of [zs[0]! - 0.65, 0, edge])
                for (const x of [-L / 2 + 0.6, 0, L / 2 - 0.6]) b.pipe('metal', [x, 0, z], [x, top + 0.35, z], 0.05)
            for (const z of [zs[0]! - 0.65, 0, edge]) b.pipe('metal', [-L / 2 + 0.6, top + 0.35, z], [L / 2 - 0.6, top + 0.35, z], 0.05)
            for (const x of [-L / 2 + 0.6, L / 2 - 0.6]) b.pipe('metal', [x, top + 0.35, zs[0]! - 0.65], [x, top + 0.35, edge], 0.05)
            for (const z of zs) {
                step(b, -L / 2 + 0.2, z, 1.0, 0.55, 0.6)
                b.bell(L / 2 - 0.15, top - 0.6, z)
                b.pipe('metal', [-3.2, top, z], [3.2, top, z], 0.045, 6)
                let n = 0
                for (let seg = 0; seg < 3; seg++) {
                    const x0 = -3.0 + seg * 2.2
                    for (let k = 0; k < 3; k++) {
                        const x = x0 + k * 0.5,
                            a = (n++ * 55 + 20) * D
                        const ex = top - 0.4 * Math.abs(Math.cos(a)) - 0.15,
                            ez = z + Math.sin(a) * 0.3
                        b.pipe('metal', [x, top, z], [x, ex, ez], 0.022, 5)
                        b.pipe('accent', [x - 0.12, ex, ez], [x + 0.12, ex, ez], 0.026, 5)
                    }
                    if (seg < 2) for (let t = 0; t < 2; t++) b.box('frame', [x0 + 1.5 + t * 0.35, top - 0.05, z], [0.3, 0.12, 0.12])
                }
            }
        },
        path: () => [
            [-5, 1.0, 0.65, 'run'],
            [-3.8, 1.2, 0.65, 'climb'],
            [-3.0, 1.95, 0.65, 'hang'],
            [-1.9, 1.95, 0.65, 'hang'],
            [-0.8, 1.95, 0.65, 'hang'],
            [0.3, 1.95, 0.65, 'hang'],
            [1.4, 1.95, 0.65, 'hang'],
            [2.5, 1.95, 0.65, 'hang'],
            [3.6, 1.95, 0.65, 'hang'],
            [4.2, 1.0, 0.65, 'jump'],
            [5, 1.0, 0.65, 'run'],
        ],
    },

    // 27 Olympus: two long walls leaning toward you at 70 degrees; slots, chains, rope and ball holds on the face. Traverse sideways.
    olympus: {
        build(b) {
            const L = 9.4,
                H = 3.0,
                ang = 20 * D
            for (const z of [-2.0, 2.0]) {
                // wall leans toward -z (the athlete side)
                b.box('panel', [0, 1.45, z], [L, H, 0.1], [-ang, 0, 0])
                const lean = Math.sin(ang) * 1.45
                // frame behind
                for (const x of [-4.4, -1.5, 1.5, 4.4]) {
                    b.bar('frame', [x, 0, z + 1.1], [x, 2.85, z - lean + 0.05], 0.1)
                    b.bar('frame', [x, 0.05, z - 0.65], [x, 0.1, z + 1.1], 0.09)
                }
                b.box('frame', [0, 2.9, z - lean + 0.1], [L + 0.2, 0.12, 0.2])
                const faceZ = (y: number) => z - (Math.sin(ang) * (y - 1.45)) / Math.cos(ang) - 0.09
                // holds: balls and slots, an irregular but fixed pattern
                for (let i = 0; i < 18; i++) {
                    const x = -4.2 + ((i * 0.5) % 8.6),
                        y = 0.9 + ((i * 7) % 5) * 0.34
                    if (i % 3 === 0) b.box('accent', [x, y, faceZ(y)], [0.3, 0.16, 0.05], [-ang, 0, 0])
                    else b.sph('metal', [x, y, faceZ(y) - 0.04], 0.065, 5, 4)
                }
                for (const x of [-3.2, -0.6, 2.1, 4.0]) {
                    b.pipe('metal', [x, 2.8, faceZ(2.8) - 0.04], [x, 1.7, faceZ(1.7) - 0.04], 0.02, 4)
                }
                b.pipe('rope', [-1.9, 2.8, faceZ(2.8) - 0.05], [-1.9, 1.2, faceZ(1.2) - 0.05], 0.03, 5)
                step(b, -L / 2 + 0.3, z - 0.9, 1.2, 0.5, 0.6)
                b.bell(L / 2 - 0.25, 2.2, faceZ(2.2) - 0.1)
            }
        },
        path: () => [
            [-5.6, 1.0, -2.9, 'run'],
            [-4.5, 1.1, -2.7, 'climb'],
            [-3.5, 1.65, -2.45, 'climb'],
            [-2.2, 1.7, -2.45, 'climb'],
            [-0.9, 1.7, -2.45, 'climb'],
            [0.4, 1.7, -2.45, 'climb'],
            [1.7, 1.7, -2.45, 'climb'],
            [3.0, 1.7, -2.45, 'climb'],
            [4.2, 1.7, -2.45, 'hang'],
            [5.2, 1.0, -2.9, 'run'],
        ],
    },

    // 17 Z wall: three plywood panels in a Z when seen from above; hand and foot blocks on both faces, upright supports at the joints.
    zwall: {
        build(b) {
            const h = 2.44,
                panels: [[number, number], [number, number]][] = [
                    [
                        [-4.3, -1.0],
                        [-1.4, -1.0],
                    ],
                    [
                        [-1.4, -1.0],
                        [1.4, 1.0],
                    ],
                    [
                        [1.4, 1.0],
                        [4.3, 1.0],
                    ],
                ]
            panels.forEach(([a, c]) => {
                const dx = c[0] - a[0],
                    dz = c[1] - a[1],
                    len = Math.hypot(dx, dz),
                    ang = -Math.atan2(dz, dx)
                const cx = (a[0] + c[0]) / 2,
                    cz = (a[1] + c[1]) / 2
                b.box('panel', [cx, h / 2, cz], [len, h, 0.08], [0, ang, 0])
                const ux = dx / len,
                    uz = dz / len,
                    nx = -uz,
                    nz = ux
                for (const face of [-1, 1])
                    for (let i = 0; i < 6; i++) {
                        const t = -len / 2 + 0.35 + (i * (len - 0.7)) / 5
                        for (const y of [0.65, 1.35, 1.95]) {
                            const odd = (i + (y > 1 ? 1 : 0)) % 2
                            if (y === 1.95 && i % 2) continue
                            b.box(
                                odd ? 'frame' : 'accent',
                                [cx + ux * t + nx * face * 0.1, y, cz + uz * t + nz * face * 0.1],
                                [0.24, 0.1, 0.1],
                                [0, ang, 0],
                            )
                        }
                    }
            })
            for (const [x, z] of [
                [-4.3, -1.0],
                [-1.4, -1.0],
                [1.4, 1.0],
                [4.3, 1.0],
            ] as [number, number][])
                b.box('frame', [x, h / 2, z], [0.14, h, 0.14])
            for (const [x, z] of [
                [-1.4, -1.0],
                [1.4, 1.0],
            ] as [number, number][]) {
                b.bar('frame', [x, 2.3, z], [x - 0.9, 0, z + (z < 0 ? -0.9 : 0.9)], 0.08)
            }
            b.box('frame', [-4.3, 0.2, -1.6], [0.6, 0.4, 0.8])
            b.bell(4.3, 2.44, 1.0)
            b.box('frame', [-4.3, 0.2, 1.6], [0.6, 0.4, 0.8])
        },
        path: () => [
            [-5.6, 1.0, -2.0, 'run'],
            [-4.4, 1.0, -1.8, 'climb'],
            [-3.4, 1.35, -1.55, 'climb'],
            [-2.2, 1.4, -1.55, 'climb'],
            [-0.8, 1.4, -0.85, 'climb'],
            [0.4, 1.4, 0.0, 'climb'],
            [1.4, 1.4, 0.45, 'climb'],
            [2.6, 1.4, 0.45, 'climb'],
            [3.8, 1.4, 0.45, 'climb'],
            [4.8, 1.0, 0.8, 'run'],
        ],
    },

    // 18 Rope climb: a gantry with four knotted ropes over a mud pit and a bell at the top of each.
    ropeclimb: {
        build(b) {
            b.box('ground', [0, 0.04, 0], [4.2, 0.08, 7])
            b.box('water', [0, 0.1, 0], [3.6, 0.02, 6.4])
            for (const z of [-3.2, 3.2]) {
                b.pipe('metal', [-1.4, 0, z], [0, 6.0, z], 0.08)
                b.pipe('metal', [1.4, 0, z], [0, 6.0, z], 0.08)
                b.box('frame', [0, 0.1, z], [3.0, 0.2, 0.15])
            }
            b.pipe('metal', [0, 6.0, -3.3], [0, 6.0, 3.3], 0.09)
            b.pipe('metal', [-0.9, 3.0, -3.2], [0.9, 3.0, -3.2], 0.05)
            b.pipe('metal', [-0.9, 3.0, 3.2], [0.9, 3.0, 3.2], 0.05)
            for (const z of lanesZ(4, 1.4)) {
                b.pipe('rope', [0, 5.9, z], [0, 0.45, z], 0.035, 5)
                for (let y = 1.0; y < 5.2; y += 0.8) b.sph('rope', [0, y, z], 0.07, 4, 3)
                b.bell(0.35, 5.35, z)
                b.pipe('metal', [0, 5.8, z], [0.35, 5.8, z], 0.015, 4)
            }
        },
        path: () => [
            [-2.6, 1.0, -2.1, 'run'],
            [-0.3, 1.0, -2.1, 'wade'],
            [0, 1.5, -2.1, 'climb'],
            [0, 2.4, -2.1, 'climb'],
            [0, 3.4, -2.1, 'climb'],
            [0, 4.4, -2.1, 'climb'],
            [0, 5.2, -2.1, 'climb'],
            [0, 3.0, -2.1, 'climb'],
            [0, 1.2, -2.1, 'climb'],
            [2.4, 1.0, -2.1, 'run'],
        ],
    },
}
