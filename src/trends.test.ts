import { describe, expect, it } from 'vitest'
import type { Progress, Week } from './analysis/progress'
import { profiles } from './analysis/sports'
import { shift } from './metrics'
import {
    blockSpans,
    bunches,
    change,
    changeSentence,
    dateTicks,
    groupChanges,
    hoursMinutes,
    inRange,
    niceScale,
    paceScale,
    rollingAverage,
    hourTick,
} from './trends'
import { must } from './testing'

const pace = { name: 'Threshold pace', weeks: 12, better: 'lower' as const, format: (d: number) => Math.round(d) + ' s/km' }

describe('changeSentence', () => {
    it('says a falling pace is faster', () => {
        expect(
            changeSentence(
                [
                    { day: '2026-09-28', value: 260 },
                    { day: '2026-12-21', value: 252 },
                ],
                pace,
            ),
        ).toBe('Threshold pace is 8 s/km faster than 12 weeks ago')
    })

    it('says a rising pace is slower', () => {
        expect(
            changeSentence(
                [
                    { day: '2026-09-28', value: 252 },
                    { day: '2026-12-21', value: 260 },
                ],
                pace,
            ),
        ).toBe('Threshold pace is 8 s/km slower than 12 weeks ago')
    })

    it('takes its own words for values that are not speeds', () => {
        const options = { ...pace, name: 'Resting HR', words: ['lower', 'higher'] as const, format: (d: number) => d + ' bpm' }
        expect(
            changeSentence(
                [
                    { day: '2026-09-28', value: 50 },
                    { day: '2026-12-21', value: 47 },
                ],
                options,
            ),
        ).toBe('Resting HR is 3 bpm lower than 12 weeks ago')
        expect(
            changeSentence(
                [
                    { day: '2026-09-28', value: 40 },
                    { day: '2026-12-21', value: 42 },
                ],
                { name: 'VO2max', weeks: 12, better: 'higher', format: d => String(d) },
            ),
        ).toBe('VO2max is 2 higher than 12 weeks ago')
    })

    it('says nothing unless both ends have a value', () => {
        expect(
            changeSentence(
                [
                    { day: '2026-09-28', value: null },
                    { day: '2026-12-21', value: 252 },
                ],
                pace,
            ),
        ).toBeUndefined()
        expect(
            changeSentence(
                [
                    { day: '2026-09-28', value: 260 },
                    { day: '2026-12-21', value: null },
                ],
                pace,
            ),
        ).toBeUndefined()
        expect(changeSentence([{ day: '2026-12-21', value: 252 }], pace)).toBeUndefined()
        expect(changeSentence([], pace)).toBeUndefined()
    })

    it('calls a change that rounds to nothing unchanged', () => {
        expect(
            changeSentence(
                [
                    { day: '2026-09-28', value: 252.2 },
                    { day: '2026-12-21', value: 252 },
                ],
                pace,
            ),
        ).toBe('Threshold pace is unchanged from 12 weeks ago')
    })

    it('gives the signed difference for other uses', () => {
        expect(
            change(
                [
                    { day: '2026-09-28', value: 260 },
                    { day: '2026-12-21', value: 252 },
                ],
                12,
            ),
        ).toBe(-8)
    })
})

const week = (day: string, value: number | null) => ({ week: day, value })

describe('series', () => {
    it('averages four complete weeks and leaves the current one out', () => {
        const weeks = [
            week('2026-11-23', 10),
            week('2026-11-30', 20),
            week('2026-12-07', 0),
            week('2026-12-14', 30),
            week('2026-12-21', 99),
        ]
        expect(rollingAverage(weeks, w => w.value, '2026-12-23').map(p => p.value)).toEqual([null, null, null, 15])
    })

    it('leaves an average blank when a week in it is unknown', () => {
        const weeks = [week('2026-11-23', 10), week('2026-11-30', null), week('2026-12-07', 10), week('2026-12-14', 10)]
        expect(rollingAverage(weeks, w => w.value, '2026-12-23').at(-1)?.value).toBeNull()
    })

    it('keeps the weeks that reach into the range', () => {
        const days = [{ day: '2026-11-09' }, { day: '2026-11-16' }, { day: '2026-11-23' }, { day: '2026-12-21' }]
        expect(inRange(days, d => d.day, '2026-12-23', '1M', 7).map(d => d.day)).toEqual(['2026-11-23', '2026-12-21'])
        expect(inRange(days, d => d.day, '2026-12-23', '1M', 1).map(d => d.day)).toEqual(['2026-12-21'])
        expect(inRange(days, d => d.day, '2026-12-23', '6M', 7)).toHaveLength(4)
        expect(inRange([{ day: '1999-01-04' }, ...days], d => d.day, '2026-12-23', 'All', 7)).toHaveLength(5)
    })
})

