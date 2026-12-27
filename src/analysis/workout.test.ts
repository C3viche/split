import { describe, expect, test } from 'vitest'
import { SportSchema, type StreamSample } from '../data'
import { disciplineOf, profiles, raceDistance, thresholdSpeed, vdot } from './sports'
import { analyzeWorkout, analysisVersion, bestWindows } from './workout'

type Fields = Omit<StreamSample, 'elapsedSec'>

/** 1 Hz samples covering `seconds` of recorded time from `from`. */
function samples(seconds: number, fields: Fields | ((second: number) => Fields), from = 0): StreamSample[] {
    return Array.from({ length: seconds + 1 }, (_, second) => ({
        elapsedSec: from + second,
        ...(typeof fields === 'function' ? fields(second) : fields),
    }))
}

function run(streams: StreamSample[]) {
    return analyzeWorkout({ sport: 'road_run', streams })
}

test('each best effort carries the mean heart rate over that same stretch', () => {
    const streams = Array.from({ length: 1201 }, (_, i) => ({
        elapsedSec: i,
        speedMps: i <= 600 ? 3 : 4,
        hr: i <= 600 ? 130 : 170,
    }))
    expect(analyzeWorkout({ sport: 'road_run', streams }).bestHr[600]).toBeCloseTo(170, 0)
})

test('effort heart rate is absent when it covers less than half the window', () => {
    const streams = Array.from({ length: 601 }, (_, i) => ({ elapsedSec: i, speedMps: 4, ...(i < 100 ? { hr: 170 } : {}) }))
    expect(analyzeWorkout({ sport: 'road_run', streams }).bestHr[600]).toBeUndefined()
})

describe('best efforts', () => {
    test('constant pace gives that speed for every window it covers', () => {
        const result = run(samples(600, { speedMps: 4 }))
        expect(result.version).toBe(analysisVersion)
        expect(result.best[60]).toBe(4)
        expect(result.best[600]).toBe(4)
        expect(result.best[1200]).toBeUndefined()
    })

    test('a window can start or end between sparse samples', () => {
        const streams = [0, 10, 20, 30, 40, 50, 60, 70].map(elapsedSec => ({
            elapsedSec,
            speedMps: elapsedSec === 10 ? 6 : 3,
        }))
        expect(run(streams).best[60]).toBeCloseTo(3.5)
        const uneven = [
            { elapsedSec: 0 },
            { elapsedSec: 15, speedMps: 2 },
            { elapsedSec: 30, speedMps: 5 },
            { elapsedSec: 45, speedMps: 5 },
            { elapsedSec: 60, speedMps: 5 },
            { elapsedSec: 70, speedMps: 5 },
        ]
        expect(run(uneven).best[60]).toBeCloseTo((5 * 55 + 2 * 5) / 60)
    })

    test('a recording gap splits the window', () => {
        const streams = [...samples(400, { speedMps: 4 }), ...samples(400, { speedMps: 4 }, 520)]
        const result = run(streams)
        expect(result.best[300]).toBe(4)
        expect(result.best[600]).toBeUndefined()
    })

    test('a recorded stop splits the window', () => {
        const streams = samples(920, second => ({ speedMps: second > 400 && second <= 520 ? 0 : 4 }))
        expect(run(streams).best[600]).toBeUndefined()
    })

    test('a brief stop stays in the window and lowers its speed', () => {
        const streams = samples(600, second => ({ speedMps: second > 300 && second <= 310 ? 0 : 4 }))
        expect(run(streams).best[600]).toBeCloseTo((4 * 590) / 600)
    })

    test('a GPS spike does not count', () => {
        const streams = samples(600, second => ({ speedMps: second === 300 ? 30 : 3 }))
        const result = run(streams)
        expect(result.best[60]).toBeLessThanOrEqual(3)
        expect(result.best[600]).toBeUndefined()
    })

    test('treadmill and trail runs give no best efforts', () => {
        const streams = samples(1800, { speedMps: 3, powerW: 250, hr: 150 })
        for (const input of [
            { sport: 'road_run' as const, treadmill: true, streams },
            { sport: 'trail_run' as const, streams },
        ]) {
            const result = analyzeWorkout(input)
            expect(result.best).toEqual({})
            expect(result.bestPower).toEqual({})
            expect(result.efficiency).toBeUndefined()
            expect(result.hr).toHaveLength(1)
        }
    })

    test('a ride with power stores bestPower', () => {
        const result = analyzeWorkout({ sport: 'cycling', streams: samples(600, { speedMps: 10, powerW: 220 }) })
        expect(result.bestPower[600]).toBe(220)
        expect(result.best[600]).toBe(10)
    })

    test('power on a trainer that reports no movement still counts', () => {
        const result = analyzeWorkout({ sport: 'cycling', streams: samples(600, { speedMps: 0, powerW: 220 }) })
        expect(result.bestPower[600]).toBe(220)
    })
})

