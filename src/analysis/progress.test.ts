import { describe, expect, test } from 'vitest'
import { shift } from '../metrics'
import { buildProgress, ProgressSchema, type Progress } from './progress'
import type { Row } from './estimates'
import { thresholdSpeed, vdot } from './sports'
import type { WorkoutAnalysis } from './workout'

// A Sunday, so the current week is complete.
const today = '2026-12-20'
const ago = (days: number) => shift(today, -days)

function row(days: number, analysis: Partial<WorkoutAnalysis> | null = {}, fields: Partial<Row> = {}): Row {
    return {
        day: ago(days), sport: 'road_run', durationSec: 3600, distanceM: 10000,
        ...(analysis ? {analysis: {version: 1, best: {}, bestPower: {}, hr: [], missing: [],
            bestHr: Object.fromEntries(Object.keys(analysis.best ?? {}).map(t => [t, 180])), ...analysis}} : {}),
        ...fields,
    }
}

function build(input: Partial<Parameters<typeof buildProgress>[0]> = {}): Progress {
    const result = buildProgress({
        athleteId: 'mia', today, discipline: 'run', rows: [], health: [], goal: null, blocks: [], ...input,
    })
    // Refuses NaN and Infinity, which JSON would silently turn into null.
    return ProgressSchema.parse(result)
}

const week = (progress: Progress, days = 0) => progress.weeks.find(w => w.week <= ago(days) && shift(w.week, 6) >= ago(days))!
const day = (progress: Progress, days = 0) => progress.days.find(d => d.day === ago(days))!
const best = {180: 4.6, 300: 4.5, 600: 4.3, 1200: 4.2, 1800: 4.1}
const efforts = [row(3, {best: {180: best[180], 300: best[300]}, peakHr: 190}), row(10, {best: {600: best[600], 1200: best[1200], 1800: best[1800]}})]

describe('empty and partial data', () => {
    test('no rows gives an empty series', () => {
        const progress = build()
        expect(progress).toMatchObject({
            earliest: null, weeks: [], days: [], maxHr: null, restingAssumed: true, building: false, goal: null,
        })
    })

    test('summary-only workouts without heart rate keep distance and leave estimates blank', () => {
        const progress = build({rows: [row(1, null), row(2, null, {sport: 'strength', distanceM: undefined})]})
        expect(week(progress)).toMatchObject({
            distanceM: 10000, durationSec: 7200, load: null, unknownLoad: 2, zones: null,
            threshold: null, thresholdLow: null, thresholdHigh: null, lt1: null, lt1Hr: null,
            vo2max: null, vo2Source: null, predictionSec: null, efficiency: null, decoupling: null, cardiacCost: null,
        })
        expect(day(progress)).toMatchObject({fitness: null, fatigue: null, form: null, restingHr: null, hrv: null})
    })

    test('a workout without distance leaves the week blank, not zero', () => {
        expect(week(build({rows: [row(0, null, {distanceM: undefined})]})).distanceM).toBeNull()
    })

    test('a rest week is zero only after the first workout of the discipline', () => {
        const progress = build({rows: [row(21, {hr: [[120, 600, 0]], peakHr: 180}, {sport: 'strength', distanceM: undefined}), row(14, {hr: [[120, 600, 0]]})]})
        expect(week(progress, 21).distanceM).toBeNull()
        expect(week(progress, 7)).toMatchObject({distanceM: 0, durationSec: 0, load: 0, unknownLoad: 0, zones: null})
    })

    test('health alone still gives daily values', () => {
        const progress = build({health: [{day: ago(1), restingHr: 50}]})
        expect(progress.earliest).toBe(ago(1))
        expect(day(progress, 1).restingHr).toBe(50)
        expect(week(progress).distanceM).toBeNull()
    })
})

