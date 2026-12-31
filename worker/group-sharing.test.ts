/** A choice for each group: what is stored, what each group then reads, looking at it as they do, and leaving. */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Progress } from '../src/analysis/progress'
import { categories, type DashboardData, type Sharing } from '../src/data'
import { SeenSchema, type GroupSharing, type Seen } from '../src/groups/sharing'
import { monday, shift } from '../src/metrics'
import type { Plan } from '../src/plan'
import { must } from '../src/testing'
import { createApp } from './app'
import { allow, bucket, database, metadata } from './fixture'
import { save } from './store'

const origin = 'https://example.org'
const DB = await database()
const STREAMS = await bucket()
const env = { ...metadata, DB, STREAMS, AUTH_LIMIT: allow, INGEST_LIMIT: allow, GARMIN_ENABLED: '1' }
const as = (who: string) => createApp(metadata, async () => who + '@example.org')
const get = (path: string, who: string) => as(who).request(origin + '/api/' + path, { headers: { 'x-split-viewer': who } }, env)
const read = async <T>(path: string, who: string) => (await get(path, who)).json<T>()
const post = (path: string, body: unknown, who = 'mia', revision?: string) =>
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

const today = new Date().toISOString().slice(0, 10)
const ago = (days: number) => shift(today, -days)
const everything: Sharing = { visibility: 'group', categories: [...categories], maps: ['routes'], plans: true }
const only = (...ticked: Sharing['categories']): Sharing => ({ visibility: 'group', categories: ticked, maps: [], plans: false })
const nothing: Sharing = { ...everything, visibility: 'private' }
const totals: Sharing = { ...everything, visibility: 'summary_only' }

const choice = async (group: string, who = 'mia') => must((await read<Account>('account', who)).groups.find(({ id }) => id === group))
const choose = async (group: string, sharing: Sharing, who = 'mia', revision?: string) =>
    (await post(`groups/${group}/sharing`, sharing, who, revision ?? (await choice(group, who)).revision)).status
const pause = async (group: string, paused: boolean, revision?: string) =>
    (await post(`groups/${group}/pause`, { paused }, 'mia', revision)).status
/** What the version before reads: one choice, and whether each group is switched on. */
const older = async () => ({
    ...(await DB.prepare("SELECT visibility,share_routes routes,categories FROM athlete_settings WHERE athlete_id='mia'").first()),
    on: (await DB.prepare("SELECT group_id id FROM members WHERE owner='mia' AND shared=1 ORDER BY id").all<{ id: string }>()).results.map(
        ({ id }) => id,
    ),
})

const run = (upstream: string, days: number, seconds: number, speed: number, hr: number) => ({
    ...{ upstream, sport: 'road_run', durationSec: seconds, distanceM: seconds * speed, avgPaceSecPerKm: 1000 / speed },
    ...{ startTimeUtc: ago(days) + 'T00:10:00Z', tzOffsetMinutes: 0, avgHr: hr, maxHr: hr + 9, trainingLoad: 217 },
    route: Array.from({ length: 1200 }, (_, i) => ({ lat: 0, lng: i / 40_000, t: i })),
    streams: Array.from({ length: seconds + 1 }, (_, i) => ({ elapsedSec: i, speedMps: speed, hr })),
})

