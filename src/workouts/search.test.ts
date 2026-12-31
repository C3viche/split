import { describe, expect, it } from 'vitest'
import type { Sport } from '../data'
import type { WorkoutRow } from './rows'
import { must } from '../testing'
import { bins, emptySearch, find, inUnit, loosen, sorted, valueOf, withKind, type Range, type Search } from './search'

const mile = 1609.344
let made = 0
const row = (extra: Partial<WorkoutRow> = {}): WorkoutRow => ({
    id: 'w' + ++made,
    day: '2026-06-01',
    minute: 420,
    sport: 'road_run',
    durationSec: 3000,
    distanceM: 10_000,
    ...extra,
})
const search = (extra: Partial<Search> = {}): Search => ({ ...emptySearch(null), kind: 'all', ...extra })
const range = (least: number | null, most: number | null): Range => ({ least, most })
const idsOf = (rows: WorkoutRow[]) => rows.map(row => row.id)

describe('what a workout reads', () => {
    it('is each measure as the list shows it', () => {
        const run = row({ distanceM: 9.96 * mile, durationSec: 4800.4, elevationGainM: 100, avgHr: 151, minute: 390 })
        expect(valueOf(run, 'distance', 'mi')).toBe(10)
        expect(valueOf(run, 'distance', 'km')).toBe(16)
        expect(valueOf(run, 'pace', 'mi')).toBe(482)
        expect(valueOf(run, 'pace', 'km')).toBe(299)
        expect(valueOf(run, 'time', 'mi')).toBe(4800)
        expect(valueOf(run, 'climb', 'mi')).toBe(328)
        expect(valueOf(run, 'climb', 'km')).toBe(100)
        expect(valueOf(run, 'heartRate', 'mi')).toBe(151)
        expect(valueOf(run, 'hour', 'mi')).toBe(6.5)
    })
    it('reads swims per 100 m and rides as a speed', () => {
        const swim = row({ sport: 'swimming', distanceM: 2000, durationSec: 2400 })
        expect(valueOf(swim, 'pace', 'mi')).toBe(120)
        const ride = row({ sport: 'cycling', distanceM: 30_000, durationSec: 3600 })
        expect(valueOf(ride, 'pace', 'km')).toBe(30)
        expect(valueOf(ride, 'pace', 'mi')).toBe(18.6)
    })
    it('prefers the pace the watch gave', () => {
        expect(valueOf(row({ avgPaceSecPerKm: 290 }), 'pace', 'km')).toBe(290)
    })
    it('is null for what was not recorded, or is not about covering ground', () => {
        const bare = row({ distanceM: undefined, sport: 'yoga' })
        for (const measure of ['distance', 'pace', 'climb', 'heartRate'] as const) expect(valueOf(bare, measure, 'mi')).toBeNull()
        expect(valueOf(row({ sport: 'strength', distanceM: 12 }), 'distance', 'mi')).toBeNull()
        expect(valueOf(row({ sport: 'hiking' }), 'pace', 'mi')).toBeNull()
    })
})

