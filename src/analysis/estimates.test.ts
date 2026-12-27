import { describe, expect, test } from 'vitest'
import * as estimates from './estimates'
import { hardEfforts, lt1, maxHr, parseTarget, trimp, trimpWeights, zoneSeconds, type Heart, type Row } from './estimates'
import { profiles, vdot, type SportProfile } from './sports'
import type { WorkoutAnalysis } from './workout'

const run = profiles.run
const today = '2026-12-20'

/** A heart rate well into the reserve for every effort given. */
const hard = (best: WorkoutAnalysis['best'] = {}, bpm = 175) => Object.fromEntries(Object.keys(best).map(t => [t, bpm]))
const heart = { max: 190, rest: 50 }

// Estimates take only what passed the hard-effort rule, so each is tested through it.
const criticalSpeed = (rows: Row[], asOf: string, profile: SportProfile, by: Heart | undefined) =>
    estimates.criticalSpeed(hardEfforts(rows, asOf, profile, by), profile)
const vo2maxEstimate = (rows: Row[], asOf: string, profile: SportProfile, by: Heart | undefined = heart) =>
    estimates.vo2maxEstimate(hardEfforts(rows, asOf, profile, by), profile)
const predictSeconds = (rows: Row[], asOf: string, distanceM: number, profile: SportProfile, by: Heart | undefined = heart) =>
    estimates.predictSeconds(hardEfforts(rows, asOf, profile, by), distanceM, profile)

function row(analysis: Partial<WorkoutAnalysis> = {}, fields: Partial<Row> = {}): Row {
    return {
        day: today,
        sport: 'road_run',
        durationSec: 3600,
        analysis: { version: 1, best: {}, bestPower: {}, bestHr: hard(analysis.best), hr: [], missing: [], ...analysis },
        ...fields,
    }
}

/** Best speeds that lie on distance = 4 t + 200. */
const onLine = (...windows: number[]) => ({ best: Object.fromEntries(windows.map(t => [t, (4 * t + 200) / t])) })

describe('max heart rate', () => {
    const peaks = (...values: number[]) => values.map(peakHr => row({ peakHr }))

    test('is the highest peak of the past year over every sport that another workout supports', () => {
        const rows = [
            row({ peakHr: 184 }),
            row({ peakHr: 188 }, { sport: 'cycling' }),
            row({ peakHr: 199 }, { day: '2025-12-20' }),
            row({ peakHr: 199 }, { day: '2025-12-19' }),
            row({ peakHr: 210 }, { day: '2026-12-21' }),
            row({ peakHr: 210 }, { day: '2026-12-22' }),
        ]
        expect(maxHr(rows, today)).toBe(188)
    })

    test('passes over a reading no other workout comes within 5 bpm of', () => {
        expect(maxHr(peaks(150, 215, 186, 189), today)).toBe(189)
        expect(maxHr(peaks(190, 185), today)).toBe(190)
        expect(maxHr(peaks(190, 184, 170, 166), today)).toBe(170)
    })

    test('is unknown when no two workouts agree', () => {
        expect(maxHr(peaks(190, 184, 178), today)).toBeUndefined()
        expect(maxHr(peaks(190), today)).toBeUndefined()
        // Support from outside the year does not count.
        expect(maxHr([row({ peakHr: 190 }), row({ peakHr: 190 }, { day: '2025-12-20' })], today)).toBeUndefined()
    })

    test('is unknown without heart rate', () => {
        const summary: Row = { day: today, sport: 'road_run', durationSec: 60 }
        expect(maxHr([row(), summary], today)).toBeUndefined()
    })
})

