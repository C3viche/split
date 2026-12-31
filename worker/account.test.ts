import { describe, expect, it } from 'vitest'
import { createApp } from './app'
import { allow, bucket, database, metadata } from './fixture'
import { jpeg, segment } from './jpeg.fixture'
import { sweep } from './store'
import type { GroupSharing } from '../src/groups/sharing'
import { must } from '../src/testing'

const origin = 'https://example.org'
const DB = await database()
const STREAMS = await bucket()
const env = { ...metadata, DB, STREAMS, AUTH_LIMIT: allow, INGEST_LIMIT: allow, GARMIN_ENABLED: '1' }
// Seeded: mia (admin) and eli share "club"; eli and zoe share "other"; dev is in no group.
const as = (who: string) => createApp(metadata, async () => who + '@example.org')
const get = (path: string, who = 'mia', headers: Record<string, string> = {}) =>
    as(who).request(origin + '/api/' + path, { headers: { 'x-split-viewer': who, ...headers } }, env)
const post = (path: string, body: unknown, who = 'mia', headers: Record<string, string> = {}) =>
    as(who).request(
        origin + '/api/' + path,
        {
            method: 'POST',
            headers: { origin, 'x-split-viewer': who, 'content-type': 'application/json', ...headers },
            body: JSON.stringify(body),
        },
        env,
    )
const upload = (body: Uint8Array<ArrayBuffer>, who = 'mia', headers: Record<string, string> = {}) =>
    as(who).request(
        origin + '/api/photo',
        { method: 'POST', headers: { origin, 'x-split-viewer': who, 'content-type': 'image/jpeg', ...headers }, body },
        env,
    )

type Person = { id: string; displayName: string; fullName?: string | null; photo?: string | null; email?: string; pending?: boolean }
type Account = {
    admin: boolean
    athleteId?: string
    profile: { displayName: string; fullName: string | null; photo: string | null }
    preferences: { unit: string; theme: string }
    goal: { weeklyDistanceM?: number; races: object[] }
    groups: (GroupSharing & { id: string; name: string; members: (Person & { you: boolean })[] })[]
    people?: Person[]
    allGroups?: { id: string; name: string; members: string[] }[]
}
const account = async (who = 'mia') => (await get('account', who)).json<Account>()
type Dashboard = {
    preferences: { unit: string; theme: string }
    data: {
        athletes: { id: string; name: string; photo?: string }[]
        goals: { athleteId: string; weeklyDistanceM: number; event?: string }[]
        groups: { id: string; athleteIds: string[] }[]
    }
}
const dashboard = async (who: string, group = 'club') => (await get('dashboard?group=' + group, who)).json<Dashboard>()
const visibleTo = async (who: string, group = 'club') => (await dashboard(who, group)).data.athletes.map(a => a.id).sort()
const settings = { visibility: 'group', categories: ['workouts', 'goal'], maps: [], plans: false }
const choice = async (who: string, group: string) => must((await account(who)).groups.find(({ id }) => id === group))
const share = async (who: string, group: string, visibility = 'group') => {
    const headers = { 'x-split-revision': (await choice(who, group)).revision }
    expect((await post('groups/' + group + '/sharing', { ...settings, visibility }, who, headers)).status).toBe(200)
}
const pause = async (who: string, group: string, paused: boolean) =>
    (await post('groups/' + group + '/pause', { paused }, who, { 'x-split-revision': (await choice(who, group)).revision })).status
const queued = async () => (await DB.prepare('SELECT key FROM cleanup').all<{ key: string }>()).results.map(r => r.key)
const keyOf = (url: string) => url.split('/').pop()!

