import { describe, expect, it } from 'vitest'
import { obstacleFacts, type ObstacleId } from './obstacles'
import { obstacleFactor, paceFactors, racePace, raceFactor, roadPace } from './pace'
import { simulate } from './sim'

const ids = Object.keys(obstacleFacts) as ObstacleId[]
const stops = ids.map((id, i) => ({ id, m: 300 + i * 340 }))
/** Rolling ground with about 145 m of climb in 10 km, like the SoCal Super. */
const rolling = (m: number) => 0.0227 * Math.sin((2 * Math.PI * m) / 1000)

/** A finish, in minutes, for someone whose road 10K takes this many minutes. Every answer is a clear, as for the best case. */
function minutes(road10kMin: number) {
    const road = (road10kMin * 60) / 10
    const flat = racePace(road)
    const race = simulate({ lengthM: 10_022, slopeAt: rolling, stops, flatPace: flat, factor: obstacleFactor(flat) })
    return race.total / 60
}

describe('road pace to pace on the course', () => {
    it('multiplies the three parts', () => {
        expect(raceFactor).toBeCloseTo(paceFactors.surface * paceFactors.between * paceFactors.tired)
        expect(roadPace(racePace(300))).toBeCloseTo(300)
    })
    // Published: Super elite winners 1:02 to 1:10, age group tenth 1:21 and fiftieth 1:37, an average finisher two to three hours.
    it('puts an elite runner (31 minute 10K) near the winners of a Super', () => {
        const t = minutes(31)
        expect(t).toBeGreaterThan(60)
        expect(t).toBeLessThan(75)
    })
    it('puts a 3:20 marathon (44:30 10K) among the top age group finishers', () => {
        const t = minutes(44.5)
        expect(t).toBeGreaterThan(80)
        expect(t).toBeLessThan(100)
    })
    it('puts a 4:15 marathon (57 minute 10K) at about two hours', () => {
        const t = minutes(57)
        expect(t).toBeGreaterThan(105)
        expect(t).toBeLessThan(135)
    })
    it('keeps the obstacles quick for fast runners and slow for slow ones, within limits', () => {
        expect(obstacleFactor(racePace(150))).toBe(0.8)
        expect(obstacleFactor(racePace(270))).toBeCloseTo(1)
        expect(obstacleFactor(racePace(900))).toBe(1.4)
    })
})
