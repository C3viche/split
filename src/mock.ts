import { z } from 'zod'
import {
    DashboardDataSchema,
    type firstSports,
    type AthleteSchema,
    type DashboardData,
    type Goal,
    type Lap,
    type NormalizedActivity,
    type ProviderAdapter,
    type RoutePoint,
    type StreamSample,
} from './data'
import { isRun, localDay, monday, shift } from './metrics'
import type { Plan } from './plan'
import { disciplineOf } from './analysis/sports'
import type { Row } from './analysis/estimates'
import { buildProgress, type Progress } from './analysis/progress'
import { positions } from './analysis/align'
import { buildLab, type Lab } from './analysis/lab'
import { analysisVersion, bestWindows, type HrBin, type WorkoutAnalysis } from './analysis/workout'

const athletes: z.infer<typeof AthleteSchema>[] = [
    { id: 'mia', name: 'Mia Chen', specialty: 'Marathon', colorIndex: 0, source: 'garmin' },
    { id: 'eli', name: 'Eli Brooks', specialty: 'Marathon', colorIndex: 1, source: 'coros' },
    { id: 'zoe', name: 'Zoe Grant', specialty: 'Spartan', colorIndex: 2, source: 'garmin' },
    { id: 'dev', name: 'Dev Shah', specialty: '1500 m', colorIndex: 3, source: 'coros' },
    { id: 'leah', name: 'Leah Ryan', specialty: 'Half marathon', colorIndex: 4, source: 'garmin' },
    { id: 'noah', name: 'Noah Lewis', specialty: '10K', colorIndex: 5, source: 'coros' },
]

function goals(today: string): Goal[] {
    return [
        {
            athleteId: 'mia',
            event: 'Marathon',
            date: shift(today, 42),
            target: '3:10:00',
            weeklyDistanceM: 80_000,
            others: [
                { event: 'Harbor 10K', date: shift(today, 14), target: '39:30' },
                { event: 'Trail 50K', date: shift(today, 160) },
            ],
        },
        { athleteId: 'eli', event: 'Marathon', date: shift(today, 70), target: '3:40:00', weeklyDistanceM: 55_000 },
        { athleteId: 'zoe', event: 'Spartan', date: shift(today, 56), target: '1:45:00', weeklyDistanceM: 45_000 },
        { athleteId: 'dev', event: '1500 m', date: shift(today, 35), target: '4:12', weeklyDistanceM: 50_000 },
        { athleteId: 'leah', event: 'Half marathon', date: shift(today, 63), target: '1:42:00', weeklyDistanceM: 40_000 },
        { athleteId: 'noah', event: '10K', date: shift(today, 21), target: '43:00', weeklyDistanceM: 35_000 },
    ]
}

/** The workouts generated last for each id, so their recordings can be made to match. */
const recorded = new Map<string, NormalizedActivity>()

type MockSport = (typeof firstSports)[number]
type Session = [sport: MockSport, distanceM?: number]

// Monday first. Weekly progression follows four rolling blocks so every 28-day
// window has one down week, one obstacle race and eight track sessions.
function schedule(week: number): Record<string, Session[][]> {
    const road = (meters: number): Session => ['road_run', meters]
    const long = week === 1 ? 16_000 : 24_000
    return {
        mia: [
            [road(week === 1 ? 7_000 : 8_000)],
            [road(week === 1 ? 8_000 : 13_000)],
            [road(10_000)],
            [road(week === 1 ? 9_000 : 12_000)],
            [],
            [road(8_000)],
            [road(long)],
        ],
        eli: [
            [road(7_000)],
            week === 0 ? [['unknown', 3000]] : [],
            [road(9_000 + week * 1_000)],
            week % 2 ? [['cycling', 24_000]] : [],
            [road(8_000)],
            [road(5_000)],
            [road(16_000 + week * 2_000)],
        ],
        zoe: [
            [['strength']],
            [['trail_run', 11_000]],
            [road(7_000)],
            [['strength']],
            [road(9_000)],
            [[week === 2 ? 'ocr' : 'trail_run', 12_000]],
            [['hiking', 8_500]],
        ],
        dev: [
            [road(8_000)],
            [['track_run', 8_000], ['strength']],
            [],
            [['track_run', 10_000]],
            [road(7_000)],
            [road(12_000)],
            week === 2 ? [['swimming', 1_500]] : [],
        ],
        leah: [[road(6_000)], [], [road(8_000)], [], [road(7_000)], [['trail_run', 13_000]], []],
        noah: [[], [road(8_000)], [['cycling', 20_000]], [road(7_000)], [], [road(5_000)], [road(10_000)]],
    }
}