describe('profile', () => {
    it('edits only the signed-in member and validates names', async () => {
        expect((await post('profile', { displayName: '  Mia C  ', fullName: ' Mia Alexandra Chen ' })).status).toBe(200)
        expect((await account()).profile).toMatchObject({ displayName: 'Mia C', fullName: 'Mia Alexandra Chen' })
        for (const body of [
            { displayName: '', fullName: '' },
            { displayName: 'x'.repeat(41), fullName: '' },
            { displayName: 'a\u202eb', fullName: '' },
            { displayName: 'ok', fullName: 'x'.repeat(81) },
            { displayName: 'ok', fullName: '', athleteId: 'eli' },
        ])
            expect((await post('profile', body)).status).toBe(400)
        expect((await account('eli')).profile.displayName).toBe('Athlete')
        const valid = { displayName: 'Mallory', fullName: '' }
        for (const headers of [
            { origin: 'https://evil.org' },
            { origin: '' },
            { 'x-split-viewer': 'eli' },
            { 'content-type': 'text/plain' },
        ] as Record<string, string>[])
            expect((await post('profile', valid, 'mia', headers)).status).toBe(403)
        expect((await post('profile', { displayName: 'Mia Chen', fullName: '' })).status).toBe(200)
        expect((await account()).profile.fullName).toBeNull()
        await post('profile', { displayName: 'Mia', fullName: 'Mia Alexandra Chen' })
    })
    it('requires the viewer header to read the account', async () => {
        expect((await as('mia').request(origin + '/api/account', {}, env)).status).toBe(403)
        expect((await get('account', 'mia', { 'x-split-viewer': 'eli' })).status).toBe(403)
    })
    it('shows full names to people in a shared group only, whatever their training privacy', async () => {
        const eli = await account('eli')
        expect(eli.groups.find(g => g.id === 'club')!.members.find(m => m.id === 'mia')).toMatchObject({
            displayName: 'Mia',
            fullName: 'Mia Alexandra Chen',
            you: false,
        })
        expect(eli.people).toBeUndefined()
        expect(JSON.stringify(eli)).not.toContain('@example.org')
        for (const outsider of ['zoe', 'dev']) expect(JSON.stringify(await account(outsider))).not.toContain('Alexandra')
        expect(JSON.stringify(await dashboard('eli'))).not.toContain('Alexandra')
    })
    it('shows a goal to the groups the member shares with', async () => {
        const race = { event: 'City marathon', date: '2131-04-13', target: '3:05:00' }
        expect((await post('goal', { weeklyDistanceM: 64000 })).status).toBe(200)
        expect((await post('races', { race, main: false })).status).toBe(201)
        expect((await account()).goal).toEqual({ weeklyDistanceM: 64000, races: [{ ...race, id: expect.any(String) }] })
        expect((await dashboard('mia')).data.goals).toContainEqual({ athleteId: 'mia', weeklyDistanceM: 64000, ...race })
        expect((await dashboard('eli')).data.goals.some(g => g.athleteId === 'mia')).toBe(false)
        await DB.prepare("UPDATE users SET goal=NULL WHERE athlete_id='mia'").run()
        expect((await account()).goal).toEqual({ races: [] })
        expect((await dashboard('mia')).data.goals).toEqual([])
    })
    it('persists distance unit and theme per member', async () => {
        expect((await account()).preferences).toEqual({ unit: 'mi', theme: 'system' })
        expect((await post('preferences', { unit: 'km', theme: 'dark' })).status).toBe(200)
        expect((await dashboard('mia')).preferences).toEqual({ unit: 'km', theme: 'dark' })
        expect((await account('eli')).preferences).toEqual({ unit: 'mi', theme: 'system' })
        // Invitations insert no unit, so the database supplies it.
        await DB.prepare("INSERT INTO users(athlete_id,email,role) VALUES('new','new@example.org','member')").run()
        expect(await DB.prepare("SELECT unit FROM users WHERE athlete_id='new'").first('unit')).toBe('mi')
        await DB.prepare("DELETE FROM users WHERE athlete_id='new'").run()
        expect((await post('preferences', { unit: 'yards', theme: 'dark' })).status).toBe(400)
    })
})

describe('layout', () => {
    const layoutOf = async (who: string) => (await (await get('dashboard?group=club', who)).json<{ layout: unknown }>()).layout
    const mine = [{ id: 'week' }, { id: 'training', w: 6, h: 9, tall: 5 }, { id: 'goals', off: true }, { id: 'later' }]
    it('is kept for the member who arranged it, and nobody else is sent it', async () => {
        expect(await layoutOf('mia')).toBeNull()
        expect((await post('layout', { layout: mine })).status).toBe(200)
        expect(await layoutOf('mia')).toEqual(mine)
        expect(await layoutOf('eli')).toBeNull()
        for (const path of ['dashboard?group=club', 'account']) expect(await (await get(path, 'eli')).text()).not.toContain('"tall"')
        expect((await dashboard('mia')).preferences).toEqual({ unit: 'km', theme: 'dark' })
        expect((await post('layout', { layout: null })).status).toBe(200)
        expect(await layoutOf('mia')).toBeNull()
    })
    it('keeps Progress apart from the overview, which a page from before then still means', async () => {
        const both = async (who: string) => {
            const { layout, progressLayout } = await (await get('dashboard?group=club', who)).json<Record<string, unknown>>()
            return [layout, progressLayout]
        }
        const progress = [
            { id: 'vo2max', tall: 4 },
            { id: 'restingHr', off: true },
        ]
        expect((await post('layout', { page: 'progress', layout: progress })).status).toBe(200)
        expect(await both('mia')).toEqual([null, progress])
        await post('layout', { layout: mine })
        expect(await both('mia')).toEqual([mine, progress])
        expect(await both('eli')).toEqual([null, null])
        for (const path of ['dashboard?group=club', 'account', 'progress?group=club&athlete=mia'])
            expect(await (await get(path, 'eli')).text()).not.toContain('"tall"')
        expect((await post('layout', { page: 'settings', layout: null })).status).toBe(400)
        await post('layout', { layout: null })
        await post('layout', { page: 'progress', layout: null })
        expect(await both('mia')).toEqual([null, null])
    })
    it('refuses what the page could not have sent, and shows the standard layout for text it cannot read', async () => {
        await post('layout', { layout: mine })
        for (const bad of [
            {},
            { layout: [{ id: 'week', w: 5 }] },
            { layout: [{ id: 'week' }, { id: 'week' }] },
            { layout: null, owner: 'eli' },
            mine,
        ])
            expect((await post('layout', bad)).status).toBe(400)
        expect(await layoutOf('mia')).toEqual(mine)
        for (const text of ['{', '{"a":1}', '[{"id":"week","w":5}]']) {
            await DB.prepare("UPDATE users SET layout=? WHERE athlete_id='mia'").bind(text).run()
            expect(await layoutOf('mia')).toBeNull()
        }
        await post('layout', { layout: null })
    })
})

