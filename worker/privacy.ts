/**
 * The one place that decides what a member sees of another. Every response carrying another member's
 * data is built through here, and each shape below lists a category for every one of its fields, so
 * a new field does not compile until it has one.
 */
import { z } from 'zod'
import type { GroupStanding, GroupTargetStatus } from '../src/analysis/group-targets'
import type { Day, Progress, Week } from '../src/analysis/progress'
import type { TargetStatus } from '../src/analysis/targets'
import {
    categories,
    DashboardDataSchema,
    defaultCategories,
    PointSchema,
    type Category,
    type DailyMetrics,
    type DashboardData,
    type GroupTarget,
    type Kind,
    type Lap,
    type NormalizedActivity,
    type RoutePoint,
    type Settings,
    type RouteEndsShown,
    type Sharing,
    type StreamSample,
} from '../src/data'
import type { Heat } from '../src/workouts/friends'
import { localDay, monday, summarize, isRun } from '../src/metrics'
import type { Actual, Plan } from '../src/plan'
import type { SharedRoute, StoredRoute } from './stored-route'

type Point = z.infer<typeof PointSchema>
type Zone = Point & { radiusM: number }
/** What a member shares with one of their groups. */
export type Policy = Pick<Settings, 'privacyZoneRadiusM'> & {
    athleteId: string
    visibility: Sharing['visibility']
    shareRoutes: boolean
    /** Whether the group sees where the member has been in the last 12 months. At any level, and not while it is paused. */
    shareHeat?: boolean
    shareHealthMetrics: boolean
    /** Whether others see routes without what is within `privacyZoneRadiusM` of the start and finish. */
    hideEnds: boolean
    /** Null until the member chooses. */
    categories?: Category[] | null
    sharePlans?: boolean
}

/** The stored choice. */
export function chosenCategories(stored: string, sharedHealth: boolean): Category[] {
    const list = JSON.parse(stored) as string[]
    const ticked = categories.filter(c => list.includes(c))
    // Every save sets the two together. A switch that is off beside a full list was turned off by the
    // older Worker during a rollback, and is the later choice.
    return healthSwitch(ticked) && !sharedHealth ? ticked.filter(c => defaultCategories.includes(c)) : ticked
}

/** The one health switch of the deployed Worker, on only when everything it showed is ticked. */
export function healthSwitch(ticked: Category[]) {
    return (['restingHr', 'hrvSleep', 'vo2max'] as const).every(c => ticked.includes(c))
}

/** What one member may see of another, or of themselves. */
export interface Access {
    own: boolean
    /** Shared as whole workouts, whatever is ticked of them. */
    full: boolean
    /** Of workouts, goals, weekly totals and daily readings. */
    shown: ReadonlySet<Category>
    /** Of trends and blocks. They are new, so they wait until their athlete has chosen. */
    trends: ReadonlySet<Category>
    routes: boolean
    /** The heatmap: where they have been in the last 12 months, merged. It shows no workout. */
    heat: boolean
    /** Hidden around the start and finish of routes. 0 when they are shown whole. */
    hiddenM: number
    plans: boolean
}

/** What full sharing showed before there were categories, kept until the member chooses. */
const before: Category[] = ['workouts', 'mileage', 'goal', 'fitness', 'heartRate']
const beforeWithHealth: Category[] = ['vo2max', 'restingHr', 'hrvSleep']
/** The categories of a member's choice, and of one who has not made it. */
export const ticksOf = ({ categories, shareHealthMetrics }: Pick<Policy, 'categories' | 'shareHealthMetrics'>): Category[] =>
    categories ?? [...before, ...(shareHealthMetrics ? beforeWithHealth : [])]

/**
 * What `viewerId` may see of the athlete behind `policy`. Their own data is always shown in full. Another member's only counts
 * when the athlete shares with the group, and routes need the workouts category as well as the routes switch.
 */
