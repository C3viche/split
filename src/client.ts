import { z } from 'zod'
import { LabSchema, type Lab } from './analysis/lab'
import { ProgressSchema, type Progress } from './analysis/progress'
import type { Discipline } from './analysis/sports'
import { GroupTargetStatusSchema } from './analysis/group-targets'
import { TargetStatusSchema } from './analysis/targets'
import { deviceZone } from './metrics'
import {
    NormalizedActivitySchema,
    DashboardDataSchema,
    PreferencesSchema,
    RouteEndsShownSchema,
    RoutePointSchema,
    SettingsSchema,
    StreamSampleSchema,
} from './data'
import { SavedObstaclesSchema, type SavedObstacles } from './course/spartan/data'
import { LayoutSchema } from './layout'
import { OwnRaceSchema } from './races'
import { ShoeRackSchema, type ShoeRack } from './shoeData'
import { PlannersSchema, PlanSchema, type Plan, type Planners } from './plan'
import { SavedWorkoutsSchema, type TrackWorkoutInput } from './track/saved'
import type { SavedWorkout } from './track/types'
import { FriendsMapSchema, HeatSchema, type FriendsMap, type Heat } from './workouts/friends'
import { LinesSchema, WorkoutListSchema, type WorkoutList } from './workouts/rows'
import { GroupPlansSchema, PlanSharingSchema, type GroupPlans, type PlanSharing } from './friendPlans'

export class SettingsConflict extends Error {}
export class RequestFailed extends Error {
    constructor(readonly status: number) {
        super('Request failed')
    }
}

/** A same-origin JSON call. A 409 is raised as SettingsConflict, whatever it was about, and any other failure as RequestFailed. */
export async function request(path: string, init: RequestInit = {}): Promise<unknown> {
    // The server works out which day it is where the viewer is. The zone is used for the answer and not stored.
    const headers = { ...(init.headers as Record<string, string>), 'X-Split-Zone': deviceZone() }
    const res = await fetch('/api/' + path, {
        ...init,
        headers,
        cache: 'no-store',
        credentials: 'same-origin',
        mode: 'same-origin',
        redirect: 'error',
        // WebKit sends Origin: null on same-origin POSTs under the page's no-referrer policy.
        referrerPolicy: init.method === 'POST' ? 'strict-origin' : 'no-referrer',
    })
    if (res.status === 409) throw new SettingsConflict()
    if (!res.ok) throw new RequestFailed(res.status)
    return res.json()
}

export const snapshot = z.object({
    data: DashboardDataSchema,
    demo: z.boolean(),
    today: z.iso.date(),
    preferences: PreferencesSchema.optional(),
    /** One this page cannot read counts as the standard layout. */
    layout: LayoutSchema.nullable().catch(null),
    progressLayout: LayoutSchema.nullable().catch(null),
    /** The viewer's own. A Worker from before this page does not send them. */
    races: z.array(OwnRaceSchema).catch([]),
})
export const loadDashboard = async (group?: string) =>
    snapshot.parse(await request('dashboard' + (group ? '?group=' + encodeURIComponent(group) : '')))

const token = z.object({
    id: z.uuid(),
    label: z.string(),
    createdAt: z.int(),
    lastUsedAt: z.int().nullable(),
    revokedAt: z.int().nullable(),
})
const profile = z.object({
    athleteId: z.string(),
    revision: z.string(),
    /** An older Worker, which does not say, always hides them. */
    hideEnds: z.boolean().default(true),
    settings: SettingsSchema,
    tokens: z.array(token),
})
export type Profile = z.infer<typeof profile>

/** Throws when the signed-in member is not `viewer`, so a page never shows settings of someone else. */
export async function loadSettings(viewer: string) {
    const result = profile.parse(await request('settings'))
    if (result.athleteId !== viewer) throw Error('Session changed')
    return result
}

/** Posts a JSON change as the viewer. Saving settings also needs the `revision` that loadSettings gave: a stale one is a SettingsConflict. */
export async function update(viewer: string, path: string, body: unknown, revision?: string) {
    return request(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Split-Viewer': viewer, ...(revision ? { 'X-Split-Revision': revision } : {}) },
        body: JSON.stringify(body),
    })
}