beforeAll(async () => {
    await save({ DB, STREAMS }, 'mia', 'garmin', [
        ...[0, 3, 10, 17].map((days, i) => run('easy' + i, days, 3000, 3, 138)),
        ...[run('a', 5, 600, 4.4, 178), run('b', 12, 1200, 4.1, 178), run('c', 19, 1800, 3.9, 178)],
    ])
    await save({ DB, STREAMS }, 'eli', 'garmin', [run('eli', 0, 1234, 2.5, 151)])
    await DB.batch([
        ...Array.from({ length: 40 }, (_, i) =>
            DB.prepare('INSERT INTO daily VALUES(?,?,?,?)').bind(
                ...['mia', 'garmin', ago(i)],
                JSON.stringify({ athleteId: 'mia', date: ago(i), restingHr: 44, hrvMs: 93, sleepSec: 27123, vo2Max: 61.7 }),
            ),
        ),
        DB.prepare("UPDATE users SET goal=? WHERE athlete_id='mia'").bind(
            JSON.stringify({ event: 'City marathon', date: ago(-90), raceDistanceM: 42195, weeklyDistanceM: 60_000 }),
        ),
        DB.prepare("INSERT INTO plan_days(owner,day,data,revision) VALUES('mia',?,?,1)").bind(
            ago(-1),
            JSON.stringify({ sessions: [{ sport: 'run', type: 'Easy', durationSec: 3600 }] }),
        ),
    ])
}, 30000)
// Mia is in the club with Eli, and in the other group with Eli and Zoe.
beforeEach(async () => {
    await sql("DELETE FROM members WHERE owner IN ('mia','eli')")
    await sql("INSERT INTO members(group_id,owner) VALUES('club','mia'),('club','eli'),('other','mia'),('other','eli')")
    await sql(
        "UPDATE athlete_settings SET visibility='private',categories=NULL,share_routes=0,privacy_zone_radius_m=200,by_group=revision WHERE athlete_id='mia'",
    )
})

/** The parts of the account read here, kept apart from the browser's own code. */
interface Account {
    groups: (GroupSharing & { id: string })[]
    allGroups?: { id: string; members: string[] }[]
}

describe('a choice for one group', () => {
    const dashboard = async (group: string, who = 'eli') => (await read<{ data: DashboardData }>('dashboard?group=' + group, who)).data
    const mias = <T extends { athleteId: string }>(list: T[] | undefined) => (list ?? []).filter(({ athleteId }) => athleteId === 'mia')

    it('is what that group reads, and nothing of it reaches another', async () => {
        expect(await choose('club', everything)).toBe(200)
        expect(await choose('other', totals)).toBe(200)
        const club = await dashboard('club'),
            other = await dashboard('other')
        expect(mias(club.activities).length).toBeGreaterThan(3)
        expect(mias(club.dailyMetrics).length).toBeGreaterThan(20)
        expect([mias(other.activities), mias(other.dailyMetrics)]).toEqual([[], []])
        expect(mias(other.summaries).length).toBe(1)
        for (const [path, status] of [
            [`progress?athlete=mia&group=club`, 200],
            [`progress?athlete=mia&group=other`, 404],
            [`targets?athlete=mia&group=other`, 404],
            // Eli is in both, and gets what the two allow together. Zoe is in one.
            [`progress?athlete=mia`, 200],
        ] as const)
            expect((await get(path, 'eli')).status, path).toBe(status)
        const { results } = await DB.prepare("SELECT id FROM activities WHERE owner='mia'").all<{ id: string }>()
        const id = must(results[0]).id
        const open = async (who: string, query = '') => (await get(`activities/${id}${query}`, who)).status
        expect([await open('eli'), await open('eli', '?group=club'), await open('eli', '?group=other')]).toEqual([200, 200, 404])
        expect([await open('zoe'), await open('zoe', '?group=other'), await open('zoe', '?group=club')]).toEqual([404, 404, 404])
        expect((await get('progress?athlete=mia', 'zoe')).status).toBe(404)
        expect((await get(`plan?athlete=mia&from=${today}&to=${ago(-1)}`, 'zoe')).status).toBe(404)
        expect((await read<{ people: { id: string }[] }>(`plans?group=other&from=${today}&to=${today}`, 'eli')).people).toHaveLength(1)
    })

    it('says which group a dashboard shows when none was asked for', async () => {
        await choose('other', everything)
        const { data } = await read<{ data: DashboardData }>('dashboard', 'eli')
        expect(data.groups.map(({ id, athleteIds }) => [id, athleteIds])).toEqual([
            ['club', ['eli']],
            ['other', ['eli']],
        ])
        expect(mias(data.activities)).toEqual([])
    })

    it('keeps for the version before only what every group may see', async () => {
        await choose('club', everything)
        expect(await older()).toEqual({ visibility: 'group', routes: 1, categories: JSON.stringify(categories), on: ['club'] })
        await choose('other', only('workouts', 'mileage'))
        expect(await older()).toEqual({ visibility: 'group', routes: 0, categories: '["workouts","mileage"]', on: ['club', 'other'] })
        await choose('other', totals)
        expect(await older()).toMatchObject({ visibility: 'summary_only', routes: 0, on: ['club', 'other'] })
        // A paused group still counts, as it can be switched on again there.
        expect(await pause('other', true)).toBe(200)
        expect(await older()).toMatchObject({ visibility: 'summary_only', on: ['club'] })
        await choose('other', nothing)
        expect(await older()).toEqual({ visibility: 'group', routes: 1, categories: JSON.stringify(categories), on: ['club'] })
        // The choice for the club was the same all along.
        expect((await choice('club')).sharing).toEqual(everything)
    })

    it('switches off what the version before had switched on for a group that is given nothing', async () => {
        await sql("UPDATE members SET shared=1 WHERE owner='mia' AND group_id='other'")
        await choose('club', everything)
        expect((await older()).on).toEqual(['club'])
    })

    it('says what they see, who sees more elsewhere, and keeps the ticks of a level that does not use them', async () => {
        await choose('club', everything)
        await choose('other', only('mileage'))
        expect(await choice('club')).toMatchObject({ sees: [...categories, 'routes', 'plan'], paused: false, chosen: true, elsewhere: [] })
        // Zoe is only in this one.
        expect(await choice('other')).toMatchObject({ sees: ['mileage'], elsewhere: [{ name: 'Athlete', group: 'club' }] })
        await choose('club', nothing)
        expect(await choice('club')).toMatchObject({ sharing: nothing, sees: [], paused: false })
    })

    it('is refused when it is not whole, not known, or for a group the member is not in', async () => {
        const { revision } = await choice('club')
        for (const body of [
            { ...everything, categories: ['sleep'] },
            { ...everything, maps: ['panorama'] },
            { ...everything, visibility: 'everyone' },
            { ...everything, plans: 1 },
            { ...everything, athleteId: 'eli' },
            { visibility: 'group' },
            { shared: true },
            null,
        ])
            expect((await post('groups/club/sharing', body, 'mia', revision)).status, JSON.stringify(body)).toBe(400)
        expect((await post('groups/club/sharing', everything)).status).toBe(400)
        for (const group of ['nowhere', 'club%27'])
            expect((await post(`groups/${group}/sharing`, everything, 'mia', revision)).status).toBe(404)
        expect((await post('groups/club/sharing', everything, 'zoe', revision)).status).toBe(404)
        expect((await choice('club')).chosen).toBe(false)
    })
})