export function accessOf(policy: Policy, viewerId: string): Access {
    const all = new Set<Category>(categories)
    if (policy.athleteId === viewerId)
        return { own: true, full: true, shown: all, trends: all, routes: true, heat: true, hiddenM: 0, plans: true }
    const full = policy.visibility === 'group'
    const shown = new Set(full ? ticksOf(policy) : [])
    return {
        own: false,
        full,
        shown,
        trends: policy.categories ? shown : new Set(),
        routes: policy.shareRoutes && shown.has('workouts'),
        heat: !!policy.shareHeat,
        hiddenM: policy.hideEnds ? policy.privacyZoneRadiusM : 0,
        plans: full && !!policy.sharePlans,
    }
}

/** What belongs to a workout, or without one to a day's total, and says more about it. */
const details = ['heartRate', 'fitness'] as const

/**
 * What `viewerId` may see of `athlete` where no group is named. `given` holds the choice for every group the two are both
 * in and that the athlete shares with, and what the viewer may see is what those allow together. With none, it is nothing.
 */
export function accessAcross(
    athlete: Pick<Policy, 'athleteId' | 'privacyZoneRadiusM' | 'hideEnds'>,
    given: Policy[],
    viewerId: string,
): Access {
    const closed = accessOf({ ...athlete, visibility: 'private', shareRoutes: false, shareHealthMetrics: false }, viewerId)
    if (closed.own) return closed
    const views = given.filter(policy => policy.athleteId === athlete.athleteId).map(policy => accessOf(policy, viewerId))
    const shown = new Set(views.flatMap(view => [...view.shown]))
    // One group's workouts and another's heart rates are not the heart rate of a workout, which neither of them sees.
    const carrier = shown.has('workouts') ? 'workouts' : 'mileage'
    for (const detail of details)
        if (shown.has(carrier) && !views.some(view => view.shown.has(carrier) && view.shown.has(detail))) shown.delete(detail)
    return {
        ...closed,
        full: views.some(view => view.full),
        shown,
        trends: new Set(views.flatMap(view => [...view.trends])),
        routes: views.some(view => view.routes),
        heat: views.some(view => view.heat),
        // The start and finish are hidden by whichever group says so, and when there is no group to say.
        hiddenM: !views.length || views.some(view => view.hiddenM) ? athlete.privacyZoneRadiusM : 0,
        plans: views.some(view => view.plans),
    }
}

/** What a group sees of a member, by name. Weekly totals are not divided into categories. */
export function seenKinds(policy: Policy): Kind[] {
    const { shown, routes, heat, plans } = accessOf(policy, '')
    const maps = [...(heat ? (['heatmap'] as const) : []), ...(routes ? (['routes'] as const) : [])]
    if (policy.visibility === 'summary_only') return ['mileage', 'goal', ...maps]
    return [...categories.filter(c => shown.has(c)), ...maps, ...(plans ? (['plan'] as const) : [])]
}

/** What a week's totals and goals tell: how often, how far and for what. */
const summaryHolds: Category[] = ['workouts', 'mileage', 'goal']

/**
 * The one choice for the whole account that the previous Worker reads. It shows every group the same, so this is what all of
 * them may see: `given` is the choice for each group, also where sharing is paused. When no level fits them all, it is nothing.
 */
export function narrowest(given: Policy[]): Required<Pick<Policy, 'visibility' | 'shareRoutes' | 'shareHealthMetrics' | 'categories'>> {
    const closed = { visibility: 'private', shareRoutes: false, shareHealthMetrics: false, categories: [] } as const
    const open = given.filter(policy => policy.visibility !== 'private'),
        full = open.filter(policy => policy.visibility === 'group')
    if (!open.length) return { ...closed, categories: [] }
    if (full.length < open.length)
        return {
            ...closed,
            visibility: full.every(policy => summaryHolds.every(c => ticksOf(policy).includes(c))) ? 'summary_only' : 'private',
            categories: [],
        }
    const shareRoutes = full.every(policy => policy.shareRoutes)
    const chosen = full.filter(policy => policy.categories)
    // Someone who has not chosen shows no trends, which no list can say.
    if (!chosen.length)
        return { visibility: 'group', shareRoutes, shareHealthMetrics: full.every(policy => policy.shareHealthMetrics), categories: null }
    if (chosen.length < full.length) return { ...closed, categories: [] }
    const ticked = categories.filter(c => chosen.every(policy => ticksOf(policy).includes(c)))
    return { visibility: 'group', shareRoutes, shareHealthMetrics: healthSwitch(ticked), categories: ticked }
}

