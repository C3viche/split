import { Hono } from 'hono'
import type { Sport } from '../src/data'
import { todayIn } from '../src/metrics'
import type { Place, WorkoutList, WorkoutRow } from '../src/workouts/rows'
import type { ContextEnv } from './app'
import { climbJoin, climbOf } from './climb'
import { present } from './present'

/**
 * One member's own workouts, with their lines as `l`. A line of an earlier recording does not count: an older Worker
 * replaces recordings without it. Lines hold whole routes, and towns come from where they begin. The two reads below
 * take no athlete, so they give only the viewer's own. For someone else's, `worker/friends-map.ts` says what is `shown`.
 */
const own = `FROM activities a LEFT JOIN route_lines l ON l.activity=a.id AND l.object_key=a.object_key ${climbJoin}
    WHERE a.owner=?1 AND a.pending=0`

const dayMinutes = 24 * 60
/** A newer map may have a town a little to the side of where the last one had it. */
const samePlaceM = 5000
const near = (a: Place, b: Place) => 111_320 * Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos((a.lat * Math.PI) / 180)) < samePlaceM

type Measured = Record<'distanceM' | 'avgPaceSecPerKm' | 'elevationGainM' | 'avgHr' | 'lat' | 'lng', number | null>
interface Stored extends Measured {
    id: string
    day: string
    start: number
    zone: number
    sport: Sport
    treadmill: number | null
    durationSec: number
    route: number
    /** What was cut from the route when it was saved. */
    cut: number | null
    name: string | null
    waiting: number
    climbAdjusted: number
    climbChecked: number | null
    climbFixed: number
    climbSuggested: number
}

/** What a viewer other than the owner is shown of each workout. Left out, the owner's own list is whole. */
export interface Shown {
    /** Whether a route that was cut by this much is shown. */
    route: (cutM: number | null) => boolean
    heartRate: boolean
}

/** Every workout of `owner` as a short row, newest first. The database picks the few fields out, because a summary holds many more. */
export async function workoutList(db: D1Database, owner: string, today: string, shown?: Shown): Promise<WorkoutList> {
    const { results } = await db
        .prepare(
            `SELECT a.id,a.day,a.start,a.sport,a.summary->>'$.tzOffsetMinutes' zone,a.summary->>'$.treadmill' treadmill,
        a.summary->>'$.durationSec' durationSec,a.summary->>'$.distanceM' distanceM,a.summary->>'$.avgPaceSecPerKm' avgPaceSecPerKm,
        ${climbOf} elevationGainM,c.typed_m IS NOT NULL climbAdjusted,
        c.typed_m IS NULL AND c.checked_m=a.summary->>'$.elevationGainM' climbChecked,k.verdict='fix' climbFixed,
        k.verdict='suggest' climbSuggested,a.summary->>'$.avgHr' avgHr,a.radius cut,
        l.place name,l.line IS NOT NULL route,l.lat,l.lng,a.object_key IS NOT NULL AND l.activity IS NULL waiting
        ${own} ORDER BY a.start DESC,a.id`,
        )
        .bind(owner)
        .all<Stored>()
    const places: Place[] = []
    const placeOf = ({ name, lat, lng }: Stored) => {
        if (name === null || lat === null || lng === null) return undefined
        const place = { name, lat, lng }
        const known = places.findIndex(other => other.name === name && near(other, place))
        return known < 0 ? places.push(place) - 1 : known
    }
    const rows = results.map((row): WorkoutRow => {
        const minute = Math.floor(row.start / 60_000 + row.zone) % dayMinutes
        const { distanceM, avgPaceSecPerKm, elevationGainM } = row
        const mapped = !!row.route && (!shown || shown.route(row.cut))
        return {
            id: row.id,
            day: row.day,
            minute: (minute + dayMinutes) % dayMinutes,
            sport: row.sport,
            ...(row.treadmill ? { treadmill: true } : {}),
            ...(mapped ? { route: true } : {}),
            // What the member typed or confirmed is for them to fix, and no one else is asked to.
            ...(shown
                ? {}
                : row.climbAdjusted
                  ? { climbAdjusted: true }
                  : row.climbFixed
                    ? { climbFixed: true }
                    : row.climbSuggested
                      ? { climbSuggested: true }
                      : row.climbChecked
                        ? { climbChecked: true }
                        : {}),
            durationSec: row.durationSec,
            ...Object.fromEntries(
                Object.entries({
                    ...{ distanceM, avgPaceSecPerKm, elevationGainM },
                    avgHr: !shown || shown.heartRate ? row.avgHr : null,
                    place: mapped ? placeOf(row) : undefined,
                }).filter(([, value]) => present(value)),
            ),
        }
    })
    const waiting = shown ? 0 : results.filter(row => row.waiting).length
    return { today, rows, places, waiting }
}

export const workoutReads = new Hono<ContextEnv>()

/** Every workout as a short row, for searching and adding up in the browser. */
workoutReads.get('/workouts', async c =>
    c.json((await workoutList(c.env.DB, c.var.athleteId, todayIn(c.req.header('X-Split-Zone')))) satisfies WorkoutList),
)

/** The routes of one year, simplified and packed. */
workoutReads.get('/workouts/lines', async c => {
    const year = c.req.query('year') ?? ''
    if (!/^\d{4}$/.test(year)) return c.json({ error: 'Invalid request' }, 400)
    const { results } = await c.env.DB.prepare(
        `SELECT a.id,l.line ${own} AND a.day BETWEEN ?2 AND ?3 AND l.line IS NOT NULL ORDER BY a.start DESC,a.id`,
    )
        .bind(c.var.athleteId, year + '-01-01', year + '-12-31')
        .all<{ id: string; line: string }>()
    return c.json({ lines: Object.fromEntries(results.map(({ id, line }) => [id, line])) })
})