describe('blockSpans', () => {
    const weeks = ['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21']
    const block = (id: string, start: string, end: string) => ({ id, name: id, start, end })

    it('covers the weeks a block touches', () => {
        expect(blockSpans([block('a', '2026-12-09', '2026-12-15')], weeks)).toMatchObject([{ from: '2026-12-07', to: '2026-12-14' }])
    })

    it('clips a block to the range and drops one outside it', () => {
        expect(
            blockSpans(
                [block('a', '2026-08-01', '2026-12-01'), block('b', '2027-02-01', '2027-03-01'), block('c', '2026-01-01', '2026-02-01')],
                weeks,
            ),
        ).toEqual([{ id: 'a', name: 'a', start: '2026-08-01', end: '2026-12-01', from: '2026-11-30', to: '2026-11-30' }])
    })

    it('has nothing to show without weeks', () => {
        expect(blockSpans([block('a', '2026-12-09', '2026-12-15')], [])).toEqual([])
    })
})

describe('axes', () => {
    it('gives round clock ticks around pace values', () => {
        const { domain, ticks } = niceScale([247, 263], { time: true })
        expect(ticks).toEqual([245, 250, 255, 260, 265])
        expect(domain[0]).toBeLessThanOrEqual(247)
        expect(domain[1]).toBeGreaterThanOrEqual(263)
        expect(ticks.every(t => t % 5 === 0)).toBe(true)
    })

    it('starts bars at zero and handles one value or none', () => {
        expect(niceScale([12, 47], { zero: true }).domain[0]).toBe(0)
        expect(niceScale([50, 50]).domain[0]).toBeLessThan(50)
        expect(niceScale([], { zero: true }).domain).toEqual([0, 1])
        expect(niceScale([0, 0], { zero: true }).ticks.every(Number.isFinite)).toBe(true)
    })

    it('labels days in a short range and months in a long one', () => {
        const days = Array.from({ length: 26 }, (_, i) => new Date(Date.UTC(2026, 5, 29 + 7 * i)).toISOString().slice(0, 10))
        const half = dateTicks(days, 6)
        expect(half.ticks.length).toBeGreaterThan(2)
        expect(half.ticks.length).toBeLessThanOrEqual(6)
        const labels = half.ticks.map(half.format)
        expect(new Set(labels).size).toBe(labels.length)
        expect(labels).toContain('Sep')

        const short = dateTicks(days.slice(-5), 6)
        expect(short.format(must(short.ticks[0]))).toMatch(/^[A-Z][a-z]{2} \d+$/)

        const long = dateTicks(['2024-01-01', '2024-07-01', '2025-01-06', '2025-07-07', '2026-01-05', '2026-12-21'], 6)
        expect(long.format('2025-01-06')).toBe('Jan 2025')
    })

    it('labels single years in a range of many, evenly and never more than there is room for', () => {
        for (const years of [5, 8, 11, 20, 27, 57]) {
            const months = Array.from({ length: years * 12 }, (_, i) => new Date(Date.UTC(2027 - years, i, 3)).toISOString().slice(0, 10))
            for (const most of [3, 6, 8]) {
                const { ticks, format } = dateTicks(months, most),
                    labels = ticks.map(format)
                expect(labels.length, `${years} years, ${most}`).toBeLessThanOrEqual(most)
                expect(labels.length, `${years} years, ${most}`).toBeGreaterThan(1)
                expect(labels.every(label => /^\d{4}$/.test(label))).toBe(true)
                expect(new Set(labels.slice(1).map((label, i) => Number(label) - Number(labels[i]))).size).toBeLessThanOrEqual(1)
            }
        }
    })
})