describe('two tabs', () => {
    it('cannot undo each other for one group, and do not get in the way for two', async () => {
        const club = (await choice('club')).revision,
            other = (await choice('other')).revision
        expect(await choose('club', totals, 'mia', club)).toBe(200)
        expect(await choose('club', everything, 'mia', club)).toBe(409)
        expect((await choice('club')).sharing).toEqual(totals)
        expect(await choose('other', everything, 'mia', other)).toBe(200)
    })

    it('saving at the same moment both count, and leave the narrowest of the two', async () => {
        const answers = await Promise.all([choose('club', everything, 'mia', 'new'), choose('other', totals, 'mia', 'new')])
        expect(answers).toEqual([200, 200])
        expect([(await choice('club')).sharing, (await choice('other')).sharing]).toEqual([everything, totals])
        expect(await older()).toMatchObject({ visibility: 'summary_only' })
        const again = (await choice('club')).revision
        const same = await Promise.all([nothing, everything, totals].map(sharing => choose('club', sharing, 'mia', again)))
        expect(same.sort()).toEqual([200, 409, 409])
    })

    it('always lets a pause through, and shares again only what was on the page', async () => {
        await choose('club', everything)
        const { revision } = await choice('club')
        expect(await pause('club', true, 'anything')).toBe(200)
        expect(await choice('club')).toMatchObject({ paused: true, sees: [], sharing: everything })
        expect((await get('progress?athlete=mia&group=club', 'eli')).status).toBe(404)
        // The page that read it before the pause does not know of it.
        expect(await choose('club', totals, 'mia', revision)).toBe(409)
        expect(await pause('club', false)).toBe(400)
        expect(await pause('club', false, revision)).toBe(409)
        expect(await pause('club', false, (await choice('club')).revision)).toBe(200)
        expect(await choice('club')).toMatchObject({ paused: false, sharing: everything })
        expect((await get('progress?athlete=mia&group=club', 'eli')).status).toBe(200)
        expect(await pause('nowhere', true)).toBe(404)
        // There is nothing to pause where nothing is shared.
        expect(await pause('other', false, (await choice('other')).revision)).toBe(409)
        expect((await choice('other')).paused).toBe(false)
    })
})