/** A field's category. `always` identifies a record that is being sent anyway. `never` is only for its owner. */
type Gate = Category | 'always' | 'routes' | 'never'
type Rules<T> = { [K in keyof Required<T>]: Gate }

const activityRules: Rules<NormalizedActivity> = {
    id: 'workouts',
    athleteId: 'workouts',
    source: 'workouts',
    sport: 'workouts',
    treadmill: 'workouts',
    startTimeUtc: 'workouts',
    tzOffsetMinutes: 'workouts',
    durationSec: 'workouts',
    distanceM: 'workouts',
    elapsedSec: 'workouts',
    elevationGainM: 'workouts',
    elevationLossM: 'workouts',
    climbAdjusted: 'workouts',
    climbRecordedM: 'never',
    climbChecked: 'never',
    climbFixed: 'never',
    climbSuggestedM: 'never',
    climbSuggestWhy: 'never',
    avgCadence: 'workouts',
    avgPaceSecPerKm: 'workouts',
    trainingLoad: 'fitness',
    avgHr: 'heartRate',
    maxHr: 'heartRate',
    route: 'routes',
    laps: 'workouts',
    streams: 'workouts',
}
const lapRules: Rules<Lap> = {
    distanceM: 'workouts',
    durationSec: 'workouts',
    avgCadence: 'workouts',
    offsetSec: 'workouts',
    avgHr: 'heartRate',
}
const streamRules: Rules<StreamSample> = {
    elapsedSec: 'workouts',
    speedMps: 'workouts',
    altitudeM: 'workouts',
    cadence: 'workouts',
    verticalOscillationMm: 'workouts',
    contactMs: 'workouts',
    powerW: 'workouts',
    hr: 'heartRate',
}
/** With times, the line would tell how long the hidden start took, so only its owner gets them. */
const pointRules: Rules<RoutePoint> = { lat: 'routes', lng: 'routes', t: 'never' }
const dailyRules: Rules<DailyMetrics> = {
    athleteId: 'always',
    date: 'always',
    restingHr: 'restingHr',
    hrvMs: 'hrvSleep',
    sleepSec: 'hrvSleep',
    vo2Max: 'vo2max',
}
const weekRules: Rules<Week> = {
    week: 'always',
    distanceM: 'mileage',
    elevationM: 'mileage',
    durationSec: 'mileage',
    split: 'mileage',
    load: 'fitness',
    unknownLoad: 'fitness',
    zones: 'heartRate',
    efficiency: 'heartRate',
    decoupling: 'heartRate',
    cardiacCost: 'heartRate',
    lt1: 'lt1',
    lt1Hr: 'lt1',
    threshold: 'lt2',
    thresholdLow: 'lt2',
    thresholdHigh: 'lt2',
    thresholdHrLow: 'lt2',
    thresholdHrHigh: 'lt2',
    vo2max: 'vo2max',
    vo2Source: 'vo2max',
    vo2Efforts: 'vo2max',
    predictionSec: 'predictions',
}
const dayRules: Rules<Day> = {
    day: 'always',
    restingHr: 'restingHr',
    restingHr7: 'restingHr',
    hrv: 'hrvSleep',
    hrv7: 'hrvSleep',
    hrvLow: 'hrvSleep',
    hrvHigh: 'hrvSleep',
    fitness: 'fitness',
    fatigue: 'fitness',
    form: 'fitness',
}
const progressRules: Rules<Progress> = {
    athleteId: 'always',
    discipline: 'always',
    today: 'always',
    restingAssumed: 'restingHr',
    earliest: 'always',
    hidden: 'always',
    weeks: 'always',
    days: 'always',
    maxHr: 'heartRate',
    maxHrSource: 'never',
    formulas: 'never',
    building: 'fitness',
    goal: 'goal',
    blocks: 'goal',
}
/** What someone is after is a goal. How far along they are tells when they ran. */
const targetRules: Rules<TargetStatus> = {
    id: 'goal',
    target: 'goal',
    current: 'workouts',
    week: 'workouts',
    streak: 'workouts',
    reached: 'workouts',
    checking: 'never',
    seen: 'never',
}