describe('bunches', () => {
    const every = (step: number, count: number, first = '2015-12-28') => Array.from({ length: count }, (_, i) => shift(first, i * step))

    it('leaves four years as they are', () => {
        expect(bunches(every(7, 208))).toBeNull()
        expect(bunches(every(1, 1460))).toBeNull()
        expect(bunches([])).toBeNull()
    })

    it('puts weeks into the month of their Monday', () => {
        const weeks = every(7, 260),
            found = bunches(weeks)!
        expect(found.unit).toBe('month')
        // December has its last Monday only, and January 2016 has four.
        expect(found.groups.slice(0, 3)).toEqual([
            [0, 1],
            [1, 5],
            [5, 10],
        ])
        expect(found.groups.at(-1)![1]).toBe(260)
        expect(found.groups.length).toBeLessThan(62)
    })

    it('puts days into weeks', () => {
        // A Thursday.
        const found = bunches(every(1, 2000, '2015-12-31'))!
        expect(found.unit).toBe('week')
        expect(found.groups.slice(0, 2)).toEqual([
            [0, 4],
            [4, 11],
        ])
    })
})

describe('units', () => {
    it('takes pace or speed from the sport profile', () => {
        const run = paceScale(profiles.run, 'km')
        expect(run).toMatchObject({ noun: 'pace', better: 'lower', reversed: true })
        expect(run.format(run.from(4))).toBe('4:10 /km')
        const miles = paceScale(profiles.run, 'mi')
        expect(miles.format(miles.from(4))).toBe('6:42 /mi')
        const swim = paceScale(profiles.swim, 'km')
        expect(swim.format(swim.from(1.25))).toBe('1:20 /100m')
        const ride = paceScale(profiles.ride, 'km')
        expect(ride).toMatchObject({ noun: 'speed', better: 'higher', reversed: false })
        expect(ride.format(ride.from(10))).toBe('36.0 km/h')
    })

    it('writes hours and minutes', () => {
        expect([hoursMinutes(0), hoursMinutes(2700), hoursMinutes(3900), hoursMinutes(7199)]).toEqual(['0m', '45m', '1h 05m', '2h 00m'])
    })
})

