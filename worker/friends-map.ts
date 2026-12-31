/**
 * What the members of a group share of their maps, for one group at a time: who shares one, the merged heatmap, and for those who
 * share routes also their workouts and the lines of them. Everything is cut by `worker/privacy.ts`. The choice that counts is the one
 * made for this group, and being paused, private, removed or not in the group all answer the way that being absent does.
 */
import { Hono, type Context } from 'hono'
import { todayIn } from '../src/metrics'
import { packLine } from '../src/workouts/line'
import type { FriendsMap, MapPerson } from '../src/workouts/friends'
import { photoUrl } from './account'
import type { ContextEnv } from './app'
import { choiceColumns, policyNow, type ChoiceRow } from './choices'
import { heatDay, storedHeat } from './heat'
import { accessOf, routeShown, shareHeat, shareRoute, type Access } from './privacy'
import { workoutList } from './workouts'
import { routeOfLine } from './store'

export const friendsMap = new Hono<ContextEnv>()
const missing = { error: 'Not found' }
type C = Context<ContextEnv>
type Member = ChoiceRow & { name: string; photo: string | null }

/** Every member of a group the viewer is in, with their choice for that group. Empty when the viewer is not in it. */
async function membersOf(db: D1Database, viewer: string, group: string): Promise<Member[]> {
    const { results } = await db
        .prepare(
            `SELECT ${choiceColumns},u.display_name name,u.photo_key photo FROM members mine JOIN members m ON m.group_id=mine.group_id
        JOIN users u ON u.athlete_id=m.owner JOIN athlete_settings s ON s.athlete_id=m.owner
        WHERE mine.owner=?1 AND mine.group_id=?2 ORDER BY m.owner`,
        )
        .bind(viewer, group)
        .all<Member>()
    return results
}
/** What the viewer may see of each of them: the choice that was made for this group, and nothing while it is paused. */
const seenIn = (members: Member[], viewer: string) =>
    members.filter(member => member.athleteId !== viewer).map(member => ({ member, access: accessOf(policyNow(member), viewer) }))

/** Who shares a map with the viewer in this group, and how. */
friendsMap.get('/groups/:id/map', async c => {
    const viewer = c.var.athleteId,
        members = await membersOf(c.env.DB, viewer, c.req.param('id'))
    if (!members.some(member => member.athleteId === viewer)) return c.json(missing, 404)
    const ids = members.map(member => member.athleteId)
    const colorOf = (id: string) => 6 + ids.indexOf(id)
    const people = seenIn(members, viewer).flatMap(({ member, access }): MapPerson[] =>
        access.routes || access.heat
            ? [
                  {
                      id: member.athleteId,
                      name: member.name,
                      ...(member.photo ? { photo: photoUrl(member.photo) ?? undefined } : {}),
                      colorIndex: colorOf(member.athleteId),
                      maps: access.routes ? 'routes' : 'heat',
                  },
              ]
            : [],
    )
    return c.json({ mine: colorOf(viewer), people } satisfies FriendsMap)
})

/** The access of one member of the group, or null. A member who is not here, is not in the group, or shares nothing of this kind. */
async function peerOf(c: C, kind: 'heat' | 'routes'): Promise<{ id: string; access: Access } | null> {
    const viewer = c.var.athleteId,
        id = c.req.param('athlete') ?? ''
    const members = await membersOf(c.env.DB, viewer, c.req.param('id') ?? '')
    const found = members.some(member => member.athleteId === viewer)
        ? seenIn(members, viewer).find(item => item.member.athleteId === id)
        : undefined
    return found?.access[kind] ? { id, access: found.access } : null
}

/** The heatmap of one member, as it was made today or the day before. */
friendsMap.get('/groups/:id/map/:athlete/heat', async c => {
    const peer = await peerOf(c, 'heat')
    if (!peer) return c.json(missing, 404)
    const heat = shareHeat(await storedHeat(c.env.DB, peer.id, heatDay()), peer.access)
    return heat ? c.json(heat) : c.json(missing, 404)
})

/** The workouts of one member who shares routes, as short rows. A route that may not be shown is not on its row. */
friendsMap.get('/groups/:id/map/:athlete/workouts', async c => {
    const peer = await peerOf(c, 'routes')
    if (!peer) return c.json(missing, 404)
    const { access } = peer
    return c.json(
        await workoutList(c.env.DB, peer.id, todayIn(c.req.header('X-Split-Zone')), {
            route: cutM => routeShown(access, cutM),
            heartRate: access.shown.has('heartRate'),
        }),
    )
})

/** The lines of one year of a member who shares routes, as they are shown to the viewer. */
friendsMap.get('/groups/:id/map/:athlete/lines', async c => {
    const year = c.req.query('year') ?? ''
    const peer = await peerOf(c, 'routes')
    if (!peer || !/^\d{4}$/.test(year)) return c.json(peer ? { error: 'Invalid request' } : missing, peer ? 400 : 404)
    const { results } = await c.env.DB.prepare(
        `SELECT a.id,a.radius cut,l.line FROM activities a JOIN route_lines l ON l.activity=a.id AND l.object_key=a.object_key
        WHERE a.owner=?1 AND a.pending=0 AND a.day BETWEEN ?2 AND ?3 AND l.line IS NOT NULL ORDER BY a.start DESC,a.id`,
    )
        .bind(peer.id, year + '-01-01', year + '-12-31')
        .all<{ id: string; cut: number | null; line: string }>()
    const lines = Object.fromEntries(
        results.flatMap(({ id, cut, line }) => {
            const shown = shareRoute(routeOfLine(line), peer.access, cut)
            const packed = shown && packLine(shown)
            return packed ? [[id, packed]] : []
        }),
    )
    return c.json({ lines })
})
