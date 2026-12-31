import { describe, expect, it } from 'vitest'
import { metersBetween } from './geo'
import { tileOf, type Line } from './mvt.fixture'
import { buildGraph, findWay, snap } from './roadGraph'
import { RoadNet } from './roadNet'
import type { Way } from './roadTile'

/** One unit of the 4096 grid of zoom 13 is a unit of the world. */
const at = (steps: number, base: number) => base * 4096 + steps
const run = (graph: ReturnType<typeof buildGraph>, a: [number, number], b: [number, number], reach = 200) =>
    findWay(graph, { x: a[0], y: a[1] }, { x: b[0], y: b[1] }, reach)
const way = (points: [number, number][], extra: Partial<Way> = {}): Way => ({
    xs: points.map(p => p[0]),
    ys: points.map(p => p[1]),
    cost: 1,
    level: false,
    under: false,
    cut: [false, false],
    ...extra,
})

describe('finding a way', () => {
    // Two streets that cross, and a T. The lines share no point where they meet, as in a simplified tile.
    const across = way([
            [0, 500],
            [1000, 500],
        ]),
        down = way([
            [500, 0],
            [500, 1000],
        ]),
        tee = way([
            [900, 500],
            [900, 900],
        ])

    it('joins lines that cross, and a line that ends on another', () => {
        const graph = buildGraph([across, down, tee])
        const found = run(graph, [0, 500], [900, 900])
        expect(found.status).toBe('ok')
        if (found.status === 'ok') {
            expect(found.line.at(-1)).toEqual({ x: 900, y: 900 })
            expect(found.meters).toBeCloseTo((900 + 400) * graph.meters, 0)
        }
    })

    it('turns where a street crosses, and not where one goes over', () => {
        const over = way(
            [
                [500, 0],
                [500, 1000],
            ],
            { level: true },
        )
        const found = run(buildGraph([across, over]), [0, 500], [500, 900])
        expect(found.status).toBe('none')
    })

    it('joins the cut ends of two tiles that do not quite meet', () => {
        const left = way(
            [
                [0, 500],
                [1000, 503],
            ],
            { cut: [false, true] },
        )
        const right = way(
            [
                [1004, 500],
                [2000, 500],
            ],
            { cut: [true, false] },
        )
        expect(run(buildGraph([left, right]), [0, 500], [2000, 500]).status).toBe('ok')
    })

    it('prefers a path to a busy road of about the same length', () => {
        const road = way(
                [
                    [0, 0],
                    [1000, 0],
                ],
                { cost: 1.6 },
            ),
            path = way([
                [0, 20],
                [500, 40],
                [1000, 20],
            ])
        const joins = [
            way([
                [0, 0],
                [0, 20],
            ]),
            way([
                [1000, 0],
                [1000, 20],
            ]),
        ]
        const found = run(buildGraph([road, path, ...joins]), [0, 0], [1000, 0])
        expect(found.status).toBe('ok')
        if (found.status === 'ok') expect(found.line.some(p => p.y === 40)).toBe(true)
    })

    it('puts a place on the way and counts from there, also on one edge', () => {
        const graph = buildGraph([across])
        const found = run(graph, [100, 520], [300, 470])
        expect(found.status).toBe('ok')
        if (found.status === 'ok') expect(found.meters).toBeCloseTo(200 * graph.meters, 0)
    })

    it('says where no way is near, and when two ways are apart', () => {
        const graph = buildGraph([
            across,
            way([
                [0, 5000],
                [1000, 5000],
            ]),
        ])
        expect(run(graph, [0, 500], [500, 2500], 100)).toEqual({ status: 'off', off: 1 })
        expect(run(graph, [500, 2500], [0, 500], 100)).toEqual({ status: 'off', off: 0 })
        expect(run(graph, [0, 500], [500, 5000]).status).toBe('none')
    })
})