describe('the hard-effort rule', () => {
    // 77% of the way from 50 to 190 is 157.8.
    const at = (bpm?: number) => [180, 600, 1200].map(t => row({ ...onLine(t), bestHr: bpm === undefined ? {} : { [t]: bpm } }))

    test('is the same for threshold, VO2max and race time', () => {
        for (const [bpm, counts] of [
            [158, true],
            [157, false],
            [undefined, false],
        ] as const) {
            const rows = at(bpm)
            for (const value of [
                criticalSpeed(rows, today, run, heart),
                vo2maxEstimate(rows, today, run),
                predictSeconds(rows, today, 10000, run),
            ])
                expect(value !== undefined, String(bpm)).toBe(counts)
        }
    })

    test('has nothing to judge by without a usable max heart rate', () => {
        expect(hardEfforts(at(180), today, run, undefined)).toEqual([])
    })

    test('looks at the heart rate of each window, not of the workout', () => {
        const rows = [row({ best: { 300: 5, 1200: 4 }, bestHr: { 300: 170, 1200: 150 } })]
        expect(hardEfforts(rows, today, run, heart)).toMatchObject([{ seconds: 300, speed: 5 }])
    })
})

test('without a race the rule is what it was before races could be marked', () => {
    // The rule as it stood, beside the one that knows of races.
    const before = (rows: Row[], profile: SportProfile, by: Heart | undefined) => {
        if (!by) return []
        const floor = by.rest + 0.77 * (by.max - by.rest)
        return rows
            .filter(({ day, treadmill, sport }) => day > '2026-09-21' && day <= today && !treadmill && profile.effortSports.includes(sport))
            .flatMap(({ analysis }, workout) =>
                Object.entries(analysis!.best).flatMap(([seconds, speed]) =>
                    (analysis!.bestHr[Number(seconds) as 300] ?? 0) >= floor ? [{ workout, seconds: Number(seconds), speed }] : [],
                ),
            )
    }
    const sports = ['road_run', 'track_run', 'trail_run', 'swimming', 'cycling'] as const
    const rows = Array.from({ length: 400 }, (_, i) =>
        row(
            {
                best: { 300: 3 + (i % 17) / 10, 600: 3, 1200: 2 + (i % 5) / 10 },
                bestHr: { 300: 130 + (i % 60), 1200: 120 + ((i * 7) % 70) },
            },
            {
                sport: sports[i % 5],
                treadmill: i % 11 === 0,
                day: new Date(Date.parse(today) - (i % 130) * 86_400_000).toISOString().slice(0, 10),
            },
        ),
    )
    for (const profile of [run, profiles.swim, profiles.ride])
        for (const by of [heart, { max: 175, rest: 60 }, undefined])
            expect(hardEfforts(rows, today, profile, by)).toEqual(before(rows, profile, by))
    expect(before(rows, run, heart).length).toBeGreaterThan(50)
})

describe('a workout marked as a race', () => {
    const best = { best: { 300: 5, 1200: 4.5 } }
    const efforts = [
        { seconds: 300, speed: 5 },
        { seconds: 1200, speed: 4.5 },
    ]

    test('counts whatever the heart rate was, and without one', () => {
        for (const bestHr of [{ 300: 120, 1200: 110 }, {}]) {
            const rows = [row({ ...best, bestHr }, { race: true })]
            expect(hardEfforts(rows, today, run, heart)).toMatchObject(efforts)
            expect(hardEfforts([row({ ...best, bestHr })], today, run, heart)).toEqual([])
        }
        // Also when nothing is known of the athlete's heart, or the analysis is from before it kept heart rates.
        expect(hardEfforts([row(best, { race: true })], today, run, undefined)).toMatchObject(efforts)
        expect(hardEfforts([row({ ...best, bestHr: undefined }, { race: true })], today, run, heart)).toMatchObject(efforts)
    })

    test('keeps the other rules: outdoor, recent, and of a sport whose speed counts', () => {
        for (const fields of [{ treadmill: true }, { day: '2026-09-20' }, { day: '2026-12-21' }, { sport: 'trail_run' }] as Partial<Row>[])
            expect(hardEfforts([row(best, { race: true, ...fields })], today, run, heart)).toEqual([])
        expect(predictSeconds([row({ best: { 300: 5 } }, { race: true })], today, 10000, run)).toBeUndefined()
        expect(hardEfforts([{ day: today, sport: 'road_run', durationSec: 1200, race: true }], today, run, heart)).toEqual([])
    })
})

