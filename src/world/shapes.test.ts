import { describe, expect, it } from 'vitest'
import { layers, type Layer } from '../analysis/basemap'
import { fillOf, linesOf, mostSide, readPath, type Mesh } from './shapes'

/** The area that all triangles cover together. */
function covered({ spot, index }: Mesh) {
    let sum = 0
    for (let i = 0; i < index.length; i += 3) {
        const [a, b, c] = [index[i]! * 2, index[i + 1]! * 2, index[i + 2]! * 2]
        const cross = (spot[b]! - spot[a]!) * (spot[c + 1]! - spot[a + 1]!) - (spot[c]! - spot[a]!) * (spot[b + 1]! - spot[a + 1]!)
        sum += Math.abs(cross) / 2
    }
    return sum
}
const only = (layer: Layer, path: string) =>
    Object.fromEntries(layers.map(name => [name, name === layer ? path : ''])) as Record<Layer, string>

describe('reading a path', () => {
    it('gives every line its own places', () => {
        expect(readPath('M4 5l3 -2 0 7M-4 4100l-10 0z')).toEqual([
            [4, 5, 7, 3, 7, 10],
            [-4, 4100, -14, 4100],
        ])
        expect(readPath('')).toEqual([])
    })
})

describe('areas', () => {
    const square = 'M0 0l100 0 0 100 -100 0z',
        hole = 'M25 25l0 50 50 0 0 -50z'

    it('become triangles', () => {
        expect(covered(fillOf(square)!)).toBe(10_000)
    })

    it('leave their holes empty', () => {
        expect(covered(fillOf(square + hole)!)).toBe(7500)
    })

    it('do not take the next area for a hole', () => {
        expect(covered(fillOf(square + hole + 'M200 0l100 0 0 100 -100 0z')!)).toBe(17_500)
    })

    it('are left out when there is nothing to fill', () => {
        expect(fillOf('')).toBeUndefined()
        expect(fillOf('M0 0l5 5z')).toBeUndefined()
    })
})

describe('lines', () => {
    /** Both sides of the line at each of its places, in halves of its width. */
    const sides = ({ side }: Mesh) =>
        Array.from({ length: side!.length / 4 }, (_, i) => Array.from(side!.slice(4 * i, 4 * i + 4), value => (value / 32767) * mostSide))

    it('reach half a width past their ends', () => {
        const [start, end] = sides(linesOf(only('major', 'M0 0l100 0'))!)
        expect(start!.map(Math.round)).toEqual([-1, 1, -1, -1])
        expect(end!.map(Math.round)).toEqual([1, 1, 1, -1])
    })

    it('keep their width through a corner', () => {
        const [, corner] = sides(linesOf(only('minor', 'M0 0l100 0 0 100'))!)
        expect(Math.hypot(corner![0]!, corner![1]!)).toBeCloseTo(Math.SQRT2, 3)
    })

    it('never spike where they turn back', () => {
        const mesh = linesOf(only('path', 'M0 0l100 0 -100 3 100 4'))!
        for (const [x, y] of sides(mesh)) expect(Math.hypot(x!, y!)).toBeLessThan(1.6)
    })

    it('know their kind, the most important on top', () => {
        const shapes = { ...only('major', 'M0 0l10 0'), stream: 'M5 5l10 0' }
        expect(Array.from(linesOf(shapes)!.spot.filter((_, i) => i % 8 === 2))).toEqual([0, 0, 3, 3])
        expect(linesOf(only('green', 'M0 0l9 0'))).toBeUndefined()
    })
})
