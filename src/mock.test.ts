import { describe, expect, it } from 'vitest'
import { DashboardDataSchema, NormalizedActivitySchema, firstSports } from './data'
import { localDay, monday, summarize } from './metrics'
import { MockAdapter, mockProgress, mockRoute, mockSimilar, mockStreams } from './mock'
import { align } from './analysis/align'
import { formChange } from './analysis/form'
import { ProgressSchema } from './analysis/progress'
import { layRoute } from './analysis/routeView'
import { profiles } from './analysis/sports'
import { must } from './testing'

const adapter = new MockAdapter()
const sunday = '2026-12-20'

describe('mock dashboard', () => {
    it('reproduces the same records and rolls the four primary goals with the viewer date', async () => {
        const data = await adapter.load(sunday)
        expect(await adapter.load(sunday)).toEqual(data)
        expect(data.goals.slice(0, 4).map(goal => goal.date)).toEqual(['2027-01-31', '2027-02-28', '2027-02-14', '2027-01-24'])
        expect(must((await adapter.load('2026-12-21')).goals[0]).date).toBe('2027-02-01')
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
        const dates = activities
            .map(activity => {
                const local = Date.parse(activity.startTimeUtc) + activity.tzOffsetMinutes * 60_000
                return new Date(local).toISOString().slice(0, 10)
            })
            .sort()
        expect(dates[0]).toBe(start)
        expect(dates.at(-1)).toBe(today)
        expect(new Set(activities.map(activity => activity.id)).size).toBe(activities.length)
    })

    it('exercises each of the first sports and both rich and sparse summaries within the first group', async () => {
        const data = await adapter.load(sunday)
        const activities = data.activities.filter(a => must(data.groups[0]).athleteIds.includes(a.athleteId))
        expect(new Set(activities.map(a => a.sport))).toEqual(new Set(firstSports))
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
        expect(eli.every((m, i) => m >= 44_000 && m <= 56_000 && (!i || m > must(eli[i - 1])))).toBe(true)
        for (const [id, minimum] of [
            ['zoe', 35_000],
            ['dev', 40_000],
        ] as const) {
            const weeks = weeklyTotals(id)
            expect(weeks.every(m => m >= minimum && m <= minimum + 10_000)).toBe(true)
            expect(new Set(weeks).size).toBeGreaterThan(1)
        }
    })

    it('accepts a sparse strength session and rejects incomplete or invalid source summaries', () => {
        const summary = {
            id: 'activity',
            athleteId: 'mia',
            source: 'garmin',
            sport: 'strength',
            startTimeUtc: '2026-12-20T13:00:00Z',
            tzOffsetMinutes: -300,
            durationSec: 1200,
        }
        expect(NormalizedActivitySchema.safeParse(summary).success).toBe(true)
        for (const invalid of [
            { sport: 'road_run' },
            { distanceM: -1 },
            { source: 'unknown' },
            { startTimeUtc: '2026-12-20' },
            { tzOffsetMinutes: 900 },
            { durationSec: -1 },
        ]) {
            expect(NormalizedActivitySchema.safeParse({ ...summary, ...invalid }).success).toBe(false)
        }
    })
})

