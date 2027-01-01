import { PbfWriter } from 'pbf'
import { describe, expect, it } from 'vitest'
import {
    chooseNames,
    clipLine,
    clipRing,
    grid,
    layerOf,
    mostTiles,
    nameKindOf,
    nameStep,
    placeTile,
    readTile,
    straights,
    tilePath,
    tilesFor,
    type Area,
    type Name,
} from './basemap'
import { layRoute, mercator } from './routeView'
import { must } from '../testing'

const line = (lat: number, lng: number, height: number, width: number) => {
    // A longer jump is taken for a lost signal.
    const count = Math.ceil(Math.max(height, width) / 0.003)
    return layRoute([Array.from({ length: count + 1 }, (_, i) => ({ lat: lat + (height * i) / count, lng: lng + (width * i) / count }))])!
}
/** A card three times as wide as the route is tall. */
const card: Area = { left: -1500, right: 1500, top: -500, bottom: 500 }

describe('choosing tiles', () => {
    it('covers the whole view, at a size that suits it, with few tiles', () => {
        for (const height of [0.002, 0.01, 0.05, 0.3, 3]) {
            const track = line(41.9, -87.7, height, 0)
            const tiles = tilesFor(track, card, 0.3)
            expect(tiles.length).toBeLessThanOrEqual(mostTiles)
            const places = tiles.map(tile => ({ ...placeTile(track, tile) }))
            const side = must(places[0]).scale * grid
            expect(Math.min(...places.map(place => place.x))).toBeLessThanOrEqual(card.left)
            expect(Math.max(...places.map(place => place.x + side))).toBeGreaterThanOrEqual(card.right)
            expect(Math.min(...places.map(place => place.y))).toBeLessThanOrEqual(card.top)
            expect(Math.max(...places.map(place => place.y + side))).toBeGreaterThanOrEqual(card.bottom)
            if (must(tiles[0]).z < 13) expect(side * 0.3).toBeGreaterThan(300)
            expect(side * 0.3).toBeLessThan(must(tiles[0]).z < 13 ? 800 : Infinity)
        }
    })

    it('goes no closer than the file does, and takes larger tiles rather than too many', () => {
        const track = line(41.9, -87.7, 0.01, 0)
        expect(must(tilesFor(track, card, 10)[0]).z).toBe(13)
        expect(must(tilesFor(track, card, 10, 11)[0]).z).toBe(11)
        const wide = tilesFor(track, { left: -60000, right: 60000, top: -60000, bottom: 60000 }, 1)
        expect(wide.length).toBeLessThanOrEqual(mostTiles)
        expect(must(wide[0]).z).toBeLessThan(13)
    })

    it('puts the tile a place is in under that place', () => {
        const track = line(41.9, -87.7, 0.01, 0.01)
        const { x, y } = mercator(41.905, -87.695)
        const local = { x: (x - track.frame.x) * track.frame.scale, y: (y - track.frame.y) * track.frame.scale }
        const tile = { z: 13, x: Math.floor(x * 8192), y: Math.floor(y * 8192) }
        const corner = placeTile(track, tile)
        for (const axis of ['x', 'y'] as const) {
            const inside = (local[axis] - corner[axis]) / corner.scale
            expect(inside).toBeCloseTo(({ x, y }[axis] * 8192 - tile[axis]) * grid, 2)
        }
    })

    it('runs on over the date line, and asks for the tile on the other side', () => {
        const track = line(-16.8, 179.99, 0.01, 0.02)
        const tiles = tilesFor(track, card, 0.3)
        const across = 2 ** must(tiles[0]).z
        const columns = [...new Set(tiles.map(tile => tile.x))].sort((a, b) => a - b)
        expect(columns).toContain(across - 1)
        expect(columns).toContain(across)
        expect(columns.at(-1)! - must(columns[0])).toBe(columns.length - 1)
        expect(tilePath({ z: 13, x: 8192, y: 4 })).toBe('13/0/4')
        expect(tilePath({ z: 13, x: -1, y: 4 })).toBe('13/8191/4')
    })

    it('asks for nothing above or below the world', () => {
        const track = line(84.9, 0, 0.1, 1)
        for (const { z, y } of tilesFor(track, card, 0.3)) {
            expect(y).toBeGreaterThanOrEqual(0)
            expect(y).toBeLessThan(2 ** z)
        }
    })
})

