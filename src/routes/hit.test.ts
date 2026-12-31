import { describe, expect, it } from 'vitest'
import { lineAt, pathOf, pointAt } from './hit'

describe('hit tests', () => {
    it('find the nearest point within reach, the later one where two lie on each other', () => {
        const points = [
            { x: 10, y: 10 },
            { x: 100, y: 100 },
            { x: 100, y: 100 },
        ]
        expect(pointAt(points, { x: 14, y: 10 }, 22)).toBe(0)
        expect(pointAt(points, { x: 99, y: 101 }, 22)).toBe(2)
        expect(pointAt(points, { x: 50, y: 50 }, 22)).toBeUndefined()
    })
    it('find the stretch of the line that was touched', () => {
        const stretches = [
            [
                { x: 0, y: 0 },
                { x: 100, y: 0 },
            ],
            [
                { x: 100, y: 0 },
                { x: 100, y: 100 },
            ],
        ]
        expect(lineAt(stretches, { x: 60, y: 8 }, 20)).toEqual({ stretch: 0, at: { x: 60, y: 0 } })
        expect(lineAt(stretches, { x: 95, y: 50 }, 20)?.stretch).toBe(1)
        expect(lineAt(stretches, { x: 50, y: 50 }, 20)).toBeUndefined()
    })
    it('draw a path without points that add nothing', () => {
        expect(
            pathOf([
                { x: 0, y: 0 },
                { x: 0.2, y: 0.2 },
                { x: 10, y: 5 },
            ]),
        ).toBe('M0.0 0.0L10.0 5.0')
        expect(pathOf([])).toBe('')
    })
})