describe('mock trends', () => {
    const today = '2026-12-23'

    it('covers a year of threshold, VO2max, HRV and zones, with two blocks', () => {
        const progress = mockProgress(today, 'mia')
        expect(ProgressSchema.parse(progress)).toEqual(progress)
        expect(mockProgress(today, 'mia')).toEqual(progress)
        const year = progress.weeks.slice(-52)
        expect(year).toHaveLength(52)
        for (const week of year) {
            expect(week.threshold, week.week).toBeGreaterThan(3)
            expect(week.threshold, week.week).toBeLessThan(5)
            expect(week.vo2max, week.week).toBeGreaterThan(40)
            expect(week.zones, week.week).not.toBeNull()
        }
        expect(year.at(-1)!.threshold).toBeGreaterThan(must(year[0]).threshold!)
        expect(year.at(-1)).toMatchObject({
            lt1: expect.any(Number),
            predictionSec: expect.any(Number),
            efficiency: expect.any(Number),
            decoupling: expect.any(Number),
            cardiacCost: expect.any(Number),
        })
        expect(progress.days.slice(-364).every(day => day.hrv7 !== null && day.restingHr7 !== null)).toBe(true)
        expect(progress.blocks).toHaveLength(2)
        const [first, second] = [must(progress.blocks[0]), must(progress.blocks[1])]
        expect(first.end < second.start).toBe(true)
        expect(progress.goal?.targetSec).toBe(11400)
    })

    it('agrees with the dashboard on the distance run in recent weeks', async () => {
        const { activities } = await adapter.load(today)
        for (const week of mockProgress(today, 'mia').weeks.slice(-4)) {
            const mine = activities.filter(a => a.athleteId === 'mia' && monday(localDay(a)) === week.week)
            expect(week.distanceM).toBe(summarize(mine).distanceM)
        }
    })

    it('has an athlete with no heart rate, whose heart-rate values stay blank', async () => {
        const { activities } = await adapter.load(today)
        const theirs = activities.filter(a => a.athleteId === 'noah')
        expect(theirs.every(a => a.avgHr === undefined && a.maxHr === undefined)).toBe(true)
        expect(theirs.every(a => mockStreams(a.id).every(sample => sample.hr === undefined))).toBe(true)
        const progress = mockProgress(today, 'noah')
        expect(progress.maxHr).toBeNull()
        expect(
            progress.weeks.every(
                w => w.zones === null && w.threshold === null && w.load === null && w.vo2max === null && w.predictionSec === null,
            ),
        ).toBe(true)
        expect(progress.days.every(d => d.restingHr === null && d.hrv === null)).toBe(true)
        expect(progress.weeks.at(-2)!.distanceM).toBeGreaterThan(0)
    })

    it('gives each athlete their own series and refuses a stranger', () => {
        for (const id of ['mia', 'eli', 'zoe', 'dev', 'leah']) {
            const progress = mockProgress(today, id)
            const now = progress.weeks.at(-1)!
            expect(now, id).toMatchObject({ threshold: expect.any(Number), vo2max: expect.any(Number) })
            // An obstacle race has no predicted time.
            expect(now.predictionSec !== null, id).toBe(id !== 'zoe')
            expect(progress.maxHrSource).toBe('EST')
        }
        expect(mockProgress(today, 'leah').weeks.at(-1)!.vo2Source).toBe('DEVICE')
        expect(() => mockProgress(today, 'nobody')).toThrow()
    })

    it('records each workout in full, with running form on runs of 45 minutes or more', async () => {
        const { activities } = await adapter.load(today)
        const long = activities.filter(a => ['road_run', 'track_run', 'trail_run', 'ocr'].includes(a.sport) && a.durationSec >= 2700)
        expect(long.length).toBeGreaterThan(10)
        for (const activity of long) {
            const streams = mockStreams(activity.id)
            const change = formChange(streams, profiles.run)!
            for (const quarter of [change.first, change.last]) {
                expect(quarter).toMatchObject({
                    cadence: expect.any(Number),
                    contactMs: expect.any(Number),
                    verticalOscillationMm: expect.any(Number),
                })
            }
            expect(streams.at(-1)!.elapsedSec).toBe(activity.durationSec)
            expect(align(streams, 'distance').at(-1)!.x / activity.distanceM!).toBeCloseTo(1, 2)
        }
        const strength = activities.find(a => a.sport === 'strength')!
        expect(mockStreams(strength.id).every(sample => sample.speedMps === undefined)).toBe(true)
        expect(mockStreams('nobody')).toEqual([])
    })

    it('gives outdoor runs a route as long as the run, with both ends hidden', async () => {
        const { activities } = await adapter.load(today)
        const runs = activities.filter(a => a.athleteId === 'mia' && a.sport === 'road_run')
        for (const run of runs) {
            const segments = mockRoute(run.id)!
            const track = layRoute(segments)!
            expect(track.timed).toBe(true)
            const points = segments.flat()
            expect(must(points[0]).t).toBeGreaterThan(30)
            expect(points.at(-1)!.t).toBeLessThan(run.durationSec - 30)
            const meters = segments.reduce(
                (sum, part) =>
                    sum +
                    part
                        .slice(1)
                        .reduce(
                            (all, point, i) =>
                                all +
                                111_320 *
                                    Math.hypot(
                                        point.lat - must(part[i]).lat,
                                        (point.lng - must(part[i]).lng) * Math.cos((point.lat * Math.PI) / 180),
                                    ),
                            0,
                        ),
                0,
            )
            expect(meters / run.distanceM!).toBeGreaterThan(0.7)
            expect(meters / run.distanceM!).toBeLessThan(1)
        }
        expect(mockRoute(must(runs[0]).id)).toEqual(mockRoute(must(runs[0]).id))
    })

    it('gives another athlete’s route no times, and none to workouts that have no route', async () => {
        const { activities } = await adapter.load(today)
        const first = (id: string, sport: string) => mockRoute(activities.find(a => a.athleteId === id && a.sport === sport)!.id)
        expect(
            first('zoe', 'trail_run')!
                .flat()
                .every(point => !('t' in point)),
        ).toBe(true)
        expect(first('zoe', 'strength')).toBeUndefined()
        expect(first('dev', 'track_run')).toBeUndefined()
        expect(mockRoute('nobody')).toBeUndefined()
    })

    it('finds other workouts of the same athlete, sport and distance', async () => {
        const { activities } = await adapter.load(today)
        const run = activities.find(a => a.athleteId === 'mia' && a.sport === 'road_run')!
        const ids = mockSimilar(run.id)
        expect(ids.length).toBeGreaterThan(0)
        for (const id of ids) {
            const other = activities.find(a => a.id === id)!
            expect(other).toMatchObject({ athleteId: 'mia', sport: 'road_run' })
            expect(other.id).not.toBe(run.id)
            expect(Math.abs(other.distanceM! - run.distanceM!)).toBeLessThanOrEqual(0.1 * run.distanceM!)
        }
        expect(mockSimilar('nobody')).toEqual([])
    })
})

it('includes a viewer plan, completed distance and health readings consistent with Progress', async () => {
    const { mockPlan } = await import('./mock')
    const { viewerId, dailyMetrics } = await adapter.load(sunday)
    const latest = dailyMetrics?.find(row => row.athleteId === viewerId && row.date === sunday)
    expect(latest?.sleepSec).toBeGreaterThan(0)
    expect(latest?.hrvMs).toBe(mockProgress(sunday, viewerId).days.at(-1)?.hrv)
    const plan = mockPlan(sunday, viewerId)
    expect(plan.days[0]?.sessions[0]?.distanceM?.min).toBe(24000)
    expect(plan.actual?.[0]?.distanceM).toBe(24000)
})
