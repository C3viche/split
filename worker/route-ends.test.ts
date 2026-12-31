import { beforeEach, describe, expect, it } from 'vitest'
import { categories, type Sharing } from '../src/data'
import { must } from '../src/testing'
import { createApp } from './app'
import { bucket, database, metadata, allow } from './fixture'
import { accessOf, endsOf, shareRoute, type Policy } from './privacy'
import { save } from './store'
import { StoredRoute } from './stored-route'

const origin = 'https://example.org'
const DB = await database(),
    STREAMS = await bucket()
const env = { ...metadata, DB, STREAMS, AUTH_LIMIT: allow, INGEST_LIMIT: allow }
const as = (who: string) => createApp(metadata, async () => who + '@example.org')
const get = async <T>(path: string, who: string) =>
    (await as(who).request(origin + '/api/' + path, { headers: { 'x-split-viewer': who } }, env)).json<T>()

const home = 41.9
const meters = 1 / 111195
/** Out 1.5 km and back, twice, so that the middle of the run passes home. Every 15 m. */
const distances = [...Array.from({ length: 101 }, (_, i) => i * 15), ...Array.from({ length: 100 }, (_, i) => 1500 - (i + 1) * 15)]
const loop = [...distances, ...distances.slice(1)].map((d, i) => ({ lat: home + d * meters, lng: -87.63, t: i * 5 }))
const away = (point: { lat: number }) => Math.abs(point.lat - home) / meters

type Streams = { segments?: { lat: number; lng: number; t?: number }[][]; ends?: string }
const policy = (over: Partial<Policy> = {}): Policy => ({
    athleteId: 'mia',
    visibility: 'group',
    shareRoutes: true,
    shareHealthMetrics: false,
    privacyZoneRadiusM: 300,
    hideEnds: true,
    ...over,
})
const sharedTo = (who: string, over: Partial<Policy>, cutM: number | null, route = loop) =>
    shareRoute(StoredRoute.whole(route), accessOf(policy(over), who), cutM)?.flat()

describe('what a viewer receives of a stored route', () => {
    it('hides everything near the start and the finish, also where the run passes home again', () => {
        const shown = must(sharedTo('eli', {}, 0))
        expect(shown.length).toBeGreaterThan(100)
        expect(shown.length).toBeLessThan(loop.length)
        for (const point of shown) expect(away(point)).toBeGreaterThan(300)
        // Broken into parts, so no line is drawn across the hidden stretch.
        expect(shareRoute(StoredRoute.whole(loop), accessOf(policy(), 'eli'), 0)?.length).toBe(2)
    })
    it('shows the whole route when its owner does not hide the ends, and always to its owner', () => {
        expect(sharedTo('eli', { hideEnds: false }, 0)).toHaveLength(loop.length)
        expect(sharedTo('mia', {}, 0)).toHaveLength(loop.length)
        expect(sharedTo('mia', { shareRoutes: false }, 300, loop.slice(80))).toHaveLength(loop.length - 80)
    })
    it('sends no point of time or reading to someone who sees only part of the workout', () => {
        for (const point of must(sharedTo('eli', {}, 0))) expect(Object.keys(point).sort()).toEqual(['lat', 'lng'])
    })
    it('withholds a route that is not shared, and one that was cut by less than is hidden now or by an unknown distance', () => {
        expect(sharedTo('eli', { shareRoutes: false }, 0)).toBeUndefined()
        expect(sharedTo('eli', { visibility: 'private' }, 0)).toBeUndefined()
        expect(sharedTo('eli', { privacyZoneRadiusM: 301 }, 300)).toBeUndefined()
        expect(sharedTo('eli', {}, null)).toBeUndefined()
        expect(sharedTo('eli', { privacyZoneRadiusM: 300 }, 300)).toBeDefined()
    })
    it('says what became of the ends', () => {
        const eli = accessOf(policy(), 'eli'),
            mia = accessOf(policy(), 'mia')
        expect([endsOf(eli, 0), endsOf(mia, 0), endsOf(mia, 300)]).toEqual(['hidden', 'shown', 'lost'])
        expect(endsOf(accessOf(policy({ hideEnds: false }), 'eli'), 0)).toBe('shown')
    })
    it('cannot get into an answer or a log before it is cut', () => {
        const route = StoredRoute.whole(loop)
        expect(() => JSON.stringify(route)).toThrow()
        expect(() => JSON.stringify({ route })).toThrow()
        expect(JSON.stringify(Object.keys(route))).toBe('[]')
        expect(String(Object.values(route))).toBe('')
        expect(StoredRoute.whole(loop.slice(0, 1)).empty).toBe(true)
    })
})