it('counts the days where the viewer is', async () => {
    // These two are never on the same date.
    const days = await Promise.all(
        ['Pacific/Kiritimati', 'Etc/GMT+12'].map(async zone => {
            const read = async (path: string) => (await (await get(path, 'mia', { 'x-split-zone': zone })).json<{ today: string }>()).today
            const day = await read('dashboard')
            expect(await read('progress')).toBe(day)
            return day
        }),
    )
    expect(must(days[0]) > must(days[1])).toBe(true)
})

describe('photos', () => {
    it('stores a cleaned JPEG, serves it to entitled members and cleans up old objects', async () => {
        expect((await upload(jpeg({ extra: [segment(0xe1, 'Exif\0\0SECRET')] }))).status).toBe(200)
        const first = (await account()).profile.photo!
        expect(first).toMatch(/^\/api\/photos\/[0-9a-f-]{36}$/)
        const path = first.slice('/api/'.length)
        for (const who of ['mia', 'eli']) {
            const res = await as(who).request(origin + first, {}, env)
            expect(res.status).toBe(200)
            expect(res.headers.get('content-type')).toBe('image/jpeg')
            expect(res.headers.get('cache-control')).toBe('no-store')
            expect(res.headers.get('x-content-type-options')).toBe('nosniff')
            expect(new TextDecoder('latin1').decode(await res.arrayBuffer())).not.toContain('SECRET')
        }
        // zoe shares a group with eli but not with mia.
        for (const who of ['zoe', 'dev']) expect((await get(path, who)).status).toBe(404)
        expect((await get(path, 'unknown')).status).toBe(403)
        expect((await dashboard('mia')).data.athletes.find(a => a.id === 'mia')!.photo).toBe(first)
        expect((await account('eli')).groups.find(g => g.id === 'club')!.members.find(m => m.id === 'mia')!.photo).toBe(first)
        expect(await queued()).toEqual([])

        expect((await upload(jpeg({ width: 64, height: 64 }))).status).toBe(200)
        const second = (await account()).profile.photo!
        expect(await queued()).toEqual([keyOf(first)])
        await sweep(env)
        expect(await STREAMS.get(keyOf(first))).toBeNull()
        expect((await get(path)).status).toBe(404)

        expect((await post('photo/delete', {})).status).toBe(200)
        expect((await account()).profile.photo).toBeNull()
        expect(await queued()).toEqual([keyOf(second)])
        await sweep(env)
        expect(await STREAMS.get(keyOf(second))).toBeNull()
    })
    it('rejects foreign origins, other identities, other types and large bodies', async () => {
        for (const headers of [{ origin: 'https://evil.org' }, { origin: '' }, { 'x-split-viewer': 'eli' }] as Record<string, string>[])
            expect((await upload(jpeg(), 'mia', headers)).status).toBe(403)
        expect((await upload(jpeg(), 'mia', { 'content-type': 'image/png' })).status).toBe(415)
        expect((await upload(new Uint8Array([1, 2, 3]))).status).toBe(400)
        expect((await upload(jpeg({ width: 4000, height: 4000 }))).status).toBe(400)
        expect((await upload(jpeg({ scan: Array<number>(210_000).fill(1) }))).status).toBe(413)
        expect((await account()).profile.photo).toBeNull()
        expect((await STREAMS.list()).objects).toEqual([])
    })
    it('never serves other bucket objects', async () => {
        await STREAMS.put('workout-object', 'private')
        expect((await get('photos/workout-object')).status).toBe(404)
        await STREAMS.delete('workout-object')
    })
})

