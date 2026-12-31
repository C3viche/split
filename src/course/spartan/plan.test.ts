import { describe, expect, it } from 'vitest'
import { planOf, rebuilt } from './plan'
import { simulate, type Input } from './sim'

const input: Input = {
    lengthM: 10_000,
    slopeAt: () => 0,
    flatPace: 300,
    loopSeconds: 60,
    stops: [
        { id: 'spear', m: 2000 },
        { id: 'helix', m: 5000 },
        { id: 'hurdles', m: 9000 },
    ],
    answers: { spear: 'misses', helix: 'clears' },
}
const race = simulate(input),
    plan = planOf(race, input.lengthM)

describe('the race as pieces of time', () => {
    it('runs, does an obstacle, and runs a loop where one was missed, to the finish', () => {
        expect(plan.pieces.map(piece => piece.kind)).toEqual(['run', 'stop', 'loop', 'run', 'stop', 'run', 'stop', 'run'])
        const { pieces } = plan
        expect(pieces[0]!.t0).toBe(0)
        expect(pieces.at(-1)!.t1).toBeCloseTo(race.total)
        // Each starts where the one before ended.
        pieces.forEach((piece, i) => {
            if (i) expect(piece.t0).toBeCloseTo(pieces[i - 1]!.t1)
        })
        expect(pieces[2]!.t1 - pieces[2]!.t0).toBe(60)
    })
    it('says which piece a time is in, and the last one after the end', () => {
        expect(plan.at(0).kind).toBe('run')
        expect(plan.at(race.legs[0]!.at + 1).kind).toBe('stop')
        expect(plan.at(race.total + 100)).toBe(plan.pieces.at(-1))
    })
    it('moves forward along the course and never back, standing at an obstacle while it is done', () => {
        let before = -1
        for (let t = 0; t <= race.total; t += 7) {
            const m = plan.meters(t)
            expect(m).toBeGreaterThanOrEqual(before - 1e-6)
            before = m
        }
        const leg = race.legs[1]!
        expect(plan.meters(leg.at + 1)).toBe(5000)
        expect(plan.meters(0)).toBe(0)
        expect(plan.meters(race.total)).toBeCloseTo(10_000)
        // The runner reaches the room an obstacle takes before its time begins.
        expect(plan.meters(leg.at - 0.001)).toBeLessThan(5000)
    })
    it('is a straight run without obstacles', () => {
        const none = simulate({ ...input, stops: [] }),
            only = planOf(none, 10_000)
        expect(only.pieces).toHaveLength(1)
        expect(only.meters(1500)).toBeCloseTo(5000)
    })
})

describe('keeping the place in the race when an answer changes', () => {
    const mixed = (answers: Input['answers']) => {
        const next = simulate({ ...input, answers })
        return { next, again: planOf(next, input.lengthM) }
    }
    it('stays at the same obstacle, as far through it', () => {
        const stop = plan.pieces[4]!
        const time = (stop.t0 + stop.t1) / 2,
            { again } = mixed({ spear: 'clears', helix: 'misses' })
        const to = rebuilt(plan, time, again)
        expect(again.at(to).kind).toBe('stop')
        expect(again.at(to)).toMatchObject({ i: 1 })
        expect(rebuilt(plan, 0, again)).toBe(0)
    })
    it('goes to the end of an obstacle when the penalty loop it was on is gone', () => {
        const loop = plan.pieces[2]!,
            { again } = mixed({ spear: 'clears', helix: 'clears' })
        const to = rebuilt(plan, (loop.t0 + loop.t1) / 2, again)
        expect(to).toBeCloseTo(again.pieces[1]!.t1)
    })
})