/** An athlete's entry in one of the mock's tables. Each table has all of them, so a miss is a mistake here. */
function forAthlete<T>(table: Record<string, T>, id: string): T {
    const found = table[id]
    if (found === undefined) throw Error('Unknown athlete ' + id)
    return found
}

const roadPace: Record<string, number> = { mia: 289, eli: 327, zoe: 334, dev: 280, leah: 320, noah: 298 }
const paceSecPerKm: Record<Exclude<MockSport, 'strength' | 'road_run'>, number> = {
    track_run: 228,
    trail_run: 377,
    ocr: 521,
    cycling: 142,
    swimming: 1_170,
    hiking: 806,
    unknown: 360,
}

function seeded(seed: number) {
    return function random(limit: number) {
        seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0
        return Math.floor((seed / 2 ** 32) * limit)
    }
}

function splits(distanceM: number, pace: number, track: boolean): Lap[] {
    return Array.from({ length: distanceM / 1_000 }, (_, index) => ({
        distanceM: 1_000,
        durationSec: pace + (index % 2 ? 1 : -1) * (track ? 34 : 4),
    }))
}

function activities(today: string): NormalizedActivity[] {
    const random = seeded(149)

    recorded.clear()
    const records: NormalizedActivity[] = []
    const first = monday(shift(today, -27))
    const plans = [0, 1, 2, 3].map(schedule)
    for (let day = today, age = 0; day >= first; day = shift(day, -1), age++) {
        const weekday = (new Date(day).getUTCDay() + 6) % 7
        const plan = plans[Math.max(0, 3 - Math.floor(age / 7))]
        if (!plan) continue
        for (const athlete of athletes) {
            const sessions = forAthlete(plan, athlete.id)[weekday] ?? []
            for (const [index, [sport, plannedM]] of sessions.entries()) {
                const tzOffsetMinutes = athlete.id === 'dev' ? -480 : -300
                const localMinutes = (index ? 18 : 6) * 60 + random(90)
                const startTimeUtc = new Date(Date.parse(day) + (localMinutes - tzOffsetMinutes) * 60_000).toISOString()
                const avgHr = (sport === 'strength' ? 105 : 137) + random(20)
                const activity: NormalizedActivity = {
                    id: `${athlete.id}-${day}-${index}`,
                    athleteId: athlete.id,
                    source: athlete.source,
                    sport,
                    startTimeUtc,
                    tzOffsetMinutes,
                    durationSec: (30 + random(25)) * 60,
                }
                if (random(5)) {
                    activity.avgHr = avgHr
                    activity.maxHr = avgHr + 14 + random(17)
                }
                if (sport !== 'strength' && plannedM) {
                    const road = sport === 'road_run'
                    const distanceM = road && plannedM < 16_000 ? plannedM + random(401) - 200 : plannedM
                    const pace = (road ? forAthlete(roadPace, athlete.id) : paceSecPerKm[sport]) + random(35) - 17
                    const track = sport === 'track_run'
                    if (track || (road && distanceM >= 16_000)) {
                        activity.laps = splits(distanceM, pace, track)
                    }
                    activity.distanceM = distanceM
                    activity.durationSec =
                        activity.laps?.reduce((sum, lap) => sum + lap.durationSec, 0) ?? Math.round((pace * distanceM) / 1_000)
                    activity.avgPaceSecPerKm = (activity.durationSec * 1_000) / distanceM
                    if (isRun(sport) && random(4)) activity.avgCadence = 162 + random(23)
                    const climbing = ['trail_run', 'ocr', 'hiking'].includes(sport)
                    if (climbing || (sport !== 'swimming' && !track && random(5))) {
                        activity.elevationGainM = climbing ? 265 + random(360) : 27 + random(91)
                        activity.elevationLossM = activity.elevationGainM + random(20) - 10
                    }
                }
                if (!forAthlete(fitness, athlete.id).heart) {
                    delete activity.avgHr
                    delete activity.maxHr
                }
                records.push(activity)
                recorded.set(activity.id, activity)
            }
        }
    }
    return records
}

