import { describe, expect, it } from 'vitest'
import { contourName, contourStep, contoursOf, padded } from './contours'
import { grid } from './basemap'
import { heightPx } from './heights'

const name = contourName(false)
/** One world of heights, so that tiles beside each other come from the same ground. */
const hill = (x: number, y: number) => 400 + 300 * Math.sin(x / 40) * Math.cos(y / 30) + x / 8
const tileOf = (tx: number, ty: number) =>
    Float32Array.from({ length: heightPx * heightPx }, (_, i) =>
        hill(tx * heightPx + (i % heightPx), ty * heightPx + Math.floor(i / heightPx)),
    )
const world = new Map<string, Float32Array>()
const tile = (tx: number, ty: number) => {
    const key = tx + ',' + ty
    if (!world.has(key)) world.set(key, tileOf(tx, ty))
    return world.get(key)!
}
const contoursAt = (tx: number, ty: number, step = 20) =>
    contoursOf(
        padded(tile(tx, ty), (dx, dy) => tile(tx + dx, ty + dy)),
        step,
        name,
    )
/** The points of one path, taking its first point and then steps. */
const points = (path: string) => {
    const [start = '', steps = ''] = path.replace('M', '').split('l')
    let [x, y] = start.split(' ').map(Number) as [number, number]
    const found = [[x, y] as const]
    const numbers = steps.trim() ? steps.trim().split(' ').map(Number) : []
    for (let i = 0; i < numbers.length; i += 2) found.push([(x += numbers[i]!), (y += numbers[i + 1]!)] as const)
    return found
}

describe('contourStep', () => {
    it('widens as the map is looked at from further away, in round feet or meters', () => {
        expect([14, 12.5, 11.5, 10.5, 9.5, 5].map(zoom => contourStep(zoom, false))).toEqual([10, 20, 50, 100, 200, 500])
        expect([14, 12.5, 11.5, 10.5, 9.5, 5].map(zoom => contourStep(zoom, true))).toEqual([40, 100, 200, 500, 1000, 2000])
    })
})

describe('contoursOf', () => {
    it('draws a line at each spacing, with every fifth one as an index line', () => {
        const flat = contoursAt(0, 0)
        expect(flat.lines).not.toBe('')
        expect(flat.index).not.toBe('')
        expect(flat.labels.length).toBeGreaterThan(0)
        for (const { text } of flat.labels) expect(Number(text.replace(',', '')) % 100).toBe(0)
    })
    it('meets exactly across the edge of a tile, with no gap or step', () => {
        // Every line that leaves one tile at its right edge starts the other at its left edge, at the same height of the page.
        const [left, right] = [contoursAt(0, 0), contoursAt(1, 0)]
        const edge = (path: string, x: number) =>
            path
                .split('M')
                .filter(Boolean)
                .flatMap(line => {
                    const p = points('M' + line)
                    return [p[0]!, p.at(-1)!]
                })
                .filter(([px]) => px === x)
                .map(([, py]) => py)
                .sort((a, b) => a - b)
        for (const key of ['lines', 'index'] as const) {
            const out = edge(left[key], grid - 4),
                inward = edge(right[key], -4)
            expect(out.length).toBeGreaterThan(3)
            expect(out).toEqual(inward)
        }
    })
    it('draws nothing for sea, flat ground or noise on level ground', () => {
        const sea = padded(new Float32Array(heightPx * heightPx), () => undefined)
        expect(contoursOf(sea, 10, name)).toEqual({ lines: '', index: '', labels: [] })
        const level = padded(new Float32Array(heightPx * heightPx).fill(180), () => undefined)
        expect(contoursOf(level, 10, name).lines).toBe('')
        // Stair steps of a meter on ground that is flat to within three.
        const steps = Float32Array.from(
            { length: heightPx * heightPx },
            (_, i) => 180 + (Math.floor(((i % heightPx) + Math.floor(i / heightPx)) / 70) % 3),
        )
        const noise = contoursOf(
            padded(steps, () => undefined),
            2,
            name,
        )
        expect(noise.lines + noise.index).toBe('')
    })
    it('leaves out a railway bank, and keeps the same hill however wide the spacing is', () => {
        /** Level ground with a ridge across it. */
        const ridge = (high: number) =>
            padded(
                Float32Array.from({ length: heightPx * heightPx }, (_, i) => 95 + high * Math.exp(-(((i % heightPx) - 256) ** 2) / 50)),
                () => undefined,
            )
        expect(contoursOf(ridge(10), 10, name)).toEqual({ lines: '', index: '', labels: [] })
        for (const step of [10, 20, 50]) {
            const { lines, index } = contoursOf(ridge(30), step, name)
            expect(lines + index).not.toBe('')
        }
    })
    it('names the lines in the unit asked for, and never upside down', () => {
        const { labels } = contoursOf(
            padded(tile(0, 0), () => undefined),
            40 * 0.3048,
            contourName(true),
        )
        expect(labels.length).toBeGreaterThan(0)
        for (const { angle, text, kind } of labels) {
            expect(angle).toBeGreaterThan(-90)
            expect(angle).toBeLessThanOrEqual(90)
            expect(kind).toBe('contour')
            expect(Number(text.replace(',', '')) % 200).toBe(0)
        }
    })
})
