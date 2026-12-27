import { describe, expect, test } from 'vitest'
import { shift } from '../metrics'
import { buildProgress, ProgressSchema, type Progress, type Week } from './progress'
import type { Row } from './estimates'
import { thresholdSpeed, vdot } from './sports'
import type { WorkoutAnalysis } from './workout'
import { must } from '../testing'

// A Sunday, so the current week is complete.
const today = '2026-12-20'
const ago = (days: number) => shift(today, -days)

function row(days: number, analysis: Partial<WorkoutAnalysis> | null = {}, fields: Partial<Row> = {}): Row {
    return {
        day: ago(days),
        sport: 'road_run',
        durationSec: 3600,
        distanceM: 10000,
        ...(analysis
            ? {
                  analysis: {
                      version: 1,
                      best: {},
                      bestPower: {},
                      hr: [],
                      missing: [],
                      bestHr: Object.fromEntries(Object.keys(analysis.best ?? {}).map(t => [t, 180])),
                      ...analysis,
                  },
              }
            : {}),
        ...fields,
    }
}

function build(input: Partial<Parameters<typeof buildProgress>[0]> = {}): Progress {
    const result = buildProgress({
        athleteId: 'mia',
        today,
        discipline: 'run',
        rows: [],
        health: [],
        goal: null,
        blocks: [],
        ...input,
    })
    // Refuses NaN and Infinity, which JSON would silently turn into null.
    return ProgressSchema.parse(result)
}

const week = (progress: Progress, days = 0) => progress.weeks.find(w => w.week <= ago(days) && shift(w.week, 6) >= ago(days))!
const day = (progress: Progress, days = 0) => progress.days.find(d => d.day === ago(days))!
const best = { 180: 4.6, 300: 4.5, 600: 4.3, 1200: 4.2, 1800: 4.1 }
const efforts = [
    row(3, { best: { 180: best[180], 300: best[300] }, peakHr: 190 }),
    row(10, { best: { 600: best[600], 1200: best[1200], 1800: best[1800] }, peakHr: 190 }),
]
/** An easy workout whose peak backs up another's, without adding load or efforts. */
const backing = (days: number, peakHr: number) => row(days, { peakHr }, { sport: 'strength', distanceM: undefined, durationSec: 60 })

describe('empty and partial data', () => {
    test('no rows gives an empty series', () => {
        const progress = build()
        expect(progress).toMatchObject({
            earliest: null,
            weeks: [],
            days: [],
            maxHr: null,
            maxHrSource: null,
            restingAssumed: true,
            building: false,
            goal: null,
        })
    })

    test('summary-only workouts without heart rate keep distance and leave estimates blank', () => {
        const progress = build({ rows: [row(1, null), row(2, null, { sport: 'strength', distanceM: undefined })] })
        expect(week(progress)).toMatchObject({
            distanceM: 10000,
            durationSec: 7200,
            load: null,
            unknownLoad: 2,
            zones: null,
            threshold: null,
            thresholdLow: null,
            thresholdHigh: null,
            lt1: null,
            lt1Hr: null,
            vo2max: null,
            vo2Source: null,
            vo2Efforts: null,
            predictionSec: null,
            efficiency: null,
            decoupling: null,
            cardiacCost: null,
        })
        expect(day(progress)).toMatchObject({ fitness: null, fatigue: null, form: null, restingHr: null, hrv: null })
    })

    test('a workout without distance leaves the week blank, not zero', () => {
        expect(week(build({ rows: [row(0, null, { distanceM: undefined })] })).distanceM).toBeNull()
    })

    test('a rest week is zero only after the first workout of the discipline', () => {
        const progress = build({
            rows: [
                row(21, { hr: [[120, 600, 0]], peakHr: 180 }, { sport: 'strength', distanceM: undefined }),
                backing(21, 180),
                row(14, { hr: [[120, 600, 0]] }),
            ],
        })
        expect(week(progress, 21).distanceM).toBeNull()
        expect(week(progress, 7)).toMatchObject({ distanceM: 0, durationSec: 0, load: 0, unknownLoad: 0, zones: null })
    })

    test('health alone still gives daily values', () => {
        const progress = build({ health: [{ day: ago(1), restingHr: 50 }] })
        expect(progress.earliest).toBe(ago(1))
        expect(day(progress, 1).restingHr).toBe(50)
        expect(week(progress).distanceM).toBeNull()
    })
})

