import { describe, expect, it } from 'vitest'
import type { Sport } from '../data'
import { shift } from '../metrics'
import type { Row } from './estimates'
import { buildLab } from './lab'
import type { WorkoutAnalysis } from './workout'
import { must } from '../testing'

const today = '2026-12-24'
const row = (ago: number, sport: Sport, more: Partial<Row> = {}): Row => ({
    day: shift(today, -ago),
    sport,
    durationSec: 3600,
    distanceM: 10000,
    elevationGainM: 50,
    avgHr: 150,
    ...more,
})
const recorded = (more: Partial<WorkoutAnalysis>): WorkoutAnalysis => ({
    version: 2,
    best: {},
    bestHr: {},
    bestPower: {},
    hr: [],
    missing: [],
    ...more,
})
const lab = (rows: Row[]) => buildLab({ athleteId: 'mia', today, rows, health: [], goal: null, blocks: [], maxHr: 190 })

describe('fitness by sport', () => {
    it('adds up to the fitness on Progress every week', () => {
        const sports: Sport[] = ['road_run', 'cycling', 'swimming', 'strength', 'trail_run', 'hiking']
        const { weeks, progress } = lab(Array.from({ length: 200 }, (_, i) => row(i * 2, must(sports[i % 6]), { avgHr: 120 + (i % 50) })))
        const end = new Map(progress.days.map(day => [day.day, day.fitness]))
        for (const { week, fitness } of weeks) {
            const last = shift(week, 6) < today ? shift(week, 6) : today
            expect(fitness!.run + fitness!.ride + fitness!.swim + fitness!.other).toBeCloseTo(end.get(last)!, 8)
        }
        expect(weeks.at(-1)!.fitness!.swim).toBeGreaterThan(0)
    })
    it('adds up over all years, with the same last three', () => {
        const sports: Sport[] = ['road_run', 'cycling', 'swimming']
        // Nothing for a year and a half in the middle, in which each sport stops and starts on another day.
        const rows = [2400, 2390, 2380, 1900, 1400, 1100, 1000, 700, 90, 5, 3, 2].map((ago, i) => row(ago, must(sports[i % 3])))
        const input = { athleteId: 'mia', today, health: [], goal: null, blocks: [], maxHr: 190 }
        const all = buildLab({ ...input, rows, all: true }),
            usual = buildLab({ ...input, rows: rows.filter(({ day }) => day >= shift(today, -1460)) })
        const end = new Map(all.progress.days.map(day => [day.day, day.fitness]))
        for (const { week, fitness } of all.weeks) {
            const last = shift(week, 6) < today ? shift(week, 6) : today
            expect(fitness!.run + fitness!.ride + fitness!.swim).toBeCloseTo(end.get(last)!, 8)
        }
        expect(all.weeks.slice(-usual.weeks.length).map(week => week.fitness)).toEqual(usual.weeks.map(week => week.fitness))
    })
    it('is blank without any heart rate', () => {
        expect(lab([row(3, 'cycling', { avgHr: undefined })]).weeks.at(-1)!.fitness).toBeNull()
    })
})

describe('the weeks of a sport', () => {
    const { weeks } = lab([
        row(30, 'road_run'),
        row(16, 'cycling', { distanceM: 40000 }),
        row(15, 'cycling', { distanceM: 25000, elevationGainM: undefined }),
        row(1, 'strength', { distanceM: undefined }),
    ])
    it('is blank before the first workout and zero after it', () => {
        expect(must(weeks[0]).ride).toEqual({ workouts: null, distanceM: null, durationSec: null, elevationM: null, longestM: null })
        expect(weeks.at(-1)!.ride).toEqual({ workouts: 0, distanceM: 0, durationSec: 0, elevationM: 0, longestM: 0 })
    })
    it('adds up its own workouts, and counts those of every sport', () => {
        const week = weeks.find(week => week.ride.workouts)!
        expect(week.ride).toEqual({ workouts: 2, distanceM: 65000, durationSec: 7200, elevationM: 50, longestM: 40000 })
        expect(weeks.at(-1)!.workouts).toBe(1)
    })
    it('leaves a distance that was not recorded unknown', () => {
        expect(lab([row(1, 'swimming', { distanceM: undefined })]).weeks.at(-1)!.swim).toMatchObject({
            workouts: 1,
            distanceM: null,
            longestM: null,
        })
    })
})

describe('estimates of other sports', () => {
    it('keeps the best power for 90 days', () => {
        const ride = (ago: number, w: number) => row(ago, 'cycling', { analysis: recorded({ bestPower: { 300: w + 40, 1200: w } }) })
        const { weeks } = lab([ride(200, 260), ride(20, 220), ride(3, 200)])
        expect(weeks.at(-1)).toMatchObject({ power5: 260, power20: 220 })
        expect(weeks[0]).toMatchObject({ power20: 260 })
        expect(weeks.find(({ week }) => week > shift(today, -100) && week < shift(today, -60))!.power20).toBeNull()
    })
    it('fits swimming only to hard swims', () => {
        const swim = (ago: number, hr: number) =>
            row(ago, 'swimming', {
                analysis: recorded({
                    best: { 180: 20 / 180 + 1.2, 300: 20 / 300 + 1.2, 600: 20 / 600 + 1.2 },
                    bestHr: { 180: hr, 300: hr, 600: hr },
                }),
            })
        expect(lab([swim(4, 170), swim(9, 170)]).weeks.at(-1)!.swimSpeed).toBeCloseTo(1.2, 6)
        expect(lab([swim(4, 125), swim(9, 125)]).weeks.at(-1)!.swimSpeed).toBeNull()
    })
})

it('has nothing without workouts', () => expect(lab([]).weeks).toEqual([]))
