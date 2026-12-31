/** The made-up log of the demo: the viewer's runs from the rest of the demo, with other sports, trips and routes added. Fetched only there. */
import type { NormalizedActivity, RoutePoint } from '../data'
import { localDay, monday, shift } from '../metrics'
import { mockWorkouts, streamsOf } from '../mock'
import type { Position } from '../analysis/route'
import { yearIn } from './days'
import { packLine } from './line'
import type { Place, WorkoutList, WorkoutRow } from './rows'
import type { Recording } from '../client'

/** Corners of a path. `there` is walked to its end and back, and any other round and round. */
interface Path {
    town: number
    there?: true
    corners: [lat: number, lng: number][]
}
export const places: Place[] = [
    { name: 'Chicago', lat: 41.8781, lng: -87.6298 },
    { name: 'Boulder', lat: 40.015, lng: -105.2705 },
    { name: 'London', lat: 51.5074, lng: -0.1278 },
    { name: 'Lisbon', lat: 38.7223, lng: -9.1393 },
]
// Made up along well-known streets and paths. Nobody's runs.
export const paths = {
    lake: {
        town: 0,
        there: true,
        corners: [
            [41.9217, -87.6485],
            [41.9218, -87.6352],
            [41.9166, -87.6283],
            [41.9117, -87.6262],
            [41.9035, -87.6243],
            [41.9003, -87.6218],
            [41.8925, -87.6141],
            [41.8858, -87.6146],
            [41.8812, -87.6172],
            [41.8735, -87.6175],
            [41.8676, -87.6146],
            [41.8612, -87.6121],
            [41.8522, -87.6092],
            [41.8424, -87.6066],
            [41.8318, -87.6047],
            [41.8209, -87.5999],
            [41.8112, -87.5931],
            [41.8003, -87.5846],
            [41.7911, -87.5786],
        ],
    },
    park: {
        town: 0,
        corners: [
            [41.9217, -87.6485],
            [41.9253, -87.6485],
            [41.9254, -87.6361],
            [41.9293, -87.6342],
            [41.9331, -87.6351],
            [41.9328, -87.6322],
            [41.9243, -87.6306],
            [41.9183, -87.6298],
            [41.9144, -87.6312],
            [41.9143, -87.6388],
            [41.9181, -87.6391],
            [41.9181, -87.6485],
        ],
    },
    west: {
        town: 0,
        corners: [
            [41.9217, -87.6485],
            [41.9181, -87.6485],
            [41.918, -87.6679],
            [41.9107, -87.6677],
            [41.9104, -87.6921],
            [41.9176, -87.6924],
            [41.9176, -87.7018],
            [41.9247, -87.7021],
            [41.9251, -87.6782],
            [41.9252, -87.6485],
        ],
    },
    north: {
        town: 0,
        there: true,
        corners: [
            [41.9217, -87.6485],
            [41.9254, -87.6361],
            [41.9339, -87.6335],
            [41.9402, -87.6377],
            [41.9478, -87.6402],
            [41.9552, -87.6421],
            [41.9634, -87.6376],
            [41.9712, -87.6455],
            [41.9786, -87.6512],
        ],
    },
    creek: {
        town: 1,
        there: true,
        corners: [
            [40.0135, -105.2522],
            [40.0117, -105.2598],
            [40.0142, -105.2671],
            [40.0138, -105.2755],
            [40.0145, -105.2826],
            [40.0131, -105.2921],
            [40.0152, -105.2994],
            [40.0138, -105.3096],
        ],
    },
    mesa: {
        town: 1,
        there: true,
        corners: [
            [39.9994, -105.2816],
            [39.9971, -105.2849],
            [39.9918, -105.2861],
            [39.9871, -105.2836],
            [39.9816, -105.2857],
            [39.9757, -105.2841],
            [39.9689, -105.2866],
            [39.9604, -105.2823],
            [39.9512, -105.2795],
        ],
    },
    regents: {
        town: 2,
        corners: [
            [51.5239, -0.1541],
            [51.5277, -0.1621],
            [51.5321, -0.1658],
            [51.5355, -0.1597],
            [51.5367, -0.1513],
            [51.5349, -0.1466],
            [51.5293, -0.1462],
            [51.5247, -0.1469],
        ],
    },
    tejo: {
        town: 3,
        there: true,
        corners: [
            [38.7059, -9.1437],
            [38.7049, -9.1561],
            [38.7034, -9.1689],
            [38.6998, -9.1804],
            [38.6968, -9.1935],
            [38.6946, -9.2057],
            [38.6917, -9.2159],
        ],
    },
} as const satisfies Record<string, Path>
type PathName = keyof typeof paths
const metersPerDegree = 111_320
const metersBetween = (a: Position, b: Position) =>
    metersPerDegree * Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos((a.lat * Math.PI) / 180))

