import { describe, expect, test } from 'vitest'
import { criticalSpeed, lt1, maxHr, parseTarget, predictSeconds, trimp, vo2maxEstimate, zoneSeconds, type Row } from './estimates'
import { profiles, vdot } from './sports'
import type { WorkoutAnalysis } from './workout'

const run = profiles.run
const today = '2026-12-20'

/** A heart rate well into the reserve for every effort given. */
const hard = (best: WorkoutAnalysis['best'] = {}, bpm = 175) => Object.fromEntries(Object.keys(best).map(t => [t, bpm]))
const heart = {max: 190, rest: 50}

function row(analysis: Partial<WorkoutAnalysis> = {}, fields: Partial<Row> = {}): Row {
    return {
        day: today, sport: 'road_run', durationSec: 3600,
        analysis: {version: 1, best: {}, bestPower: {}, bestHr: hard(analysis.best), hr: [], missing: [], ...analysis}, ...fields,
    }
}

/** Best speeds that lie on distance = 4 t + 200. */
const onLine = (...windows: number[]) => ({best: Object.fromEntries(windows.map(t => [t, (4 * t + 200) / t]))})

describe('max heart rate', () => {
    test('is the highest peak of the past year over every sport', () => {
        const rows = [row({peakHr: 180}), row({peakHr: 188}, {sport: 'cycling'}),
            row({peakHr: 199}, {day: '2025-12-20'}), row({peakHr: 210}, {day: '2026-12-21'})]
        expect(maxHr(rows, today)).toBe(188)
    })

    test('is unknown without heart rate', () => {
        expect(maxHr([row(), {day: today, sport: 'road_run', durationSec: 60}], today)).toBeUndefined()
    })
})

describe('critical speed', () => {
    test('one workout may hold every best when two were hard enough', () => {
        const race = row(onLine(180, 600, 1200))
        const tempo = row({best: {600: 4}})
        expect(criticalSpeed([race, tempo], today, run, heart)).toBeCloseTo(4)
    })
    test('efforts below the lactate threshold share of heart rate reserve do not count', () => {
        // 77% of the way from 50 to 190 is 157.8.
        const at = (bpm: number) => [180, 600, 1200].map(t => row({...onLine(t), bestHr: {[t]: bpm}}))
        expect(criticalSpeed(at(158), today, run, heart)).toBeCloseTo(4)
        expect(criticalSpeed(at(157), today, run, heart)).toBeUndefined()
        expect(criticalSpeed([row({...onLine(180, 600, 1200), bestHr: {}}), row({best: {600: 4}, bestHr: {}})], today, run, heart))
            .toBeUndefined()
    })
    test('is the slope of distance over time', () => {
        expect(criticalSpeed([row(onLine(180, 600)), row(onLine(1200))], today, run, heart)).toBeCloseTo(4)
    })

    test('needs two workouts and three durations', () => {
        expect(criticalSpeed([row(onLine(180, 600, 1200))], today, run, heart)).toBeUndefined()
        expect(criticalSpeed([row(onLine(180)), row(onLine(600))], today, run, heart)).toBeUndefined()
    })

    test('ignores windows outside three to thirty minutes', () => {
        const rows = [row({best: {60: 9, ...onLine(180, 600).best}}), row({best: {...onLine(1200).best, 3600: 1}})]
        expect(criticalSpeed(rows, today, run, heart)).toBeCloseTo(4)
    })

    test('accepts equal speeds and rejects a fit that rises with duration', () => {
        const equal = [row({best: {180: 3.3, 300: 3.3}}), row({best: {600: 3.3}})]
        expect(criticalSpeed(equal, today, run, heart)).toBeCloseTo(3.3)
        const rising = [row({best: {180: 2, 300: 3}}), row({best: {600: 4}})]
        expect(criticalSpeed(rising, today, run, heart)).toBeUndefined()
    })

    test('uses only recent outdoor efforts of the discipline', () => {
        const short = row(onLine(180, 600))
        for (const other of [
            row(onLine(1200), {day: '2026-09-21'}),
            row(onLine(1200), {sport: 'trail_run'}),
            row(onLine(1200), {treadmill: true}),
            row(onLine(1200), {sport: 'cycling'}),
        ]) expect(criticalSpeed([short, other], today, run, heart)).toBeUndefined()
        expect(criticalSpeed([short, row(onLine(1200), {day: '2026-09-22'})], today, run, heart)).toBeCloseTo(4)
    })

    test('is blank for a discipline without a threshold formula', () => {
        const rides = [row(onLine(180, 600), {sport: 'cycling'}), row(onLine(1200), {sport: 'cycling'})]
        expect(criticalSpeed(rides, today, profiles.ride, heart)).toBeUndefined()
    })
})

