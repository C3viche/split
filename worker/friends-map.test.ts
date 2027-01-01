/** What a group shows of its members' maps, over HTTP, with members who chose differently in two groups. */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { categories, type Sharing } from '../src/data'
import { shift } from '../src/metrics'
import { FriendsMapSchema, HeatSchema } from '../src/workouts/friends'
import { unpackLine } from '../src/workouts/line'
import type { WorkoutList } from '../src/workouts/rows'
import { createApp } from './app'
import { allow, bucket, database, metadata } from './fixture'
import { heatDay, refreshHeats } from './heat'
import { save } from './store'

const origin = 'https://example.org'
const DB = await database()
const STREAMS = await bucket()
const env = { ...metadata, DB, STREAMS, AUTH_LIMIT: allow, INGEST_LIMIT: allow, GARMIN_ENABLED: '1' }
const as = (who: string) => createApp(metadata, async () => who + '@example.org')
const get = (path: string, who: string) => as(who).request(origin + '/api/' + path, { headers: { 'x-split-viewer': who } }, env)
const post = (path: string, body: unknown, who: string, revision?: string) =>
    as(who).request(
        origin + '/api/' + path,
        {
            method: 'POST',
            headers: {
                ...{ origin, 'x-split-viewer': who, 'content-type': 'application/json' },
                ...(revision === undefined ? {} : { 'x-split-revision': revision }),
            },
            body: JSON.stringify(body),
        },
        env,
    )
const sql = (text: string, ...values: unknown[]) =>
    DB.prepare(text)
        .bind(...values)
        .run()

const today = heatDay()
const ago = (days: number) => shift(today, -days)
const full: Sharing = { visibility: 'group', categories: [...categories], maps: ['heatmap', 'routes'], plans: false }
const nothing: Sharing = { ...full, visibility: 'private', maps: [] }
const heatOnly: Sharing = { ...nothing, maps: ['heatmap'] }
/** Each member runs along a street of their own, about 2.5 km, so that whose lines are whose can be told. */
const street = { eli: 40, zoe: 41, dev: 42, mia: 43 }
const run = (who: keyof typeof street, upstream: string, days: number, back = false) => ({
    ...{ upstream, sport: 'road_run', durationSec: 1200, distanceM: 3000, avgPaceSecPerKm: 400 },
    ...{ startTimeUtc: ago(days) + 'T07:12:00Z', tzOffsetMinutes: 0, avgHr: 150, maxHr: 170, trainingLoad: 100 },
    route: Array.from({ length: 1200 }, (_, i) => ({ lat: street[who], lng: (back ? 1199 - i : i) / 40_000, t: i })),
    streams: Array.from({ length: 1201 }, (_, i) => ({ elapsedSec: i, speedMps: 2.5, hr: 150 })),
})

/** Everyone in the club; Eli, Zoe and Mia are also in the other group, without Dev. */
async function groups() {
    await sql("DELETE FROM members WHERE owner IN ('mia','eli','zoe','dev')")
    await sql(
        `INSERT INTO members(group_id,owner) VALUES('club','mia'),('club','eli'),('club','zoe'),('club','dev'),
        ('other','mia'),('other','eli'),('other','zoe')`,
    )
    await sql(
        "UPDATE athlete_settings SET privacy_zone_radius_m=200,hide_ends=1,by_group=revision WHERE athlete_id IN ('eli','zoe','dev','mia')",
    )
}
const choose = async (who: string, group: string, sharing: Sharing) => {
    const account = await (await get('account', who)).json<{ groups: { id: string; revision: string }[] }>()
    const revision = account.groups.find(({ id }) => id === group)!.revision
    expect((await post(`groups/${group}/sharing`, sharing, who, revision)).status).toBe(200)
}
const map = async (group: string, who = 'mia') => FriendsMapSchema.parse(await (await get(`groups/${group}/map`, who)).json())
const heat = (group: string, athlete: string, who = 'mia') => get(`groups/${group}/map/${athlete}/heat`, who)
const same = async (a: Response, b: Response) => {
    expect(a.status).toBe(b.status)
    expect(await a.json()).toEqual(await b.json())
}

beforeAll(async () => {
    await save({ DB, STREAMS }, 'eli', 'garmin', [
        ...[1, 2, 3, 4, 5].map(days => run('eli', 'e' + days, days, days % 2 === 0)),
        run('eli', 'old', 400),
    ])
    await save({ DB, STREAMS }, 'zoe', 'garmin', [run('zoe', 'z1', 1), run('zoe', 'z2', 2)])
    await save({ DB, STREAMS }, 'dev', 'garmin', [run('dev', 'd1', 1)])
    await save({ DB, STREAMS }, 'mia', 'garmin', [run('mia', 'm1', 1)])
}, 30000)
beforeEach(async () => {
    await groups()
    await sql('DELETE FROM heatmaps')
})