interface Heart {
    max: number
    rest: number
}

/** Critical speed today, and the weekday of the week's hard run. No heart means no heart-rate sensor. */
const fitness: Record<string, { speed: number; hardDay: number; heart?: Heart }> = {
    mia: { speed: 3.94, hardDay: 1, heart: { max: 188, rest: 46 } },
    eli: { speed: 3.42, hardDay: 2, heart: { max: 190, rest: 52 } },
    zoe: { speed: 3.4, hardDay: 2, heart: { max: 191, rest: 50 } },
    dev: { speed: 4.9, hardDay: 1, heart: { max: 194, rest: 44 } },
    leah: { speed: 3.45, hardDay: 2, heart: { max: 187, rest: 54 } },
    noah: { speed: 3.8, hardDay: 1 },
}

/** Enough to show a year, with the months before it that the first estimates need. */
const historyDays = 72 * 7
/** Meters of work above critical speed, which sets how much faster short efforts are. */
const anaerobicM = 150

const weekdayOf = (day: string) => (new Date(day).getUTCDay() + 6) % 7
/** 0 at the start of the history and 1 today. */
const progressed = (today: string, day: string) => 1 - (Date.parse(today) - Date.parse(day)) / 86_400_000 / historyDays

/** Stands in for the analysis of a recording, which would be slow to generate for every week of history. */
function row(activity: NormalizedActivity, today: string): Row {
    const { speed: criticalSpeed, hardDay, heart } = forAthlete(fitness, activity.athleteId)
    const { sport, durationSec, distanceM, avgHr, elevationGainM } = activity
    const day = localDay(activity)
    const done = progressed(today, day)
    const effort = sport === 'road_run' || sport === 'track_run'
    const hard = effort && (sport === 'track_run' || weekdayOf(day) === hardDay)
    const speed = distanceM ? distanceM / durationSec : 0
    const analysis: WorkoutAnalysis = {
        version: analysisVersion,
        best: {},
        bestHr: {},
        bestPower: {},
        hr: [],
        missing: heart ? [] : ['hr'],
    }
    const at = heart && ((share: number) => Math.round(heart.rest + share * (heart.max - heart.rest)))

    if (heart && at && avgHr !== undefined) {
        const shares: [number, number][] = hard
            ? [
                  [0.6, 0.35],
                  [0.74, 0.2],
                  [0.82, 0.3],
                  [0.9, 0.15],
              ]
            : [
                  [0.55, 0.2],
                  [0.66, 0.3],
                  [0.71, 0.35],
                  [0.75, 0.15],
              ]
        const spread: [number, number][] = !effort
            ? [
                  [avgHr - 8, 0.25],
                  [avgHr, 0.5],
                  [avgHr + 8, 0.25],
              ]
            : shares.map(([share, part]) => [at(share), part])
        analysis.hr = spread.map(([bpm, part]): HrBin => [bpm, durationSec * part, durationSec * part * speed])
        analysis.peakHr = hard ? heart.max : (activity.maxHr ?? avgHr + 15)
    }
    if (effort && speed) {
        for (const window of bestWindows.filter(t => t < durationSec)) {
            analysis.best[window] = hard ? criticalSpeed * (0.93 + 0.07 * done) + anaerobicM / window : speed * 1.02
            if (analysis.hr.length && at) analysis.bestHr[window] = at(hard ? 0.85 : 0.7)
        }
        if (!hard && avgHr !== undefined && durationSec >= 1200) {
            analysis.efficiency = (speed * 60) / avgHr
            if (durationSec >= 2700) analysis.decoupling = 6.5 - 3 * done + (durationSec % 7) / 10
        }
    }
    return { day, sport, durationSec, distanceM, avgHr, elevationGainM, analysis }
}