describe('groupChanges', () => {
    /** Sixteen full weeks ending on Sunday 2026-12-20: the fourth is 12 weeks before the last, and has a 4-week average. */
    function series(value: (i: number) => Partial<Week>, more: Partial<Progress> = {}): Progress {
        const today = '2026-12-20'
        const weeks = Array.from(
            { length: 16 },
            (_, i) =>
                ({
                    week: shift('2026-08-31', 7 * i),
                    threshold: null,
                    vo2max: null,
                    vo2Source: null,
                    predictionSec: null,
                    distanceM: null,
                    ...value(i),
                }) as Week,
        )
        return {
            today,
            discipline: 'run',
            weeks,
            maxHr: 190,
            hidden: [],
            goal: { event: 'Marathon', raceDistanceM: 42195 },
            ...more,
        } as Progress
    }
    const moving = series(i => ({
        threshold: 3.8 + i * 0.025,
        vo2max: 50 + i * 0.1,
        vo2Source: 'EST',
        predictionSec: 12_000 - i * 20,
        distanceM: 40_000 + i * 1000,
    }))

    it('says how far each marker moved against the athlete’s own past', () => {
        expect(groupChanges(moving, 'km')).toEqual({
            threshold: { text: '19 s/km faster', improved: true },
            vo2max: { text: '1.2 higher', improved: true },
            race: { text: '2.0% faster', improved: true },
            // Four-week averages, and more distance is not by itself better.
            volume: { text: '12.0 km more', improved: null },
        })
    })

    it('reads a decline without judging distance', () => {
        const found = groupChanges(
            series(i => ({
                threshold: 4 - i * 0.02,
                predictionSec: 12_000 + i * 10,
                distanceM: 52_000 - i * 1000,
            })),
            'mi',
        )
        expect(found.threshold).toEqual({ text: expect.stringMatching(/^\d+ s\/mi slower$/), improved: false })
        expect(found.race).toEqual({ text: '1.0% slower', improved: false })
        expect(found.volume).toEqual({ text: '7.5 mi less', improved: null })
    })

    it('does not guess why an estimate is blank when the reason is not shared', () => {
        const unexplained = { missing: 'No estimate in the last 90 days' }
        const heart = groupChanges(
            series(() => ({}), { maxHr: null, hidden: ['heartRate'] }),
            'km',
        )
        expect([heart.threshold, heart.vo2max, heart.race]).toEqual([unexplained, unexplained, unexplained])
        // Predictions are shared, but not the race they are for.
        expect(
            groupChanges(
                series(() => ({}), { goal: null, hidden: ['goal'] }),
                'km',
            ).race,
        ).toEqual(unexplained)
        // Without VO2max there is no telling some hard running from none.
        expect(
            groupChanges(
                series(() => ({}), { hidden: ['vo2max'] }),
                'km',
            ).threshold,
        ).toEqual({ missing: 'Not enough hard running in the last 90 days' })
    })

    it('says what is missing instead of a change, never zero or a decline', () => {
        const none = { missing: 'No hard run in the last 90 days' }
        const volume = { missing: 'Not enough weeks with distance' }
        expect(
            groupChanges(
                series(() => ({})),
                'km',
            ),
        ).toEqual({ threshold: none, vo2max: none, race: none, volume })
        // Fit 12 weeks ago, and only easy running since.
        const stopped = series(i => (i > 12 ? {} : { threshold: 4, vo2max: 50, vo2Source: 'EST', predictionSec: 12_000 }))
        expect(groupChanges(stopped, 'km')).toEqual({ threshold: none, vo2max: none, race: none, volume })
        const before = { missing: 'No estimate from 12 weeks ago' }
        const late = series(i => (i < 4 ? {} : { threshold: 4, vo2max: 50, vo2Source: 'EST', distanceM: 30_000, predictionSec: 12_000 }))
        expect(groupChanges(late, 'km')).toEqual({ threshold: before, vo2max: before, race: before, volume })
    })

    it('tells apart one hard run, no max heart rate, no race and a sport without estimates', () => {
        const one = series(() => ({ vo2max: 50, vo2Source: 'EST', predictionSec: 12_000 }))
        expect(groupChanges(one, 'km').threshold).toEqual({ missing: 'Not enough hard running in the last 90 days' })
        const heartless = { missing: 'No max heart rate' }
        expect(
            groupChanges(
                series(() => ({}), { maxHr: null }),
                'km',
            ),
        ).toMatchObject({ threshold: heartless, vo2max: heartless, race: heartless })
        expect(
            groupChanges(
                series(() => ({}), { goal: null }),
                'km',
            ).race,
        ).toEqual({ missing: 'No race goal' })
        const spartan = { event: 'Spartan', raceDistanceM: null } as Progress['goal']
        expect(
            groupChanges(
                series(() => ({}), { goal: spartan }),
                'km',
            ).race,
        ).toEqual({ missing: 'No race distance' })
        expect(
            groupChanges(
                series(() => ({}), { discipline: 'ride' }),
                'km',
            ).threshold,
        ).toEqual({ missing: 'Not estimated for cycling' })
    })

    it('calls an unmoved marker unchanged', () => {
        expect(
            groupChanges(
                series(() => ({ threshold: 4 })),
                'km',
            ).threshold,
        ).toEqual({ text: 'Unchanged', improved: null })
    })

    it('does not compare a device VO2max with an estimate', () => {
        const switched = series(i => ({ vo2max: 50 + i, vo2Source: i < 6 ? 'EST' : 'DEVICE' }))
        expect(groupChanges(switched, 'km').vo2max).toEqual({ missing: 'No device value from 12 weeks ago' })
    })
})

it('labels a light week’s zone axis in minutes, never as a fraction of an hour', () => {
    const { ticks } = niceScale([0, 2400], { zero: true, time: true, steps: 2 })
    expect(ticks.map(hourTick)).toEqual(['0', '20m', '40m'])
    expect([3600, 5400, 14400].map(hourTick)).toEqual(['1h', '1h 30m', '4h'])
})

describe('with nothing to draw', () => {
    it('has no ticks, no spans and no scale to fail on', () => {
        expect(dateTicks([], 6).ticks).toEqual([])
        expect(blockSpans([{ id: 'b', name: 'Base', start: '2026-01-01', end: '2026-02-01' }], [])).toEqual([])
        expect(niceScale([], { zero: true }).ticks).toEqual([0, 0.25, 0.5, 0.75, 1])
        // A value that is not a number is left out, as if it had not been recorded.
        expect(niceScale([Number.NaN, 5, 5], {}).domain[0]).toBeLessThan(5)
    })

    it('spans the weeks a block touches, no more', () => {
        const weeks = ['2026-01-05', '2026-01-12', '2026-01-19', '2026-01-26']
        const block = { id: 'b', name: 'Build', start: '2026-01-14', end: '2026-01-20' }
        expect(blockSpans([block], weeks)).toEqual([{ ...block, from: '2026-01-12', to: '2026-01-19' }])
    })
})
