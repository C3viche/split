import { describe, expect, it } from 'vitest'
import type { Day, Progress } from './analysis/progress'
import type { DailyMetrics, NormalizedActivity } from './data'
import { shift } from './metrics'
import { roomForFitness, todayReadings } from './todayReadings'

const today = '2026-12-27'
const yesterday = shift(today, -1)
const reading = (date: string, values: Partial<DailyMetrics>): DailyMetrics => ({ athleteId: 'viewer', date, ...values })
const day = (date: string, values: Partial<Day>): Day => ({
    day: date,
    restingHr: null,
    restingHr7: null,
    hrv: null,
    hrv7: null,
    hrvLow: null,
    hrvHigh: null,
    fitness: null,
    fatigue: null,
    form: null,
    ...values,
})
const progress = (days: Day[], athleteId = 'viewer'): Progress => ({
    athleteId,
    discipline: 'run',
    today,
    earliest: days[0]?.day ?? null,
    maxHr: null,
    maxHrSource: null,
    formulas: null,
    restingAssumed: null,
    building: null,
    goal: null,
    blocks: [],
    weeks: [],
    days,
    hidden: [],
})

describe('Today readings', () => {
    it('merges the viewer’s partial days and selects the most recent available date for each measure', () => {
        expect(
            todayReadings(
                [
                    reading(today, { restingHr: 50 }),
                    reading(yesterday, { sleepSec: 26_400, hrvMs: 62 }),
                    reading(today, { restingHr: 60, sleepSec: 30_000, hrvMs: 80, athleteId: 'friend' }),
                    reading(today, { hrvMs: 64 }),
                    reading(shift(today, 1), { restingHr: 60, sleepSec: 30_000, hrvMs: 80 }),
                ],
                'viewer',
                today,
            ),
        ).toEqual([
            { label: 'Latest sleep, Dec\u00a026', value: '7h 20m', date: yesterday, recorded: '1 night recorded' },
            { label: 'Overnight HRV', value: '64 ms', date: today },
            { label: 'Resting HR', value: '50 bpm', date: today, recorded: '1 day of resting HR recorded' },
        ])
    })

    it('uses at least seven distinct earlier dates with a value for each measure', () => {
        const earlier = Array.from({ length: 7 }, (_, i) =>
            reading(shift(today, -(i * 2 + 1)), { sleepSec: 27_120 - i * 240, restingHr: 56 - i * 2 }),
        )
        const current = [
            reading(today, { sleepSec: 28_800, restingHr: 38 }),
            reading(shift(today, -2), { restingHr: 54, athleteId: 'friend' }),
            reading(shift(today, 1), { sleepSec: 25_200, restingHr: 60 }),
            reading(yesterday, { sleepSec: 27_120 }),
            reading(shift(today, -2), { hrvMs: 67 }),
        ]

        expect(todayReadings([...current, ...earlier.slice(0, 6)], 'viewer', today)).toEqual([
            { label: 'Sleep last night', value: '8h 0m', date: today, recorded: '7 nights recorded' },
            { label: 'Latest overnight HRV, Dec\u00a025', value: '67 ms', date: shift(today, -2) },
            { label: 'Resting HR', value: '38 bpm', date: today, recorded: '7 days of resting HR recorded' },
        ])
        const compared = todayReadings([...current, ...earlier], 'viewer', today)
        expect([compared[0], compared[2]]).toEqual([
            { label: 'Sleep last night', value: '8h 0m', comparison: 'Usual 7h 20m', date: today },
            { label: 'Resting HR', value: '38 bpm', comparison: 'Usual 50 bpm', date: today },
        ])
    })

    it('uses the Progress average and range for the latest HRV reading date', () => {
        const metrics = [reading(yesterday, { hrvMs: 54 })]
        const history = [
            day(shift(today, -2), { hrv7: 49, hrvLow: 20, hrvHigh: 30 }),
            day(yesterday, { hrv7: 52.3, hrvLow: 41.5, hrvHigh: 57.4 }),
            day(today, { hrv7: 53, hrvLow: 40, hrvHigh: 60 }),
        ]
        expect(todayReadings(metrics, 'viewer', today, progress(history))).toEqual([
            { label: 'HRV · 7d avg, Dec\u00a026', value: '52 ms', comparison: 'Usual 42–57 ms', date: yesterday },
        ])

        expect(todayReadings([reading(today, { hrvMs: 59 })], 'viewer', today, progress(history))).toEqual([
            { label: 'HRV · 7d avg', value: '53 ms', comparison: 'Usual 40–60 ms', date: today },
        ])
    })

    it('falls back to overnight HRV when no same-day comparison is available for the viewer', () => {
        const earlier = day(yesterday, { hrv7: 51, hrvLow: 40, hrvHigh: 60 })
        const current = day(today, { hrv7: 56, hrvLow: 43, hrvHigh: 60 })
        const metrics = [reading(today, { hrvMs: 61 })]
        for (const series of [
            progress([earlier]),
            progress([earlier, day(today, { hrv7: 56 })]),
            progress([earlier, day(today, { hrvLow: 43, hrvHigh: 60 })]),
            progress([earlier, current], 'friend'),
        ]) {
            expect(todayReadings(metrics, 'viewer', today, series)).toEqual([{ label: 'Overnight HRV', value: '61 ms', date: today }])
        }
    })

    it('omits missing readings', () => {
        expect(todayReadings([reading(today, { vo2Max: 49 })], 'viewer', today)).toEqual([])
    })
})