describe('finding', () => {
    it('keeps a run that reads 10.0 mi and leaves out one that reads 9.9', () => {
        const reads10 = row({ distanceM: 9.951 * mile }),
            reads9 = row({ distanceM: 9.949 * mile }),
            reads14 = row({ distanceM: 14.049 * mile }),
            beyond = row({ distanceM: 14.051 * mile })
        const { found } = find([reads10, reads9, reads14, beyond], search({ ranges: { distance: range(10, 14) } }), 'mi')
        expect(found).toEqual([reads10, reads14])
    })
    it('counts the end of a pace, a time and a climb as they read', () => {
        const at = row({ distanceM: 10 * mile, durationSec: 4954 }),
            slower = row({ distanceM: 10 * mile, durationSec: 4956 })
        expect(find([at, slower], search({ kind: 'run', ranges: { pace: range(null, 495) } }), 'mi').found).toEqual([at])
        expect(find([at, slower], search({ ranges: { time: range(4955, null) } }), 'mi').found).toEqual([slower])
        const hill = row({ elevationGainM: 304.7 })
        expect(find([hill], search({ ranges: { climb: range(1000, null) } }), 'mi').found).toEqual([hill])
    })
    it('takes a time of day past midnight, with both ends', () => {
        const rows = [22 * 60, 21 * 60 + 59, 0, 300, 301, 720].map(minute => row({ minute }))
        const { found } = find(rows, search({ ranges: { hour: range(22, 5) } }), 'mi')
        expect(found.map(row => row.minute)).toEqual([1320, 0, 300])
        expect(find(rows, search({ ranges: { hour: range(5, 12) } }), 'mi').found.map(row => row.minute)).toEqual([300, 301, 720])
    })
    it('finds a minute that is no exact part of an hour', () => {
        for (let minute = 0; minute < 1440; minute++) {
            const typed = Math.floor(minute / 60) + (minute % 60) / 60
            expect(find([row({ minute })], search({ ranges: { hour: range(typed, typed) } }), 'mi').found).toHaveLength(1)
        }
    })
    it('groups sports, and also takes one of them', () => {
        const sports: Sport[] = ['road_run', 'trail_run', 'cycling', 'swimming', 'strength']
        const rows = sports.map(sport => row({ sport }))
        const kinds = (kind: Search['kind']) => find(rows, search({ kind }), 'mi').found.map(row => row.sport)
        expect(kinds('all')).toEqual(sports)
        expect(kinds('run')).toEqual(['road_run', 'trail_run'])
        expect(kinds('trail_run')).toEqual(['trail_run'])
        expect(kinds('ride')).toEqual(['cycling'])
        expect(kinds('swim')).toEqual(['swimming'])
        expect(kinds('strength')).toEqual(['strength'])
    })
    it('goes by place, dates and ids', () => {
        const here = row({ route: true, place: 0, day: '2026-01-01' }),
            there = row({ route: true, place: 1, day: '2026-12-31' }),
            inside = row({ day: '2025-12-31' })
        const rows = [here, there, inside]
        expect(find(rows, search({ place: 0 }), 'mi').found).toEqual([here])
        expect(find(rows, search({ place: 'none' }), 'mi').found).toEqual([inside])
        expect(find(rows, { ...emptySearch(2026), kind: 'all' }, 'mi').found).toEqual([here, there])
        expect(find(rows, search({ from: '2026-12-31' }), 'mi').found).toEqual([there])
        expect(find(rows, search({ ids: [there.id] }), 'mi').found).toEqual([there])
        expect(find(rows, search({ ids: [] }), 'mi').found).toEqual([])
    })
    it('counts what lacks a measurement, and only what fits everything else', () => {
        const rows = [row({ avgHr: 150 }), row({ avgHr: 120 }), row(), row(), row({ sport: 'cycling' }), row({ distanceM: 1000 })]
        const both = search({ kind: 'run', ranges: { heartRate: range(140, null), distance: range(5, null) } })
        const { found, without } = find(rows, both, 'km')
        expect(found).toHaveLength(1)
        expect(without).toEqual({ heartRate: 2 })
        expect(find(rows, search({ ranges: { heartRate: range(null, null) } }), 'km')).toEqual({ found: rows, without: {} })
    })
    it('ignores a pace that the kind does not have', () => {
        const rows = [row(), row({ sport: 'cycling' })]
        expect(find(rows, search({ ranges: { pace: range(null, 1) } }), 'mi')).toEqual({ found: rows, without: {} })
    })
    it('takes under 50 ms for 5,000 workouts', () => {
        const rows = Array.from({ length: 5000 }, (_, i) =>
            row({ distanceM: 3000 + i * 5, avgHr: 100 + (i % 80), elevationGainM: i % 700, minute: i % 1440 }),
        )
        const full = search({
            kind: 'run',
            ranges: {
                distance: range(2, 14),
                pace: range(300, 900),
                time: range(100, 9000),
                climb: range(1, 9000),
                heartRate: range(1, 200),
                hour: range(1, 23),
            },
        })
        find(rows, full, 'mi')
        const start = performance.now()
        const { found } = find(rows, full, 'mi')
        expect(performance.now() - start).toBeLessThan(50)
        expect(found.length).toBeGreaterThan(1000)
    })
})

describe('sorting', () => {
    const a = row({ id: 'a', day: '2026-01-02', distanceM: 5000, durationSec: 1500, elevationGainM: 10 }),
        b = row({ id: 'b', day: '2026-01-02', minute: 1000, distanceM: 20_000, durationSec: 7000, elevationGainM: 0 }),
        c = row({ id: 'c', day: '2026-03-01', distanceM: undefined, sport: 'yoga' }),
        d = row({ id: 'd', day: '2025-01-01', distanceM: 5000, durationSec: 1500 })
    const rows = [a, b, c, d]
    it('puts what lacks the measurement last and equal ones newest first', () => {
        expect(idsOf(sorted(rows, 'newest'))).toEqual(['c', 'b', 'a', 'd'])
        expect(idsOf(sorted(rows, 'oldest'))).toEqual(['d', 'a', 'b', 'c'])
        expect(idsOf(sorted(rows, 'longest'))).toEqual(['b', 'a', 'd', 'c'])
        expect(idsOf(sorted(rows, 'fastest'))).toEqual(['a', 'd', 'b', 'c'])
        expect(idsOf(sorted(rows, 'climb'))).toEqual(['a', 'b', 'c', 'd'])
    })
    it('leaves the list it was given as it was', () => {
        sorted(rows, 'longest')
        expect(rows).toEqual([a, b, c, d])
    })
})