describe('cutting to the tile', () => {
    const at = (...pairs: [number, number][]) => pairs.map(([x, y]) => ({ x, y }))

    it('keeps the pieces of a line that are inside, and joins none across the outside', () => {
        const pieces = clipLine(at([-100, 50], [50, 50], [50, -100], [100, -100], [100, 50]))
        expect(pieces).toEqual([at([-4, 50], [50, 50], [50, -4]), at([100, -4], [100, 50])])
        expect(clipLine(at([-100, 50], [-50, 90]))).toEqual([])
        expect(must(clipLine(at([-100, 50], [5000, 50]))[0]).map(spot => Math.round(spot.x))).toEqual([-4, grid + 4])
        expect(clipLine(at([5, 5], [9, 9]))).toEqual([at([5, 5], [9, 9])])
    })

    it('cuts an area at the edge, also one that covers the tile or misses it', () => {
        expect(clipRing(at([-200, -200], [9000, -200], [9000, 9000], [-200, 9000]))).toHaveLength(4)
        expect(clipRing(at([-200, 0], [-100, 0], [-100, 50]))).toEqual([])
        const cut = clipRing(at([-100, 10], [100, 10], [100, 60], [-100, 60]))
        expect(Math.min(...cut.map(spot => spot.x))).toBe(-4)
        expect(cut).toHaveLength(4)
    })
})

describe('what is drawn', () => {
    it('sorts roads into three weights, and leaves out what is not needed', () => {
        const road = (kind: string, detail?: string) => layerOf('roads', 2, { kind, kind_detail: detail })
        expect(['highway', 'major_road', 'minor_road', 'path', 'rail', 'ferry'].map(kind => road(kind))).toEqual([
            'major',
            'major',
            'minor',
            'path',
            undefined,
            undefined,
        ])
        expect(road('minor_road', 'service')).toBeUndefined()
        expect(road('path', 'footway')).toBe('path')
        expect(layerOf('water', 3, { kind: 'ocean' })).toBe('water')
        expect(layerOf('water', 2, { kind: 'river' })).toBe('stream')
        expect(layerOf('water', 3, { kind: 'swimming_pool' })).toBeUndefined()
        expect(layerOf('landuse', 3, { kind: 'park' })).toBe('green')
        for (const [source, kind] of [
            ['landuse', 'residential'],
            ['landuse', 'hospital'],
            ['buildings', 'building'],
            ['pois', 'park'],
            ['boundaries', 'country'],
        ] satisfies [string, string][])
            expect(layerOf(source, 3, { kind })).toBeUndefined()
    })

    it('names water, green space, places and main roads only', () => {
        expect(nameKindOf('water', 1, { kind: 'lake' })).toBe('water')
        expect(nameKindOf('pois', 1, { kind: 'park' })).toBe('green')
        expect(nameKindOf('places', 1, { kind: 'neighbourhood' })).toBe('place')
        expect(nameKindOf('roads', 2, { kind: 'major_road', kind_detail: 'primary' })).toBe('road')
        for (const [source, kind] of [
            ['pois', 'hospital'],
            ['pois', 'residential'],
            ['roads', 'minor_road'],
            ['places', 'country'],
        ] satisfies [string, string][])
            expect(nameKindOf(source, 1, { kind })).toBeUndefined()
    })

    it('finds the straight stretches long enough for a name, and never turns it upside down', () => {
        const [first, down, ...more] = straights([
            { x: 0, y: 0 },
            { x: 0, y: 50 },
            { x: -300, y: 60 },
            { x: -600, y: 60 },
            { x: -600, y: 960 },
        ])
        const level = must(first)
        expect(level).toMatchObject({ x: -300, y: 55 })
        expect(Math.abs(level.angle)).toBeLessThan(3)
        expect(level.room).toBeCloseTo(600, 0)
        expect(down).toEqual({ x: -600, y: 510, angle: 90, room: 900 })
        expect(more).toEqual([])
    })
})