/** Sends a FIT or GPX file. `zone` is a time zone name, used for a file that does not tell its own offset. Answers each workout in it. */
export async function upload(viewer: string, file: File, zone: string) {
    const data = new FormData()
    data.append('file', file)
    data.append('zone', zone)
    return z
        .object({ results: z.array(z.object({ status: z.string(), id: z.string().optional() })) })
        .parse(await request('activities/upload', { method: 'POST', headers: { 'X-Split-Viewer': viewer }, body: data }))
}
const accounts = z.object({
    garmin: z.boolean(),
    coros: z.boolean(),
    /** `link` is there once the member has a token for their iPhone. `used` is when it last sent something. */
    apple: z.object({ on: z.boolean(), link: z.object({ used: z.number().nullable() }).nullable() }),
    connections: z.array(
        z.object({
            source: z.enum(['garmin', 'coros']),
            state: z.string(),
            checked: z.number().nullable(),
            id: z.string(),
            health: z.number(),
            /** True when Split holds the member's key, false for a private Worker and for COROS. */
            managed: z.boolean(),
            history: z.object({ reached: z.iso.date().nullable(), done: z.boolean() }).nullable(),
        }),
    ),
})
export type Accounts = Awaited<ReturnType<typeof loadConnections>>
export type Connection = Accounts['connections'][number]
export async function loadConnections(viewer: string) {
    const init = { headers: { 'X-Split-Viewer': viewer } }
    const [status, review] = await Promise.all([request('connections', init), request('review', init)])
    return {
        ...accounts.parse(status),
        review: z
            .array(
                z.object({
                    activity: NormalizedActivitySchema,
                    matches: z.array(NormalizedActivitySchema),
                }),
            )
            .parse(review),
    }
}
export async function workout(viewer: string, id: string, group?: string) {
    return NormalizedActivitySchema.parse(
        await request('activities/' + encodeURIComponent(id) + (group ? '?group=' + encodeURIComponent(group) : ''), {
            headers: { 'X-Split-Viewer': viewer },
        }),
    )
}
/** Trends for the viewer, or for a group member who shares whole workouts. The last three years, or `all` of them. */
export async function loadProgress(
    viewer: string,
    athlete?: string,
    group?: string,
    discipline?: Discipline,
    all?: boolean,
): Promise<Progress> {
    const range = all ? 'all' : undefined
    const query = new URLSearchParams(
        Object.entries({ athlete, group, discipline, range }).flatMap(([k, v]) => (v ? [[k, v]] : [])),
    ).toString()
    return ProgressSchema.parse(await request('progress' + (query ? '?' + query : ''), { headers: { 'X-Split-Viewer': viewer } }))
}
/** The plan of `athlete` from one day through another, with what was done. Changes go through `update` to the `plan/` paths. */
export async function loadPlan(viewer: string, athlete: string, from: string, to: string): Promise<Plan> {
    const query = new URLSearchParams({ athlete, from, to }).toString()
    return PlanSchema.parse(await request('plan?' + query, { headers: { 'X-Split-Viewer': viewer } }))
}
/** Everyone whose plans the viewer can open, the viewer first. */
export const loadPlanners = async (viewer: string): Promise<Planners> =>
    PlannersSchema.parse(await request('planners', { headers: { 'X-Split-Viewer': viewer } }))
/** Everyone in a group whose plan the viewer may open, the viewer first. Only days and weeks, without details or notes. */
export async function loadGroupPlans(viewer: string, group: string, from: string, to: string): Promise<GroupPlans> {
    const query = new URLSearchParams({ group, from, to }).toString()
    return GroupPlansSchema.parse(await request('plans?' + query, { headers: { 'X-Split-Viewer': viewer } }))
}
/** Who may see the viewer's plans and who helps with them. Changes go through `update` to the `plan/` paths. */
export const loadPlanSharing = async (viewer: string): Promise<PlanSharing> =>
    PlanSharingSchema.parse(await request('plan/sharing', { headers: { 'X-Split-Viewer': viewer } }))
/** The viewer's shoes, and which were worn on which day. `labels` says that this page knows them. */
export async function loadShoes(viewer: string, from: string, to: string): Promise<ShoeRack> {
    const query = new URLSearchParams({ from, to, labels: '1' }).toString()
    return ShoeRackSchema.parse(await request('shoes?' + query, { headers: { 'X-Split-Viewer': viewer } }))
}
/** The track workouts the viewer saved, the newest change first. */
export const loadTrackWorkouts = async (viewer: string): Promise<SavedWorkout[]> =>
    SavedWorkoutsSchema.parse(await request('track/workouts', { headers: { 'X-Split-Viewer': viewer } }))
/** Saves a new one. A RequestFailed with status 400 also means that there are `savedLimit` already. */
export const saveTrackWorkout = async (viewer: string, { name, plan }: TrackWorkoutInput) =>
    z.object({ id: z.uuid(), changed: z.int() }).parse(await update(viewer, 'track/workouts', { name, plan }))
/**
 * Gives a saved one the name and plan in `workout`, whose `changed` is still the one it was read with. Answers the new one,
 * which the next change needs. A SettingsConflict means that it was changed elsewhere since.
 */
export const changeTrackWorkout = async (viewer: string, { id, name, plan, changed }: SavedWorkout) =>
    z.object({ changed: z.int() }).parse(await update(viewer, 'track/workouts/' + encodeURIComponent(id), { name, plan, was: changed }))