describe('the filter to loosen', () => {
    const rows = [
        row({ distanceM: 5000, place: 0 }),
        row({ distanceM: 6000, place: 0 }),
        row({ distanceM: 30_000, place: 1 }),
        row({ distanceM: 30_000, sport: 'cycling', place: 0 }),
    ]
    const stuck = search({ kind: 'run', place: 0, ranges: { distance: range(25, null) } })
    it('is the one that finds the most', () => {
        expect(find(rows, stuck, 'km').found).toEqual([])
        expect(loosen(rows, stuck, 'km')).toEqual({ drop: 'distance', count: 2 })
    })
    it('finds that many once it is gone', () => {
        const cases: Search[] = [
            search({ kind: 'run', ranges: { distance: range(25, 29) } }),
            search({ kind: 'swim' }),
            search({ kind: 'run', place: 7 }),
            search({ kind: 'run', from: '2031-01-01' }),
            search({ kind: 'run', ids: ['nobody'] }),
        ]
        const without = {
            distance: { ranges: {} },
            kind: { kind: 'all' as const },
            place: { place: null },
            dates: { from: null, to: null },
            ids: { ids: null },
        }
        expect(
            cases.map(search => {
                const { drop, count } = must(loosen(rows, search, 'km') ?? undefined)
                expect(find(rows, { ...search, ...without[drop as keyof typeof without] }, 'km').found).toHaveLength(count)
                return drop
            }),
        ).toEqual(['distance', 'kind', 'place', 'dates', 'ids'])
    })
    it('is a missing measurement too', () => {
        expect(loosen(rows, search({ kind: 'run', ranges: { heartRate: range(140, null) } }), 'km')).toEqual({
            drop: 'heartRate',
            count: 3,
        })
    })
    it('is never the kind while a pace is set, because that would go too', () => {
        const fast = search({ kind: 'swim', ranges: { pace: range(null, 90) } })
        expect(loosen(rows, fast, 'km')).toBeNull()
    })
    it('is null when no single one helps, and without workouts', () => {
        expect(loosen(rows, search({ place: 5, from: '2030-01-01' }), 'km')).toBeNull()
        expect(loosen([], stuck, 'km')).toBeNull()
        expect(loosen(rows, search(), 'km')).toBeNull()
    })
})

describe('the bars', () => {
    const lengths = (km: number[]) => km.map(km => row({ distanceM: km * 1000 }))
    it('have round ends that touch and hold every workout', () => {
        const rows = lengths([3.2, 5, 5.5, 8, 9.9, 10, 12, 16, 21.1])
        const bars = bins(rows, search({ kind: 'run' }), 'distance', 'km')
        expect(bars.reduce((sum, bar) => sum + bar.count, 0)).toBe(rows.length)
        bars.forEach((bar, i) => {
            expect((bar.from * 2) % 1).toBe(0)
            if (i) expect(bar.from).toBe(bars[i - 1]!.to)
        })
        expect(must(bars[0]).from).toBeLessThanOrEqual(3.2)
        expect(must(bars.at(-1)).to).toBeGreaterThanOrEqual(21.1)
        expect(bars.every(bar => bar.inside)).toBe(true)
    })
    it('are not squeezed by one far outlier', () => {
        const rows = lengths([...Array.from({ length: 60 }, (_, i) => 4 + (i % 12)), 320])
        const bars = bins(rows, search({ kind: 'run' }), 'distance', 'km')
        expect(bars.length).toBeLessThanOrEqual(40)
        expect(bars.filter(bar => bar.count).length).toBeGreaterThan(8)
        const last = must(bars.at(-1))
        expect(last.count).toBe(1)
        expect(last.to).toBeGreaterThanOrEqual(320)
    })
    it('count what fits the other filters, and mark those inside the range', () => {
        const rows = [...lengths([5, 10.5, 12, 14, 14.6, 18]), row({ sport: 'cycling', distanceM: 40_000 })]
        const bars = bins(rows, search({ kind: 'run', ranges: { distance: range(10, 14) } }), 'distance', 'km')
        expect(bars.reduce((sum, bar) => sum + bar.count, 0)).toBe(6)
        const inside = bars.filter(bar => bar.inside)
        expect([must(inside[0]).from, must(inside.at(-1)).to]).toEqual([10, 14])
    })
    it('mark a bar for a range narrower than one', () => {
        const bars = bins(lengths([5, 6, 10, 20, 21]), search({ ranges: { distance: range(6.2, 6.3) } }), 'distance', 'km')
        expect(bars.filter(bar => bar.inside).map(bar => [bar.from, bar.to])).toEqual([[6, 7]])
    })
    it('reach out to a range beyond the workouts', () => {
        const bars = bins(lengths([5, 6, 10]), search({ ranges: { distance: range(null, 15) } }), 'distance', 'km')
        expect(must(bars.at(-1)).to).toBe(15)
    })
    it('cover the whole day for a range past midnight', () => {
        const bars = bins([row({ minute: 1410 })], search({ ranges: { hour: range(22, 5) } }), 'hour', 'km')
        expect(bars).toHaveLength(24)
        expect(bars.filter(bar => bar.inside).map(bar => bar.from)).toEqual([0, 1, 2, 3, 4, 22, 23])
        expect(must(bars[23]).count).toBe(1)
    })
    it('work for each measure, one workout and equal workouts', () => {
        const one = row({ elevationGainM: 30, avgHr: 140 })
        for (const measure of ['distance', 'pace', 'time', 'climb', 'heartRate', 'hour'] as const)
            for (const rows of [[one], [one, one, one]]) {
                const bars = bins(rows, search({ kind: 'run' }), measure, 'mi')
                expect(
                    bars.reduce((sum, bar) => sum + bar.count, 0),
                    measure,
                ).toBe(rows.length)
            }
    })
    it('are none without anything measured, and for a pace of everything', () => {
        expect(bins([], search(), 'distance', 'mi')).toEqual([])
        expect(bins([row()], search(), 'heartRate', 'mi')).toEqual([])
        expect(bins([row()], search(), 'pace', 'mi')).toEqual([])
    })
})