describe('weekly estimates', () => {
    test('threshold is critical speed with VDOT as the other side of the band', () => {
        const result = week(build({ rows: efforts }))
        const cross = thresholdSpeed(Math.max(...[300, 600, 1200, 1800].map(t => vdot(best[t as 300], t))))
        expect(result.threshold).toBeGreaterThan(3.9)
        expect(result.thresholdLow).toBeCloseTo(Math.min(result.threshold!, cross))
        expect(result.thresholdHigh).toBeCloseTo(Math.max(result.threshold!, cross))
    })

    test('a week long after the last effort has no threshold', () => {
        const progress = build({ today: shift(today, 100), rows: efforts })
        expect(progress.weeks.at(-1)).toMatchObject({ threshold: null, vo2max: null, predictionSec: null })
        expect(week(progress).threshold).not.toBeNull()
    })

    test('the first threshold comes from time near 70 percent of reserve, resting 60 when unknown', () => {
        const progress = build({ rows: [row(1, { peakHr: 190, hr: [[151, 900, 2700]] }), backing(1, 190)] })
        expect(week(progress)).toMatchObject({ lt1: 3, lt1Hr: 151, thresholdHrLow: 160, thresholdHrHigh: 174 })
        expect(progress.maxHr).toBe(190)
    })

    test('the device VO2max wins over the estimate', () => {
        const progress = build({
            rows: efforts,
            health: [
                { day: ago(2), vo2Max: 55.5 },
                { day: ago(40), vo2Max: 50 },
            ],
        })
        expect(week(progress)).toMatchObject({ vo2max: 55.5, vo2Source: 'DEVICE' })
        expect(week(progress, 35)).toMatchObject({ vo2max: 50, vo2Source: 'DEVICE' })
        const estimated = week(build({ rows: efforts }))
        expect(estimated.vo2Source).toBe('EST')
        expect(estimated.vo2max).toBeGreaterThan(40)
    })

    test('what the efforts show is kept beside the reading of a device', () => {
        const shown = Math.max(...[300, 600, 1200, 1800].map(t => vdot(best[t as 300], t)))
        const worn = week(build({ rows: efforts, health: [{ day: ago(2), vo2Max: 55.5 }] }))
        expect(worn.vo2max).toBe(55.5)
        expect(worn.vo2Efforts).toBeCloseTo(shown)
        expect(week(build({ rows: efforts })).vo2Efforts).toBeCloseTo(shown)
        // A watch alone shows no effort, and neither does a ride.
        expect(week(build({ health: [{ day: ago(2), vo2Max: 55.5 }] })).vo2Efforts).toBeNull()
        expect(week(build({ rows: efforts, discipline: 'ride' })).vo2Efforts).toBeNull()
    })

    test('an answer from before the efforts were sent still reads', () => {
        const progress = build({ rows: efforts })
        const older = JSON.parse(JSON.stringify(progress, (key, value: unknown) => (key === 'vo2Efforts' ? undefined : value))) as unknown
        expect(JSON.stringify(older)).not.toContain('vo2Efforts')
        expect(ProgressSchema.parse(older).weeks.at(-1)).toEqual({ ...week(progress), vo2Efforts: null })
    })

    test('a goal gets its distance, target and prediction', () => {
        const goal = { event: 'City 10K', date: '2027-04-11', target: '43:00', weeklyDistanceM: 50000 }
        const progress = build({ rows: efforts, goal })
        expect(progress.goal).toEqual({ ...goal, targetSec: 2580, raceDistanceM: 10000 })
        expect(week(progress).predictionSec).toBeGreaterThan(2000)
        const own = build({ rows: efforts, goal: { ...goal, event: 'Club race', raceDistanceM: 5000 } })
        expect(own.goal).toMatchObject({ raceDistanceM: 5000 })
        expect(week(own).predictionSec).toBeLessThan(week(progress).predictionSec!)
    })

    test('a race is predicted by the training for its own sport', () => {
        const swims = efforts.map(effort => ({ ...effort, sport: 'swimming' as const })),
            goal = { event: 'Lake swim', sport: 'swim' as const, raceDistanceM: 3000, target: '1:05' }
        const swim = build({ rows: swims, discipline: 'swim', goal })
        expect(week(swim).predictionSec).toBeGreaterThan(0)
        // Nobody swims 3 km in 65 seconds.
        expect(swim.goal).toMatchObject({ sport: 'swim', targetSec: 3900 })
        expect(build({ rows: efforts, goal: { ...goal, target: '58:30' } }).goal).toMatchObject({ targetSec: 3510 })
        // Hours are already hours in a long one.
        const ride = { event: 'Ironman Nice', sport: 'ride' as const, target: '5:30' }
        expect(build({ rows: efforts, goal: ride }).goal).toMatchObject({ raceDistanceM: 180200, targetSec: 19800 })
        // A runner who enters a swim gets no swim time from running, and no running time for the swim.
        expect(week(build({ rows: efforts, goal })).predictionSec).toBeNull()
        expect(week(build({ rows: efforts, discipline: 'swim', goal })).predictionSec).toBeNull()
    })

    test('a goal without a known distance has no prediction', () => {
        const progress = build({ rows: efforts, goal: { event: 'Spartan', target: 'top ten', weeklyDistanceM: 1 } })
        expect(progress.goal).toMatchObject({ targetSec: null, raceDistanceM: null })
        expect(week(progress).predictionSec).toBeNull()
    })

    test('efficiency and decoupling are medians of six weeks', () => {
        const progress = build({
            rows: [
                row(50, { efficiency: 9, decoupling: 30 }),
                row(30, { efficiency: 1.1, decoupling: 4 }),
                row(8, { efficiency: 1.2, decoupling: 6 }),
                row(1, { efficiency: 1.5 }),
            ],
        })
        expect(week(progress)).toMatchObject({ efficiency: 1.2, decoupling: 5 })
    })
})