describe('seeing what they see', () => {
    const preview = async (group: string, draft: Sharing | null, who = 'mia') => {
        const response = await post(`groups/${group}/preview`, { draft }, who)
        expect(response.status).toBe(200)
        return SeenSchema.strict().parse(await response.json())
    }
    const last = <T, V>(items: T[], value: (item: T) => V | null) => items.map(value).findLast(v => v !== null) ?? undefined

    /** The same facts, from what Eli is really sent. */
    async function received(group: string): Promise<Partial<Seen>> {
        const { data } = await read<{ data: DashboardData }>('dashboard?group=' + group, 'eli')
        const workouts = mias(data.activities),
            readings = mias(data.dailyMetrics).sort((a, b) => a.date.localeCompare(b.date))
        const answer = await get(`progress?athlete=mia&group=${group}`, 'eli')
        const progress = answer.status === 200 ? await answer.json<Progress>() : undefined
        const pace = (speed?: number) => speed && 1000 / speed
        const weeks = progress?.weeks ?? []
        const newest = workouts[0]
        const streams = newest && (await read<{ segments?: object[][] }>(`activities/${newest.id}/streams?group=${group}`, 'eli'))
        const plan = await get(`plan?athlete=mia&from=${ago(-1)}&to=${ago(-1)}`, 'eli')
        const days = (data.volume ?? []).filter(({ athleteId, date }) => athleteId === 'mia' && date >= monday(today))
        const week = mias(data.summaries)[0]
        return JSON.parse(
            JSON.stringify({
                workout: newest && {
                    ...{ sport: newest.sport, day: newest.startTimeUtc.slice(0, 10), durationSec: newest.durationSec },
                    ...{ distanceM: newest.distanceM, paceSecPerKm: newest.avgPaceSecPerKm, avgHr: newest.avgHr },
                },
                mapped: !!streams?.segments,
                week: week?.distanceM ?? (days.length ? days.reduce((sum, day) => sum + (day.distanceM ?? 0), 0) : undefined),
                figures: {
                    vo2max: last(weeks, w => w.vo2max) ?? readings.at(-1)?.vo2Max,
                    ...{ lt1SecPerKm: pace(last(weeks, w => w.lt1)), lt2SecPerKm: pace(last(weeks, w => w.threshold)) },
                    ...{ predictionSec: last(weeks, w => w.predictionSec), fitness: last(progress?.days ?? [], d => d.fitness) },
                    ...{ restingHr: readings.at(-1)?.restingHr, hrvMs: readings.at(-1)?.hrvMs, sleepSec: readings.at(-1)?.sleepSec },
                },
                goal: mias(data.goals)[0]?.event,
                plan: plan.status === 200 ? ((await plan.json<Plan>()).days[0]?.sessions.length ?? 0) : undefined,
            }),
        ) as Partial<Seen>
    }
    const mias = <T extends { athleteId: string }>(list: T[] | undefined) => (list ?? []).filter(({ athleteId }) => athleteId === 'mia')
    const said = (seen: Seen, sharing: Sharing) =>
        JSON.parse(
            JSON.stringify({
                ...{ workout: seen.workout, mapped: !!seen.route, figures: seen.figures, goal: seen.goal?.event },
                // The page adds up a week of workouts by itself.
                week: sharing.categories.includes('workouts') && sharing.visibility === 'group' ? undefined : seen.week?.distanceM,
                plan: seen.tomorrow === undefined ? undefined : (seen.tomorrow?.length ?? 0),
            }),
        ) as object

    const drafts: [string, Sharing][] = [
        ['everything', everything],
        ['nothing', nothing],
        ['weekly totals', totals],
        ['nothing ticked', only()],
        ...categories.map((c): [string, Sharing] => [c, only(c)]),
        ['maps without workouts', { ...only('mileage'), maps: ['routes'] }],
        ['workouts and heart rate', only('workouts', 'heartRate', 'fitness')],
        ['workouts, maps and mileage', { ...only('workouts', 'mileage'), maps: ['routes'] }],
        ['the plan alone', { ...only(), plans: true }],
    ]
    it.each(drafts)('is what someone in the group is really sent: %s', async (_, sharing) => {
        const before = await DB.prepare('SELECT * FROM members ORDER BY group_id,owner').all()
        const seen = await preview('club', sharing)
        // The draft is stored nowhere.
        expect((await DB.prepare('SELECT * FROM members ORDER BY group_id,owner').all()).results).toEqual(before.results)
        expect((await choice('club')).chosen).toBe(false)
        expect(await choose('club', sharing)).toBe(200)
        expect(await preview('club', null)).toEqual(seen)
        expect(said(seen, sharing)).toEqual(await received('club'))
    })

    it('has something in every part when everything is shared, so that the comparison means something', async () => {
        const seen = await preview('club', everything)
        expect(Object.keys(seen).sort()).toEqual(['figures', 'goal', 'open', 'route', 'today', 'tomorrow', 'week', 'workout'])
        expect(Object.keys(seen.figures).length).toBeGreaterThanOrEqual(7)
        expect(seen.route!.flat().length).toBeLessThan(420)
        // Without the times of its points, and with its ends cut off as for anyone.
        expect(must(seen.route![0])[0]).toEqual({ lat: 0, lng: expect.any(Number) })
        expect(must(must(seen.route![0])[0]).lng).toBeGreaterThan(0.001)
    })

    it('cuts the route as the real read does: hidden, or whole when its owner shows the ends', async () => {
        const first = (seen: Seen) => must(must(seen.route?.[0])[0]).lng
        await sql("UPDATE athlete_settings SET hide_ends=0 WHERE athlete_id='mia'")
        expect(first(await preview('club', everything))).toBe(0)
        await sql("UPDATE athlete_settings SET hide_ends=1 WHERE athlete_id='mia'")
        expect(first(await preview('club', everything))).toBeGreaterThan(0.001)
    })

    it('is empty while sharing is paused, and shows a draft all the same', async () => {
        await choose('club', everything)
        await pause('club', true)
        expect(await preview('club', null)).toEqual({ today, open: false, figures: {} })
        expect((await preview('club', everything)).open).toBe(true)
    })

    it('never holds anyone else’s training, and is not for a group the member is not in', async () => {
        await choose('club', everything, 'eli')
        const text = JSON.stringify(await preview('club', everything))
        expect(text).not.toMatch(/1234|"eli"|3085/)
        for (const [who, group] of [
            ['zoe', 'club'],
            ['dev', 'club'],
            ['mia', 'nowhere'],
        ] as const)
            expect((await post(`groups/${group}/preview`, { draft: everything }, who)).status).toBe(404)
        for (const body of [{}, { draft: { ...everything, athleteId: 'eli' } }, { draft: null, athlete: 'eli' }])
            expect((await post('groups/club/preview', body)).status).toBe(400)
    })
})