describe('changing the search', () => {
    it('keeps the meaning in the other unit, and comes back the same', () => {
        const miles = search({
            kind: 'run',
            ranges: {
                distance: range(10, 14),
                pace: range(null, 495),
                climb: range(1000, null),
                time: range(3600, null),
                hour: range(22, 5),
            },
        })
        const metric = inUnit(miles, 'mi', 'km')
        const inside = row({ distanceM: 12 * mile, durationSec: 12 * 480, elevationGainM: 400, minute: 1380 }),
            tooShort = { ...inside, distanceM: 9.8 * mile, durationSec: 9.8 * 480 },
            tooSlow = { ...inside, durationSec: 12 * 498 },
            flat = { ...inside, elevationGainM: 303 }
        for (const [search, unit] of [
            [miles, 'mi'],
            [metric, 'km'],
            [inUnit(metric, 'km', 'mi'), 'mi'],
        ] as const)
            expect(find([inside, tooShort, tooSlow, flat], search, unit).found).toEqual([inside])
        const back = inUnit(metric, 'km', 'mi')
        expect(back.ranges.distance?.least).toBeCloseTo(10, 9)
        expect(back.ranges.pace?.most).toBeCloseTo(495, 9)
        expect(metric.ranges.time).toEqual(range(3600, null))
        expect(metric.ranges.hour).toEqual(range(22, 5))
        expect(inUnit(miles, 'mi', 'mi')).toBe(miles)
    })
    it('turns a speed the other way round than a pace, and leaves a swim alone', () => {
        expect(inUnit(search({ kind: 'ride', ranges: { pace: range(20, null) } }), 'mi', 'km').ranges.pace?.least).toBeCloseTo(32.19, 2)
        expect(inUnit(search({ kind: 'swim', ranges: { pace: range(null, 100) } }), 'mi', 'km').ranges.pace?.most).toBe(100)
    })
    it('drops a pace and a distance that another kind does not have', () => {
        const run = search({ kind: 'run', ranges: { pace: range(null, 480), distance: range(5, null), time: range(60, null) } })
        expect(Object.keys(withKind(run, 'trail_run').ranges)).toEqual(['pace', 'distance', 'time'])
        expect(Object.keys(withKind(run, 'ride').ranges)).toEqual(['distance', 'time'])
        expect(Object.keys(withKind(run, 'all').ranges)).toEqual(['distance', 'time'])
        expect(Object.keys(withKind(run, 'strength').ranges)).toEqual(['time'])
        expect(Object.keys(run.ranges)).toHaveLength(3)
    })
})

describe('climbs that look wrong', () => {
    const marathon = row({ distanceM: 42_195, elevationGainM: 2020 })
    it('finds only the runs whose climb looks too high and was not looked at', () => {
        const fine = row({ elevationGainM: 40 }),
            fixed = row({ elevationGainM: 900, climbAdjusted: true }),
            right = row({ elevationGainM: 900, climbChecked: true }),
            trail = row({ sport: 'trail_run', elevationGainM: 900 })
        const { found } = find([fine, marathon, fixed, right, trail], search({ check: true }), 'mi')
        expect(idsOf(found)).toEqual([marathon.id])
    })
    it('is one filter that can be given up', () => {
        const rows = [row({ elevationGainM: 40 }), marathon]
        expect(idsOf(find(rows, search(), 'mi').found)).toHaveLength(2)
        expect(loosen([row({ elevationGainM: 40 })], search({ check: true }), 'mi')).toEqual({ drop: 'check', count: 1 })
    })
})
