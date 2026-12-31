/**
 * A member's own training as a group sees it. Everything here goes through the functions that answer the group's own reads,
 * with the member as the athlete and nobody in particular as the viewer.
 */
import { DashboardDataSchema, type RoutePoint } from '../src/data'
import type { Seen } from '../src/groups/sharing'
import { localDay, monday, shift, summarize, totalDays } from '../src/metrics'
import { planFor } from './plan'
import { present } from './present'
import { heatDay, storedHeat } from './heat'
import { accessAcross, project, seenKinds, shareHeat, shareRoute, type Access, type Policy } from './privacy'
import { trendsFor } from './progress'
import { goalsOn, recent } from './reads'
import { readObject, type StorageEnv } from './store'

/** Enough points to draw a small map. */
const drawnPoints = 400
function thinned(route: RoutePoint[][]) {
    const step = Math.ceil(route.reduce((sum, part) => sum + part.length, 0) / drawnPoints)
    return route.map(part => part.filter((_, i) => i % step === 0 || i === part.length - 1).map(({ lat, lng }) => ({ lat, lng })))
}

/** The newest workout with a route, which is the one with the most to show, or else the newest. */
async function newest<T extends { id: string }>({ DB }: StorageEnv, workouts: T[]): Promise<T | undefined> {
    const { results } = await DB.prepare(
        'SELECT activity id FROM route_lines WHERE line IS NOT NULL AND activity IN (SELECT value FROM json_each(?))',
    )
        .bind(JSON.stringify(workouts.map(({ id }) => id)))
        .all<{ id: string }>()
    const drawn = new Set(results.map(({ id }) => id))
    return workouts.find(({ id }) => drawn.has(id)) ?? workouts[0]
}

async function routeOf({ DB, STREAMS }: StorageEnv, id: string, access: Access) {
    const row = await DB.prepare('SELECT object_key,radius FROM activities WHERE id=?')
        .bind(id)
        .first<{ object_key: string | null; radius: number | null }>()
    if (!row?.object_key || !STREAMS) return undefined
    const recording = await readObject(STREAMS, row.object_key).catch(() => undefined)
    const route = recording && shareRoute(recording.route, access, row.radius)
    return route?.some(part => part.length > 1) ? thinned(route) : undefined
}

const known = (value: number | null | undefined) => value ?? undefined
/** The entries that have a value. */
const only = <T extends object>(values: T) => Object.fromEntries(Object.entries(values).filter(([, value]) => present(value))) as T

/** Null when there are more workouts in a month than are ever read. */
export async function seenBy(env: StorageEnv, policy: Policy, today: string): Promise<Seen | null> {
    const db = env.DB,
        me = policy.athleteId,
        someone = me + ', seen by someone else'
    const access = accessAcross(policy, [policy], someone)
    const person = await db.prepare('SELECT display_name name,goal FROM users WHERE athlete_id=?').bind(me).first<{
        name: string
        goal: string | null
    }>()
    const window = await recent(db, [me], today)
    if (!window) return null
    const goal = person?.goal ?? null
    const data = project(
        DashboardDataSchema.parse({
            ...{ viewerId: someone, groups: [{ id: 'group', name: 'Group', athleteIds: [me, someone] }] },
            athletes: [me, someone].map((id, colorIndex) => ({ id, name: person?.name ?? 'Athlete', colorIndex })),
            goals: goalsOn([{ id: me, goal }], today),
            ...window,
        }),
        someone,
        [policy],
        today,
    )
    const inWeek = (day: string) => day >= monday(today) && day <= today
    const totals =
        data.summaries?.[0] ??
        (access.shown.has('mileage')
            ? access.shown.has('workouts')
                ? summarize(data.activities.filter(item => inWeek(localDay(item))))
                : totalDays((data.volume ?? []).filter(({ date }) => inWeek(date)))
            : undefined)
    // The heatmap as the group gets it, from the same stored one and through the same cut as their own read of it.
    const heat = access.heat ? shareHeat(await storedHeat(db, me, heatDay()), access) : undefined
    const workout = await newest(env, data.activities)
    const route = workout && access.routes ? await routeOf(env, workout.id, access) : undefined
    // Like the page itself, which has no trends of someone who does not share whole workouts.
    const trends = access.trends.size ? await trendsFor(db, { id: me, goal, access }, today, { all: false, discipline: 'run' }) : undefined
    const week = <T>(read: (week: NonNullable<typeof trends>['weeks'][number]) => T | null) =>
        trends?.weeks.map(read).findLast(value => value !== null)
    const day = <T>(read: (day: NonNullable<typeof trends>['days'][number]) => T | null) =>
        trends?.days.map(read).findLast(value => value !== null)
    const readings = [...(data.dailyMetrics ?? [])].sort((a, b) => a.date.localeCompare(b.date))
    const pace = (speed: number | null | undefined) => (speed ? 1000 / speed : undefined)
    const race = data.goals[0]
    const next = shift(today, 1)
    const plan = access.plans
        ? await planFor(db, someone, me, { own: false, canEdit: false, access }, { today, from: next, to: next })
        : undefined
    return {
        today,
        open: seenKinds(policy).length > 0,
        ...(workout && {
            workout: only({
                sport: workout.sport,
                day: localDay(workout),
                durationSec: workout.durationSec,
                distanceM: workout.distanceM,
                paceSecPerKm: workout.avgPaceSecPerKm,
                avgHr: workout.avgHr,
            }),
        }),
        ...(route && { route }),
        ...(heat && { heat }),
        ...(totals && { week: { distanceM: totals.distanceM, durationSec: totals.durationSec } }),
        figures: only({
            vo2max: known(week(w => w.vo2max)) ?? readings.findLast(item => item.vo2Max !== undefined)?.vo2Max,
            lt2SecPerKm: pace(week(w => w.threshold)),
            lt1SecPerKm: pace(week(w => w.lt1)),
            predictionSec: week(w => w.predictionSec),
            fitness: day(d => d.fitness),
            restingHr: readings.findLast(item => item.restingHr !== undefined)?.restingHr,
            hrvMs: readings.findLast(item => item.hrvMs !== undefined)?.hrvMs,
            sleepSec: readings.findLast(item => item.sleepSec !== undefined)?.sleepSec,
        }),
        ...(race && { goal: only({ event: race.event, date: race.date, weeklyDistanceM: race.weeklyDistanceM }) }),
        ...(plan && { tomorrow: plan.days.find(item => item.day === next)?.sessions ?? null }),
    }
}