describe('max heart rate and hard running', () => {
    const goal = { event: 'Marathon', target: '3:10:00', weeklyDistanceM: 50000 }
    const estimates = (w: Week) => ({ threshold: w.threshold, vo2max: w.vo2max, predictionSec: w.predictionSec })
    const blank = { threshold: null, vo2max: null, predictionSec: null }
    /** Easy running, fastest at `speed`, with the heart rate it was run at. */
    const easy = (days: number, bpm: number, peakHr: number, speed = 2.9) =>
        row(days, {
            best: { 180: speed, 300: speed, 600: speed, 1200: speed, 1800: speed },
            peakHr,
            bestHr: { 180: bpm, 300: bpm, 600: bpm, 1200: bpm, 1800: bpm },
            hr: [[bpm, 3600, 3600 * speed]],
        })
    /** Two hard runs a week in the given weeks before today. */
    const hardWeeks = (from: number, to: number) =>
        Array.from({ length: from - to + 1 }, (_, i) => (to + i) * 7).flatMap(days =>
            efforts.map(({ analysis }, i) => row(days + 1 + i, { ...analysis, hr: [[165, 1200, 5000]] })),
        )

    test('one false reading changes nothing', () => {
        const rows = [...hardWeeks(30, 0), ...Array.from({ length: 30 }, (_, i) => easy(i * 7 + 4, 135, 150))]
        const before = build({ rows, goal })
        const after = build({ rows: [...rows, easy(20, 135, 215)], goal })
        expect(after.maxHr).toBe(190)
        expect(after.weeks.map(estimates)).toEqual(before.weeks.map(estimates))
        expect(estimates(week(after)).threshold).not.toBeNull()
        // The easy runs keep their zone.
        expect(week(after).zones).toEqual(week(before).zones)
    })

    test('a set max keeps an easy-only runner’s jogging out of the estimates', () => {
        const rows = Array.from({ length: 40 }, (_, i) => easy(i * 3, 140, 155))
        // Heart rate alone cannot show that 155 is not their max, so the page asks.
        expect(build({ rows, goal })).toMatchObject({ maxHr: 155, maxHrSource: 'EST' })
        const set = build({ rows, goal, maxHr: 190 })
        expect(set).toMatchObject({ maxHr: 190, maxHrSource: 'SET' })
        for (const w of set.weeks) expect(estimates(w)).toEqual(blank)
    })

    test('without a hard run in 90 days estimates are blank, not slower', () => {
        // Hard weeks until 15 weeks ago, then only easy running.
        const rows = [...hardWeeks(40, 15), ...Array.from({ length: 35 }, (_, i) => easy(i * 3, 138, 152))]
        const progress = build({ rows, goal })
        expect(progress.maxHr).toBe(190)
        expect(estimates(week(progress))).toEqual(blank)
        expect(week(progress).vo2Source).toBeNull()
        const fit = estimates(week(progress, 15 * 7 + 1))
        // No week in between shows a slow number either.
        for (const w of progress.weeks.slice(8)) {
            if (w.vo2max !== null) expect(w.vo2max).toBeGreaterThan(fit.vo2max! - 1e-6)
            if (w.predictionSec !== null) expect(w.predictionSec).toBeLessThan(fit.predictionSec! + 1e-6)
        }
        // A watch's own VO2max does not depend on hard running.
        expect(week(build({ rows, goal, health: [{ day: ago(2), vo2Max: 52 }] }))).toMatchObject({ vo2max: 52, vo2Source: 'DEVICE' })
    })

    test('a set max applies to the whole history, whatever was recorded', () => {
        const rows = [...hardWeeks(60, 0), row(400, { hr: [[165, 600, 0]] })]
        const progress = build({ rows, maxHr: 200 })
        // 77 to 88% of the way from 60 to 200.
        for (const w of progress.weeks) expect(w).toMatchObject({ thresholdHrLow: 168, thresholdHrHigh: 183 })
        expect(must(progress.weeks[0]).zones).not.toBeNull()
    })

    test('no agreed max leaves everything that needs one blank', () => {
        const progress = build({
            rows: [must(efforts[0]), row(10, { ...must(efforts[1]).analysis, peakHr: 170, hr: [[150, 600, 0]] })],
            goal,
        })
        expect(progress).toMatchObject({ maxHr: null, maxHrSource: null })
        expect(week(progress)).toMatchObject({ ...blank, zones: null, load: null, lt1: null, thresholdHrLow: null })
    })

    test('athletes without heart rate have no estimates', () => {
        const rows = efforts.map(({ analysis }, i) => row(i + 1, { ...analysis, bestHr: {}, peakHr: undefined }))
        expect(estimates(week(build({ rows, goal, maxHr: 190 })))).toEqual(blank)
    })
})