describe('groups', () => {
    it('refuses every admin route to members', async () => {
        const calls: [string, unknown][] = [
            ['admin/groups', { name: 'Mine' }],
            ['admin/groups/club', { name: 'Mine' }],
            ['admin/groups/club/delete', {}],
            ['admin/groups/club/members', { athleteId: 'dev' }],
            ['admin/groups/club/members/remove', { athleteId: 'mia' }],
            ['admin/invite', { email: 'new@example.com' }],
            ['admin/invite/cancel', { athleteId: 'dev' }],
        ]
        for (const [path, body] of calls) expect((await post(path, body, 'eli')).status, path).toBe(403)
        expect(await DB.prepare('SELECT count(*) n FROM training_groups').first('n')).toBe(2)
    })
    it('gives the admin display names and emails, without full names or photos of strangers', async () => {
        await post('profile', { displayName: 'Dev', fullName: 'Devendra Hidden' }, 'dev')
        await upload(jpeg(), 'dev')
        const data = await account()
        expect(data.admin).toBe(true)
        expect(data.people!.map(p => p.id).sort()).toEqual(['dev', 'eli', 'mia', 'zoe'])
        expect(data.people!.find(p => p.id === 'dev')).toEqual({ id: 'dev', displayName: 'Dev', email: 'dev@example.org', pending: false })
        expect(data.allGroups!.map(g => [g.name, g.members.sort()])).toContainEqual(['Track', ['eli', 'zoe']])
        expect(JSON.stringify(data)).not.toContain('Devendra')
        const photo = (await account('dev')).profile.photo!
        expect((await get(photo.slice(5))).status).toBe(404)
    })
    it('shares nothing extra until a new member opts in, without changing existing sharing', async () => {
        await share('eli', 'club')
        await share('zoe', 'other')
        expect(await visibleTo('mia')).toEqual(['eli', 'mia'])
        const { id } = await (await post('admin/groups', { name: ' Hill repeats ' })).json<{ id: string }>()
        for (const athleteId of ['mia', 'zoe']) expect((await post('admin/groups/' + id + '/members', { athleteId })).status).toBe(200)
        expect((await post('admin/groups/' + id + '/members', { athleteId: 'zoe' })).status).toBe(200)
        // Zoe already shares with another group, but joining a new one exposes nothing yet.
        expect(await visibleTo('mia', id)).toEqual(['mia'])
        // A newly joined group must not replace the one the dashboard opens on.
        const opened = await (await get('dashboard')).json<Dashboard>()
        expect(opened.data.groups.find(g => g.athleteIds.length > 1)?.id).toBe('club')
        expect((await account('zoe')).groups.find(g => g.id === id)).toMatchObject({
            ...{ name: 'Hill repeats', chosen: false, paused: false, sees: [] },
            sharing: { visibility: 'private', maps: [], plans: false },
        })
        expect((await get('activities?group=' + id + '&athlete=zoe')).status).toBe(200)
        await share('zoe', id)
        expect(await visibleTo('mia', id)).toEqual(['mia', 'zoe'])
        expect(await pause('zoe', id, true)).toBe(200)
        expect(await visibleTo('mia', id)).toEqual(['mia'])
        expect(await pause('zoe', id, false)).toBe(200)
        expect(await visibleTo('mia', id)).toEqual(['mia', 'zoe'])
        await share('zoe', id, 'private')
        expect(await visibleTo('mia', id)).toEqual(['mia'])
        // The other group was not touched by any of it.
        expect(await visibleTo('eli', 'other')).toEqual(['eli', 'zoe'])
        const revision = { 'x-split-revision': 'new' }
        expect((await post('groups/' + id + '/sharing', settings, 'dev', revision)).status).toBe(404)
        expect((await post('groups/other/sharing', { ...settings, athleteId: 'eli' }, 'zoe', revision)).status).toBe(400)
    })
    it('puts the admin in a new group, and counts those who do not share', async () => {
        type Named = { data: { groups: { id: string; sharing?: boolean; quiet?: number }[] } }
        const seen = async (who: string, group: string) => {
            const response = await get('dashboard?group=' + group, who)
            return response.status === 200 ? (await response.json<Named>()).data.groups.find(g => g.id === group) : response.status
        }
        const { id } = await (await post('admin/groups', { name: 'Quiet crew' })).json<{ id: string }>()
        const mine = async () => (await account()).groups.find(g => g.id === id)!
        expect((await mine()).chosen).toBe(false)
        expect((await mine()).members.map(m => m.id)).toEqual(['mia'])
        await post('admin/groups/' + id + '/members', { athleteId: 'zoe' })
        expect(await seen('mia', id)).toMatchObject({ sharing: false, quiet: 1 })
        const listed = async () =>
            (await (await get('account')).json<{ allGroups: { id: string; quiet: string[] }[] }>()).allGroups
                .find(g => g.id === id)!
                .quiet.sort()
        expect(await listed()).toEqual(['mia', 'zoe'])
        await share('zoe', id, 'private')
        expect(await seen('mia', id)).toMatchObject({ quiet: 1 })
        await share('zoe', id)
        expect(await seen('mia', id)).toMatchObject({ sharing: false, chosen: false, quiet: 0 })
        expect(await seen('zoe', id)).toMatchObject({ sharing: true, chosen: true, quiet: 1 })
        expect(await listed()).toEqual(['mia'])
        await pause('zoe', id, true)
        expect(await seen('mia', id)).toMatchObject({ quiet: 1 })
        expect(await listed()).toEqual(['mia', 'zoe'])
        expect(await seen('dev', id)).toBe(404)
        await post('admin/groups/' + id + '/delete', {})
    })
    it('renames, removes members and deletes', async () => {
        const id = (await account()).allGroups!.find(g => g.name === 'Hill repeats')!.id
        expect((await post('admin/groups/' + id, { name: 'Hills' })).status).toBe(200)
        expect((await post('admin/groups/' + id, { name: '' })).status).toBe(400)
        expect((await post('admin/groups/missing', { name: 'x' })).status).toBe(404)
        expect((await post('admin/groups/' + id + '/members', { athleteId: 'nobody' })).status).toBe(404)
        expect((await post('admin/groups/missing/members', { athleteId: 'dev' })).status).toBe(404)
        expect((await post('admin/groups/' + id + '/members/remove', { athleteId: 'zoe' })).status).toBe(200)
        expect((await account('zoe')).groups.map(g => g.id)).toEqual(['other'])
        expect((await get('dashboard?group=' + id, 'zoe')).status).toBe(404)
        expect((await post('admin/groups/' + id + '/delete', {})).status).toBe(200)
        expect((await account()).allGroups!.map(g => g.id).sort()).toEqual(['club', 'other'])
        expect((await post('admin/groups/' + id + '/delete', {})).status).toBe(404)
    })
    it('invites privately and cancels only invitations that were never used', async () => {
        const res = await post('admin/invite', { email: '  New.Friend@Example.com ' })
        expect(res.status).toBe(201)
        const { id } = await res.json<{ id: string }>()
        expect(
            await DB.prepare(
                `SELECT email,role,visibility,share_routes,share_health_metrics FROM users
            JOIN athlete_settings USING(athlete_id) WHERE athlete_id=?`,
            )
                .bind(id)
                .first(),
        ).toEqual({ email: 'new.friend@example.com', role: 'member', visibility: 'private', share_routes: 0, share_health_metrics: 0 })
        expect((await post('admin/invite', { email: 'new.friend@example.com' })).status).toBe(409)
        for (const email of ['bad', 'a@example.org']) expect((await post('admin/invite', { email })).status).toBe(400)
        expect((await account()).people!.find(p => p.id === id)!.pending).toBe(true)
        expect((await post('admin/invite/cancel', { athleteId: id })).status).toBe(200)
        expect(await DB.prepare('SELECT 1 FROM users WHERE athlete_id=?').bind(id).first()).toBeNull()

        const again = await (await post('admin/invite', { email: 'joins@example.com' })).json<{ id: string }>()
        await createApp(metadata, async () => 'joins@example.com').request(origin + '/api/health', {}, env)
        expect((await account()).people!.find(p => p.id === again.id)!.pending).toBe(false)
        expect((await post('admin/invite/cancel', { athleteId: again.id })).status).toBe(409)
        expect((await post('admin/invite/cancel', { athleteId: 'mia' })).status).toBe(409)
    })
})

describe('account deletion', () => {
    it('queues the photo for removal', async () => {
        const photo = (await account('dev')).profile.photo!
        expect((await post('delete', { confirm: 'DELETE' }, 'dev')).status).toBe(200)
        expect(await queued()).toContain(keyOf(photo))
        await sweep(env)
        expect(await STREAMS.get(keyOf(photo))).toBeNull()
    })
})