describe('leaving a group', () => {
    const left = async (group: string, who = 'mia') => (await post(`groups/${group}/leave`, {}, who)).status

    it('ends sharing both ways, and takes the member out of its goals', async () => {
        await choose('club', everything)
        await choose('club', everything, 'eli')
        await sql(
            `INSERT INTO targets(id,group_id,mode,data,created,creator) VALUES('both','club','together',?1,0,'eli'),('alone','club','together',?1,0,'mia')`,
            JSON.stringify({ kind: 'milestone', measure: 'distance', amount: 40_000_000, start: ago(4) }),
        )
        await sql("INSERT INTO target_members(target,owner,joined) VALUES('both','mia',?1),('both','eli',?1),('alone','mia',?1)", ago(4))
        expect(await left('club')).toBe(200)
        expect((await get('dashboard?group=club', 'mia')).status).toBe(404)
        expect(await (await get('dashboard?group=club', 'eli')).text()).not.toContain('Mia Chen')
        for (const [who, athlete] of [
            ['eli', 'mia'],
            ['mia', 'eli'],
        ] as const)
            expect((await get('progress?athlete=' + athlete, who)).status).toBe(404)
        expect((await DB.prepare('SELECT target,owner FROM target_members').all()).results).toEqual([{ target: 'both', owner: 'eli' }])
        expect((await DB.prepare('SELECT id FROM targets').all()).results).toEqual([{ id: 'both' }])
        expect(await DB.prepare("SELECT count(*) n FROM activities WHERE owner='mia'").first('n')).toBe(7)
        expect(await left('club')).toBe(404)
        expect((await choice('other')).sharing.visibility).toBe('private')
    })

    it('needs someone to add them again, and then starts from nothing', async () => {
        await choose('club', everything)
        await left('club')
        expect((await post('admin/groups/club/members', { athleteId: 'mia' }, 'eli')).status).toBe(403)
        expect((await post('admin/groups/club/members', { athleteId: 'mia' })).status).toBe(200)
        expect(await choice('club')).toMatchObject({ chosen: false, sees: [], sharing: { visibility: 'private' } })
    })

    it('works for an admin who is the last one, and leaves the group there', async () => {
        await left('club', 'eli')
        expect(await left('club')).toBe(200)
        const { allGroups } = await read<Account>('account', 'mia')
        expect(must(allGroups?.find(({ id }) => id === 'club')).members).toEqual([])
    })

    it('is only ever about the member themself', async () => {
        expect((await post('groups/club/leave', { athleteId: 'eli' })).status).toBe(400)
        expect(await left('club', 'zoe')).toBe(404)
        expect((await read<Account>('account', 'eli')).groups).toHaveLength(2)
    })
})