describe('critical speed', () => {
    test('one workout may hold every best when two were hard enough', () => {
        const race = row(onLine(180, 600, 1200))
        const tempo = row({ best: { 600: 4 } })
        expect(criticalSpeed([race, tempo], today, run, heart)).toBeCloseTo(4)
    })
    test('is the slope of distance over time', () => {
        expect(criticalSpeed([row(onLine(180, 600)), row(onLine(1200))], today, run, heart)).toBeCloseTo(4)
    })

    test('needs two workouts and three durations', () => {
        expect(criticalSpeed([row(onLine(180, 600, 1200))], today, run, heart)).toBeUndefined()
        expect(criticalSpeed([row(onLine(180)), row(onLine(600))], today, run, heart)).toBeUndefined()
    })

    test('ignores windows outside three to thirty minutes', () => {
        const rows = [row({ best: { 60: 9, ...onLine(180, 600).best } }), row({ best: { ...onLine(1200).best, 3600: 1 } })]
        expect(criticalSpeed(rows, today, run, heart)).toBeCloseTo(4)
    })

    test('accepts equal speeds and rejects a fit that rises with duration', () => {
        const equal = [row({ best: { 180: 3.3, 300: 3.3 } }), row({ best: { 600: 3.3 } })]
        expect(criticalSpeed(equal, today, run, heart)).toBeCloseTo(3.3)
        const rising = [row({ best: { 180: 2, 300: 3 } }), row({ best: { 600: 4 } })]
        expect(criticalSpeed(rising, today, run, heart)).toBeUndefined()
    })

    test('uses only recent outdoor efforts of the discipline', () => {
        const short = row(onLine(180, 600))
        for (const other of [
            row(onLine(1200), { day: '2026-09-21' }),
            row(onLine(1200), { sport: 'trail_run' }),
            row(onLine(1200), { treadmill: true }),
            row(onLine(1200), { sport: 'cycling' }),
        ])
            expect(criticalSpeed([short, other], today, run, heart)).toBeUndefined()
        expect(criticalSpeed([short, row(onLine(1200), { day: '2026-09-22' })], today, run, heart)).toBeCloseTo(4)
    })

    test('is blank for a discipline without a threshold formula', () => {
        const rides = [row(onLine(180, 600), { sport: 'cycling' }), row(onLine(1200), { sport: 'cycling' })]
        expect(criticalSpeed(rides, today, profiles.ride, heart)).toBeUndefined()
    })
})

describe('estimated VO2max', () => {
    test('is the highest over efforts of five minutes or more', () => {
        const rows = [row({ best: { 180: 6, 300: 4.5 } }), row({ best: { 1200: 4.4 } })]
        expect(vo2maxEstimate(rows, today, run)).toBeCloseTo(Math.max(vdot(4.5, 300), vdot(4.4, 1200)))
        expect(vo2maxEstimate([row({ best: { 180: 6 } })], today, run)).toBeUndefined()
        expect(vo2maxEstimate(rows, today, profiles.ride)).toBeUndefined()
    })
})

describe('first threshold', () => {
    test('is the pace at about 70 percent of heart-rate reserve', () => {
        // 70% of the way from 50 to 190 is 148.
        const rows = [
            row({
                hr: [
                    [144, 900, 9000],
                    [145, 300, 900],
                    [151, 300, 1200],
                    [152, 900, 9000],
                ],
            }),
        ]
        expect(lt1(rows, today, heart, run)).toEqual({ hr: 148, speed: 3.5 })
    })

    test('skips time that had no speed', () => {
        const rows = [
            row({
                hr: [
                    [147, 500, 1500],
                    [148, 5000, 0],
                    [149, 100, 300],
                ],
            }),
        ]
        expect(lt1(rows, today, heart, run)).toEqual({ hr: 148, speed: 3 })
    })

    test('needs ten minutes of moving time at that heart rate', () => {
        expect(
            lt1(
                [
                    row({
                        hr: [
                            [148, 599, 1800],
                            [149, 5000, 0],
                        ],
                    }),
                ],
                today,
                heart,
                run,
            ),
        ).toBeUndefined()
    })

    test('leaves out other disciplines, trails and treadmills', () => {
        const hr: WorkoutAnalysis['hr'] = [[148, 900, 2700]]
        const rows = [row({ hr }, { sport: 'cycling' }), row({ hr }, { sport: 'trail_run' }), row({ hr }, { treadmill: true })]
        expect(lt1(rows, today, heart, run)).toBeUndefined()
        expect(lt1([row({ hr }, { sport: 'cycling' })], today, heart, profiles.ride)).toBeUndefined()
    })
})

