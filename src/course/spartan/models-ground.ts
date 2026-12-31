/** Obstacles on the ground: crawls, carries, mud, water and the spear. */
import { PlaneGeometry } from 'three'
import { lanesZ, type Model } from './build'
import type { ObstacleId } from './obstacles'

export const ground: Partial<Record<ObstacleId, Model>> = {
    // 12 Barbed wire crawl: low wires on stakes over bare ground, athlete crawls under.
    barbedwire: {
        build(b) {
            b.box('ground', [0, 0.03, 0], [16, 0.06, 4.6])
            for (let i = 0; i <= 6; i++)
                for (const z of [-2.2, 2.2]) b.pipe('frame', [-7.5 + i * 2.5, 0, z], [-7.5 + i * 2.5, 0.75, z], 0.04)
            for (let i = 0; i <= 6; i++) b.bar('frame', [-7.5 + i * 2.5, 0.72, -2.2], [-7.5 + i * 2.5, 0.72, 2.2], 0.04)
            for (const z of lanesZ(7, 0.65)) {
                b.bar('metal', [-7.5, 0.5, z], [7.5, 0.5, z], 0.014)
                for (let i = 0; i < 15; i++) b.sph('metal', [-7.2 + i * 1.0, 0.5, z], 0.035, 3, 2)
            }
        },
        path: () => [
            [-8.5, 1.0, 0, 'run'],
            [-7.6, 0.4, 0, 'crawl'],
            [-5, 0.22, 0, 'crawl'],
            [-2.5, 0.22, 0, 'crawl'],
            [0, 0.22, 0, 'crawl'],
            [2.5, 0.22, 0, 'crawl'],
            [5, 0.22, 0, 'crawl'],
            [7.6, 0.4, 0, 'crawl'],
            [8.6, 1.0, 0, 'run'],
        ],
    },

    // 13 Bucket carry: a heap of gravel, rows of lidded buckets, a marked loop with flags.
    bucket: {
        build(b) {
            b.dome('ground', [-6, 0, 0], 1.6, 0.5)
            for (let i = 0; i < 8; i++) {
                const x = -4.6 + (i % 4) * 0.5,
                    z = -1.2 + Math.floor(i / 4) * 0.5 + 0.3
                b.cyl('metal', [x, 0.2, z], 0.16, 0.4, 'y', 8)
                b.cyl('accent', [x, 0.42, z], 0.17, 0.05, 'y', 8)
            }
            // marked loop: tape on the ground, flags at the turns
            for (const z of [-2.4, 2.4]) b.box('accent', [0, 0.01, z], [12, 0.02, 0.06])
            for (const x of [-6, 6]) b.box('accent', [x, 0.01, 0], [0.06, 0.02, 4.8])
            for (const [x, z] of [
                [-6, -2.4],
                [6, -2.4],
                [6, 2.4],
                [-6, 2.4],
                [0, -2.4],
                [0, 2.4],
            ] as [number, number][])
                b.flag(x, z, 1.3)
            // a rest bucket on the course
            b.cyl('metal', [2.2, 0.2, -2.4], 0.16, 0.4)
            b.cyl('accent', [2.2, 0.42, -2.4], 0.17, 0.05)
        },
        path: () => [
            [-5, 0.95, 0, 'run'],
            [-4.5, 0.85, 0.2, 'carry'],
            [-2.5, 0.95, 2.2, 'carry'],
            [0, 0.95, 2.4, 'carry'],
            [3, 0.95, 2.3, 'carry'],
            [5.8, 0.95, 1.0, 'carry'],
            [5.8, 0.95, -1.5, 'carry'],
            [3, 0.95, -2.3, 'carry'],
            [0, 0.95, -2.4, 'carry'],
            [-3, 0.95, -2.2, 'carry'],
            [-5, 0.95, -0.6, 'carry'],
            [-4.7, 0.95, 0, 'run'],
        ],
    },

    // 14 Rolling mud: banked mud ridges with water in the troughs.
    rollingmud: {
        build(b) {
            const W = 14,
                Dp = 5,
                nx = 56,
                nz = 10
            const g = new PlaneGeometry(W, Dp, nx, nz)
            g.rotateX(-Math.PI / 2)
            const pos = g.attributes.position!
            for (let i = 0; i < pos.count; i++) {
                const x = pos.getX(i),
                    z = pos.getZ(i)
                const edge = Math.min(1, (W / 2 - Math.abs(x)) / 1.2),
                    side = Math.min(1, (Dp / 2 - Math.abs(z)) / 0.4)
                const ridge = Math.pow(Math.abs(Math.sin(((x + 5.2) / 2.0) * Math.PI * 0.5)), 1.3)
                pos.setY(i, 0.12 + (1.0 * ridge * Math.max(0, edge) + 0.0) * Math.max(0.0, side) - (x < -5.2 || x > 5.2 ? 0 : 0))
            }
            g.computeVertexNormals()
            b.raw('ground', g)
            b.box('water', [0, 0.38, 0], [10.4, 0.02, 4.4])
            b.box('ground', [0, 0.04, 0], [W, 0.08, Dp + 0.2])
        },
        path: () => [
            [-7.6, 1.0, 0, 'run'],
            [-6, 0.9, 0, 'wade'],
            [-4.7, 1.35, 0, 'climb'],
            [-3.8, 0.7, 0, 'wade'],
            [-2.6, 1.35, 0, 'climb'],
            [-1.2, 0.7, 0, 'wade'],
            [0.2, 1.35, 0, 'climb'],
            [1.6, 0.7, 0, 'wade'],
            [3.2, 1.35, 0, 'climb'],
            [4.6, 0.8, 0, 'wade'],
            [6, 0.95, 0, 'run'],
            [7.6, 1.0, 0, 'run'],
        ],
    },

    // 15 Dunk wall: a pool with a timber wall in the middle whose foot is under water; go under.
    dunkwall: {
        build(b) {
            b.box('ground', [0, 0.35, -2.6], [9, 0.7, 0.8])
            b.box('ground', [0, 0.35, 2.6], [9, 0.7, 0.8])
            b.box('ground', [-4.7, 0.2, 0], [1.4, 0.4, 4.4])
            b.box('ground', [4.7, 0.2, 0], [1.4, 0.4, 4.4])
            b.box('water', [0, 0.52, 0], [8, 0.02, 4.4])
            b.box('panel', [0, 1.05, 0], [0.12, 1.9, 4.4])
            b.box('frame', [0, 2.04, 0], [0.22, 0.1, 4.5])
            for (const z of [-2.2, -0.7, 0.7, 2.2]) b.box('frame', [0, 1.0, z], [0.2, 2.0, 0.12])
            for (const z of [-2.35, 2.35]) b.bar('frame', [0.2, 1.8, z], [1.6, 0.2, z], 0.1)
            b.box('frame', [-2.2, 0.55, -2.2], [1.4, 0.05, 0.3])
        },
        path: () => [
            [-5.8, 1.0, 0, 'run'],
            [-4.7, 0.95, 0, 'run'],
            [-3.0, 0.75, 0, 'wade'],
            [-1.5, 0.6, 0, 'wade'],
            [-0.4, 0.15, 0, 'crawl'],
            [0.4, 0.1, 0, 'crawl'],
            [1.5, 0.6, 0, 'wade'],
            [3.0, 0.75, 0, 'wade'],
            [4.7, 0.95, 0, 'run'],
            [5.8, 1.0, 0, 'run'],
        ],
    },

    // 16 Cargo net ground crawl: a rope net pegged a half meter off the ground.
    netcrawl: {
        build(b) {
            b.box('ground', [0, 0.03, 0], [14, 0.06, 4.6])
            b.net('rope', [-6.5, 0.6, -2.0], [13, 0, 0], [0, 0, 4.0], 26, 8, 0.03)
            for (let i = 0; i <= 4; i++)
                for (const z of [-2.1, 2.1]) b.pipe('frame', [-6.5 + i * 3.25, 0, z], [-6.5 + i * 3.25, 0.65, z], 0.045)
            for (const x of [-6.5, 6.5]) b.bar('frame', [x, 0.62, -2.1], [x, 0.62, 2.1], 0.06)
            for (const z of [-2.1, 2.1]) b.bar('frame', [-6.5, 0.64, z], [6.5, 0.64, z], 0.05)
        },
        path: () => [
            [-7.8, 1.0, 0, 'run'],
            [-6.9, 0.4, 0, 'crawl'],
            [-4.5, 0.28, 0, 'crawl'],
            [-2, 0.28, 0, 'crawl'],
            [0.5, 0.28, 0, 'crawl'],
            [3, 0.28, 0, 'crawl'],
            [5.5, 0.28, 0, 'crawl'],
            [6.9, 0.4, 0, 'crawl'],
            [7.9, 1.0, 0, 'run'],
        ],
    },

    // 20 Spear throw: a throw line, three hay-bale targets on timber stands, spears stuck in some.
    spear: {
        build(b) {
            b.box('accent', [-4.2, 0.012, 0], [0.12, 0.024, 6.2])
            for (const z of lanesZ(3, 2.0)) {
                b.box('panel', [2.6, 0.9, z], [0.5, 1.3, 1.3])
                b.cyl('accent', [2.34, 0.95, z], 0.4, 0.03, 'x', 12)
                b.cyl('rope', [2.34, 0.95, z], 0.18, 0.035, 'x', 12)
                b.bar('frame', [2.9, 0, z - 0.55], [2.7, 0.3, z - 0.3], 0.08)
                b.bar('frame', [2.9, 0, z + 0.55], [2.7, 0.3, z + 0.3], 0.08)
                b.box('frame', [2.6, 0.12, z], [0.8, 0.24, 1.4])
            }
            // spears: two stuck in targets, others in a rack by the line
            b.pipe('frame', [-0.1, 1.1, -2.1], [2.4, 0.95, -2.0], 0.018, 5)
            b.pipe('metal', [2.3, 0.96, -2.0], [2.5, 0.95, -2.0], 0.03, 4)
            b.pipe('frame', [-0.1, 0.75, 2.1], [2.4, 0.8, 2.05], 0.018, 5)
            b.pipe('metal', [2.3, 0.8, 2.05], [2.5, 0.8, 2.05], 0.03, 4)
            for (const z of lanesZ(3, 2.0)) {
                b.pipe('frame', [-4.9, 0.8, z + 0.5], [-4.4, 0.05, z + 0.7], 0.018, 5)
                b.pipe('frame', [-4.9, 0.8, z + 0.4], [-4.4, 0.05, z + 0.6], 0.018, 5)
            }
            b.flag(-4.2, -3.2, 1.2)
            b.flag(-4.2, 3.2, 1.2)
        },
        path: () => [
            [-5.8, 1.0, 0, 'run'],
            [-4.8, 1.0, 0, 'run'],
            [-4.4, 1.0, 0, 'throw'],
            [-4.2, 1.1, 0, 'throw'],
            [-4.1, 1.0, 0, 'throw'],
            [-3.0, 1.0, 0, 'run'],
            [-1.5, 1.0, 0, 'run'],
            [0.5, 1.0, 0, 'run'],
            [3.6, 1.0, 0, 'run'],
            [5.0, 1.0, 0, 'run'],
        ],
    },

    // 21 Sandbag carry: a heap of sandbags and a flagged loop.
    sandbag: {
        build(b) {
            for (const [x, z, y, r] of [
                [-5.5, -0.5, 0, 0],
                [-5.5, 0.2, 0, 0.2],
                [-4.8, -0.5, 0, 0.1],
                [-4.8, 0.2, 0, -0.1],
                [-5.2, -0.1, 0.24, 0.3],
                [-5.2, 0.5, 0.24, 0],
                [-5.2, -0.9, 0.24, 0.1],
                [-5.9, 0.9, 0, 0.5],
                [-4.4, 1.0, 0, 0.4],
            ] as [number, number, number, number][]) {
                b.box('rope', [x, 0.12 + y, z], [0.7, 0.24, 0.35], [0, r, 0])
                b.box('frame', [x, 0.24 + y, z], [0.5, 0.02, 0.2], [0, r, 0])
            }
            for (const z of [-2.5, 2.5]) b.box('accent', [0, 0.01, z], [12, 0.02, 0.06])
            for (const x of [-6, 6]) b.box('accent', [x, 0.01, 0], [0.06, 0.02, 5])
            for (const [x, z] of [
                [-6, -2.5],
                [6, -2.5],
                [6, 2.5],
                [-6, 2.5],
            ] as [number, number][])
                b.flag(x, z, 1.6)
            b.flag(0, -2.5, 1.2)
            b.flag(0, 2.5, 1.2)
        },
        path: () => [
            [-5, 0.95, 0.3, 'run'],
            [-4.5, 0.95, 1.0, 'carry'],
            [-2.5, 0.95, 2.4, 'carry'],
            [0, 0.95, 2.5, 'carry'],
            [3, 0.95, 2.4, 'carry'],
            [5.8, 0.95, 1.0, 'carry'],
            [5.8, 0.95, -1.5, 'carry'],
            [3, 0.95, -2.4, 'carry'],
            [0, 0.95, -2.5, 'carry'],
            [-3, 0.95, -2.3, 'carry'],
            [-5, 0.95, -0.5, 'carry'],
            [-4.6, 0.95, 0, 'run'],
        ],
    },

    // 23 Chain carry: coiled heavy chains in a heap, a flagged loop.
    chain: {
        build(b) {
            for (const [x, z, y] of [
                [-5.4, -0.5, 0.1],
                [-5.0, 0.5, 0.1],
                [-5.3, 0.0, 0.3],
                [-4.6, -0.6, 0.1],
                [-5.8, 0.6, 0.1],
            ] as [number, number, number][]) {
                b.ring('metal', [x, y, z], 0.34, 0.07, [Math.PI / 2, 0, 0.3 * x])
                b.ring('metal', [x, y + 0.14, z], 0.26, 0.07, [Math.PI / 2, 0, 0.5 * z])
            }
            b.ring('metal', [-4.9, 0.17, 0.1], 0.5, 0.08, [Math.PI / 2, 0, 0.2])
            b.pipe('metal', [-4.3, 0.1, 0.4], [-3.0, 0.07, 1.3], 0.07, 4)
            for (const z of [-2.3, 2.3]) b.box('accent', [0, 0.01, z], [12, 0.02, 0.06])
            for (const x of [-6, 6]) b.box('accent', [x, 0.01, 0], [0.06, 0.02, 4.6])
            for (const [x, z] of [
                [-6, -2.3],
                [6, -2.3],
                [6, 2.3],
                [-6, 2.3],
            ] as [number, number][])
                b.flag(x, z, 1.5)
        },
        path: () => [
            [-5, 0.95, 0.2, 'run'],
            [-4.4, 0.9, 0.8, 'carry'],
            [-2.5, 0.95, 2.2, 'carry'],
            [0, 0.95, 2.3, 'carry'],
            [3, 0.95, 2.2, 'carry'],
            [5.8, 0.95, 1.0, 'carry'],
            [5.8, 0.95, -1.4, 'carry'],
            [3, 0.95, -2.2, 'carry'],
            [0, 0.95, -2.3, 'carry'],
            [-3, 0.95, -2.1, 'carry'],
            [-5, 0.95, -0.5, 'carry'],
            [-4.7, 0.95, 0, 'run'],
        ],
    },

    // 28(map: 28) Plate drag: three lanes, a plate stack on a rope, a post and handle at the far end.
    platedrag: {
        build(b) {
            for (const z of lanesZ(3, 1.8)) {
                for (let i = 0; i < 3; i++) b.cyl('metal', [-5.2, 0.04 + i * 0.07, z], 0.23, 0.065, 'y', 12)
                b.box('frame', [-5.2, 0.015, z], [0.6, 0.03, 0.5])
                b.pipe('rope', [-5.2, 0.2, z], [4.6, 0.04, z], 0.012, 4)
                b.pipe('metal', [4.8, 0, z], [4.8, 1.0, z], 0.04)
                b.pipe('metal', [4.8, 1.0, z - 0.2], [4.8, 1.0, z + 0.2], 0.035)
                b.pipe('accent', [-3.4, 0.015, z - 0.7], [-3.4, 0.015, z + 0.7], 0.03, 4)
                b.cyl('metal', [-4.7, 0.8, z + 0.2], 0.005, 0.01)
            }
            b.box('ground', [0.0, 0.01, 0], [11.8, 0.02, 5.8])
            for (const z of [-2.8, 2.8]) for (const x of [-5.7, 5.7]) b.flag(x, z, 1.2)
        },
        path: () => [
            [-5.8, 1.0, -0.2, 'run'],
            [-5.0, 1.0, 0, 'pull'],
            [-3.5, 1.0, 0, 'pull'],
            [-1.5, 1.0, 0, 'pull'],
            [0.5, 1.0, 0, 'pull'],
            [2.5, 1.0, 0, 'pull'],
            [4.3, 1.0, 0, 'pull'],
            [3.0, 1.0, 0.3, 'pull'],
            [0, 1.0, 0.3, 'pull'],
            [-3, 1.0, 0.3, 'pull'],
            [-5.2, 1.0, 0.3, 'run'],
        ],
    },

    // 29 Atlas carry: concrete stones in a row, lift, carry to the flags, back.
    atlas: {
        build(b) {
            for (const z of lanesZ(4, 1.2)) {
                b.sph('metal', [-4.5, 0.24, z], 0.24, 10, 7)
                b.box('accent', [-4.1, 0.01, z], [0.04, 0.02, 0.9])
            }
            b.box('accent', [-4.1, 0.01, 0], [0.04, 0.02, 4.8])
            for (const z of [-2.4, -0.8, 0.8, 2.4]) {
                b.flag(4.5, z, 1.7)
            }
            b.box('accent', [4.5, 0.01, 0], [0.05, 0.02, 5.4])
        },
        path: () => [
            [-5.2, 0.95, 0, 'run'],
            [-4.7, 0.7, 0, 'carry'],
            [-4.2, 0.95, 0, 'carry'],
            [-2.5, 0.95, 0, 'carry'],
            [-0.5, 0.95, 0, 'carry'],
            [1.5, 0.95, 0, 'carry'],
            [3.5, 0.95, 0, 'carry'],
            [4.7, 0.95, 0, 'carry'],
            [3, 0.95, 0, 'carry'],
            [0, 0.95, 0, 'carry'],
            [-3, 0.95, 0, 'carry'],
            [-4.4, 0.7, 0, 'carry'],
        ],
    },
}
