import { describe, expect, it } from 'vitest'
import { DashboardDataSchema, NormalizedActivitySchema, SportSchema } from './data'
import { localDay, monday, summarize } from './metrics'
import { MockAdapter } from './mock'

const adapter = new MockAdapter()
const sunday = '2026-12-20'

describe('mock dashboard', () => {
    it('reproduces the same records and rolls the four primary goals with the viewer date', async () => {
        const data = await adapter.load(sunday)
        expect(await adapter.load(sunday)).toEqual(data)
        expect(data.goals.slice(0, 4).map(goal => goal.date)).toEqual([
            '2027-01-31', '2027-02-28', '2027-02-14', '2027-01-24',
        ])
        expect((await adapter.load('2026-12-21')).goals[0].date).toBe('2027-02-01')
        expect(data.groups.map(group => group.athleteIds.length)).toEqual([4, 3, 6])
        expect(data.groups.every(group => group.athleteIds.includes(data.viewerId))).toBe(true)
        expect(DashboardDataSchema.safeParse({ ...data, viewerId: 'unknown' }).success).toBe(false)
    })

    it.each([
        [sunday, '2026-11-23'], // exactly four Monday–Sunday weeks
        ['2026-12-19', '2026-11-16'], // six extra days before the first visible Sunday
        ['2028-02-29', '2028-01-31'],
    ])('loads from the first visible Monday through %s in recorded local time', async (today, start) => {
        const { activities } = await adapter.load(today)
        const dates = activities.map(activity => {
            const local = Date.parse(activity.startTimeUtc) + activity.tzOffsetMinutes * 60_000
            return new Date(local).toISOString().slice(0, 10)
        }).sort()
        expect(dates[0]).toBe(start)
        expect(dates.at(-1)).toBe(today)
        expect(new Set(activities.map(activity => activity.id)).size).toBe(activities.length)
    })

    it('exercises every sport and both rich and sparse summaries within the first group', async () => {
        const data = await adapter.load(sunday)
        const activities = data.activities.filter(a => data.groups[0].athleteIds.includes(a.athleteId))
        expect(new Set(activities.map(a => a.sport))).toEqual(new Set(SportSchema.options))
        expect(activities.filter(a => a.sport === 'ocr')).toHaveLength(1)
        expect(activities.some(a => a.avgHr === undefined)).toBe(true)
        expect(activities.every(a => a.streams === undefined)).toBe(true)
        expect(activities.some(a => a.sport === 'road_run' && a.laps)).toBe(true)
        const track = activities.filter(a => a.sport === 'track_run')
        expect(track).toHaveLength(8)
        for (const activity of track) {
            expect(activity.laps?.reduce((m, lap) => m + lap.distanceM, 0)).toBe(activity.distanceM)
            expect(activity.laps?.reduce((s, lap) => s + lap.durationSec, 0)).toBe(activity.durationSec)
        }
    })

    it('keeps a down week, a progressive build and distinct Spartan and track weeks', async () => {
        const { activities } = await adapter.load(sunday)
        function weeklyTotals(id: string) {
            return ['2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14'].map(start => {
                const week = activities.filter(a => a.athleteId === id && monday(localDay(a)) === start)
                return summarize(week).distanceM ?? 0
            })
        }
        const mia = weeklyTotals('mia')
        expect(mia[1]).toBeLessThan(60_000)
        expect(mia.filter(m => m >= 70_000 && m <= 80_000)).toHaveLength(3)
        const eli = weeklyTotals('eli')
        expect(eli.every((m, i) => m >= 44_000 && m <= 56_000 && (!i || m > eli[i - 1]))).toBe(true)
        for (const [id, minimum] of [['zoe', 35_000], ['dev', 40_000]] as const) {
            const weeks = weeklyTotals(id)
            expect(weeks.every(m => m >= minimum && m <= minimum + 10_000)).toBe(true)
            expect(new Set(weeks).size).toBeGreaterThan(1)
        }
    })

    it('accepts a sparse strength session and rejects incomplete or invalid source summaries', () => {
        const summary = {
            id: 'activity', athleteId: 'mia', source: 'garmin', sport: 'strength',
            startTimeUtc: '2026-12-20T13:00:00Z', tzOffsetMinutes: -300, durationSec: 1200,
        }
        expect(NormalizedActivitySchema.safeParse(summary).success).toBe(true)
        for (const invalid of [
            { sport: 'road_run' }, { distanceM: -1 }, { source: 'unknown' },
            { startTimeUtc: '2026-12-20' }, { tzOffsetMinutes: 900 }, { durationSec: -1 },
        ]) {
            expect(NormalizedActivitySchema.safeParse({ ...summary, ...invalid }).success).toBe(false)
        }
    })
})
