import { z } from 'zod'
import {
    DashboardDataSchema, type AthleteSchema, type DashboardData, type Goal, type Lap,
    type NormalizedActivity, type ProviderAdapter, type Sport,
} from './data'
import { isRun, monday, shift } from './metrics'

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
        { athleteId: 'mia', event: 'Marathon', date: shift(today, 42), target: '3:10:00', weeklyDistanceM: 80_000 },
        { athleteId: 'eli', event: 'Marathon', date: shift(today, 70), target: '3:40:00', weeklyDistanceM: 55_000 },
        { athleteId: 'zoe', event: 'Spartan', date: shift(today, 56), target: '1:45:00', weeklyDistanceM: 45_000 },
        { athleteId: 'dev', event: '1500 m', date: shift(today, 35), target: '4:12', weeklyDistanceM: 50_000 },
        { athleteId: 'leah', event: 'Half marathon', date: shift(today, 63), target: '1:42:00', weeklyDistanceM: 40_000 },
        { athleteId: 'noah', event: '10K', date: shift(today, 21), target: '43:00', weeklyDistanceM: 35_000 },
    ]
}

type Session = [sport: Sport, distanceM?: number]

// Monday first. Weekly progression follows four rolling blocks so every 28-day
// window has one down week, one obstacle race and eight track sessions.
function schedule(week: number): Record<string, Session[][]> {
    const road = (meters: number): Session => ['road_run', meters]
    const long = week === 1 ? 16_000 : 24_000
    return {
        mia: [
            [road(week === 1 ? 7_000 : 8_000)], [road(week === 1 ? 8_000 : 13_000)], [road(10_000)],
            [road(week === 1 ? 9_000 : 12_000)], [], [road(8_000)], [road(long)],
        ],
        eli: [
            [road(7_000)], week === 0 ? [['unknown', 3000]] : [], [road(9_000 + week * 1_000)], week % 2 ? [['cycling', 24_000]] : [],
            [road(8_000)], [road(5_000)], [road(16_000 + week * 2_000)],
        ],
        zoe: [
            [['strength']], [['trail_run', 11_000]], [road(7_000)], [['strength']],
            [road(9_000)], [[week === 2 ? 'ocr' : 'trail_run', 12_000]], [['hiking', 8_500]],
        ],
        dev: [
            [road(8_000)], [['track_run', 8_000], ['strength']], [],
            [['track_run', 10_000]], [road(7_000)], [road(12_000)], week === 2 ? [['swimming', 1_500]] : [],
        ],
        leah: [
            [road(6_000)], [], [road(8_000)], [], [road(7_000)], [['trail_run', 13_000]], [],
        ],
        noah: [
            [], [road(8_000)], [['cycling', 20_000]], [road(7_000)], [], [road(5_000)], [road(10_000)],
        ],
    }
}

const roadPace: Record<string, number> = { mia: 289, eli: 327, zoe: 334, dev: 280, leah: 320, noah: 298 }
const paceSecPerKm: Record<Exclude<Sport, 'strength' | 'road_run'>, number> = {
    track_run: 228, trail_run: 377, ocr: 521,
    cycling: 142, swimming: 1_170, hiking: 806, unknown: 360,
}

function splits(distanceM: number, pace: number, track: boolean): Lap[] {
    return Array.from({ length: distanceM / 1_000 }, (_, index) => ({
        distanceM: 1_000,
        durationSec: pace + (index % 2 ? 1 : -1) * (track ? 34 : 4),
    }))
}

function activities(today: string): NormalizedActivity[] {
    let seed = 149
    function random(limit: number) {
        seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0
        return Math.floor(seed / 2 ** 32 * limit)
    }

    const records: NormalizedActivity[] = []
    const first = monday(shift(today, -27))
    const plans = [0, 1, 2, 3].map(schedule)
    for (let day = today, age = 0; day >= first; day = shift(day, -1), age++) {
        const weekday = (new Date(day).getUTCDay() + 6) % 7
        const plan = plans[Math.max(0, 3 - Math.floor(age / 7))]
        for (const athlete of athletes) {
            const sessions = plan[athlete.id][weekday]
            for (const [index, [sport, plannedM]] of sessions.entries()) {
                const tzOffsetMinutes = athlete.id === 'dev' ? -480 : -300
                const localMinutes = (index ? 18 : 6) * 60 + random(90)
                const startTimeUtc = new Date(Date.parse(day) + (localMinutes - tzOffsetMinutes) * 60_000).toISOString()
                const avgHr = (sport === 'strength' ? 105 : 137) + random(20)
                const activity: NormalizedActivity = {
                    id: `${athlete.id}-${day}-${index}`, athleteId: athlete.id, source: athlete.source,
                    sport, startTimeUtc, tzOffsetMinutes, durationSec: (30 + random(25)) * 60,
                }
                if (random(5)) {
                    activity.avgHr = avgHr
                    activity.maxHr = avgHr + 14 + random(17)
                }
                if (sport !== 'strength' && plannedM) {
                    const road = sport === 'road_run'
                    const distanceM = road && plannedM < 16_000 ? plannedM + random(401) - 200 : plannedM
                    const pace = (road ? roadPace[athlete.id] : paceSecPerKm[sport]) + random(35) - 17
                    const track = sport === 'track_run'
                    if (track || (road && distanceM >= 16_000)) {
                        activity.laps = splits(distanceM, pace, track)
                    }
                    activity.distanceM = distanceM
                    activity.durationSec = activity.laps?.reduce((sum, lap) => sum + lap.durationSec, 0)
                        ?? Math.round(pace * distanceM / 1_000)
                    activity.avgPaceSecPerKm = activity.durationSec * 1_000 / distanceM
                    if (isRun(sport) && random(4)) activity.avgCadence = 162 + random(23)
                    const climbing = ['trail_run', 'ocr', 'hiking'].includes(sport)
                    if (climbing || (sport !== 'swimming' && !track && random(5))) {
                        activity.elevationGainM = climbing ? 265 + random(360) : 27 + random(91)
                        activity.elevationLossM = activity.elevationGainM + random(20) - 10
                    }
                }
                records.push(activity)
            }
        }
    }
    return records
}

/** The mock exercises the same validation boundary as future imported summaries. */
export class MockAdapter implements ProviderAdapter {
    async load(today: string): Promise<DashboardData> {
        z.iso.date().parse(today)
        return DashboardDataSchema.parse({
            viewerId: 'mia',
            athletes,
            groups: [
                { id: 'morning', name: 'Morning Miles', athleteIds: ['mia', 'eli', 'zoe', 'dev'] },
                { id: 'road', name: 'Road Crew', athleteIds: ['mia', 'eli', 'leah'] },
                { id: 'club', name: 'City Run Club', athleteIds: athletes.map(athlete => athlete.id) },
            ],
            goals: goals(today),
            activities: activities(today),
        })
    }
}