describe('zones and load', () => {
    test('zones follow the heart-rate reserve table', () => {
        // With rest 100 and max 200, a beat above rest is one percent of reserve.
        const bins: WorkoutAnalysis['hr'] = [
            [161, 1, 0],
            [162, 2, 0],
            [170, 4, 0],
            [173, 8, 0],
            [176, 16, 0],
            [177, 32, 0],
            [188, 64, 0],
        ]
        expect(zoneSeconds(bins, { max: 200, rest: 100 })).toEqual([1, 2, 4, 24, 32, 64])
    })

    test('load is summed over the bins', () => {
        expect(trimp(row({ hr: [[120, 3600, 0]] }), 180, 60)).toBeCloseTo(50.14, 1)
    })

    test('load falls back to the average heart rate', () => {
        expect(trimp(row({}, { avgHr: 120 }), 180, 60)).toBeCloseTo(50.14, 1)
        expect(trimp({ day: today, sport: 'strength', durationSec: 3600, avgHr: 120 }, 180, 60)).toBeCloseTo(50.14, 1)
    })

    test('load is unknown without heart rate or a usable range', () => {
        expect(trimp(row(), 180, 60)).toBeUndefined()
        expect(trimp(row({ hr: [[120, 3600, 0]] }), 60, 60)).toBeUndefined()
    })

    test('heart rate below rest or above max is clamped', () => {
        expect(trimp(row({}, { avgHr: 50 }), 180, 60)).toBe(0)
        expect(trimp(row({}, { avgHr: 200 }), 180, 60)).toBe(trimp(row({}, { avgHr: 180 }), 180, 60))
    })

    test('uses the constants published for women when given them', () => {
        // Half of reserve for an hour: 60 × 0.5 × 0.86 × e^(1.67 × 0.5).
        const hour = row({ hr: [[120, 3600, 0]] })
        expect(trimp(hour, 180, 60, trimpWeights.women)).toBeCloseTo(59.47, 1)
        expect(trimp(hour, 180, 60, trimpWeights.men)).toBe(trimp(hour, 180, 60))
    })
})

describe('race prediction', () => {
    test('is the Riegel time of the best long effort', () => {
        const seconds = predictSeconds([row({ best: { 300: 9, 1200: 4 } })], today, 10000, run)!
        expect(Math.abs(seconds - 2612)).toBeLessThan(2)
    })

    test('is blank without a suitable effort or formula', () => {
        expect(predictSeconds([row({ best: { 300: 4 } })], today, 10000, run)).toBeUndefined()
        expect(predictSeconds([row({ best: { 1200: 4 } }, { day: '2026-09-01' })], today, 10000, run)).toBeUndefined()
        expect(predictSeconds([row({ best: { 1200: 8 } }, { sport: 'cycling' })], today, 10000, profiles.ride)).toBeUndefined()
    })
})

test('a race target is read as a time', () => {
    const cases: [string, number | undefined, number | undefined][] = [
        ['3:10:00', undefined, 11400],
        ['43:00', undefined, 2580],
        ['4:12', 1500, 252],
        [' 3:10 ', 42195, 11400],
        ['1:30', 21097.5, 5400],
        ['95:00', 21097.5, 5700],
        ['3:10', undefined, 190],
        ['top ten', 42195, undefined],
        ['3:75', undefined, undefined],
        ['0:00', undefined, undefined],
        ['3', 42195, undefined],
    ]
    for (const [target, distance, seconds] of cases) expect(parseTarget(target, distance), target).toBe(seconds)
})
