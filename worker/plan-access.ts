/** Who may read and write whose plan. Every plan route asks here first. */
import { sharedWith } from './choices'
import { accessAcross, type Access } from './privacy'

export interface PlanAccess {
    own: boolean
    canEdit: boolean
    /** Of what was actually done. Being asked to help with a plan opens the plan and nothing else. */
    access: Access
}

/**
 * The owners, of those named, whose plan the viewer may open: in one group, or in all of their groups together when none is
 * named. A member's plan opens where they share it with the group. A helper needs only to be in a group with them.
 */
export async function planAccess(
    db: D1Database,
    viewer: string,
    { owners, group }: { owners?: string[]; group?: string } = {},
): Promise<Map<string, PlanAccess>> {
    const given = await sharedWith(db, viewer, group)
    const { results } = await db
        .prepare(
            `SELECT u.athlete_id id,s.privacy_zone_radius_m radius,s.hide_ends ends,
        EXISTS(SELECT 1 FROM plan_helpers h JOIN members a ON a.owner=h.helper JOIN members b ON b.owner=h.owner AND b.group_id=a.group_id
            WHERE h.owner=u.athlete_id AND h.helper=?1 AND (?3 IS NULL OR a.group_id=?3)) helps
        FROM users u JOIN athlete_settings s USING(athlete_id)
        WHERE (?2 IS NULL OR u.athlete_id IN (SELECT value FROM json_each(?2)))
        AND (u.athlete_id=?1 OR u.athlete_id IN (SELECT b.owner FROM members a JOIN members b USING(group_id) WHERE a.owner=?1))`,
        )
        .bind(viewer, owners ? JSON.stringify(owners) : null, group ?? null)
        .all<{ id: string; radius: number; ends: number; helps: number }>()
    const open = new Map<string, PlanAccess>()
    for (const { id, radius, ends, helps } of results) {
        // Without a group they share with, a helper sees none of the workouts.
        const access = accessAcross({ athleteId: id, privacyZoneRadiusM: radius, hideEnds: !!ends }, given.get(id) ?? [], viewer)
        if (access.plans || helps) open.set(id, { own: access.own, canEdit: access.own || !!helps, access })
    }
    return open
}