export async function deleteTrackWorkout(viewer: string, id: string): Promise<void> {
    await update(viewer, `track/workouts/${encodeURIComponent(id)}/delete`, {})
}
/** Every sport of the viewer. The last three years, or `all` of them. */
export const loadLab = async (viewer: string, all?: boolean): Promise<Lab> =>
    LabSchema.parse(await request('lab' + (all ? '?range=all' : ''), { headers: { 'X-Split-Viewer': viewer } }))
const targets = z.object({
    targets: z.array(TargetStatusSchema),
    /** Whether the viewer sees how far along they are. */
    standing: z.boolean(),
})
export type Targets = z.infer<typeof targets>
/** Goals other than the race, of the viewer or of a group member who shares whole workouts. */
export async function loadTargets(viewer: string, athlete?: string, group?: string): Promise<Targets> {
    const query = new URLSearchParams(Object.entries({ athlete, group }).flatMap(([k, v]) => (v ? [[k, v]] : []))).toString()
    return targets.parse(await request('targets' + (query ? '?' + query : ''), { headers: { 'X-Split-Viewer': viewer } }))
}
const groupTargets = z.object({ group: z.string(), targets: z.array(GroupTargetStatusSchema) })
/** Goals of a group the viewer is in, with those who joined them. */
export async function loadGroupTargets(viewer: string, group: string) {
    const result = groupTargets.parse(
        await request('group-targets?group=' + encodeURIComponent(group), { headers: { 'X-Split-Viewer': viewer } }),
    )
    if (result.group !== group) throw Error('Group changed')
    return result.targets
}
const recording = z.object({
    streams: z.array(StreamSampleSchema),
    /** The route, in pieces around what is hidden. Left out when the viewer may not see it. */
    segments: z.array(z.array(RoutePointSchema)).optional(),
    /** An older Worker does not say, and never sends the start and finish. */
    ends: RouteEndsShownSchema.optional(),
})
export type Recording = z.infer<typeof recording>
export async function loadRecording(viewer: string, id: string, group?: string): Promise<Recording> {
    return recording.parse(
        await request('activities/' + encodeURIComponent(id) + '/streams' + (group ? '?group=' + encodeURIComponent(group) : ''), {
            headers: { 'X-Split-Viewer': viewer },
        }),
    )
}
/** Ids of the viewer's own other workouts over the same route, newest first. The 20 newest, or `all` of them. */
export async function loadSimilar(viewer: string, id: string, all?: boolean): Promise<string[]> {
    const path = 'activities/' + encodeURIComponent(id) + '/similar' + (all ? '?all=1' : '')
    return z.object({ ids: z.array(z.string()) }).parse(await request(path, { headers: { 'X-Split-Viewer': viewer } })).ids
}
/** Every workout of the viewer as a short row, with the places they were in. */
export const loadWorkouts = async (viewer: string): Promise<WorkoutList> =>
    WorkoutListSchema.parse(await request('workouts', { headers: { 'X-Split-Viewer': viewer } }))
/** The viewer's routes of one year by workout, for `unpackLine`. Workouts without one are left out. */
export const loadLines = async (viewer: string, year: number): Promise<Record<string, string>> =>
    LinesSchema.parse(await request('workouts/lines?year=' + String(year).padStart(4, '0'), { headers: { 'X-Split-Viewer': viewer } }))
        .lines

/** Who shares a map with one of the viewer's groups. The viewer is not among them. */
export const loadFriendsMap = async (viewer: string, group: string): Promise<FriendsMap> =>
    FriendsMapSchema.parse(await request(`groups/${encodeURIComponent(group)}/map`, { headers: { 'X-Split-Viewer': viewer } }))
const peer = (group: string, athlete: string) => `groups/${encodeURIComponent(group)}/map/${encodeURIComponent(athlete)}`
/** The heatmap one member shares with the group. */
export const loadHeat = async (viewer: string, group: string, athlete: string): Promise<Heat> =>
    HeatSchema.parse(await request(peer(group, athlete) + '/heat', { headers: { 'X-Split-Viewer': viewer } }))
/** The workouts of a member who shares routes with the group, as short rows. */
export const loadFriendWorkouts = async (viewer: string, group: string, athlete: string): Promise<WorkoutList> =>
    WorkoutListSchema.parse(await request(peer(group, athlete) + '/workouts', { headers: { 'X-Split-Viewer': viewer } }))
/** The routes of one year of such a member, as the group is given them. */
export const loadFriendLines = async (viewer: string, group: string, athlete: string, year: number): Promise<Record<string, string>> =>
    LinesSchema.parse(
        await request(peer(group, athlete) + '/lines?year=' + String(year).padStart(4, '0'), { headers: { 'X-Split-Viewer': viewer } }),
    ).lines
/** What the viewer would do at each obstacle of a race, and the pace they race with. Only their own can be asked for. */
export const loadObstacles = async (viewer: string): Promise<SavedObstacles> =>
    SavedObstaclesSchema.parse(await request('obstacles', { headers: { 'X-Split-Viewer': viewer } }))