type Shape = { type: 1 | 2 | 3; lines: [number, number][][]; tags: Record<string, string> }
/** Writes a vector tile, by the published format. */
function tile(content: Record<string, Shape[]>, extent = 4096) {
    const pbf = new PbfWriter()
    for (const [name, shapes] of Object.entries(content))
        pbf.writeMessage(
            3,
            (_, layer) => {
                const keys: string[] = [],
                    values: string[] = []
                const index = (list: string[], value: string) => (list.includes(value) ? list.indexOf(value) : list.push(value) - 1)
                layer.writeVarintField(15, 2)
                layer.writeStringField(1, name)
                for (const { type, lines, tags } of shapes)
                    layer.writeMessage(
                        2,
                        (_, feature) => {
                            feature.writePackedVarint(
                                2,
                                Object.entries(tags).flatMap(([key, value]) => [index(keys, key), index(values, value)]),
                            )
                            feature.writeVarintField(3, type)
                            const zigzag = (value: number) => (value < 0 ? -value * 2 - 1 : value * 2)
                            let [x, y] = [0, 0]
                            const step = ([nextX, nextY]: [number, number]) => {
                                const delta = [zigzag(nextX - x), zigzag(nextY - y)]
                                ;[x, y] = [nextX, nextY]
                                return delta
                            }
                            feature.writePackedVarint(
                                4,
                                lines.flatMap(line => [
                                    9,
                                    ...step(must(line[0])),
                                    ...(line.length > 1 ? [((line.length - 1) << 3) | 2, ...line.slice(1).flatMap(step)] : []),
                                    ...(type === 3 ? [15] : []),
                                ]),
                            )
                        },
                        undefined,
                    )
                for (const key of keys) layer.writeStringField(3, key)
                for (const value of values) layer.writeMessage(4, (_, item) => item.writeStringField(1, value), undefined)
                layer.writeVarintField(5, extent)
            },
            undefined,
        )
    return pbf.finish()
}

describe('reading a tile', () => {
    const square = (x: number, y: number, side: number): [number, number][] => [
        [x, y],
        [x + side, y],
        [x + side, y + side],
        [x, y + side],
    ]

    it('gives one path for each class, cut to the tile, and drops specks', () => {
        const { shapes, names } = readTile(
            tile({
                landuse: [
                    { type: 3, lines: [square(-64, 0, 200)], tags: { kind: 'park' } },
                    { type: 3, lines: [square(500, 500, 20)], tags: { kind: 'grass' } },
                    { type: 3, lines: [square(900, 900, 200)], tags: { kind: 'residential' } },
                ],
                roads: [
                    {
                        type: 2,
                        lines: [
                            [
                                [0, 10],
                                [100, 10],
                            ],
                            [
                                [0, 20],
                                [100, 20],
                            ],
                        ],
                        tags: { kind: 'minor_road' },
                    },
                    {
                        type: 2,
                        lines: [
                            [
                                [0, 30],
                                [900, 30],
                            ],
                        ],
                        tags: { kind: 'major_road', name: 'Long Road' },
                    },
                    {
                        type: 2,
                        lines: [
                            [
                                [0, 40],
                                [0, 40],
                            ],
                            [
                                [0, 50],
                                [90, 50],
                            ],
                            [
                                [0, 60],
                                [900, 60],
                            ],
                        ],
                        tags: { kind: 'path' },
                    },
                ],
                buildings: [{ type: 3, lines: [square(0, 0, 300)], tags: { kind: 'building' } }],
            }),
        )
        expect(shapes).toMatchObject({ water: '', stream: '', path: 'M0 60l900 0', minor: 'M0 10l100 0M0 20l100 0', major: 'M0 30l900 0' })
        expect(shapes.green).toBe('M-4 0l140 0 0 200 -140 0z')
        expect(names).toEqual([{ text: 'Long Road', kind: 'road', x: 450, y: 30, angle: 0, room: 900 }])
    })

    it('reads another grid at the same size', () => {
        expect(
            readTile(
                tile(
                    {
                        roads: [
                            {
                                type: 2,
                                lines: [
                                    [
                                        [0, 1],
                                        [10, 1],
                                    ],
                                ],
                                tags: { kind: 'minor_road' },
                            },
                        ],
                    },
                    2048,
                ),
            ).shapes.minor,
        ).toBe('M0 2l20 0')
    })

    it('writes a name in English where the map has one', () => {
        const place = (tags: object): Shape => ({ type: 1, lines: [[[5, 5]]], tags: { kind: 'neighbourhood', ...tags } })
        const places = [place({ name: '赤坂', 'name:en': 'Akasaka' }), place({ name: '麹町' })]
        expect(readTile(tile({ places })).names.map(name => name.text)).toEqual(['Akasaka', '麹町'])
    })

    it('leaves the name of a place in the margin to the tile it is in, and survives an empty tile', () => {
        const point = (x: number): Shape => ({ type: 1, lines: [[[x, 5]]], tags: { kind: 'park', name: 'Park' + x } })
        expect(readTile(tile({ pois: [point(-3), point(3), point(4096)] })).names.map(name => name.text)).toEqual(['Park3'])
        expect(readTile(new Uint8Array()).names).toEqual([])
    })
})