describe('fastest times', () => {
    const times = (streams: StreamSample[]) => run(streams).bestTimes!

    test('times each distance a run covers', () => {
        const result = times(samples(2000, { speedMps: 4 }))
        expect(result).toMatchObject({ 400: 100, 1609.344: 402.4, 5000: 1250 })
        expect(result[10000]).toBeUndefined()
    })

    test('finds the fastest stretch, starting or ending between samples', () => {
        const uneven = Array.from({ length: 200 }, (_, i) => ({ elapsedSec: 7 * i, speedMps: i > 60 && i <= 120 ? 5 : 3 }))
        expect(times(uneven)[1500]).toBe(300)
    })

    test('keeps the clock running through a stop and a gap', () => {
        const stop = samples(280, second => ({ speedMps: second > 100 && second <= 160 ? 0 : 5 }))
        expect(times(stop)[1000]).toBe(260)
        const gap = [...samples(100, { speedMps: 5 }), ...samples(120, { speedMps: 5 }, 160)]
        expect(times(gap)[1000]).toBe(260)
    })

    test('counts no distance over a short pause', () => {
        // A light every 700 m: the watch pauses for 14 s and then reports running speed at once.
        const paused = samples(600, { speedMps: 4.4 }).map(({ elapsedSec, speedMps }) => ({
            elapsedSec: elapsedSec + 14 * Math.floor(elapsedSec / 160),
            speedMps,
        }))
        // 365.8 s of running, and at least two lights on the way.
        expect(times(paused)[1609.344]).toBeGreaterThanOrEqual(393)
        // A watch that saves a sample when something changes leaves uneven gaps, and they are not pauses.
        const smart = Array.from({ length: 400 }, (_, i) => ({ elapsedSec: 5 * i + (i % 3), speedMps: 4 }))
        expect(times(smart)[1609.344]).toBeLessThanOrEqual(403)
    })

    test('never rounds a time down', () => {
        expect(times(samples(700, { speedMps: 1609.344 / 360.04 }))[1609.344]).toBe(360.1)
        expect(times(samples(700, { speedMps: 1609.344 / 360 }))[1609.344]).toBe(360)
    })

    test('drops impossible speeds', () => {
        const spike = samples(600, second => ({ speedMps: second > 300 && second <= 320 ? 30 : 3 }))
        expect(times(spike)[400]).toBeGreaterThanOrEqual(133.3)
    })

    test('times trail and obstacle runs, but no treadmill, ride or run without speed', () => {
        const streams = samples(600, { speedMps: 4 })
        for (const sport of ['trail_run', 'ocr'] as const) expect(analyzeWorkout({ sport, streams }).bestTimes?.[400]).toBe(100)
        expect(analyzeWorkout({ sport: 'road_run', treadmill: true, streams }).bestTimes).toBeUndefined()
        expect(analyzeWorkout({ sport: 'cycling', streams }).bestTimes).toBeUndefined()
        expect(run(samples(600, { hr: 150 })).bestTimes).toBeUndefined()
    })
})

describe('heart rate', () => {
    test('no HR or no speed is reported, not zeroed', () => {
        const noHr = run(samples(1500, { speedMps: 3 }))
        expect(noHr.missing).toEqual(['hr'])
        expect(noHr.peakHr).toBeUndefined()
        expect(noHr.hr).toEqual([])
        expect(noHr.efficiency).toBeUndefined()

        const noSpeed = run(samples(1500, { hr: 150 }))
        expect(noSpeed.missing).toEqual(['speed'])
        expect(noSpeed.best).toEqual({})
        expect(noSpeed.efficiency).toBeUndefined()
        expect(noSpeed.hr).toEqual([[150, 1500, 0]])
    })

    test('no samples is a missing recording', () => {
        expect(run([])).toEqual({ version: analysisVersion, best: {}, bestHr: {}, bestPower: {}, hr: [], missing: ['recording'] })
    })

    test('bins are rounded bpm with their seconds and meters', () => {
        const streams = samples(20, second => ({ hr: second <= 10 ? 149.6 : 140.2, speedMps: 3 }))
        expect(run(streams).hr).toEqual([
            [140, 10, 30],
            [150, 10, 30],
        ])
    })

    test('a one-sample HR spike does not set the peak', () => {
        const result = run(samples(600, second => ({ hr: second === 300 ? 250 : 150 })))
        expect(result.peakHr).toBe(150)
        expect(result.hr).toEqual([[150, 599, 0]])
    })

    test('the peak needs 30 contiguous seconds', () => {
        expect(run(samples(29, { hr: 180 })).peakHr).toBeUndefined()
        expect(run(samples(30, { hr: 180 })).peakHr).toBe(180)
    })
})