describe('estimated VO2max', () => {
    test('is the highest over efforts of five minutes or more', () => {
        const rows = [row({best: {180: 6, 300: 4.5}}), row({best: {1200: 4.4}})]
        expect(vo2maxEstimate(rows, today, run)).toBeCloseTo(Math.max(vdot(4.5, 300), vdot(4.4, 1200)))
        expect(vo2maxEstimate([row({best: {180: 6}})], today, run)).toBeUndefined()
        expect(vo2maxEstimate(rows, today, profiles.ride)).toBeUndefined()
    })
})

describe('first threshold', () => {
    test('is the pace at about 70 percent of heart-rate reserve', () => {
        // 70% of the way from 50 to 190 is 148.
        const rows = [row({hr: [[144, 900, 9000], [145, 300, 900], [151, 300, 1200], [152, 900, 9000]]})]
        expect(lt1(rows, today, heart, run)).toEqual({hr: 148, speed: 3.5})
    })

    test('skips time that had no speed', () => {
        const rows = [row({hr: [[147, 500, 1500], [148, 5000, 0], [149, 100, 300]]})]
        expect(lt1(rows, today, heart, run)).toEqual({hr: 148, speed: 3})
    })

    test('needs ten minutes of moving time at that heart rate', () => {
        expect(lt1([row({hr: [[148, 599, 1800], [149, 5000, 0]]})], today, heart, run)).toBeUndefined()
    })

    test('leaves out other disciplines, trails and treadmills', () => {
        const hr: WorkoutAnalysis['hr'] = [[148, 900, 2700]]
        const rows = [row({hr}, {sport: 'cycling'}), row({hr}, {sport: 'trail_run'}), row({hr}, {treadmill: true})]
        expect(lt1(rows, today, heart, run)).toBeUndefined()
        expect(lt1([row({hr}, {sport: 'cycling'})], today, heart, profiles.ride)).toBeUndefined()
    })
})

describe('zones and load', () => {
    test('zones follow the heart-rate reserve table', () => {
        // With rest 100 and max 200, a beat above rest is one percent of reserve.
        const bins: WorkoutAnalysis['hr'] = [[161, 1, 0], [162, 2, 0], [170, 4, 0], [173, 8, 0],
            [176, 16, 0], [177, 32, 0], [188, 64, 0]]
        expect(zoneSeconds(bins, {max: 200, rest: 100})).toEqual([1, 2, 4, 24, 32, 64])
    })

    test('load is summed over the bins', () => {
        expect(trimp(row({hr: [[120, 3600, 0]]}), 180, 60)).toBeCloseTo(50.14, 1)
    })

    test('load falls back to the average heart rate', () => {
        expect(trimp(row({}, {avgHr: 120}), 180, 60)).toBeCloseTo(50.14, 1)
        expect(trimp({day: today, sport: 'strength', durationSec: 3600, avgHr: 120}, 180, 60)).toBeCloseTo(50.14, 1)
    })

    test('load is unknown without heart rate or a usable range', () => {
        expect(trimp(row(), 180, 60)).toBeUndefined()
        expect(trimp(row({hr: [[120, 3600, 0]]}), 60, 60)).toBeUndefined()
    })

    test('heart rate below rest or above max is clamped', () => {
        expect(trimp(row({}, {avgHr: 50}), 180, 60)).toBe(0)
        expect(trimp(row({}, {avgHr: 200}), 180, 60)).toBe(trimp(row({}, {avgHr: 180}), 180, 60))
    })
})

describe('race prediction', () => {
    test('is the Riegel time of the best long effort', () => {
        const seconds = predictSeconds([row({best: {300: 9, 1200: 4}})], today, 10000, run)!
        expect(Math.abs(seconds - 2612)).toBeLessThan(2)
    })

    test('is blank without a suitable effort or formula', () => {
        expect(predictSeconds([row({best: {300: 4}})], today, 10000, run)).toBeUndefined()
        expect(predictSeconds([row({best: {1200: 4}}, {day: '2026-09-01'})], today, 10000, run)).toBeUndefined()
        expect(predictSeconds([row({best: {1200: 8}}, {sport: 'cycling'})], today, 10000, profiles.ride)).toBeUndefined()
    })
})

test('a race target is read as a time', () => {
    const cases: [string, number | undefined, number | undefined][] = [
        ['3:10:00', undefined, 11400], ['43:00', undefined, 2580], ['4:12', 1500, 252], [' 3:10 ', 42195, 11400],
        ['1:30', 21097.5, 5400], ['95:00', 21097.5, 5700], ['3:10', undefined, 190], ['top ten', 42195, undefined],
        ['3:75', undefined, undefined], ['0:00', undefined, undefined], ['3', 42195, undefined],
    ]
    for (const [target, distance, seconds] of cases) expect(parseTarget(target, distance), target).toBe(seconds)
})