const allows = (gate: Gate, ticked: ReadonlySet<Category>, routes: boolean) =>
    gate === 'always' || (gate !== 'never' && (gate === 'routes' ? routes : ticked.has(gate)))

/** Only the listed fields whose category is ticked. Anything unlisted is dropped. */
function only<T extends object>(value: T, rules: Rules<T>, ticked: ReadonlySet<Category>, routes = false): T {
    const gates = rules as Record<string, Gate>
    return Object.fromEntries(
        Object.entries(value).filter(([key]) => {
            const gate = Object.hasOwn(gates, key) ? gates[key] : undefined
            return gate !== undefined && allows(gate, ticked, routes)
        }),
    ) as T
}

/** For a series, whose fields are all present: those not ticked are left blank. */
function blanked<T extends object>(value: T, rules: Rules<T>, ticked: ReadonlySet<Category>): T {
    return Object.fromEntries(
        Object.entries(rules as Record<string, Gate>).map(([key, gate]) => [
            key,
            allows(gate, ticked, false) ? (value as Record<string, unknown>)[key] : null,
        ]),
    ) as T
}

/** Nothing at all of a workout the viewer may not see. */
export function shareActivity(activity: NormalizedActivity, access: Access): NormalizedActivity | null {
    if (access.own) return activity
    if (!access.shown.has('workouts')) return null
    const { laps, streams, route, ...shared } = only(activity, activityRules, access.shown, access.routes)
    return {
        ...shared,
        ...(laps && { laps: laps.map(lap => only(lap, lapRules, access.shown)) }),
        ...(streams && { streams: shareStreams(streams, access) }),
        ...(route && { route: access.hiddenM ? trimRoute(route, [], access.hiddenM) : route.map(point => sharePoint(point, access)) }),
    }
}

export function shareStreams(streams: StreamSample[], access: Access): StreamSample[] {
    if (access.own) return streams
    if (!access.shown.has('workouts')) return []
    // A time on its own would still say that something was recorded then.
    return streams.map(sample => only(sample, streamRules, access.shown)).filter(sample => Object.keys(sample).length > 1)
}

const sharePoint = (point: RoutePoint, access: Access) => only(point, pointRules, access.shown, access.routes)

/**
 * The one way for a stored route into an answer: whole for its owner, and for others without the ends their owner hides.
 * `cutM` is what was cut from it when it was saved, and 0 for a whole one. The ends of one that was cut are gone, so it cannot
 * be cut further, and is withheld when more is hidden now or when it is not known how much was cut.
 */
export function shareRoute(route: StoredRoute, access: Access, cutM: number | null): SharedRoute | undefined {
    const parts = route.forServer()
    if (access.own) return parts as SharedRoute
    if (!routeShown(access, cutM)) return undefined
    const shown = cutM === 0 && access.hiddenM ? segments(parts.flat(), access.hiddenM) : parts
    return shown.map(part => part.map(point => sharePoint(point, access))) as SharedRoute
}

/** Whether `shareRoute` gives the viewer a route that was cut by `cutM`, without looking at the route. */
export const routeShown = (access: Access, cutM: number | null) =>
    access.own || (access.routes && (cutM === 0 || access.hiddenM <= (cutM ?? 0)))