/** The weeks before the dashboard's four, repeating its schedule with less volume the further back. */
function history(today: string, athleteId: string): NormalizedActivity[] {
    const { hardDay, heart } = forAthlete(fitness, athleteId)
    const random = seeded(athletes.findIndex(athlete => athlete.id === athleteId) + 211)
    const athlete = athletes.find(item => item.id === athleteId)
    if (!athlete) throw Error('Unknown athlete ' + athleteId)
    const { source } = athlete
    const plans = [0, 1, 2, 3].map(schedule)
    const records: NormalizedActivity[] = []
    const end = monday(shift(today, -27))
    for (let day = monday(shift(today, 1 - historyDays)), age = 0; day < end; day = shift(day, 1), age++) {
        const done = progressed(today, day)
        const plan = plans[Math.floor(age / 7) % 4]
        if (!plan) continue
        const sessions = forAthlete(plan, athleteId)[weekdayOf(day)] ?? []
        for (const [index, [sport, plannedM]] of sessions.entries()) {
            const distanceM =
                sport === 'strength' || !plannedM ? undefined : Math.round(plannedM * (0.75 + 0.25 * done)) + random(401) - 200
            const pace = sport === 'road_run' ? forAthlete(roadPace, athleteId) : sport === 'strength' ? 0 : paceSecPerKm[sport]
            const hard = weekdayOf(day) === hardDay
            const share = (hard ? 0.74 : 0.68) + 0.03 * (1 - done)
            records.push({
                id: `${athleteId}-${day}-${index}`,
                athleteId,
                source,
                sport,
                startTimeUtc: day + 'T12:00:00.000Z',
                tzOffsetMinutes: -300,
                distanceM,
                durationSec:
                    distanceM === undefined
                        ? (30 + random(25)) * 60
                        : Math.round((distanceM / 1_000) * pace * (1.06 - 0.06 * done) * (0.98 + random(5) / 100)),
                avgHr: heart && Math.round(heart.rest + share * (heart.max - heart.rest)) + random(5) - 2,
                elevationGainM:
                    sport === 'trail_run' || sport === 'ocr' || sport === 'hiking'
                        ? 265 + random(360)
                        : sport === 'road_run'
                          ? 27 + random(91)
                          : undefined,
            })
        }
    }
    return records
}

function healthDays(today: string, athleteId: string) {
    const { heart } = forAthlete(fitness, athleteId)
    if (!heart) return []
    const random = seeded(athletes.findIndex(athlete => athlete.id === athleteId) + 353)
    return Array.from({ length: historyDays }, (_, index) => {
        const day = shift(today, index + 1 - historyDays)
        const done = progressed(today, day)
        return {
            day,
            restingHr: Math.round(heart.rest + 4 * (1 - done)) + random(3) - 1,
            hrvMs: Math.round(72 - 9 * (1 - done)) + random(15) - 7,
            // One athlete's watch reports VO2max, so both badges can be seen.
            ...(athleteId === 'leah' && index % 7 === 0 ? { vo2Max: Math.round((44 + 3 * done) * 10) / 10 } : {}),
        }
    })
}

/** A base phase that ended some months ago, then the sixteen weeks up to race day. */
function blocks(today: string, goal: Goal) {
    const race = goal.date!
    return [
        { id: `${goal.athleteId}-base`, name: 'Base', start: shift(today, -300), end: shift(today, -133) },
        { id: `${goal.athleteId}-build`, name: `${goal.event} build`, start: shift(race, -111), end: race },
    ]
}

/** Sample trends for one athlete, estimated the same way the server estimates them. */
export const mockProgress = (today: string, athleteId: string): Progress =>
    buildProgress({ ...sample(today, athleteId), discipline: 'run' })
export const mockLab = (today: string, athleteId: string): Lab => buildLab(sample(today, athleteId))
function sample(today: string, athleteId: string) {
    const goal = goals(today).find(item => item.athleteId === athleteId)
    if (!goal) throw Error('Unknown athlete')
    const recent = activities(today).filter(activity => activity.athleteId === athleteId)
    const { event, date, target, weeklyDistanceM } = goal
    return {
        athleteId,
        today,
        rows: [...history(today, athleteId), ...recent].map(activity => row(activity, today)),
        health: healthDays(today, athleteId),
        goal: { event, date, target, weeklyDistanceM },
        blocks: blocks(today, goal),
    }
}