describe('weekly estimates', () => {
    test('threshold is critical speed with VDOT as the other side of the band', () => {
        const result = week(build({rows: efforts}))
        const cross = thresholdSpeed(Math.max(...[300, 600, 1200, 1800].map(t => vdot(best[t as 300], t))))
        expect(result.threshold).toBeGreaterThan(3.9)
        expect(result.thresholdLow).toBeCloseTo(Math.min(result.threshold!, cross))
        expect(result.thresholdHigh).toBeCloseTo(Math.max(result.threshold!, cross))
    })

    test('a week long after the last effort has no threshold', () => {
        const progress = build({today: shift(today, 100), rows: efforts})
        expect(progress.weeks.at(-1)).toMatchObject({threshold: null, vo2max: null, predictionSec: null})
        expect(week(progress).threshold).not.toBeNull()
    })

    test('the first threshold comes from time near 70 percent of reserve, resting 60 when unknown', () => {
        const progress = build({rows: [row(1, {peakHr: 190, hr: [[151, 900, 2700]]})]})
        expect(week(progress)).toMatchObject({lt1: 3, lt1Hr: 151, thresholdHrLow: 160, thresholdHrHigh: 174})
        expect(progress.maxHr).toBe(190)
    })

    test('the device VO2max wins over the estimate', () => {
        const progress = build({rows: efforts, health: [{day: ago(2), vo2Max: 55.5}, {day: ago(40), vo2Max: 50}]})
        expect(week(progress)).toMatchObject({vo2max: 55.5, vo2Source: 'DEVICE'})
        expect(week(progress, 35)).toMatchObject({vo2max: 50, vo2Source: 'DEVICE'})
        const estimated = week(build({rows: efforts}))
        expect(estimated.vo2Source).toBe('EST')
        expect(estimated.vo2max).toBeGreaterThan(40)
    })

    test('a goal gets its distance, target and prediction', () => {
        const goal = {event: 'City 10K', date: '2027-04-11', target: '43:00', weeklyDistanceM: 50000}
        const progress = build({rows: efforts, goal})
        expect(progress.goal).toEqual({...goal, targetSec: 2580, raceDistanceM: 10000})
        expect(week(progress).predictionSec).toBeGreaterThan(2000)
        const own = build({rows: efforts, goal: {...goal, event: 'Club race', raceDistanceM: 5000}})
        expect(own.goal).toMatchObject({raceDistanceM: 5000})
        expect(week(own).predictionSec).toBeLessThan(week(progress).predictionSec!)
    })

    test('a goal without a known distance has no prediction', () => {
        const progress = build({rows: efforts, goal: {event: 'Spartan', target: 'top ten', weeklyDistanceM: 1}})
        expect(progress.goal).toMatchObject({targetSec: null, raceDistanceM: null})
        expect(week(progress).predictionSec).toBeNull()
    })

    test('efficiency and decoupling are medians of six weeks', () => {
        const progress = build({rows: [row(50, {efficiency: 9, decoupling: 30}), row(30, {efficiency: 1.1, decoupling: 4}),
            row(8, {efficiency: 1.2, decoupling: 6}), row(1, {efficiency: 1.5})]})
        expect(week(progress)).toMatchObject({efficiency: 1.2, decoupling: 5})
    })
})

describe('cardiac cost', () => {
    // An hour over 10 km, so each beat a minute is 6 heartbeats a kilometre.
    const steady = (days: number, avgHr?: number, fields: Partial<Row> = {}) => row(days, {efficiency: 1.2}, {avgHr, ...fields})

    test('is the median heartbeats per kilometre of steady runs over six weeks', () => {
        const progress = build({rows: [steady(42, 200), steady(41, 140), steady(8, 150), steady(1, 170),
            // Not steady, or without what the sum needs.
            row(2, {}, {avgHr: 100}), steady(3), steady(4, 100, {distanceM: undefined}), steady(5, 100, {distanceM: 0})]})
        expect(week(progress).cardiacCost).toBe(900)
    })

    test('halves the middle pair and is blank with no steady run', () => {
        expect(week(build({rows: [steady(1, 140), steady(2, 150)]})).cardiacCost).toBe(870)
        expect(week(build({rows: [row(1, {}, {avgHr: 150})]})).cardiacCost).toBeNull()
    })

    test('is left out of a discipline whose profile has no formula for it', () => {
        const rows = [steady(1, 150, {sport: 'cycling'})]
        expect(week(build({rows, discipline: 'ride'})).cardiacCost).toBeNull()
    })
})

describe('disciplines', () => {
    const rides = [
        row(1, {best: {...best}, hr: [[150, 1800, 18000]], peakHr: 185, efficiency: 2}, {sport: 'cycling', distanceM: 30000}),
        row(2, {best: {...best}, hr: [[120, 1800, 18000]]}, {sport: 'cycling', distanceM: 20000}),
        row(3, {hr: [[120, 600, 1800]]}),
    ]

    test('a discipline without formulas gives distance and zones only', () => {
        const goal = {event: 'City 10K', target: '43:00', weeklyDistanceM: 50000}
        const result = week(build({discipline: 'ride', rows: rides, goal, health: [{day: ago(1), vo2Max: 55}]}))
        expect(result).toMatchObject({
            distanceM: 50000, durationSec: 10800, threshold: null, thresholdLow: null, lt1: null,
            vo2max: null, vo2Source: null, predictionSec: null,
        })
        expect(result.zones!.reduce((a, b) => a + b)).toBe(4200)
    })

    test('distance is the discipline while zones and load cover every sport', () => {
        const result = week(build({rows: rides}))
        expect(result).toMatchObject({distanceM: 10000, unknownLoad: 0, efficiency: null})
        expect(result.zones!.reduce((a, b) => a + b)).toBe(4200)
    })
})