describe('Fitness', () => {
    const before = shift(today, -84)
    const trained = (then: number | null, now: number | null, building: boolean | null = false) => ({
        ...progress([day(before, { fitness: then }), day(today, { fitness: now })]),
        building,
    })

    it.each([
        [24.3, 28.4, '28', 'Up 4 in 12 weeks'],
        [40.2, 29.4, '29', 'Down 11 in 12 weeks'],
        [24.3, 24.6, '25', 'Steady over 12 weeks'],
        [24.6, 24.3, '24', 'Steady over 12 weeks'],
    ])('compares %d with %d twelve weeks later', (then, now, value, comparison) => {
        expect(todayReadings([], 'viewer', today, trained(then, now))).toEqual([{ label: 'Fitness', value, comparison, date: today }])
    })

    it('shows the value alone without one twelve weeks earlier', () => {
        const alone = [{ label: 'Fitness', value: '28', date: today }]
        expect(todayReadings([], 'viewer', today, trained(null, 28.4))).toEqual(alone)
        for (const days of [-83, -85]) {
            const series = { ...progress([day(shift(today, days), { fitness: 20 }), day(today, { fitness: 28.4 })]), building: false }
            expect(todayReadings([], 'viewer', today, series)).toEqual(alone)
        }
    })

    it('is left out while it builds, without a value for today, for another athlete and when Progress failed', () => {
        const yesterdays = { ...progress([day(before, { fitness: 20 }), day(yesterday, { fitness: 28 })]), building: false }
        for (const series of [
            trained(24.3, 28.4, true),
            trained(24.3, 28.4, null),
            trained(24.3, null),
            yesterdays,
            { ...trained(24.3, 28.4), athleteId: 'friend' },
            undefined,
        ])
            expect(todayReadings([], 'viewer', today, series)).toEqual([])
    })

    it('comes last, after the three readings of a watch', () => {
        const metrics = [reading(today, { sleepSec: 27_720, hrvMs: 61, restingHr: 48 })]
        expect(todayReadings(metrics, 'viewer', today, trained(50, 54)).map(({ label }) => label)).toEqual([
            'Sleep last night',
            'Overnight HRV',
            'Resting HR',
            'Fitness',
        ])
    })

    it('has room kept for it where the workouts say that it may come', () => {
        const workout = (days: number, values: Partial<NormalizedActivity> = {}) =>
            ({
                athleteId: 'viewer',
                avgHr: 140,
                startTimeUtc: shift(today, -days) + 'T12:00:00Z',
                tzOffsetMinutes: 0,
                ...values,
            }) as NormalizedActivity
        const room = (workouts: NormalizedActivity[], answer: { progress?: Progress; failed: boolean } = { failed: false }) =>
            roomForFitness(workouts, 'viewer', today, answer)
        expect(room([workout(30)])).toBe('loading')
        expect(room([workout(30)], { failed: true })).toBe('empty')
        expect(room([workout(30)], { failed: false, progress: trained(24.3, 28.4, true) })).toBe('empty')
        expect(room([workout(30)], { failed: false, progress: trained(null, 28.4) })).toBeUndefined()
        // Somebody new, without heart rate, or somebody else.
        expect(room([workout(3)])).toBeUndefined()
        expect(room([workout(30, { avgHr: undefined })])).toBeUndefined()
        expect(room([workout(30, { athleteId: 'friend' })])).toBeUndefined()
    })
})
