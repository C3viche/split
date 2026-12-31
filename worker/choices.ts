/** What members chose for each of their groups, as it is stored. What it lets anyone see is decided in `worker/privacy.ts`. */
import { sharedMaps, type Sharing } from '../src/data'
import { chosenCategories, healthSwitch, ticksOf, type Policy } from './privacy'

/** Of `members m` and `athlete_settings s`. */
export const choiceColumns = `m.owner athleteId,m.level,m.shows,m.shows_health health,m.maps,m.share_plan plans,m.shared,m.maps_off off,
    s.privacy_zone_radius_m radius,s.hide_ends ends`
export interface ChoiceRow {
    athleteId: string
    level: Sharing['visibility']
    shows: string | null
    health: number
    maps: string
    plans: number
    shared: number
    /** The maps of this group are paused. Sharing at a level is paused by `shared`, and a heatmap can be shared without one. */
    off: number
    radius: number
    ends: number
}

/** The choice as it was made, also where sharing is paused. */
export function policyOf({ athleteId, level, shows, health, maps, plans, radius, ends }: ChoiceRow): Policy {
    return {
        athleteId,
        visibility: level,
        shareRoutes: mapsOf(maps).includes('routes'),
        shareHeat: mapsOf(maps).includes('heatmap'),
        shareHealthMetrics: !!health,
        privacyZoneRadiusM: radius,
        hideEnds: !!ends,
        categories: shows === null ? null : chosenCategories(shows, !!health),
        sharePlans: !!plans,
    }
}
/** Whether what the member shares with the group is paused. A group at the level nothing has no `shared`, only `off`. */
export const pausedNow = (row: Pick<ChoiceRow, 'level' | 'shared' | 'off'>) => (row.level === 'private' ? !!row.off : !row.shared)
/** What the group is given now: nothing while sharing is paused. */
export const policyNow = (row: ChoiceRow): Policy =>
    pausedNow(row) ? { ...policyOf(row), visibility: 'private', shareHeat: false } : policyOf(row)

function mapsOf(stored: string) {
    const list = JSON.parse(stored) as string[]
    return sharedMaps.filter(map => list.includes(map))
}
export const sharingOf = (row: ChoiceRow): Sharing => ({
    visibility: row.level,
    categories: ticksOf(policyOf(row)),
    maps: mapsOf(row.maps),
    plans: !!row.plans,
})
/** The same policy that a choice has once it is stored. */
export const policyFor = (sharing: Sharing, athleteId: string, privacyZoneRadiusM: number, hideEnds: boolean): Policy => ({
    athleteId,
    visibility: sharing.visibility,
    shareRoutes: sharing.maps.includes('routes'),
    shareHeat: sharing.maps.includes('heatmap'),
    shareHealthMetrics: healthSwitch(sharing.categories),
    privacyZoneRadiusM,
    hideEnds,
    categories: sharing.categories,
    sharePlans: sharing.plans,
})

/** Where someone shares anything: ?1 is the viewer, and ?2 a group or null for each group the two are in. */
export async function sharedWith(db: D1Database, viewer: string, group?: string): Promise<Map<string, Policy[]>> {
    const { results } = await db
        .prepare(
            `SELECT ${choiceColumns} FROM members mine JOIN members m ON m.group_id=mine.group_id
        JOIN athlete_settings s ON s.athlete_id=m.owner
        WHERE mine.owner=?1 AND m.owner<>?1 AND m.shared=1 AND m.level<>'private' AND (?2 IS NULL OR m.group_id=?2)`,
        )
        .bind(viewer, group ?? null)
        .all<ChoiceRow>()
    const given = new Map<string, Policy[]>()
    for (const row of results) given.set(row.athleteId, [...(given.get(row.athleteId) ?? []), policyOf(row)])
    return given
}