describe('a heatmap', () => {
    const heat: Sharing = { ...nothing, maps: ['heatmap'] }
    const row = () =>
        DB.prepare("SELECT level,shared,maps_off off,maps FROM members WHERE owner='mia' AND group_id='club'").first<{
            level: string
            shared: number
            off: number
            maps: string
        }>()

    it('is shared at the level nothing, with the previous Worker told that nothing is switched on', async () => {
        expect(await choose('club', heat)).toBe(200)
        expect(await row()).toEqual({ level: 'private', shared: 0, off: 0, maps: '["heatmap"]' })
        expect(await older()).toMatchObject({ visibility: 'private', routes: 0, on: [] })
        expect((await choice('club')).sees).toEqual(['heatmap'])
        expect((await choice('other')).sees).toEqual([])
    })
    it('is paused and shared again without becoming a level, and a pause that is lifted needs the choice as it was read', async () => {
        await choose('club', heat)
        const { revision } = await choice('club')
        expect(await pause('club', true)).toBe(200)
        expect(await row()).toMatchObject({ level: 'private', shared: 0, off: 1 })
        expect(await choice('club')).toMatchObject({ paused: true, sees: [] })
        expect(await pause('club', false, 'old')).toBe(409)
        expect(await pause('club', false, (await choice('club')).revision)).toBe(200)
        expect(await row()).toMatchObject({ level: 'private', shared: 0, off: 0 })
        expect(await choice('club')).toMatchObject({ paused: false, sees: ['heatmap'] })
        expect(revision).not.toBe((await choice('club')).revision)
    })
    it('cannot be paused where nothing is shared', async () => {
        await choose('club', nothing)
        expect(await pause('club', true)).toBe(409)
        expect(await row()).toMatchObject({ off: 0 })
    })
    it('is kept next to a level, and a save starts it again', async () => {
        await choose('club', { ...totals, maps: ['heatmap', 'routes'] })
        await pause('club', true)
        expect(await row()).toMatchObject({ level: 'summary_only', shared: 0, off: 1 })
        await choose('club', { ...totals, maps: ['heatmap'] })
        expect(await row()).toMatchObject({ shared: 1, off: 0 })
        expect((await choice('club')).sees).toEqual(['mileage', 'goal', 'heatmap'])
    })
})