/**
 * A heatmap as one viewer may receive it: merged pieces with coarse counts, and nothing else. The shape is `Heat` and no other
 * field of what is stored can get out. Never for a viewer who may not see it, and the same nothing as when there is none.
 */
export function shareHeat(heat: Heat, access: Access): Heat | undefined {
    return access.heat ? { levels: [...heat.levels] as Heat['levels'] } : undefined
}

/** What became of the start and finish, so that the page can say so. Only the owner is told that an earlier version lost them. */
export const endsOf = (access: Access, cutM: number | null): RouteEndsShown =>
    cutM === 0 && !access.hiddenM ? 'shown' : access.own ? 'lost' : 'hidden'

function shareDaily(day: DailyMetrics, access: Access): DailyMetrics | null {
    if (access.own) return day
    const shared = only(day, dailyRules, access.shown)
    // A date on its own would still say that there is a reading.
    return Object.keys(shared).some(key => dailyRules[key as keyof DailyMetrics] !== 'always') ? shared : null
}

/**
 * Whether the viewer may see something dated `day`. An athlete ahead of UTC has records from tomorrow,
 * which move the end of every series, so without this the date alone would tell of a hidden one.
 */
export function seesDay(access: Access, day: string, workouts: { day: string }[], readings: { day: string }[]) {
    const ticked = access.trends
    const totals = (['workouts', 'mileage', 'fitness'] as const).some(c => ticked.has(c))
    return (
        access.own ||
        (totals && workouts.some(workout => workout.day === day)) ||
        readings.some(
            reading =>
                reading.day === day &&
                Object.keys(reading).some(
                    key => Object.hasOwn(dailyRules, key) && allows(dailyRules[key as keyof DailyMetrics], ticked, false),
                ),
        )
    )
}

/** In every item whatever its date: the date itself, and the band drawn from the resting and max heart rates. */
const undated = ['day', 'week', 'thresholdHrLow', 'thresholdHrHigh']

/** From the first item with something in it. Before that a total is zero, and the rest is blank. */
function begun<T extends object>(series: T[]): T[] {
    const first = series.findIndex(item =>
        Object.entries(item).some(([key, value]) => !undated.includes(key) && value !== null && value !== 0),
    )
    return first < 0 ? [] : series.slice(first)
}

/**
 * Another athlete's trends, worked out from all their real data and then blanked. Each series starts
 * where the viewer has something to see, so that no date tells of data that is hidden.
 */
export function shareProgress(progress: Progress, access: Access): Progress {
    if (access.own) return progress
    const ticked = access.trends
    const weeks = begun(progress.weeks.map(week => blanked(week, weekRules, ticked)))
    const days = begun(progress.days.map(day => blanked(day, dayRules, ticked)))
    const week = weeks.at(0)?.week,
        day = days.at(0)?.day
    return {
        ...blanked(progress, progressRules, ticked),
        blocks: ticked.has('goal') ? progress.blocks : [],
        // The day is the more exact of the two when both start in the same week.
        earliest: day && !(week && week < monday(day)) ? day : (week ?? null),
        weeks,
        days,
        hidden: categories.filter(c => !ticked.has(c)),
    }
}

const actualRules: Rules<Actual> = {
    day: 'always',
    sport: 'always',
    strength: 'workouts',
    count: 'workouts',
    distanceM: 'mileage',
    durationSec: 'mileage',
    avgHr: 'heartRate',
    logged: 'never',
}

/**
 * Another athlete's plan. That it may be opened at all is decided before this (`worker/plan-access.ts`). What was done
 * against it follows what they share of their training, and what they wrote about their days is never sent.
 */