describe('who shares a map', () => {
    it('is nobody at first, however much else is shared', async () => {
        expect(await map('club')).toEqual({ mine: expect.any(Number), people: [] })
        await sql("UPDATE athlete_settings SET visibility='group' WHERE athlete_id='eli'")
        expect((await map('club')).people).toEqual([])
    })
    it('lists those who chose a heatmap, and those who chose routes with it', async () => {
        await choose('eli', 'club', full)
        await choose('zoe', 'club', heatOnly)
        const { people } = await map('club')
        expect(people.map(({ id, maps }) => [id, maps])).toEqual([
            ['eli', 'routes'],
            ['zoe', 'heat'],
        ])
        expect(new Set(people.map(person => person.colorIndex)).size).toBe(2)
    })
    it('never lists the viewer, and a heatmap needs no other choice', async () => {
        await choose('mia', 'club', heatOnly)
        expect((await map('club')).people).toEqual([])
        expect((await map('club', 'eli')).people.map(({ id }) => id)).toEqual(['mia'])
    })
    it('answers a member of no such group, or of another one, as it answers a group that is not there', async () => {
        await choose('zoe', 'other', heatOnly)
        await sql("DELETE FROM members WHERE owner='dev'")
        await sql("INSERT INTO members(group_id,owner) VALUES('other','dev')")
        const a = await get('groups/club/map', 'dev'),
            b = await get('groups/nowhere/map', 'dev')
        expect([a.status, b.status]).toEqual([404, 404])
        expect(await a.json()).toEqual(await b.json())
        expect((await get('groups/club/map', 'dev')).status).toBe(404)
    })
})