/** Seconds between samples, short enough that none of them reads as a recording gap. */
const sampleSec = 5

/** A made-up recording that matches the summary of a workout the adapter has loaded. */
export function mockStreams(activityId: string): StreamSample[] {
    const activity = recorded.get(activityId)
    return activity ? streamsOf(activity) : []
}
/** The same for any made-up workout. */
export function streamsOf(activity: NormalizedActivity): StreamSample[] {
    const { sport, durationSec, distanceM, avgHr, maxHr, laps, elevationGainM, avgCadence } = activity
    const running = isRun(sport)
    const hills = 3
    const count = Math.ceil(durationSec / sampleSec)
    return Array.from({ length: count + 1 }, (_, index) => {
        const elapsedSec = Math.min(durationSec, index * sampleSec)
        const done = elapsedSec / durationSec
        const wave = Math.sin(done * 16 * Math.PI)
        const sample: StreamSample = { elapsedSec }
        if (avgHr !== undefined) {
            const value = avgHr - 18 * Math.exp(-elapsedSec / 180) + 8 * (done - 0.4) + 2 * wave
            sample.hr = Math.round(Math.min(maxHr ?? value, value))
        }
        if (distanceM !== undefined) {
            let end = 0
            const lap = laps?.find(item => (end += item.durationSec) >= elapsedSec)
            sample.speedMps = lap ? lap.distanceM / lap.durationSec : (distanceM / durationSec) * (1 + 0.04 * wave)
        }
        if (elevationGainM !== undefined) {
            sample.altitudeM = 120 + (elevationGainM / hills / 2) * (1 - Math.cos(done * hills * 2 * Math.PI))
        }
        if (running) {
            // Form loosens a little over the run.
            sample.cadence = Math.round((avgCadence ?? 172) + 3 - 6 * done + wave)
            sample.contactMs = Math.round(232 + 16 * done - 2 * wave)
            sample.verticalOscillationMm = Math.round(82 + 8 * done + wave)
        }
        return sample
    })
}

const viewerId = 'mia'
/** Every workout of the demo's viewer that the dashboard and Progress add up, more than a year of them. */
export const mockWorkouts = (today: string): NormalizedActivity[] => [
    ...history(today, viewerId),
    ...activities(today).filter(activity => activity.athleteId === viewerId),
]
/** As the default sharing setting: this much around the start and the finish is hidden. */
const hiddenM = 300
/** Enough points for the corners of a loop to look round. */
const loopPoints = 720

/**
 * A made-up route for an outdoor run: one wandering loop as long as the recording. Like a real one,
 * another athlete's has no times.
 */
export function mockRoute(activityId: string): RoutePoint[][] | undefined {
    const activity = recorded.get(activityId)
    if (!activity?.distanceM || !['road_run', 'trail_run'].includes(activity.sport)) return undefined
    const { distanceM, athleteId } = activity
    // An athlete repeats a route on runs of about the same length.
    const random = seeded(athletes.findIndex(athlete => athlete.id === athleteId) * 100 + Math.round(distanceM / 4_000) + 17)
    const waves = [2, 3, 5, 9, 14].map(turns => ({ turns, size: (0.12 + random(100) / 500) / Math.sqrt(turns), at: random(628) / 100 }))
    const shape = Array.from({ length: loopPoints + 1 }, (_, i) => {
        const angle = (i / loopPoints) * 2 * Math.PI
        const reach = waves.reduce((sum, { turns, size, at }) => sum + size * Math.sin(turns * angle + at), 1)
        return { x: 1.3 * reach * Math.cos(angle), y: reach * Math.sin(angle) }
    })
    let along = 0
    const loop = shape.map((point, i) => {
        const before = shape[i - 1]
        if (before) along += Math.hypot(point.x - before.x, point.y - before.y)
        return { ...point, along }
    })
    const samples = positions(mockStreams(activityId), 'distance')
    const finish = samples.at(-1),
        length = loop.at(-1)
    if (!finish || !length) return undefined
    const scale = finish.x / length.along
    let next = 1
    const points = samples.flatMap(({ sample, x }) => {
        while (next < loopPoints && (loop[next]?.along ?? Infinity) * scale < x) next++
        const [a, b] = [loop[next - 1], loop[next]]
        if (!a || !b) return []
        const share = Math.min(1, (x / scale - a.along) / (b.along - a.along))
        return [{ east: (a.x + (b.x - a.x) * share) * scale, north: (a.y + (b.y - a.y) * share) * scale, t: sample.elapsedSec }]
    })
    const [start, end] = [points[0], points.at(-1)]
    if (!start || !end) return undefined
    const ends = [start, end]
    const [lat, lng] = [40.6, -74.4]
    return [
        points
            .filter(({ east, north }) => ends.every(end => Math.hypot(east - end.east, north - end.north) > hiddenM))
            .map(({ east, north, t }) => ({
                lat: lat + north / 111_320,
                lng: lng + east / 111_320 / Math.cos((lat * Math.PI) / 180),
                ...(athleteId === viewerId && { t }),
            })),
    ]
}