describe('efficiency and decoupling', () => {
    test('a steady run gives mean metres a minute per beat', () => {
        const result = run(samples(3000, { speedMps: 3, hr: 150 }))
        expect(result.efficiency).toBeCloseTo(1.2)
        expect(result.decoupling).toBeCloseTo(0)
    })

    test('decoupling compares the halves after ten minutes', () => {
        const result = run(samples(3000, second => ({ speedMps: 3, hr: second <= 1800 ? 140 : 154 })))
        expect(result.decoupling).toBeCloseTo(9.09, 2)
    })

    test('the warm-up is skipped', () => {
        const result = run(samples(1500, second => ({ speedMps: second <= 300 ? 2 : 3, hr: 150 })))
        expect(result.efficiency).toBeCloseTo(1.2)
    })

    test('short runs have neither, and medium runs no decoupling', () => {
        expect(run(samples(1199, { speedMps: 3, hr: 150 })).efficiency).toBeUndefined()
        const medium = run(samples(2699, { speedMps: 3, hr: 150 }))
        expect(medium.efficiency).toBeCloseTo(1.2)
        expect(medium.decoupling).toBeUndefined()
    })

    test('an interval session is not steady', () => {
        const result = run(samples(3000, second => ({ speedMps: Math.floor(second / 120) % 2 ? 5 : 2.5, hr: 150 })))
        expect(result.efficiency).toBeUndefined()
        expect(result.decoupling).toBeUndefined()
    })
})

describe('sport registry', () => {
    test('every sport has a discipline with a profile', () => {
        for (const sport of SportSchema.options) expect(profiles[disciplineOf[sport]]).toBeDefined()
        expect(bestWindows).toHaveLength(7)
    })

    test('only running has all formulas', () => {
        expect(profiles.run.vo2max).toBe(vdot)
        expect(profiles.run.thresholdSpeed).toBe(thresholdSpeed)
        expect(profiles.run.predictExponent).toBe(1.06)
        for (const discipline of ['ride', 'swim', 'other'] as const) {
            expect(profiles[discipline].vo2max).toBeUndefined()
            expect(profiles[discipline].thresholdSpeed).toBeUndefined()
        }
        // Swims are predicted too. A ride depends too much on hills, wind and company.
        expect(profiles.swim.predictExponent).toBeCloseTo(1 / (1 - (0.043 + 0.03) / 2), 2)
        expect(profiles.ride.predictExponent).toBeUndefined()
    })

    test('Daniels values', () => {
        expect(vdot(5000 / 1197, 1197)).toBeCloseTo(50, 0)
        expect(Math.abs(1000 / thresholdSpeed(50) - 255)).toBeLessThan(2)
    })

    test('race distance from an event name', () => {
        const cases: [string, number | undefined][] = [
            ['Berlin Marathon', 42195],
            ['Half marathon', 21097.5],
            ['Lisbon half-marathon', 21097.5],
            ['10K', 10000],
            ['City 10 km', 10000],
            ['Parkrun 5k', 5000],
            ['1500 m', 1500],
            ['Mile', 1609.344],
            ['Road 1 mile', 1609.344],
            ['15K', undefined],
            ['1.5K', undefined],
            ['100 mile', undefined],
            ['Half mile', undefined],
            ['Ultra marathon', undefined],
            ['Spartan', undefined],
            ['Spartan 10K', undefined],
            ['top ten', undefined],
        ]
        for (const [event, distance] of cases) expect(raceDistance(event), event).toBe(distance)
        expect(raceDistance('10K', 'ride')).toBeUndefined()
        expect(raceDistance('Marathon swim', 'swim')).toBeUndefined()
        expect(raceDistance('Ironman Lanzarote', 'swim')).toBe(3800)
        expect(raceDistance('Ironman 70.3 Nice', 'swim')).toBe(1900)
        expect(raceDistance('Half Ironman', 'swim')).toBe(1900)
    })
})