/** Weeks away from home, counted back from this one. */
const trips: Partial<Record<number, { runs: PathName; long: PathName; sport?: 'trail_run' }>> = {
    22: { runs: 'creek', long: 'mesa', sport: 'trail_run' },
    23: { runs: 'creek', long: 'mesa', sport: 'trail_run' },
    33: { runs: 'tejo', long: 'tejo' },
    57: { runs: 'regents', long: 'regents' },
    66: { runs: 'creek', long: 'mesa', sport: 'trail_run' },
}
const weeksAgo = (day: string, today: string) => Math.round((Date.parse(monday(today)) - Date.parse(monday(day))) / 604_800_000)

/** The same number for the same words, from 0 to 1. */
export function chance(words: string) {
    let state = 2166136261
    for (const letter of words) state = Math.imul(state ^ letter.charCodeAt(0), 16777619)
    state = Math.imul(state ^ (state >>> 15), state | 1)
    return ((state ^ (state >>> 14)) >>> 0) / 2 ** 32
}

export interface Made {
    workout: NormalizedActivity
    path?: PathName
}

/** A run of the demo as it was here: on the treadmill, on a trip or on one of the routes at home. */
function placed(workout: NormalizedActivity, today: string): Made {
    const day = localDay(workout),
        meters = workout.distanceM ?? 0,
        trip = trips[weeksAgo(day, today)]
    if (trip) {
        const long = meters > 14_000
        return { workout: long && trip.sport ? { ...workout, sport: trip.sport } : workout, path: long ? trip.long : trip.runs }
    }
    const luck = chance(workout.id)
    if (['12', '01', '02'].includes(day.slice(5, 7)) && luck < 0.12)
        return { workout: { ...workout, treadmill: true, elevationGainM: undefined, elevationLossM: undefined } }
    if (meters > 14_000) return { workout, path: 'lake' }
    return { workout, path: luck < 0.4 ? 'park' : luck < 0.62 ? 'west' : luck < 0.8 ? 'north' : 'lake' }
}
/** What the rest of the demo leaves out, so that there is something to search for: rides, swims and strength. */
function added(day: string, today: string): Made[] {
    if (trips[weeksAgo(day, today)]) return []
    const luck = chance('more ' + day)
    const make = (
        sport: 'cycling' | 'swimming' | 'strength',
        hour: number,
        rest: Partial<NormalizedActivity> & { durationSec: number },
    ) => ({
        id: `mia-${day}-${sport}`,
        athleteId: 'mia',
        source: 'mock' as const,
        sport,
        startTimeUtc: new Date(Date.parse(day) + (hour + 6) * 3_600_000).toISOString(),
        tzOffsetMinutes: -360,
        ...rest,
    })
    switch (new Date(day).getUTCDay()) {
        case 5: {
            if (luck > 0.7) return []
            const distanceM = 1500 + 100 * Math.round(luck * 12)
            return [{ workout: make('swimming', 7, { distanceM, durationSec: Math.round(distanceM * (1.13 + 0.1 * luck)), avgHr: 128 }) }]
        }
        case 6: {
            if (luck > 0.55 || ['12', '01', '02'].includes(day.slice(5, 7))) return []
            const distanceM = Math.round(24_000 + luck * 40_000)
            const ride = {
                distanceM,
                durationSec: Math.round(distanceM / (6.9 + luck)),
                avgHr: 131,
                elevationGainM: Math.round(60 + 90 * luck),
            }
            return [{ workout: make('cycling', 14, ride), path: luck < 0.35 ? 'lake' : 'north' }]
        }
        case 3:
            return luck < 0.6 ? [{ workout: make('strength', 18, { durationSec: 1800 + 60 * Math.round(luck * 40) }) }] : []
        default:
            return []
    }
}