export function sharePlan(plan: Plan, access: Access, viewer: string): Plan {
    if (access.own) return plan
    // Another helper may be in none of the viewer's groups, so only the athlete and the viewer are named as editors.
    const named = <T extends { editor: string | null }>(item: T): T => ({
        ...item,
        editor: item.editor === viewer || item.editor === plan.athlete.id ? item.editor : null,
    })
    // Without totals there is nothing to set against the plan, and a day alone would still say that they trained.
    const actual = access.shown.has('mileage') ? plan.actual : null
    return {
        ...plan,
        days: plan.days.map(named),
        weeks: plan.weeks.map(named),
        logs: null,
        actual:
            actual &&
            actual
                .filter(({ sport }) => sport !== 'other' || access.shown.has('workouts'))
                .map(item => {
                    const shown: Partial<Actual> = only(item, actualRules, access.shown)
                    const { day, sport, distanceM, durationSec } = item
                    return {
                        ...{ day, sport, distanceM, durationSec },
                        strength: shown.strength ?? false,
                        count: shown.count ?? 1,
                        avgHr: shown.avgHr ?? null,
                        logged: false,
                    }
                }),
    }
}

/** Another athlete's goals. Like trends, they wait until the athlete has chosen what to share. */
export function shareTargets(list: TargetStatus[], access: Access): TargetStatus[] {
    if (access.own) return list
    return access.trends.has('goal') ? list.map(item => blanked(item, targetRules, access.trends)) : []
}

/**
 * A goal of a group. Joining it is a choice of its own, whatever else a member shares, and it shows only what is
 * named here. `people` are those who joined and nobody else, so nothing here can tell of anyone who has not.
 */
export function shareGroupTarget({
    id,
    goal,
    streak,
    reached,
    live,
    checking,
    people,
    viewer,
    manage,
}: {
    id: string
    goal: GroupTarget
    streak: number
    reached: string | null
    live: GroupStanding
    checking: boolean
    people: { id: string; name: string; photo: string | null; seen: boolean }[]
    viewer: string
    manage: boolean
}): GroupTargetStatus {
    const own = people.find(person => person.id === viewer)
    const day = reached ?? live.win?.day
    const shared = { id, mode: goal.mode, target: goal.target, joined: !!own, manage, seen: !!own?.seen }
    // A reached goal is closed: the day, and nobody's name or amount.
    if (day)
        return {
            ...shared,
            current: null,
            week: null,
            lost: false,
            streak: null,
            reached: { day, value: null },
            checking: false,
            members: [],
        }
    const standing = new Map(live.members.map(member => [member.id, member]))
    return {
        ...shared,
        current: live.current,
        week: live.week,
        lost: live.lost,
        reached: null,
        checking,
        streak: goal.target.kind === 'habit' ? Math.max(streak, live.bestStreak) : null,
        members: people.flatMap(({ id, name, photo }) => {
            const member = standing.get(id)
            return member
                ? [
                      {
                          id,
                          name,
                          photo,
                          you: id === viewer,
                          amount: member.amount,
                          done: member.done,
                          day: member.day,
                          starts: member.starts,
                      },
                  ]
                : []
        }),
    }
}

/** Daily totals, which say nothing about the workouts that make them up. */
function volumeOf(athleteId: string, activities: NormalizedActivity[]) {
    const days = new Map<string, NormalizedActivity[]>()
    for (const activity of activities) days.set(localDay(activity), [...(days.get(localDay(activity)) ?? []), activity])
    return [...days].map(([date, items]) => {
        const { distanceM, durationSec, elevationM } = summarize(items)
        const partialElevation = items.some(item => isRun(item.sport) && item.elevationGainM == null)
        return { athleteId, date, distanceM, durationSec, elevationM, partialElevation }
    })
}

/** True when the point lies within the zone's radius. Great circle distance in meters (12 742 000 is the earth's mean diameter). */
function inside(point: Point, center: Zone) {
    const rad = Math.PI / 180
    const a =
        Math.sin(((point.lat - center.lat) * rad) / 2) ** 2 +
        Math.cos(point.lat * rad) * Math.cos(center.lat * rad) * Math.sin(((point.lng - center.lng) * rad) / 2) ** 2
    return 12742000 * Math.asin(Math.sqrt(Math.min(1, a))) <= center.radiusM
}