describe('the network of a map', () => {
    const lines = (y: number): Line[] => [
        {
            kind: 'minor_road',
            detail: 'residential',
            points: [
                [0, y],
                [4096, y],
            ],
        },
    ]
    const latLng = (x: number, y: number) => {
        const n = 2 ** 25
        return { lat: (Math.atan(Math.sinh(Math.PI - (2 * Math.PI * y) / n)) * 180) / Math.PI, lng: (x / n - 0.5) * 360 }
    }

    it('joins what lies in tiles side by side, and reads each tile once', async () => {
        const asked: string[] = []
        const net = new RoadNet(async (z, x, y) => {
            asked.push(`${z}/${x}/${y}`)
            return tileOf(lines(2000))
        })
        const a = latLng(at(100, 2101), at(2000, 3043)),
            b = latLng(at(100, 2102), at(2000, 3043))
        const found = await net.route(a, b)
        expect(found.status).toBe('ok')
        if (found.status === 'ok') expect(Math.abs(found.meters - metersBetween(a, b)) / found.meters).toBeLessThan(0.02)
        const again = await net.route(a, b)
        expect(again.status).toBe('ok')
        expect(new Set(asked).size).toBe(asked.length)
    })

    it('says that there is no map, and asks again later', async () => {
        let ready = false
        const net = new RoadNet(async () => {
            if (!ready) throw Error('offline')
            return tileOf(lines(2000))
        })
        const a = latLng(at(100, 2101), at(2000, 3043)),
            b = latLng(at(900, 2101), at(2000, 3043))
        expect((await net.route(a, b)).status).toBe('nomap')
        ready = true
        expect((await net.route(a, b)).status).toBe('ok')
        expect((await new RoadNet(async () => null).route(a, b)).status).toBe('nomap')
    })

    it('does not try to search the whole world', async () => {
        const net = new RoadNet(async () => null)
        expect((await net.route({ lat: 41, lng: -87 }, { lat: 51, lng: 0 })).status).toBe('far')
    })
})

describe('streets that do not quite meet', () => {
    const street = (x: number) =>
        way([
            [x, 0],
            [x, 2000],
        ])
    it('joins a loose end that stops a few steps short of another street', () => {
        const across = way([
            [0, 1000],
            [-300, 1000],
        ])
        const stopsShort = way([
            [-300, 1000],
            [-300, 1010],
            [-100, 1010],
            [-100, 1040],
        ])
        // The first street runs along x = 0, the second ends 10 steps short of x = -100's street and has no way on.
        const side = street(-90)
        const graph = buildGraph([street(0), across, stopsShort, side])
        expect(run(graph, [0, 100], [-90, 1900]).status).toBe('ok')
    })

    it('does not join parts that run well apart', () => {
        const graph = buildGraph([street(0), street(60)])
        expect(run(graph, [0, 100], [60, 100]).status).toBe('none')
    })

    it('puts a place on a stray bit of path only when it is right on it', () => {
        const stray = way([
            [5000, 0],
            [5000, 30],
        ])
        const graph = buildGraph([street(0), stray])
        const [near, far] = [
            { x: 5002, y: 15 },
            { x: 5000 + 600, y: 15 },
        ]
        expect(snap(graph, near, 200)).toBeDefined()
        expect(snap(graph, far, 200)).toBeUndefined()
    })

    it('does not join a bridge to the street under it, but joins its ends', () => {
        const bridge = way(
            [
                [-500, 1000],
                [500, 1000],
            ],
            { level: true },
        )
        const graph = buildGraph([street(0), bridge, street(-500), street(500)])
        const onTop = run(graph, [-500, 500], [500, 500])
        expect(onTop.status).toBe('ok')
        if (onTop.status === 'ok') expect(onTop.line.some(q => q.x === 0 && q.y === 1000)).toBe(false)
    })

    it('puts a place on the street above a tunnel unless the tunnel is clearly nearer', () => {
        const tunnel = way(
            [
                [100, 500],
                [100, 700],
            ],
            { under: true, level: true },
        )
        const graph = buildGraph([street(0), street(100), tunnel])
        const above = snap(graph, { x: 100, y: 600 }, 200)
        expect(above && graph.eunder[above.edge]).toBe(0)
    })
})
