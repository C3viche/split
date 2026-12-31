import { describe, expect, it } from 'vitest'
import { tileOf, type Line } from './mvt.fixture'
import { readWays, worldUnits } from './roadTile'

const tile = (lines: Line[]) => readWays(tileOf(lines), 13, 2101, 3043)

describe('reading a tile', () => {
    it('keeps streets and paths, and leaves out motorways, rail and what is not for walking', () => {
        const ways = tile([
            {
                kind: 'minor_road',
                detail: 'residential',
                points: [
                    [0, 100],
                    [4096, 100],
                ],
            },
            {
                kind: 'highway',
                detail: 'motorway',
                points: [
                    [0, 200],
                    [4096, 200],
                ],
            },
            {
                kind: 'rail',
                detail: 'rail',
                points: [
                    [0, 300],
                    [4096, 300],
                ],
            },
            {
                kind: 'path',
                detail: 'footway',
                points: [
                    [0, 400],
                    [4096, 400],
                ],
            },
            {
                kind: 'minor_road',
                detail: 'parking_aisle',
                points: [
                    [0, 500],
                    [4096, 500],
                ],
            },
            {
                kind: 'major_road',
                detail: 'primary',
                tunnel: true,
                points: [
                    [0, 600],
                    [4096, 600],
                ],
            },
            {
                kind: 'path',
                detail: 'footway',
                tunnel: true,
                points: [
                    [0, 700],
                    [4096, 700],
                ],
            },
        ])
        expect(ways.map(w => w.cost)).toEqual([1, 1, 2.3, 1])
        expect(ways[0]!.xs[0]).toBe(2101 * 4096)
        expect(ways[0]!.ys[0]).toBe(3043 * 4096 + 100)
    })

    it('marks the ends cut at the edge of the tile, and leaves out what lies outside', () => {
        const [inside] = tile([
            {
                kind: 'minor_road',
                detail: 'residential',
                points: [
                    [-100, 50],
                    [100, 50],
                    [100, 200],
                ],
            },
        ])
        expect(inside!.cut).toEqual([true, false])
        expect(inside!.xs[0]).toBe(2101 * 4096)
        expect(
            tile([
                {
                    kind: 'minor_road',
                    detail: 'residential',
                    points: [
                        [-100, 50],
                        [-10, 90],
                    ],
                },
            ]),
        ).toEqual([])
    })

    it('puts tiles of another zoom on the same grid', () => {
        const [one] = readWays(
            tileOf([
                {
                    kind: 'path',
                    detail: 'path',
                    points: [
                        [0, 0],
                        [10, 0],
                    ],
                },
            ]),
            12,
            1,
            1,
        )
        expect(one!.xs[0]).toBe(4096 * 2)
        expect(worldUnits).toBe(2 ** 25)
    })
})
