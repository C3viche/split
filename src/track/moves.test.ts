import { describe, expect, it } from 'vitest'
import { bendR } from './oval'
import { blend, doing, gripFor, hardness, leanFor, mostLean, strideAt, type Weights } from './moves'

const sum = ({ run, walk, idle }: Weights) => run + walk + idle
const degrees = (rad: number) => (rad * 180) / Math.PI

describe('what the runner does', () => {
    const rest = { pull: 0, moving: true, stand: true, walk: { on: true } }
    it('runs in a rep and in a jog, walks in a stopped rest, and stands at its end', () => {
        expect(doing({ ...rest, stand: false })).toBe('run')
        expect(doing(rest)).toBe('walk')
        expect(doing({ ...rest, walk: { on: false } })).toBe('idle')
        expect(doing({ ...rest, moving: false })).toBe('idle')
    })
    it('still runs in the few steps it takes to stop', () => {
        expect(doing({ ...rest, pull: 4 })).toBe('run')
    })
    it('goes from one movement to the next without losing any of the pose', () => {
        const weights: Weights = { run: 0, walk: 0, idle: 1 }
        for (const now of ['run', 'walk', 'idle'] as const) {
            for (let i = 0; i < 180; i++) {
                blend(weights, now, 1 / 60, false)
                expect(sum(weights)).toBeCloseTo(1)
            }
            expect(weights[now]).toBeGreaterThan(0.99)
        }
    })
    it('is there at once with reduced motion', () => {
        const weights: Weights = { run: 0, walk: 0, idle: 1 }
        blend(weights, 'walk', 1 / 60, true)
        expect(weights).toEqual({ run: 0, walk: 1, idle: 0 })
    })
    it('takes longer strides the faster it goes', () => {
        expect(hardness(1)).toBe(0)
        expect(hardness(9)).toBe(1)
        expect(strideAt(hardness(4))).toBeGreaterThan(strideAt(hardness(3)))
    })
    it('closes the hands to run and opens them on the head', () => {
        const grip = (now: keyof Weights) => gripFor({ run: 0, walk: 0, idle: 0, [now]: 1 })
        expect(grip('run')).toBeGreaterThan(grip('idle'))
        expect(grip('idle')).toBeGreaterThan(grip('walk'))
    })
})

describe('leaning into a bend', () => {
    it('grows with the speed and is nothing on a straight', () => {
        expect(leanFor(6, 1 / bendR)).toBeGreaterThan(leanFor(4, 1 / bendR))
        expect(leanFor(6, 0)).toBe(0)
    })
    it('never tips them over, however fast a jump in time moves them', () => {
        for (const speed of [7, 50, 4000, Infinity]) expect(leanFor(speed, 1 / bendR)).toBeCloseTo(mostLean)
        expect(leanFor(-300, 1 / bendR)).toBe(0)
        expect(degrees(mostLean)).toBeLessThan(9)
    })
})
