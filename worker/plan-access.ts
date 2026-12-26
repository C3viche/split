/** Who may read and write whose plan. Every plan route asks here first. */
import { accessOf, chosenCategories, type Access, type Policy } from './privacy'

export interface PlanAccess {
    own: boolean
    canEdit: boolean
    /** Of what was actually done. Being asked to help with a plan opens the plan and nothing else. */
    access: Access
}

type Row = {
    id: string
    visibility: Policy['visibility']
    health: number
    radius: number
    categories: string | null
    /** In a group the owner shares with. */
    shares: number
    /** In a group the owner shares with, and shares plans with too. */
    plans: number
    helps: number
}

/**
 * The owners, of those named, whose plan the viewer may open. A group member's plan opens when a group the two are in is
 * one they share plans with, and their profile is open to it. A helper needs only to be in a group with them.
 */
export async function planAccess(db: D1Database, viewer: string, owners?: string[]): Promise<Map<string, PlanAccess>> {
    const { results } = await db
        .prepare(
            `SELECT u.athlete_id id,s.visibility,s.share_health_metrics health,
        s.privacy_zone_radius_m radius,s.categories,
        EXISTS(SELECT 1 FROM members a JOIN members b USING(group_id) WHERE a.owner=?1 AND b.owner=u.athlete_id AND b.shared=1) shares,
        EXISTS(SELECT 1 FROM members a JOIN members b USING(group_id) WHERE a.owner=?1 AND b.owner=u.athlete_id AND b.shared=1 AND b.share_plan=1) plans,
        EXISTS(SELECT 1 FROM plan_helpers h JOIN members a ON a.owner=h.helper JOIN members b ON b.owner=h.owner AND b.group_id=a.group_id
            WHERE h.owner=u.athlete_id AND h.helper=?1) helps
        FROM users u JOIN athlete_settings s USING(athlete_id)
        WHERE (?2 IS NULL OR u.athlete_id IN (SELECT value FROM json_each(?2)))
        AND (u.athlete_id=?1 OR u.athlete_id IN (SELECT b.owner FROM members a JOIN members b USING(group_id) WHERE a.owner=?1))`,
        )
        .bind(viewer, owners ? JSON.stringify(owners) : null)
        .all<Row>()
    const open = new Map<string, PlanAccess>()
    for (const { id, visibility, health, radius, categories, shares, plans, helps } of results) {
        const own = id === viewer
        if (!own && !helps && !(plans && visibility === 'group')) continue
        const access = accessOf(
            {
                athleteId: id,
                // Without a group they share with, a helper sees none of the workouts.
                visibility: own || shares ? visibility : 'private',
                shareRoutes: false,
                shareHealthMetrics: !!health,
                privacyZoneRadiusM: radius,
                categories: categories === null ? null : chosenCategories(categories, !!health),
            },
            viewer,
        )
        open.set(id, { own, canEdit: own || !!helps, access })
    }
    return open
}