describe('a heatmap', () => {
    it('is what a member shares with a group, and nothing else comes with it', async () => {
        await choose('zoe', 'club', heatOnly)
        const answer = await heat('club', 'zoe')
        expect(answer.status).toBe(200)
        const body = HeatSchema.parse(await answer.json())
        expect(body.levels.join('').length).toBeGreaterThan(0)
        for (const path of ['workouts', 'lines?year=' + today.slice(0, 4)])
            expect((await get(`groups/club/map/zoe/${path}`, 'mia')).status).toBe(404)
    })
    it('holds no workout id, date or time, and nothing from which one is told apart', async () => {
        await choose('eli', 'club', heatOnly)
        const ids = (await DB.prepare("SELECT id,summary FROM activities WHERE owner='eli'").all<{ id: string; summary: string }>()).results
        const text = JSON.stringify(await (await heat('club', 'eli')).json())
        expect(Object.keys(JSON.parse(text) as object)).toEqual(['levels'])
        // Pieces are written in a letter code that has no digits, so no day, hour or number of workouts can be in it.
        expect(text).toMatch(/^\{"levels":\["[?-~ ]*","[?-~ ]*","[?-~ ]*","[?-~ ]*"\]\}$/)
        for (const { id, summary } of ids) {
            expect(text).not.toContain(id)
            const { startTimeUtc } = JSON.parse(summary) as { startTimeUtc: string }
            expect(text).not.toContain(startTimeUtc.slice(0, 10))
            expect(text).not.toContain(startTimeUtc.slice(11, 16))
        }
        expect(text).not.toContain('old')
    })
    it('covers the last 12 months, and has the same pieces whichever way and in whatever order they were done', async () => {
        await choose('eli', 'club', heatOnly)
        const { levels } = HeatSchema.parse(await (await heat('club', 'eli')).json())
        // Five workouts along one street, some of them the other way: one piece in the busiest class. The one 400 days ago is not in it.
        expect(levels.slice(0, 2).join('')).toBe('')
        const busy = levels.slice(2).filter(Boolean)
        expect(busy).toHaveLength(1)
        const line = unpackLine(busy[0]!)
        expect(line).toHaveLength(1)
        const [first, last] = [line[0]![0]!, line[0]!.at(-1)!]
        // The same way for everyone: from the west to the east.
        expect(last.lng).toBeGreaterThan(first.lng)
    })
    it('is not given for a member who shares only routes without a heatmap, or whose choice is paused or removed', async () => {
        await choose('eli', 'club', { ...full, maps: ['routes'] })
        expect((await heat('club', 'eli')).status).toBe(404)
        await choose('eli', 'club', heatOnly)
        expect((await heat('club', 'eli')).status).toBe(200)
        const { revision } = (await (await get('account', 'eli')).json<{ groups: { id: string; revision: string }[] }>()).groups.find(
            ({ id }) => id === 'club',
        )!
        expect((await post('groups/club/pause', { paused: true }, 'eli', revision)).status).toBe(200)
        const paused = await heat('club', 'eli')
        expect(paused.status).toBe(404)
        await same(paused, await heat('club', 'nobody'))
        expect((await map('club')).people).toEqual([])
    })
    it('ends with leaving, at once, and with a choice of nothing', async () => {
        await choose('eli', 'club', heatOnly)
        expect((await heat('club', 'eli')).status).toBe(200)
        await choose('eli', 'club', nothing)
        expect((await heat('club', 'eli')).status).toBe(404)
        await choose('eli', 'club', heatOnly)
        expect((await post('groups/club/leave', {}, 'eli')).status).toBe(200)
        expect((await heat('club', 'eli')).status).toBe(404)
    })
    it('is only for those in the group', async () => {
        await choose('zoe', 'club', heatOnly)
        await sql("DELETE FROM members WHERE group_id='club' AND owner='mia'")
        expect((await heat('club', 'zoe')).status).toBe(404)
        expect((await heat('club', 'zoe', 'dev')).status).toBe(200)
        await sql("DELETE FROM members WHERE group_id='club' AND owner='dev'")
        expect((await heat('club', 'zoe', 'dev')).status).toBe(404)
    })
    it('is read for one group with the choice for that group, also for someone in two with different choices', async () => {
        await choose('eli', 'club', full)
        await choose('eli', 'other', nothing)
        await choose('zoe', 'other', heatOnly)
        await choose('zoe', 'club', nothing)
        expect((await heat('club', 'eli')).status).toBe(200)
        expect((await heat('other', 'eli')).status).toBe(404)
        expect((await heat('club', 'zoe')).status).toBe(404)
        expect((await heat('other', 'zoe')).status).toBe(200)
        // Naming the wrong group does not borrow the other choice.
        expect((await get('groups/other/map/eli/workouts', 'mia')).status).toBe(404)
        expect((await get('groups/club/map/zoe/workouts', 'mia')).status).toBe(404)
        expect((await map('other')).people.map(({ id }) => id)).toEqual(['zoe'])
        expect((await map('club')).people.map(({ id }) => id)).toEqual(['eli'])
        // Dev is only in the club, and sees Eli's, and not the other group's Zoe.
        expect((await map('club', 'dev')).people.map(({ id }) => id)).toEqual(['eli'])
        expect((await heat('other', 'zoe', 'dev')).status).toBe(404)
    })
})

describe('routes', () => {
    // The year of yesterday's run, which on the first of January is not the year of today.
    const lines = (athlete: string, who = 'mia') => get(`groups/club/map/${athlete}/lines?year=${ago(1).slice(0, 4)}`, who)
    it('are listed and drawn for those who share them, cut as the member hides the start and finish', async () => {
        await choose('eli', 'club', full)
        const list = await (await get('groups/club/map/eli/workouts', 'mia')).json<WorkoutList>()
        expect(list.rows.length).toBe(6)
        expect(list.rows.every(row => !('climbChecked' in row) && !('climbAdjusted' in row))).toBe(true)
        const answer = await (await lines('eli')).json<{ lines: Record<string, string> }>()
        const parts = Object.values(answer.lines).map(line => unpackLine(line))
        expect(parts.length).toBeGreaterThan(0)
        // 200 m is hidden at each end of a street 2.5 km long.
        const lng = parts.flat(2).map(point => point.lng)
        expect(Math.min(...lng) * 111_320 * Math.cos((40 * Math.PI) / 180)).toBeGreaterThan(190)
        expect(Math.max(...lng)).toBeLessThan(1199 / 40_000)
    })
    it('are not given for a heatmap alone, nor to someone who is not in the group, nor when sharing is paused', async () => {
        await choose('eli', 'club', heatOnly)
        for (const path of ['workouts', 'lines?year=' + today.slice(0, 4)])
            expect((await get(`groups/club/map/eli/${path}`, 'mia')).status).toBe(404)
        await choose('eli', 'club', full)
        expect((await lines('eli')).status).toBe(200)
        await sql("DELETE FROM members WHERE owner='dev' AND group_id='club'")
        expect((await lines('eli', 'dev')).status).toBe(404)
        await sql("UPDATE members SET shared=0,maps_off=1 WHERE owner='eli' AND group_id='club'")
        expect((await lines('eli')).status).toBe(404)
        expect((await get('groups/club/map/eli/workouts', 'mia')).status).toBe(404)
    })
    it('are withheld for the group that has less, also when another group has more', async () => {
        await choose('eli', 'club', { ...full, maps: ['heatmap'] })
        await choose('eli', 'other', full)
        expect((await lines('eli')).status).toBe(404)
        expect((await get('groups/other/map/eli/lines?year=' + today.slice(0, 4), 'mia')).status).toBe(200)
    })
    it('are of the member who is asked for, and of nobody else in the group', async () => {
        await choose('eli', 'club', full)
        await choose('zoe', 'club', full)
        const own = await (await lines('zoe')).json<{ lines: Record<string, string> }>()
        for (const line of Object.values(own.lines)) expect(unpackLine(line)[0]![0]!.lat).toBeCloseTo(41, 3)
        const other = await DB.prepare("SELECT id FROM activities WHERE owner='eli' LIMIT 1").first<string>('id')
        expect(Object.keys(own.lines)).not.toContain(other)
    })
})