/** A route without the points inside any hidden zone, or within radiusM meters of its own start and end. */
export function trimRoute(points: Point[], zones: Zone[], radiusM = 300) {
    const route = z.array(PointSchema).parse(points)
    const excluded = z.array(PointSchema.extend({ radiusM: z.number().positive() })).parse(zones)
    z.number().positive().parse(radiusM)
    const first = route[0],
        last = route.at(-1)
    if (!first || !last) return []
    excluded.push({ ...first, radiusM }, { ...last, radiusM })
    return route.filter(p => !excluded.some(zone => inside(p, zone)))
}

/**
 * Everything one viewer may receive: their own data in full, and what each group peer shares, cut down by that peer's choices.
 * Private members are left out. A summary only member gives this week's totals and goals and nothing else.
 */
export function project(input: DashboardData, viewerId: string, policies: Policy[], today: string) {
    // Strip unknown fields before considering a record for sharing.
    const data = DashboardDataSchema.parse(input)
    const memberships = data.groups.filter(g => g.athleteIds.includes(viewerId))
    const peers = new Set(memberships.flatMap(g => g.athleteIds))
    const visible = policies.filter(p => peers.has(p.athleteId) && p.athleteId !== viewerId && p.visibility !== 'private')
    const ids = new Set([viewerId, ...visible.map(p => p.athleteId)])
    const full = new Map(visible.filter(p => p.visibility === 'group').map(p => [p.athleteId, accessOf(p, viewerId)]))
    // Summary sharing is not divided into categories: weekly totals and goals, as it always was.
    const summaryOnly = new Set(visible.filter(p => p.visibility === 'summary_only').map(p => p.athleteId))
    const summaries = [...summaryOnly].map(athleteId => ({
        athleteId,
        ...summarize(data.activities.filter(a => a.athleteId === athleteId && localDay(a) >= monday(today) && localDay(a) <= today)),
    }))
    const activities = data.activities.flatMap(a => {
        if (a.athleteId === viewerId) return [a]
        const access = full.get(a.athleteId)
        return (access && shareActivity(a, access)) || []
    })
    const volume = [...full].flatMap(([athleteId, { shown }]) =>
        shown.has('workouts') || !shown.has('mileage')
            ? []
            : volumeOf(
                  athleteId,
                  data.activities.filter(a => a.athleteId === athleteId),
              ),
    )
    return DashboardDataSchema.parse({
        viewerId,
        activities,
        summaries,
        volume,
        groups: memberships.map(g => ({ ...g, athleteIds: g.athleteIds.filter(id => ids.has(id)) })),
        athletes: data.athletes
            .filter(a => ids.has(a.id))
            .map(a => {
                if (a.id === viewerId) return a
                const access = full.get(a.id)
                if (!access) return { id: a.id, name: a.name, colorIndex: a.colorIndex, ...('photo' in a ? { photo: a.photo } : {}) }
                const hidden = categories.filter(c => !access.shown.has(c))
                return hidden.length ? { ...a, hidden } : a
            }),
        goals: data.goals.filter(g => g.athleteId === viewerId || summaryOnly.has(g.athleteId) || full.get(g.athleteId)?.shown.has('goal')),
        dailyMetrics: data.dailyMetrics?.flatMap(d => {
            if (d.athleteId === viewerId) return [d]
            const access = full.get(d.athleteId)
            return (access && shareDaily(d, access)) || []
        }),
    })
}

// Keep breaks at each excluded point, including intermediate returns home.
export function segments<T extends Point>(points: T[], radiusM: number) {
    const first = points[0],
        last = points.at(-1)
    if (!first || !last) return []
    const ends = [first, last].map(p => ({ ...p, radiusM }))
    const result: T[][] = []
    let part: T[] = []
    for (const point of points) {
        if (ends.some(end => inside(point, end))) part = []
        else {
            part.push(point)
            if (part.length === 2) result.push(part)
        }
    }
    return result
}