/** Runs of about the same length mostly share a sample route, so they stand in for the search. */
export function mockSimilar(activityId: string): string[] {
    const own = recorded.get(activityId)
    const distanceM = own?.distanceM
    if (!own || !distanceM) return []
    return [...recorded.values()]
        .filter(
            other =>
                other.id !== own.id &&
                other.athleteId === own.athleteId &&
                other.sport === own.sport &&
                other.distanceM !== undefined &&
                Math.abs(other.distanceM - distanceM) <= 0.1 * distanceM,
        )
        .sort((a, b) => Date.parse(b.startTimeUtc) - Date.parse(a.startTimeUtc))
        .map(other => other.id)
}

/** The demo viewer’s day follows the same schedule as the sample workouts. */
export function mockPlan(today: string, viewer: string): Plan {
    const athlete = athletes.find(person => person.id === viewer)
    if (!athlete) throw Error('Unknown athlete')
    const sessions = (forAthlete(schedule(3), viewer)[weekdayOf(today)] ?? []).map(([sport, meters]) => ({
        sport: disciplineOf[sport],
        distanceM: meters ? { min: meters, max: meters } : undefined,
        type: isRun(sport) ? (meters && meters >= 16000 ? 'Long run' : 'Easy') : undefined,
    }))
    const actual = activities(today)
        .filter(item => item.athleteId === viewer && localDay(item) === today)
        .map(item => ({
            day: today,
            sport: disciplineOf[item.sport],
            distanceM: item.distanceM ?? 0,
            durationSec: item.durationSec,
            avgHr: item.avgHr ?? null,
            count: 1,
            logged: false,
            strength: item.sport === 'strength',
        }))
    return {
        athlete: { id: viewer, name: athlete.name },
        own: true,
        canEdit: false,
        today,
        from: today,
        to: today,
        blocks: [{ id: 'sample', name: 'Race build', start: today, end: today }],
        days: [{ day: today, sessions, revision: 1, editor: null }],
        weeks: [],
        logs: [],
        actual,
    }
}

/** The mock exercises the same validation boundary as future imported summaries. */
export class MockAdapter implements ProviderAdapter {
    async load(today: string): Promise<DashboardData> {
        z.iso.date().parse(today)
        return DashboardDataSchema.parse({
            viewerId,
            athletes,
            groups: [
                { id: 'morning', name: 'Morning Miles', athleteIds: ['mia', 'eli', 'zoe', 'dev'] },
                { id: 'road', name: 'Road Crew', athleteIds: ['mia', 'eli', 'leah'] },
                { id: 'club', name: 'City Run Club', athleteIds: athletes.map(athlete => athlete.id) },
            ],
            goals: goals(today),
            activities: activities(today),
            dailyMetrics: healthDays(today, viewerId)
                .slice(-34)
                .map(({ day, ...health }, i) => ({
                    athleteId: viewerId,
                    date: day,
                    ...health,
                    sleepSec: (425 + ((i * 31) % 70)) * 60,
                })),
        })
    }
}