describe('a heatmap that is kept', () => {
    it('is made once, kept for the day, and made again when a workout goes', async () => {
        await choose('zoe', 'club', heatOnly)
        const first = await (await heat('club', 'zoe')).text()
        expect(await DB.prepare("SELECT built FROM heatmaps WHERE athlete='zoe'").first<string>('built')).toBe(today)
        await save({ DB, STREAMS }, 'zoe', 'garmin', [run('zoe', 'z3', 3, false)])
        // A route that was added waits for tomorrow, so that nobody sees a workout appear.
        expect(await (await heat('club', 'zoe')).text()).toBe(first)
        expect(await DB.prepare("SELECT stale FROM heatmaps WHERE athlete='zoe'").first<number>('stale')).toBe(1)
        await sql("DELETE FROM activities WHERE owner='zoe' AND id IN (SELECT id FROM activities WHERE owner='zoe' ORDER BY start LIMIT 1)")
        expect(await DB.prepare("SELECT 1 FROM heatmaps WHERE athlete='zoe'").first()).toBeNull()
        expect((await heat('club', 'zoe')).status).toBe(200)
        expect(await DB.prepare("SELECT built FROM heatmaps WHERE athlete='zoe'").first<string>('built')).toBe(today)
    })
    it('is made again on a new day, by the scheduled run, for those who share one and nobody else', async () => {
        await choose('zoe', 'club', heatOnly)
        await choose('eli', 'club', full)
        await sql("INSERT INTO heatmaps(athlete,built,body) VALUES('dev',?,'{}'),('zoe',?,'{}')", today, ago(1))
        expect(await refreshHeats(DB, today)).toBe(2)
        expect((await DB.prepare('SELECT athlete,built FROM heatmaps ORDER BY athlete').all()).results).toEqual([
            { athlete: 'eli', built: today },
            { athlete: 'zoe', built: today },
        ])
        expect(await refreshHeats(DB, today)).toBe(0)
        await choose('zoe', 'club', nothing)
        await refreshHeats(DB, today)
        expect(await DB.prepare("SELECT 1 FROM heatmaps WHERE athlete='zoe'").first()).toBeNull()
    })
})

describe('what a member sees of their own map as the group does', () => {
    const preview = async (who: string, group: string, draft: Sharing | null) =>
        (await post(`groups/${group}/preview`, { draft }, who)).json<{ heat?: unknown; route?: unknown; open: boolean }>()
    it('is the very heatmap that the group is given, or nothing where the group is given nothing', async () => {
        await choose('zoe', 'club', heatOnly)
        const given = await (await heat('club', 'zoe')).json()
        const stored = await preview('zoe', 'club', null)
        expect(stored.heat).toEqual(given)
        expect(stored.open).toBe(true)
        expect(await preview('zoe', 'club', heatOnly)).toMatchObject({ heat: given })
        expect((await preview('zoe', 'club', nothing)).heat).toBeUndefined()
        expect((await preview('zoe', 'other', null)).heat).toBeUndefined()
    })
    it('shows the heatmap alongside a route only for the choices that give both', async () => {
        const seen = await preview('eli', 'club', full)
        expect(seen.heat).toBeDefined()
        expect(seen.route).toBeDefined()
        expect((await preview('eli', 'club', { ...full, maps: ['routes'] })).heat).toBeUndefined()
        expect((await preview('eli', 'club', { ...heatOnly, visibility: 'summary_only' })).route).toBeUndefined()
    })
})