/** Whoever records a path is a few meters beside it, now to one side and now to the other. */
const strayM = 5
const pointEveryM = 25
/** As the default sharing setting: this much around the start and the finish is hidden. */
const hiddenM = 300
/** Cuts every corner of a line a little, and leaves its ends. */
const rounded = (line: Position[]): Position[] => [
    line[0]!,
    ...line.slice(1).flatMap((b, i) => {
        const a = line[i]!,
            between = (share: number) => ({ lat: a.lat + (b.lat - a.lat) * share, lng: a.lng + (b.lng - a.lng) * share })
        return [between(0.25), between(0.75)]
    }),
    line.at(-1)!,
]
/** A path walked for as long as the workout was, there and back or round and round. The ends are cut as they are by default for others. */
export function routeOf({ workout, path }: Made, hidden = hiddenM): RoutePoint[][] {
    if (!path || !workout.distanceM) return []
    const { corners, ...rest }: Path = paths[path]
    const turned = 'there' in rest,
        sharp = corners.map(([lat, lng]) => ({ lat, lng })),
        // Paths bend where streets have corners.
        there = turned ? rounded(rounded(sharp)) : sharp
    const once = there.slice(1).reduce((sum, corner, i) => sum + metersBetween(there[i]!, corner), 0)
    // Out for half of the way, unless the path is not long enough for that.
    const half = Math.min(once, workout.distanceM / 2)
    const lap = turned ? 2 * half : once + metersBetween(there.at(-1)!, there[0]!)
    const on = (meters: number): Position => {
        let left = meters % lap
        if (turned && left > half) left = 2 * half - left
        for (let i = 0; ; i++) {
            const a = there[i]!,
                b = there[i + 1] ?? there[0]!,
                long = metersBetween(a, b)
            if (left <= long || i >= there.length - (turned ? 2 : 1)) {
                const share = Math.min(1, left / long)
                return { lat: a.lat + (b.lat - a.lat) * share, lng: a.lng + (b.lng - a.lng) * share }
            }
            left -= long
        }
    }
    const [north, east] = [chance('n' + workout.id) * 6, chance('e' + workout.id) * 6]
    const points = Array.from({ length: Math.floor(workout.distanceM / pointEveryM) + 1 }, (_, i): RoutePoint => {
        const { lat, lng } = on(i * pointEveryM)
        return {
            lat: lat + (strayM * Math.sin(i / 9 + north)) / metersPerDegree,
            lng: lng + (strayM * Math.sin(i / 11 + east)) / metersPerDegree,
            t: Math.round((i * pointEveryM * workout.durationSec) / workout.distanceM!),
        }
    })
    const ends = [points[0]!, points.at(-1)!],
        segments: RoutePoint[][] = [[]]
    for (const point of points) {
        if (ends.every(end => metersBetween(end, point) > hidden)) segments.at(-1)!.push(point)
        else if (segments.at(-1)!.length) segments.push([])
    }
    return segments.filter(segment => segment.length > 1)
}

export function rowOf({ workout, path }: Made): WorkoutRow {
    const { id, sport, startTimeUtc, tzOffsetMinutes, durationSec, distanceM, avgPaceSecPerKm, elevationGainM, avgHr, treadmill } = workout
    const local = new Date(Date.parse(startTimeUtc) + tzOffsetMinutes * 60_000)
    return {
        ...{ id, sport, durationSec, distanceM, avgPaceSecPerKm, elevationGainM, avgHr },
        day: localDay(workout),
        minute: local.getUTCHours() * 60 + local.getUTCMinutes(),
        ...(treadmill && { treadmill }),
        ...(path && { route: true, place: paths[path].town }),
    }
}

export interface DemoLog {
    list: WorkoutList
    lines: (year: number) => Record<string, string>
    similar: (id: string) => string[]
    workout: (id: string) => NormalizedActivity
    streams: (id: string) => Recording
}
let made: { today: string; log: DemoLog } | undefined
/** The log up to a day, the same every time. */
export function demoLog(today: string): DemoLog {
    if (made?.today === today) return made.log
    const runs = mockWorkouts(today).map(workout => placed(workout, today)),
        first = runs.reduce((day, { workout }) => (localDay(workout) < day ? localDay(workout) : day), today)
    const all = [...runs]
    // The last weeks stay as the dashboard shows them.
    for (let day = first; day < shift(monday(today), -21); day = shift(day, 1)) all.push(...added(day, today))
    const started = ({ workout }: Made) => Date.parse(workout.startTimeUtc)
    all.sort((a, b) => started(b) - started(a))
    const byId = new Map(all.map(one => [one.workout.id, one]))
    const get = (id: string) => {
        const found = byId.get(id)
        if (!found) throw Error('Unknown workout ' + id)
        return found
    }
    const log: DemoLog = {
        list: { today, rows: all.map(rowOf), places, waiting: 0 },
        lines: year =>
            Object.fromEntries(
                all
                    .filter(({ workout }) => yearIn(localDay(workout)) === year)
                    .flatMap(one => {
                        const line = packLine(routeOf(one))
                        return line ? [[one.workout.id, line]] : []
                    }),
            ),
        similar: id => {
            const { path, workout } = get(id)
            const near = (other: NormalizedActivity) => Math.abs((other.distanceM ?? 0) / (workout.distanceM ?? 1) - 1) < 0.35
            return path
                ? all
                      .filter(
                          other =>
                              other.path === path &&
                              other.workout.id !== id &&
                              other.workout.sport === workout.sport &&
                              near(other.workout),
                      )
                      .map(other => other.workout.id)
                : []
        },
        workout: id => get(id).workout,
        streams: id => ({ streams: streamsOf(get(id).workout), segments: routeOf(get(id)) }),
    }
    made = { today, log }
    return log
}