describe('placing names', () => {
    const track = line(41.9, -87.7, 0.01, 0)
    const name = (text: string, x: number, y: number, more: Partial<Name> = {}): Name => ({
        text,
        x,
        y,
        kind: 'place',
        angle: 0,
        room: Infinity,
        ...more,
    })
    const chosen = (names: Name[], scale = 1) => chooseNames(names, track, scale).map(({ text }) => text)

    it('keeps names off the route and off each other, the more important first', () => {
        // The route runs down the middle.
        expect(chosen([name('Across', 0, 0), name('Beside', 200, 0)])).toEqual(['Beside'])
        expect(chosen([name('Street', 200, 0, { kind: 'road', room: 500 }), name('Lake', 210, 5, { kind: 'water' })])).toEqual(['Lake'])
        // There is room for both from closer by.
        expect(chosen([name('First', 200, 0), name('Second', 200, 25)], 1)).toHaveLength(1)
        expect(chosen([name('First', 200, 0), name('Second', 200, 25)], 4)).toHaveLength(2)
    })

    it('names a road only where the name fits along it, and nothing twice', () => {
        const road = (room: number) => name('Kedzie Avenue', 200, 0, { kind: 'road', angle: 90, room })
        expect(chosen([road(40)])).toEqual([])
        expect(chosen([road(140)])).toEqual(['Kedzie Avenue'])
        expect(chosen([name('Humboldt Park', 200, 0, { kind: 'green' }), name('Humboldt Park', 200, 300)])).toHaveLength(1)
    })

    it('writes a height again and again along the lines, each a good way from the last, and never on the route', () => {
        const height = (x: number, y: number) => name('1,000', x, y, { kind: 'contour' })
        expect(chosen([height(200, 0), height(250, 0), height(200, 100), height(500, 0), height(-2, 0)])).toEqual(['1,000', '1,000'])
        // A name of a place keeps its place, whatever heights are near.
        expect(chosen([height(200, 0), name('Hill Park', 210, 0)])).toEqual(['Hill Park'])
    })

    it('names a long road again further along, so that it has a name from close by', () => {
        const road = name('Kedzie Avenue', 200, 0, { kind: 'road', angle: 90, room: 600 })
        const placed = chooseNames([road], track, 1)
        expect(placed.map(({ x, y }) => [Math.round(x), Math.round(y)])).toEqual([
            [200, -150],
            [200, 150],
        ])
        expect(new Set(placed.map(({ key }) => key)).size).toBe(2)
        expect(chooseNames([road], track, 0.2)).toHaveLength(1)
    })

    it('chooses for the start of each step of the zoom, so that names within it only move apart', () => {
        for (const zoom of [1, 1.3, 1.6, 2, 7.9, 40]) {
            expect(nameStep(zoom)).toBeLessThanOrEqual(zoom + 1e-9)
            expect(nameStep(zoom) * 1.42).toBeGreaterThan(zoom)
        }
        expect(nameStep(1.1)).toBe(nameStep(1.3))
    })
})

describe('a map for a route maker', () => {
    it('draws steps and names trails, side streets and peaks only when asked to', () => {
        const steps = { kind: 'path', kind_detail: 'steps' }
        expect(layerOf('roads', 2, steps)).toBeUndefined()
        expect(layerOf('roads', 2, steps, true)).toBe('steps')
        const trail = { kind: 'path', kind_detail: 'footway' }
        expect(nameKindOf('roads', 2, trail)).toBeUndefined()
        expect(nameKindOf('roads', 2, trail, true)).toBe('trail')
        const side = { kind: 'minor_road', kind_detail: 'residential' }
        expect(nameKindOf('roads', 2, side)).toBeUndefined()
        expect(nameKindOf('roads', 2, side, true)).toBe('road')
        expect(nameKindOf('roads', 2, { kind: 'minor_road', kind_detail: 'service' }, true)).toBeUndefined()
        const peak = { kind: 'peak' }
        expect(nameKindOf('pois', 1, peak)).toBeUndefined()
        expect(nameKindOf('pois', 1, peak, true)).toBe('peak')
    })
})