describe('cardiac cost', () => {
    // An hour over 10 km, so each beat a minute is 6 heartbeats a kilometre.
    const steady = (days: number, avgHr?: number, fields: Partial<Row> = {}) => row(days, { efficiency: 1.2 }, { avgHr, ...fields })

    test('is the median heartbeats per kilometre of steady runs over six weeks', () => {
        const progress = build({
            rows: [
                steady(42, 200),
                steady(41, 140),
                steady(8, 150),
                steady(1, 170),
                // Not steady, or without what the sum needs.
                row(2, {}, { avgHr: 100 }),
                steady(3),
                steady(4, 100, { distanceM: undefined }),
                steady(5, 100, { distanceM: 0 }),
            ],
        })
        expect(week(progress).cardiacCost).toBe(900)
    })

    test('halves the middle pair and is blank with no steady run', () => {
        expect(week(build({ rows: [steady(1, 140), steady(2, 150)] })).cardiacCost).toBe(870)
        expect(week(build({ rows: [row(1, {}, { avgHr: 150 })] })).cardiacCost).toBeNull()
    })

    test('is left out of a discipline whose profile has no formula for it', () => {
        const rows = [steady(1, 150, { sport: 'cycling' })]
        expect(week(build({ rows, discipline: 'ride' })).cardiacCost).toBeNull()
    })
})

describe('disciplines', () => {
    const rides = [
        row(1, { best: { ...best }, hr: [[150, 1800, 18000]], peakHr: 185, efficiency: 2 }, { sport: 'cycling', distanceM: 30000 }),
        row(2, { best: { ...best }, hr: [[120, 1800, 18000]], peakHr: 183 }, { sport: 'cycling', distanceM: 20000 }),
        row(3, { hr: [[120, 600, 1800]] }),
    ]

    test('a discipline without formulas gives distance and zones only', () => {
        const goal = { event: 'City 10K', target: '43:00', weeklyDistanceM: 50000 }
        const result = week(build({ discipline: 'ride', rows: rides, goal, health: [{ day: ago(1), vo2Max: 55 }] }))
        expect(result).toMatchObject({
            distanceM: 50000,
            durationSec: 10800,
            threshold: null,
            thresholdLow: null,
            lt1: null,
            vo2max: null,
            vo2Source: null,
            predictionSec: null,
        })
        expect(result.zones!.reduce((a, b) => a + b)).toBe(4200)
    })

    test('distance is the discipline while zones and load cover every sport', () => {
        const result = week(build({ rows: rides }))
        expect(result).toMatchObject({ distanceM: 10000, unknownLoad: 0, efficiency: null })
        expect(result.zones!.reduce((a, b) => a + b)).toBe(4200)
    })
})