describe('what the readers answer', () => {
    let id: string
    beforeEach(async () => {
        await DB.batch([
            DB.prepare('DELETE FROM activities'),
            DB.prepare(
                "UPDATE athlete_settings SET visibility='group',share_routes=1,privacy_zone_radius_m=300,hide_ends=1,categories=NULL",
            ),
        ])
        const [made] = await save({ DB, STREAMS }, 'mia', 'garmin', [
            {
                upstream: '1',
                sport: 'road_run',
                durationSec: 2000,
                distanceM: 6000,
                startTimeUtc: '2026-05-01T12:00:00Z',
                tzOffsetMinutes: 0,
                route: loop,
            },
        ])
        id = must(made?.id)
    })
    const post = async (body: object, revision?: string) => {
        const current = revision ?? (await get<{ revision: string }>('settings', 'mia')).revision
        return as('mia').request(
            origin + '/api/route-ends',
            {
                method: 'POST',
                headers: { origin, 'x-split-viewer': 'mia', 'content-type': 'application/json', 'x-split-revision': current },
                body: JSON.stringify(body),
            },
            env,
        )
    }

    it('gives the owner the whole route, and a friend the route without its ends', async () => {
        const own = await get<Streams>(`activities/${id}/streams`, 'mia')
        expect(own.segments?.flat()).toHaveLength(loop.length)
        expect(own.ends).toBe('shown')
        const friend = await get<Streams>(`activities/${id}/streams`, 'eli')
        expect(friend.ends).toBe('hidden')
        for (const point of must(friend.segments).flat()) expect(away(point)).toBeGreaterThan(300)
    })
    it('changes at once when the owner changes the choice', async () => {
        expect((await post({ hide: false, radiusM: 300 })).status).toBe(200)
        expect((await get<Streams>(`activities/${id}/streams`, 'eli')).segments?.flat()).toHaveLength(loop.length)
        expect((await post({ hide: true, radiusM: 1000 })).status).toBe(200)
        for (const point of must((await get<Streams>(`activities/${id}/streams`, 'eli')).segments).flat())
            expect(away(point)).toBeGreaterThan(1000)
    })
    it('refuses a choice that is not valid, without a revision, or that is stale, and anyone else', async () => {
        for (const body of [
            { hide: true, radiusM: 99 },
            { hide: true, radiusM: 10001 },
            { hide: 1, radiusM: 300 },
            { hide: true, radiusM: 300, who: 'eli' },
        ])
            expect((await post(body)).status).toBe(400)
        expect((await post({ hide: true, radiusM: 300 }, 'old')).status).toBe(409)
        const none = await as('mia').request(
            origin + '/api/route-ends',
            {
                method: 'POST',
                headers: { origin, 'x-split-viewer': 'mia', 'content-type': 'application/json' },
                body: '{"hide":false,"radiusM":300}',
            },
            env,
        )
        expect(none.status).toBe(400)
        const eli = await DB.prepare("SELECT hide_ends h FROM athlete_settings WHERE athlete_id='eli'").first<number>('h')
        expect(eli).toBe(1)
    })
    it('gives a friend nothing of the owner through the readers that are for one own workouts', async () => {
        expect(
            (await as('eli').request(origin + `/api/activities/${id}/similar`, { headers: { 'x-split-viewer': 'eli' } }, env)).status,
        ).toBe(404)
        const lines = await get<{ lines: Record<string, string> }>('workouts/lines?year=2026', 'eli')
        expect(lines.lines).toEqual({})
        const rows = await get<{ rows: { id: string }[] }>('workouts', 'eli')
        expect(rows.rows.map(row => row.id)).not.toContain(id)
    })
    it('lets the owner choose hiding for a recording that an earlier version cut, which stays as cut', async () => {
        await DB.prepare('UPDATE activities SET radius=300').run()
        const friend = await get<Streams>(`activities/${id}/streams`, 'eli')
        expect(friend.ends).toBe('hidden')
        await post({ hide: true, radiusM: 400 })
        expect((await get<Streams>(`activities/${id}/streams`, 'eli')).segments).toBeUndefined()
    })
})

describe('the choice of a group and the hiding of the ends', () => {
    const hidden = () => DB.prepare("SELECT hide_ends h FROM athlete_settings WHERE athlete_id='mia'").first<number>('h')
    const everything: Sharing = { visibility: 'group', categories: [...categories], maps: ['routes'], plans: false }
    async function choose(sharing: Sharing) {
        const account = await get<{ groups: { id: string; revision: string }[] }>('account', 'mia')
        const group = must(account.groups[0])
        return as('mia').request(
            origin + `/api/groups/${group.id}/sharing`,
            {
                method: 'POST',
                headers: { origin, 'x-split-viewer': 'mia', 'content-type': 'application/json', 'x-split-revision': group.revision },
                body: JSON.stringify(sharing),
            },
            env,
        )
    }
    beforeEach(() => DB.prepare("UPDATE athlete_settings SET hide_ends=0,share_routes=0,visibility='private' WHERE athlete_id='mia'").run())

    it('never changes hide_ends, though it writes share_routes for the previous Worker', async () => {
        expect((await choose(everything)).status).toBe(200)
        expect(await DB.prepare("SELECT share_routes r FROM athlete_settings WHERE athlete_id='mia'").first<number>('r')).toBe(1)
        expect(await hidden()).toBe(0)
        expect((await choose({ ...everything, maps: [] })).status).toBe(200)
        expect((await choose(everything)).status).toBe(200)
        expect(await hidden()).toBe(0)
    })
    it('still hides them when the previous Worker saves route maps or the distance', async () => {
        await choose({ ...everything, maps: [] })
        // The previous Worker writes its own revision and leaves by_group as the new one set it.
        await DB.prepare("UPDATE athlete_settings SET share_routes=1,revision='older' WHERE athlete_id='mia'").run()
        expect(await hidden()).toBe(1)
        await DB.prepare("UPDATE athlete_settings SET hide_ends=0 WHERE athlete_id='mia'").run()
        await DB.prepare("UPDATE athlete_settings SET privacy_zone_radius_m=450,revision='older too' WHERE athlete_id='mia'").run()
        expect(await hidden()).toBe(1)
    })
})