describe('daily series', () => {
    test('fitness and fatigue are exponential averages and form is yesterday', () => {
        const progress = build({rows: [row(1, {hr: [[120, 3600, 0]], peakHr: 180})]})
        const load = 3600 / 60 * 0.5 * 0.64 * Math.exp(0.96)
        const slow = 1 - Math.exp(-1 / 42), fast = 1 - Math.exp(-1 / 7)
        expect(day(progress, 1).fitness).toBeCloseTo(load * slow)
        expect(day(progress, 1).form).toBeNull()
        expect(day(progress).fitness).toBeCloseTo(load * slow * (1 - slow))
        expect(day(progress).fatigue).toBeCloseTo(load * fast * (1 - fast))
        expect(day(progress).form).toBeCloseTo(load * slow - load * fast)
        expect(progress.building).toBe(true)
        expect(week(progress).load).toBeCloseTo(load)
    })

    test('building ends 42 days after the first load', () => {
        const rows = (days: number) => [row(days, {hr: [[120, 3600, 0]], peakHr: 180})]
        expect(build({rows: rows(41)}).building).toBe(true)
        expect(build({rows: rows(42)}).building).toBe(false)
    })

    test('load uses the resting heart rate when it is known', () => {
        const rows = [row(0, {hr: [[120, 3600, 0]], peakHr: 180})]
        const assumed = build({rows})
        const measured = build({rows, health: [{day: ago(5), restingHr: 40}]})
        expect(assumed.restingAssumed).toBe(true)
        expect(measured.restingAssumed).toBe(false)
        expect(week(measured).load).toBeGreaterThan(week(assumed).load!)
    })

    test('the seven day resting heart rate needs three readings', () => {
        const progress = build({health: [{day: ago(6), restingHr: 50}, {day: ago(3), restingHr: 52}, {day: ago(0), restingHr: 54}]})
        expect(day(progress).restingHr7).toBe(52)
        expect(day(progress, 1).restingHr7).toBeNull()
    })

    test('the HRV band is the 60 days before the last seven', () => {
        const health = Array.from({length: 21}, (_, i) => ({day: ago(i), hrvMs: i < 7 ? 100 : i % 2 ? 40 : 60}))
        const progress = build({health})
        const result = day(progress)
        expect(result.hrv7).toBe(100)
        expect((result.hrvLow! + result.hrvHigh!) / 2).toBeCloseTo(50)
        expect((result.hrvHigh! - result.hrvLow!) / 2).toBeCloseTo(10.38, 2)
        expect(day(progress, 1)).toMatchObject({hrvLow: null, hrvHigh: null})
    })

    test('two sources on one day are combined', () => {
        const progress = build({health: [{day: today, restingHr: 50}, {day: today, hrvMs: 70}]})
        expect(day(progress)).toMatchObject({restingHr: 50, hrv: 70})
    })
})

describe('range', () => {
    test('older rows warm up the estimates without appearing', () => {
        const progress = build({rows: [row(1200, {hr: [[120, 3600, 0]]}), row(1, {hr: [[120, 3600, 0]], peakHr: 180})]})
        expect(progress.earliest).toBe(ago(1095))
        expect(progress.days[0].day).toBe(ago(1095))
        expect(progress.days).toHaveLength(1096)
        expect(progress.weeks[0].week <= ago(1095)).toBe(true)
        expect(progress.days[0].fitness).toBeGreaterThan(0)
        expect(progress.building).toBe(false)
    })

    test('a workout already on the next local day is included', () => {
        const progress = build({rows: [row(-1, null)]})
        expect(progress.today).toBe(shift(today, 1))
        expect(progress.weeks.at(-1)!.distanceM).toBe(10000)
    })

    test('blocks and identity pass through', () => {
        const blocks = [{id: 'b', name: 'Base', start: ago(30), end: ago(1)}]
        expect(build({blocks})).toMatchObject({athleteId: 'mia', discipline: 'run', today, blocks})
    })
})

test('weekly climbing is the discipline\'s elevation gain, unknown rather than zero when unrecorded', () => {
    const climbed = build({rows: [row(1, null, {elevationGainM: 120}), row(1, null, {elevationGainM: 80}),
        row(1, null, {sport: 'cycling', elevationGainM: 900})]})
    expect(climbed.weeks.at(-1)!.elevationM).toBe(200)
    expect(build({rows: [row(1, null)]}).weeks.at(-1)!.elevationM).toBeNull()
})