describe('daily series', () => {
    test('fitness and fatigue are exponential averages and form is yesterday', () => {
        const progress = build({ rows: [row(1, { hr: [[120, 3600, 0]], peakHr: 180 })], maxHr: 180 })
        const load = (3600 / 60) * 0.5 * 0.64 * Math.exp(0.96)
        const slow = 1 - Math.exp(-1 / 42),
            fast = 1 - Math.exp(-1 / 7)
        expect(day(progress, 1).fitness).toBeCloseTo(load * slow)
        expect(day(progress, 1).form).toBeNull()
        expect(day(progress).fitness).toBeCloseTo(load * slow * (1 - slow))
        expect(day(progress).fatigue).toBeCloseTo(load * fast * (1 - fast))
        expect(day(progress).form).toBeCloseTo(load * slow - load * fast)
        expect(progress.building).toBe(true)
        expect(week(progress).load).toBeCloseTo(load)
    })

    test('building ends 42 days after the first load', () => {
        const rows = (days: number) => [row(days, { hr: [[120, 3600, 0]] })]
        expect(build({ rows: rows(41), maxHr: 180 }).building).toBe(true)
        expect(build({ rows: rows(42), maxHr: 180 }).building).toBe(false)
    })

    test('load uses the resting heart rate when it is known', () => {
        const rows = [row(0, { hr: [[120, 3600, 0]] })]
        const assumed = build({ rows, maxHr: 180 })
        const measured = build({ rows, maxHr: 180, health: [{ day: ago(5), restingHr: 40 }] })
        expect(assumed.restingAssumed).toBe(true)
        expect(measured.restingAssumed).toBe(false)
        expect(week(measured).load).toBeGreaterThan(week(assumed).load!)
    })

    test('the seven day resting heart rate needs three readings', () => {
        const progress = build({
            health: [
                { day: ago(6), restingHr: 50 },
                { day: ago(3), restingHr: 52 },
                { day: ago(0), restingHr: 54 },
            ],
        })
        expect(day(progress).restingHr7).toBe(52)
        expect(day(progress, 1).restingHr7).toBeNull()
    })

    test('the HRV band is the 60 days before the last seven', () => {
        const health = Array.from({ length: 21 }, (_, i) => ({ day: ago(i), hrvMs: i < 7 ? 100 : i % 2 ? 40 : 60 }))
        const progress = build({ health })
        const result = day(progress)
        expect(result.hrv7).toBe(100)
        expect((result.hrvLow! + result.hrvHigh!) / 2).toBeCloseTo(50)
        expect((result.hrvHigh! - result.hrvLow!) / 2).toBeCloseTo(10.38, 2)
        expect(day(progress, 1)).toMatchObject({ hrvLow: null, hrvHigh: null })
    })

    test('two sources on one day are combined', () => {
        const progress = build({
            health: [
                { day: today, restingHr: 50 },
                { day: today, hrvMs: 70 },
            ],
        })
        expect(day(progress)).toMatchObject({ restingHr: 50, hrv: 70 })
    })
})

