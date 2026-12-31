import { describe, expect, it } from 'vitest'
import { obstacleFacts, obstacleIds } from './obstacles'
import { simulate, type Input } from './sim'

const flat: Input = { lengthM: 10_000, slopeAt: () => 0, flatPace: 300, stops: [] }

describe('the race as time', () => {
    it('is the pace times the distance on flat ground with nothing in the way', () => {
        const race = simulate(flat)
        expect(race.total).toBeCloseTo(3000)
        expect(race.runSeconds).toBeCloseTo(3000)
        expect(race.loops).toBe(0)
        expect(race.worst).toBe(race.total)
    })
    it('takes longer uphill than it gives back downhill', () => {
        const hill = (m: number) => (m < 1000 ? 0.06 : -0.06)
        expect(simulate({ ...flat, lengthM: 2000, slopeAt: hill }).total).toBeGreaterThan(600)
    })
    it('adds exactly one loop for an obstacle that is missed, and counts the time spent on it either way', () => {
        expect(obstacleFacts.spear.rule).toBe('one try')
        const stops = [{ id: 'spear' as const, m: 5000 }],
            loopSeconds = 70
        const hit = simulate({ ...flat, stops, answers: { spear: 'clears' }, loopSeconds })
        const miss = simulate({ ...flat, stops, answers: { spear: 'misses' }, loopSeconds })
        expect(miss.total - hit.total).toBeCloseTo(70)
        expect(miss.loops).toBe(1)
        expect(miss.obstacleSeconds).toBe(hit.obstacleSeconds)
        expect(miss.legs[0]?.outcome).toBe('misses')
    })
    it('never gives a loop for an obstacle that everyone has to finish', () => {
        const race = simulate({ ...flat, stops: [{ id: 'bucket', m: 100 }], answers: { bucket: 'misses' }, loopSeconds: 70 })
        expect(race.loops).toBe(0)
        expect(race.legs[0]?.outcome).toBe('clears')
    })
    it('does not pretend: no answer is not sure, adds nothing, and its loop is only in the worst case', () => {
        const stops = [
            { id: 'spear' as const, m: 1000 },
            { id: 'monkeybars' as const, m: 2000 },
            { id: 'olympus' as const, m: 3000 },
        ]
        const race = simulate({ ...flat, stops, answers: { spear: 'misses' }, loopSeconds: 60 })
        expect(race.legs.map(leg => leg.outcome)).toEqual(['misses', 'unknown', 'unknown'])
        expect(race.unsure).toBe(2)
        expect(race.loops).toBe(1)
        expect(race.worst - race.total).toBeCloseTo(120)
        const none = simulate({ ...flat, stops, loopSeconds: 60 })
        expect(none.loops).toBe(0)
        expect(none.unsure).toBe(3)
    })
    it('puts the obstacles in running order, later ones later by what came before', () => {
        const stops = [
            { id: 'helix' as const, m: 4000 },
            { id: 'spear' as const, m: 1000 },
        ]
        const race = simulate({ ...flat, stops, answers: { spear: 'misses', helix: 'clears' }, loopSeconds: 60 })
        expect(race.legs.map(leg => leg.id)).toEqual(['spear', 'helix'])
        const [first, second] = race.legs
        expect(second!.at - first!.at).toBeCloseTo(900 + first!.seconds + 60)
    })
    it('is the same every time, and scales the obstacles with the factor', () => {
        const input = { ...flat, slopeAt: (m: number) => 0.03 * Math.sin(m / 500), stops: [{ id: 'helix' as const, m: 4000 }] }
        const { runAt, ...first } = simulate(input),
            { runAt: again, ...second } = simulate(input)
        expect(first).toEqual(second)
        expect(runAt(5000)).toBe(again(5000))
        expect(simulate({ ...input, factor: 2 }).obstacleSeconds).toBe(2 * simulate(input).obstacleSeconds)
    })
    it('has the facts of every obstacle', () => {
        expect(obstacleIds).toHaveLength(28)
        for (const id of obstacleIds) {
            const { name, does, fails, train, seconds } = obstacleFacts[id]
            expect([name, does, fails, train].every(text => text.length > 4)).toBe(true)
            expect(seconds).toBeGreaterThan(0)
        }
    })
})