describe('range', () => {
    test('older rows warm up the estimates without appearing', () => {
        const progress = build({ rows: [row(1200, { hr: [[120, 3600, 0]] }), row(1, { hr: [[120, 3600, 0]] })], maxHr: 180 })
        expect(progress.earliest).toBe(ago(1095))
        expect(must(progress.days[0]).day).toBe(ago(1095))
        expect(progress.days).toHaveLength(1096)
        expect(must(progress.weeks[0]).week <= ago(1095)).toBe(true)
        expect(must(progress.days[0]).fitness).toBeGreaterThan(0)
        expect(progress.building).toBe(false)
    })

    describe('of all years', () => {
        // Six years, with a higher resting heart rate in the past, and a workout on the last day that the three years' lead-in leaves out.
        const rows = [2190, 1700, 1461, 1460, 1300, 1100, 900, 500, 200, 100, 30, 9, 2].map((days, i) =>
            row(days, { hr: [[120 + i, 3600, 9000]], best, peakHr: 188, efficiency: 1.2 + i / 100 }),
        )
        const health = [2190, 2100, 1900, 1800, 1700, 1600, 1500, 1461, 900, 400, 3, 2, 1].map(days => ({
            day: ago(days),
            restingHr: days > 1460 ? 70 : 48,
        }))
        /** What the Worker reads for the three years. */
        const recent = <T extends { day: string }>(list: T[]) => list.filter(({ day }) => day >= ago(1460))

        test('it starts on the first day with data', () => {
            const all = build({ rows, health, all: true })
            expect(all.earliest).toBe(ago(2190))
            expect(must(all.days[0])).toMatchObject({ day: ago(2190), restingHr: 70 })
            expect(all.days).toHaveLength(2191)
            expect(week(all, 1700).distanceM).toBe(10000)
            expect(day(all, 1700).fitness).toBeGreaterThan(0)
        })

        test('the last three years have the same numbers as without the older ones', () => {
            const usual = build({ rows: recent(rows), health: recent(health) }),
                all = build({ rows, health, all: true })
            expect(all.days.slice(-usual.days.length)).toEqual(usual.days)
            expect(all.weeks.slice(-usual.weeks.length)).toEqual(usual.weeks)
            expect({ ...all, days: [], weeks: [], earliest: null }).toEqual({ ...usual, days: [], weeks: [], earliest: null })
        })

        test('coming back after years away reads the same too', () => {
            const back = [row(2100), row(2000), row(20), row(10)].map(item => ({ ...item, avgHr: 140 }))
            const usual = build({ rows: recent(back), maxHr: 188 }),
                all = build({ rows: back, maxHr: 188, all: true })
            expect(usual.building).toBe(true)
            expect(all.building).toBe(true)
            expect(all.days.slice(-usual.days.length)).toEqual(usual.days)
        })

        test('the years before keep their fitness up to where the last three begin', () => {
            // The same hour every other day for six years.
            const steady = Array.from({ length: 1095 }, (_, i) => row(2190 - 2 * i, null, { avgHr: 140 }))
            const { days } = build({ rows: steady, maxHr: 188, all: true })
            const level = must(days[600]).fitness!
            expect(level).toBeGreaterThan(20)
            for (const { fitness } of days.slice(600)) expect(Math.abs(fitness! / level - 1)).toBeLessThan(0.05)
        })

        test('it adds no empty years', () => {
            const short = { rows: rows.slice(-4), health: health.slice(-3) }
            expect(build({ ...short, all: true })).toEqual(build(short))
            expect(build({ all: true })).toEqual(build())
        })
    })

    test('a workout already on the next local day is included', () => {
        const progress = build({ rows: [row(-1, null)] })
        expect(progress.today).toBe(shift(today, 1))
        expect(progress.weeks.at(-1)!.distanceM).toBe(10000)
    })

    test('blocks and identity pass through', () => {
        const blocks = [{ id: 'b', name: 'Base', start: ago(30), end: ago(1) }]
        expect(build({ blocks })).toMatchObject({ athleteId: 'mia', discipline: 'run', today, blocks })
    })
})

test("weekly climbing is the discipline's elevation gain, unknown rather than zero when unrecorded", () => {
    const climbed = build({
        rows: [
            row(1, null, { elevationGainM: 120 }),
            row(1, null, { elevationGainM: 80 }),
            row(1, null, { sport: 'cycling', elevationGainM: 900 }),
        ],
    })
    expect(climbed.weeks.at(-1)!.elevationM).toBe(200)
    expect(build({ rows: [row(1, null)] }).weeks.at(-1)!.elevationM).toBeNull()
})

describe('formula set', () => {
    const rows = [row(0, { hr: [[120, 3600, 0]] }), row(200, { hr: [[140, 3600, 0]] })]

    test('changes training load over the whole history, and nothing else', () => {
        const made = (formulas?: 'men' | 'women') => build({ rows, maxHr: 180, formulas })
        const [unset, men, women] = [made(), made('men'), made('women')]
        expect([unset, men, women].map(p => p.formulas)).toEqual([null, 'men', 'women'])
        expect({ ...men, formulas: null }).toEqual(unset)
        for (const ago of [0, 200]) expect(week(women, ago).load!).toBeGreaterThan(week(men, ago).load! * 1.1)
        const without = (p: Progress) => ({
            ...p,
            formulas: null,
            weeks: p.weeks.map(w => ({ ...w, load: 0 })),
            days: p.days.map(d => ({ ...d, fitness: 0, fatigue: 0, form: 0 })),
        })
        expect(without(women)).toEqual(without(men))
    })
})
