/**
 * What another member receives, under every sharing choice. Every field that carries a value in any
 * response is compared with the list below, so a new field fails here until it is given a category.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { GroupTargetStatusSchema, type GroupTargetStatus } from '../src/analysis/group-targets'
import { categories, type Category } from '../src/data'
import type { Progress } from '../src/analysis/progress'
import { shift } from '../src/metrics'
import { api } from './api'
import { createApp } from './app'
import { allow, bucket, database, metadata } from './fixture'
import { healthSwitch } from './privacy'
import { save } from './store'
import { must } from '../src/testing'

const origin = 'https://example.org'
const DB = await database()
const STREAMS = await bucket()
const env = { ...metadata, DB, STREAMS, AUTH_LIMIT: allow, INGEST_LIMIT: allow, GARMIN_ENABLED: '1' }
// mia and eli share the club.
const get = (path: string, who = 'eli') =>
    createApp(metadata, async () => who + '@example.org').request(origin + '/api/' + path, { headers: { 'x-split-viewer': who } }, env)

const today = new Date().toISOString().slice(0, 10)
const ago = (days: number) => shift(today, -days)

const choose = (
    ticked: readonly Category[] | null,
    { visibility = 'group', routes = false, health = !!ticked && healthSwitch([...ticked]) } = {},
) =>
    DB.prepare(
        `UPDATE athlete_settings SET categories=?,visibility=?,share_routes=?,share_health_metrics=?,
        privacy_zone_radius_m=100 WHERE athlete_id='mia'`,
    )
        .bind(ticked && JSON.stringify(ticked), visibility, Number(routes), Number(health))
        .run()

/** A recording with every channel. Steady enough for efficiency and decoupling. */
const recording = (seconds: number, speed: number, hr: number) =>
    Array.from({ length: seconds + 1 }, (_, i) => ({
        elapsedSec: i,
        speedMps: speed,
        hr,
        altitudeM: 100 + (i % 7),
        cadence: 176,
        verticalOscillationMm: 82,
        contactMs: 231,
        powerW: 301,
    }))
const workout = (upstream: string, days: number, seconds: number, speed: number, hr: number) => ({
    upstream,
    sport: 'road_run',
    durationSec: seconds,
    distanceM: seconds * speed,
    elapsedSec: seconds + 31,
    treadmill: false,
    startTimeUtc: ago(days) + 'T12:00:00Z',
    tzOffsetMinutes: 0,
    avgHr: hr,
    maxHr: hr + 9,
    avgCadence: 176,
    avgPaceSecPerKm: 1000 / speed,
    elevationGainM: 123,
    elevationLossM: 119,
    trainingLoad: 217,
    laps: [{ distanceM: 1000, durationSec: 250, avgHr: hr, avgCadence: 176, offsetSec: 1 }],
    route: Array.from({ length: 40 }, (_, i) => ({ lat: 0, lng: i / 1000, t: i * 7 })),
    streams: recording(seconds, speed, hr),
})

const goal = {
    event: 'Secret Marathon',
    date: ago(-90),
    target: '3:11:00',
    raceDistanceM: 42195,
    weeklyDistanceM: 77000,
    others: [
        { id: 'secret-id', event: 'Secret 10K', date: ago(-20), target: '41:00', raceDistanceM: 10000 },
        { id: 'gone', event: 'Past Secret', date: ago(20) },
    ],
}

const groupGoal = { kind: 'milestone', measure: 'distance', amount: 40_000_000, start: ago(40) }

beforeAll(async () => {
    // Easy runs near the first threshold, hard ones at three lengths, over two weeks and more.
    // One today, so that this week's totals have something in them.
    const easy = [0, 3, 10, 17].map((days, i) => workout('easy' + i, days, 3000, 3, 138))
    const efforts: [number, number, number][] = [
        [5, 600, 4.4],
        [12, 1200, 4.1],
        [19, 1800, 3.9],
        [24, 300, 4.8],
    ]
    const hard = efforts.map(([days, seconds, speed], i) => workout('hard' + i, days, seconds, speed, 178))
    await save({ DB, STREAMS }, 'mia', 'garmin', [...easy, ...hard])
    await DB.batch([
        ...Array.from({ length: 80 }, (_, i) =>
            DB.prepare('INSERT INTO daily VALUES(?,?,?,?)').bind(
                'mia',
                'garmin',
                ago(i),
                JSON.stringify({ athleteId: 'mia', date: ago(i), restingHr: 44, hrvMs: 93, sleepSec: 27123, vo2Max: 61.7 }),
            ),
        ),
        DB.prepare("UPDATE users SET goal=? WHERE athlete_id='mia'").bind(JSON.stringify(goal)),
        DB.prepare("INSERT INTO blocks(id,owner,name,start_day,end_day) VALUES('b','mia','Secret base',?,?)").bind(ago(60), ago(1)),
        ...[
            { kind: 'habit', measure: 'runs', amount: 1, weeks: 2, start: ago(40), name: 'Secret habit' },
            { kind: 'speed', distanceM: 1000, seconds: 240, start: ago(40), end: ago(-9) },
        ].map((target, i) =>
            DB.prepare(
                `INSERT INTO
            targets(id,owner,data,created) VALUES(?,'mia',?,0)`,
            ).bind('t' + i, JSON.stringify(target)),
        ),
        // A goal of the group that mia has not joined.
        DB.prepare(`INSERT INTO targets(id,group_id,mode,data,created,creator) VALUES('g','club','everyone',?,0,'eli')`).bind(
            JSON.stringify(groupGoal),
        ),
        DB.prepare("INSERT INTO target_members(target,owner,joined) VALUES('g','eli',?)").bind(today),
        DB.prepare("INSERT INTO health_records VALUES('mia','garmin',?,'sleep',?)").bind(
            today,
            JSON.stringify({ calendarDate: today, note: 'Secret night' }),
        ),
    ])
}, 30000)

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
/** The path of every value that is not blank. */
function paths(value: Json, at: string, into: Set<string>) {
    if (value === null) return
    if (Array.isArray(value)) for (const item of value) paths(item, at + '[]', into)
    else if (typeof value === 'object') for (const [key, item] of Object.entries(value)) paths(item, at + '.' + key, into)
    else into.add(at)
}
const about = (list: { athleteId?: string; id?: string }[] | undefined, key: 'athleteId' | 'id' = 'athleteId') =>
    (list ?? []).filter(item => item[key] === 'mia') as unknown as Json

/** Everything eli can read about mia. */
async function crawl() {
    const seen = new Set<string>()
    let text = ''
    const read = async (path: string) => {
        const res = await get(path)
        if (res.status !== 200) return undefined
        const body = await res.text()
        text += body
        return JSON.parse(body)
    }
    const { data: dashboard } = await read('dashboard')
    paths(about(dashboard.athletes, 'id'), 'dashboard.athletes', seen)
    for (const part of ['activities', 'goals', 'dailyMetrics', 'summaries', 'volume'] as const)
        paths(about(dashboard[part]), 'dashboard.' + part, seen)
    const list = await read('activities?athlete=mia')
    paths(about(list?.items), 'list', seen)
    const { results } = await DB.prepare("SELECT id FROM activities WHERE owner='mia'").all<{ id: string }>()
    for (const { id } of results) {
        paths((await read('activities/' + id)) ?? null, 'detail', seen)
        paths((await read('activities/' + id + '/streams')) ?? null, 'streams', seen)
        expect((await get('activities/' + id + '/similar')).status).toBe(404)
    }
    paths((await read('progress?athlete=mia')) ?? null, 'progress', seen)
    paths((await read('targets?athlete=mia'))?.targets ?? null, 'targets', seen)
    for (const { members } of (await read('group-targets?group=club')).targets as GroupTargetStatus[])
        paths(about(members, 'id'), 'group-targets[].members', seen)
    return { seen: [...seen].sort(), text }
}

const under = (prefixes: string[], fields: string[]) => prefixes.flatMap(prefix => fields.map(field => prefix + '.' + field))
const activities = ['dashboard.activities[]', 'list[]', 'detail']
/** Races still to come go with the main one. Past ones and ids stay with their owner. */
const goalFields = [
    ...under(['dashboard.goals[]'], ['athleteId', 'event', 'date', 'target', 'raceDistanceM', 'weeklyDistanceM']),
    ...under(['dashboard.goals[].others[]'], ['event', 'date', 'target', 'raceDistanceM']),
]

/** What a full sharing member who has chosen `ticked` shows. */
function expected(ticked: ReadonlySet<Category>, { routes = false, confirmed = true, health = false } = {}) {
    const has = (c: Category) => ticked.has(c)
    const out = [
        'dashboard.athletes[].id',
        'dashboard.athletes[].name',
        'dashboard.athletes[].colorIndex',
        'progress.athleteId',
        'progress.discipline',
        'progress.today',
    ]
    if (categories.some(c => !has(c))) out.push('dashboard.athletes[].hidden[]')
    // Trends are new, so none are shown until the member has chosen.
    const trend = (c: Category) => confirmed && has(c)
    if (categories.some(c => !trend(c))) out.push('progress.hidden[]')
    if (has('workouts')) {
        out.push(
            ...under(activities, [
                'id',
                'athleteId',
                'source',
                'sport',
                'startTimeUtc',
                'tzOffsetMinutes',
                'durationSec',
                'distanceM',
                'elapsedSec',
                'treadmill',
                'avgCadence',
                'avgPaceSecPerKm',
                'elevationGainM',
                'elevationLossM',
            ]),
        )
        out.push(...under(['detail.laps[]'], ['distanceM', 'durationSec', 'avgCadence', 'offsetSec']))
        out.push(
            ...under(
                ['streams.streams[]'],
                ['elapsedSec', 'speedMps', 'altitudeM', 'cadence', 'verticalOscillationMm', 'contactMs', 'powerW'],
            ),
        )
        if (has('heartRate')) out.push(...under(activities, ['avgHr', 'maxHr']), 'detail.laps[].avgHr', 'streams.streams[].hr')
        if (has('fitness')) out.push(...under(activities, ['trainingLoad']))
        if (routes) out.push(...under(['streams.segments[][]'], ['lat', 'lng']), 'streams.ends')
    } else if (has('mileage')) {
        out.push(...under(['dashboard.volume[]'], ['athleteId', 'date', 'distanceM', 'durationSec', 'elevationM', 'partialElevation']))
    }
    if (has('goal')) out.push(...goalFields)
    if (trend('goal'))
        out.push(
            ...under(['progress.goal'], ['event', 'date', 'target', 'raceDistanceM', 'weeklyDistanceM', 'targetSec']),
            ...under(['progress.blocks[]'], ['id', 'name', 'start', 'end']),
        )
    if (trend('goal'))
        out.push(
            'targets[].id',
            ...under(['targets[].target'], ['kind', 'measure', 'amount', 'weeks', 'start', 'name', 'distanceM', 'seconds', 'end']),
        )
    // How far along a goal is tells when they ran.
    if (trend('goal') && has('workouts'))
        out.push(...under(['targets[]'], ['current', 'week', 'streak']), ...under(['targets[].reached'], ['day', 'value', 'marked']))
    const daily: [Category, string[]][] = [
        ['restingHr', ['restingHr']],
        ['hrvSleep', ['hrvMs', 'sleepSec']],
        ['vo2max', ['vo2Max']],
    ]
    const shared = daily.filter(([c]) => has(c)).flatMap(([, fields]) => fields)
    // Before choosing, daily readings follow the old health switch.
    if (shared.length && (confirmed || health)) out.push(...under(['dashboard.dailyMetrics[]'], ['athleteId', 'date', ...shared]))
    const weekly: Partial<Record<Category, string[]>> = {
        mileage: ['distanceM', 'elevationM', 'durationSec', 'split[]'],
        lt1: ['lt1', 'lt1Hr'],
        lt2: ['threshold', 'thresholdLow', 'thresholdHigh', 'thresholdHrLow', 'thresholdHrHigh'],
        vo2max: ['vo2max', 'vo2Source', 'vo2Efforts'],
        predictions: ['predictionSec'],
        fitness: ['load', 'unknownLoad'],
        heartRate: ['zones[]', 'efficiency', 'decoupling', 'cardiacCost'],
    }
    const byDay: Partial<Record<Category, string[]>> = {
        fitness: ['fitness', 'fatigue', 'form'],
        restingHr: ['restingHr', 'restingHr7'],
        hrvSleep: ['hrv', 'hrv7', 'hrvLow', 'hrvHigh'],
    }
    const series = categories.filter(c => trend(c) && (weekly[c] || byDay[c]))
    if (series.length) out.push('progress.earliest')
    if (series.some(c => weekly[c])) out.push('progress.weeks[].week')
    if (series.some(c => byDay[c])) out.push('progress.days[].day')
    if (trend('restingHr')) out.push('progress.restingAssumed')
    for (const c of series) out.push(...under(['progress.weeks[]'], weekly[c] ?? []), ...under(['progress.days[]'], byDay[c] ?? []))
    if (trend('heartRate')) out.push('progress.maxHr')
    if (trend('fitness')) out.push('progress.building')
    return [...new Set(out)].sort()
}

const set = (...ticked: Category[]) => new Set(ticked)

describe('sharing categories', () => {
    it('gives nothing but the name when nothing is ticked', async () => {
        await choose([])
        const { seen, text } = await crawl()
        expect(seen).toEqual(expected(set()))
        expect(text).not.toMatch(/Secret|61\.7|27123|3:11|77000/)
    })

    it.each(categories)('%s alone shows only its own fields', async category => {
        await choose([category])
        expect((await crawl()).seen).toEqual(expected(set(category)))
    })

    it.each([
        ['workouts', 'heartRate'],
        ['workouts', 'fitness'],
        ['workouts', 'mileage'],
        ['mileage', 'heartRate'],
    ] as Category[][])('%s with %s shows both and what they unlock together', async (...ticked) => {
        await choose(ticked)
        expect((await crawl()).seen).toEqual(expected(new Set(ticked)))
    })

    it('shows everything when everything is ticked, and routes only by their switch', async () => {
        await choose(categories, { routes: true })
        expect((await crawl()).seen).toEqual(expected(new Set(categories), { routes: true }))
        await choose(categories)
        expect((await crawl()).seen).toEqual(expected(new Set(categories)))
    })

    it('sends the times of route points to their owner and to no one else', async () => {
        const { id } = must((await DB.prepare("SELECT id FROM activities WHERE owner='mia'").all<{ id: string }>()).results[0])
        const route = async (who?: string) =>
            (await (await get('activities/' + id + '/streams', who)).json<{ segments?: object[][] }>()).segments
        await choose(categories, { routes: true })
        const own = await route('mia')
        expect(own!.flat()).toHaveLength(40)
        expect(own!.flat().every(point => 't' in point)).toBe(true)
        // A shorter line, and nothing with it that says how long the hidden start took.
        const shared = (await route())!.flat()
        expect(shared.length).toBeLessThan(40)
        expect(shared.map(point => Object.keys(point))).toEqual(shared.map(() => ['lat', 'lng']))
        await choose(categories)
        expect(await route()).toBeUndefined()
        await choose(
            categories.filter(c => c !== 'workouts'),
            { routes: true },
        )
        expect((await get('activities/' + id + '/streams')).status).toBe(404)
        expect(await route('mia')).toEqual(own)
    })

    it('shows a member who has not chosen only what was shown before', async () => {
        const before = set('workouts', 'mileage', 'goal', 'heartRate', 'fitness')
        await choose(null, { routes: true })
        expect((await crawl()).seen).toEqual(expected(before, { routes: true, confirmed: false }))
        // With the old health switch on, its daily readings stay.
        await choose(null, { health: true })
        expect((await crawl()).seen).toEqual(
            expected(set(...before, 'restingHr', 'hrvSleep', 'vo2max'), { confirmed: false, health: true }),
        )
    })

    it('leaves summary and private sharing as they were, whatever is ticked', async () => {
        for (const ticked of [[], categories, null] as const) {
            await choose(ticked, { visibility: 'summary_only', routes: true, health: true })
            expect((await crawl()).seen.filter(path => !path.startsWith('dashboard.athletes'))).toEqual(
                [
                    ...goalFields,
                    ...under(
                        ['dashboard.summaries[]'],
                        ['athleteId', 'count', 'distanceM', 'durationSec', 'elevationM', 'paceSecPerKm', 'partialElevation'],
                    ),
                ].sort(),
            )
            await choose(ticked, { visibility: 'private', routes: true, health: true })
            expect((await crawl()).seen).toEqual([])
        }
    })

    it.each(['women', 'men'])('never says which formulas a member chose: %s', async formulas => {
        await DB.prepare("UPDATE users SET formulas=? WHERE athlete_id='mia'").bind(formulas).run()
        try {
            for (const ticked of [categories, [], null]) {
                await choose(ticked, { routes: true, health: true })
                const { seen, text } = await crawl()
                expect(seen.filter(path => /formula/i.test(path))).toEqual([])
                expect(text).not.toContain('"' + formulas + '"')
            }
            for (const path of ['account', 'settings']) expect(await (await get(path)).text(), path).not.toContain('"' + formulas + '"')
            // Someone who manages members sees no more.
            await DB.prepare("UPDATE users SET role='admin' WHERE athlete_id='eli'").run()
            const managed = await (await get('account')).text()
            expect(managed).toContain('"people"')
            expect(managed).not.toContain('"' + formulas + '"')
            expect((await (await get('progress', 'mia')).json<Progress>()).formulas).toBe(formulas)
        } finally {
            await DB.batch([
                DB.prepare("UPDATE users SET formulas=NULL WHERE athlete_id='mia'"),
                DB.prepare("UPDATE users SET role='member' WHERE athlete_id='eli'"),
            ])
        }
    })

    // Not even to their owner: they are kept for indicators that do not exist yet.
    it('returns whole health records to no one', async () => {
        await choose(categories, { routes: true })
        expect((await crawl()).text).not.toContain('Secret night')
        for (const path of ['dashboard', 'activities', 'progress', 'lab', 'account', 'settings', 'connections', 'review'])
            expect(await (await get(path, 'mia')).text(), path).not.toContain('Secret night')
    })

    it('computes from the real readings and shows only what is ticked', async () => {
        await choose(categories)
        const all = await (await get('progress?athlete=mia')).json<Progress>()
        await choose(['lt1', 'lt2', 'fitness', 'predictions'])
        const some = await (await get('progress?athlete=mia')).json<Progress>()
        // Whether there are resting readings is theirs to share, even while the numbers use them.
        expect(some.restingAssumed).toBeNull()
        const pick = (p: Progress) => p.weeks.slice(-4).map(w => [w.lt1Hr, w.thresholdHrLow, w.threshold, w.load, w.predictionSec])
        expect(pick(some)).toEqual(pick(all))
        expect(some.hidden).toEqual(categories.filter(c => !['lt1', 'lt2', 'fitness', 'predictions'].includes(c)))
    })

    it('does not date a member’s history by readings that are hidden', async () => {
        // The daily readings begin long before the first workout.
        await choose(['fitness'])
        expect((await (await get('progress?athlete=mia')).json<Progress>()).earliest).toBe(ago(24))
        await choose(['fitness', 'restingHr'])
        expect((await (await get('progress?athlete=mia')).json<Progress>()).earliest).toBe(ago(79))
    })

    describe('nothing tells of data that is hidden', () => {
        const late = () =>
            DB.prepare('INSERT INTO daily VALUES(?,?,?,?)').bind(
                'mia',
                'garmin',
                ago(-1),
                JSON.stringify({ athleteId: 'mia', date: ago(-1), restingHr: 45, hrvMs: 91 }),
            )
        const readings = () => DB.prepare("SELECT * FROM daily WHERE owner='mia'").all<Record<string, string>>()
        async function without<T>(sql: string, read: () => Promise<T>) {
            const { results } = await readings()
            await DB.prepare(sql).run()
            try {
                return await read()
            } finally {
                await DB.batch([
                    DB.prepare("DELETE FROM daily WHERE owner='mia'"),
                    ...results.map(row => DB.prepare('INSERT INTO daily VALUES(?,?,?,?)').bind(row.owner, row.source, row.day, row.data)),
                ])
            }
        }

        // Before choosing, too: a flag that readings exist would be newly visible.
        it.each([
            ['nothing ticked', []],
            ['no choice made', null],
            ['only workouts', ['workouts']],
            ['only a goal', ['goal']],
        ] as [string, Category[] | null][])('is the same with and without daily readings: %s', async (_, ticked) => {
            await choose(ticked)
            expect(await without("DELETE FROM daily WHERE owner='mia'", crawl)).toEqual(await crawl())
        })

        it('does not end a series on tomorrow because of a hidden reading', async () => {
            const read = async () => {
                const { today, days } = await (await get('progress?athlete=mia')).json<Progress>()
                return [today, days.at(-1)?.day]
            }
            await late().run()
            await choose([])
            expect(await read()).toEqual([today, undefined])
            await choose(['fitness'])
            expect(await read()).toEqual([today, today])
            await choose(['fitness', 'restingHr'])
            expect(await read()).toEqual([ago(-1), ago(-1)])
            expect((await (await get('progress', 'mia')).json<Progress>()).today).toBe(ago(-1))
            await DB.prepare('DELETE FROM daily WHERE day=?').bind(ago(-1)).run()
        })

        it('does not date the first workout to someone who sees only readings', async () => {
            await choose(['restingHr'])
            const seen = await without(`DELETE FROM daily WHERE owner='mia' AND day<'${ago(10)}'`, async () =>
                (await get('progress?athlete=mia')).json<Progress>(),
            )
            expect([seen.earliest, must(seen.days[0]).day, seen.weeks]).toEqual([ago(10), ago(10), []])
        })

        it('sends no trace of a recording that held only heart rate', async () => {
            const { results } = await save({ DB, STREAMS }, 'mia', 'garmin', [
                {
                    upstream: 'gym',
                    sport: 'strength',
                    durationSec: 600,
                    startTimeUtc: ago(2) + 'T12:00:00Z',
                    tzOffsetMinutes: 0,
                    streams: recording(600, 3, 120).map(({ elapsedSec, hr }) => ({ elapsedSec, hr })),
                },
            ]).then(() => DB.prepare("SELECT id FROM activities WHERE sport='strength'").all<{ id: string }>())
            const { id } = must(results[0])
            const streams = async () => (await (await get('activities/' + id + '/streams')).json<{ streams: object[] }>()).streams
            await choose(['workouts'])
            expect(await streams()).toEqual([])
            await choose(['workouts', 'heartRate'])
            expect((await streams()).length).toBe(601)
            await DB.prepare('DELETE FROM activities WHERE id=?').bind(id).run()
        })
    })

    it('totals a day without telling its workouts apart', async () => {
        await save({ DB, STREAMS }, 'mia', 'fit_upload', [workout('second', 3, 900, 2.5, 120)])
        await choose(['mileage'])
        const { volume } = (await (await get('dashboard')).json<{ data: { volume: { date: string }[] } }>()).data
        expect(volume.filter(day => day.date === ago(3))).toEqual([
            { athleteId: 'mia', date: ago(3), distanceM: 11250, durationSec: 3900, elevationM: 246, partialElevation: false },
        ])
        await DB.prepare("DELETE FROM activities WHERE owner='mia' AND duration=900").run()
    })

    describe('a goal of the group', () => {
        const goals = async (who = 'eli') => (await (await get('group-targets?group=club', who)).json<{ targets: unknown[] }>()).targets
        const join = () => DB.prepare("INSERT INTO target_members(target,owner,joined) VALUES('g','mia',?)").bind(today).run()
        const leave = () => DB.prepare("DELETE FROM target_members WHERE owner='mia'").run()
        const eli = { id: 'eli', name: 'Athlete', photo: null, you: true, amount: 0, done: false, day: null, starts: null }
        const mia = { id: 'mia', name: 'Mia Chen', photo: null, you: false, amount: 52_020, done: false, day: null, starts: null }
        const open = {
            id: 'g',
            mode: 'everyone',
            target: groupGoal,
            current: 0,
            week: null,
            lost: false,
            streak: null,
            reached: null,
            checking: false,
            joined: true,
            manage: true,
            seen: false,
            members: [eli],
        }

        it('shows a private member who joined, as far as they are on it and no further', async () => {
            await choose([], { visibility: 'private' })
            await DB.prepare("UPDATE members SET shared=0 WHERE owner='mia'").run()
            await join()
            try {
                const [goal] = await goals()
                expect(goal).toEqual({ ...open, members: [eli, mia] })
                expect(GroupTargetStatusSchema.parse(goal)).toEqual(goal)
                // The rest of what eli can read is as if they had joined nothing.
                const { seen } = await crawl()
                expect(seen).toEqual(under(['group-targets[].members[]'], ['amount', 'done', 'id', 'name', 'you']))
                expect((await get('progress?athlete=mia')).status).toBe(404)
                expect((await (await get('activities')).json<{ items: unknown[] }>()).items).toEqual([])
                expect(await (await get('dashboard')).text()).not.toContain('Mia Chen')
            } finally {
                await leave()
                await DB.prepare("UPDATE members SET shared=1 WHERE owner='mia'").run()
            }
        })

        it('shows the same to the group whatever the member shares elsewhere', async () => {
            await join()
            try {
                for (const ticked of [[], categories, null])
                    for (const visibility of ['private', 'summary_only', 'group']) {
                        await choose(ticked, { visibility })
                        expect(await goals()).toEqual([{ ...open, members: [eli, mia] }])
                    }
            } finally {
                await leave()
            }
        })

        it('is the same with and without a member who has not joined', async () => {
            await choose(categories)
            const all = async () => JSON.stringify(await goals())
            const beside = await all()
            expect(JSON.parse(beside)).toEqual([open])
            expect(beside).not.toMatch(/mia/i)
            await DB.prepare("DELETE FROM members WHERE owner='mia'").run()
            expect(await all()).toBe(beside)
            await DB.prepare("INSERT INTO members(group_id,owner,shared) VALUES('club','mia',1)").run()
            // Mia sees the goal and that they have not joined it.
            expect(await goals('mia')).toEqual([{ ...open, joined: false, members: [{ ...eli, you: false }] }])
        })

        it('is not there for someone in another group', async () => {
            await join()
            expect((await get('group-targets?group=club', 'zoe')).status).toBe(404)
            const other = await get('group-targets?group=other', 'zoe')
            expect(await other.json()).toEqual({ group: 'other', targets: [] })
            await leave()
        })

        it('names nobody and gives no amount once it is reached', async () => {
            await join()
            const closed = { ...open, current: null, reached: { day: ago(3), value: null }, members: [] }
            await DB.prepare("UPDATE targets SET reached=?,value=52020,streak=4 WHERE id='g'").bind(ago(3)).run()
            expect(await goals()).toEqual([closed])
            expect(JSON.stringify(await goals('mia'))).not.toMatch(/Mia Chen|52020|"eli"/)
            // The same for a win that is not saved yet.
            await DB.prepare("UPDATE targets SET reached=NULL,mode='together',data=json_set(data,'$.amount',40000) WHERE id='g'").run()
            expect(await goals()).toEqual([{ ...closed, mode: 'together', target: { ...groupGoal, amount: 40_000 } }])
            await DB.prepare("UPDATE targets SET value=NULL,streak=0,mode='everyone',data=? WHERE id='g'")
                .bind(JSON.stringify(groupGoal))
                .run()
            await leave()
        })
    })

    // A new read route must be considered here: does it carry another member's data?
    it('knows every read route', () => {
        const routes = [...new Set(api.routes.filter(r => r.method === 'GET').map(r => r.path))].sort()
        expect(routes).toEqual(
            [
                // Another member's data, crawled above.
                '/activities',
                '/activities/:id/:part?',
                '/dashboard',
                '/group-targets',
                '/progress',
                '/targets',
                // Another member's plan. What it shows and to whom is in plan.test.ts.
                '/plan',
                '/planners',
                // Plans of a group beside each other. Who and what is in plan-friends.test.ts.
                '/plans',
                // The viewer's own, refusing anyone else.
                '/activities/:id/similar',
                // What the members of a group share of their maps, for one group they are in. Who and what is in friends-map.test.ts.
                '/groups/:id/map',
                '/groups/:id/map/:athlete/heat',
                '/groups/:id/map/:athlete/lines',
                '/groups/:id/map/:athlete/workouts',
                // The viewer's own. It takes no athlete, so there is nobody else to ask for.
                '/lab',
                '/obstacles',
                '/shoes',
                '/track/workouts',
                '/workouts',
                '/workouts/lines',
                // The viewer's own, and nothing of another member beyond their name and picture.
                '/account',
                '/plan/sharing',
                '/coros/callback',
                '/connections',
                '/photos/:key',
                '/review',
                // Private to their owner: no group choice reaches them. See docs/sharing-by-group.md.
                '/routes',
                '/routes/:id',
                '/routes/uses',
                '/settings',
                // The same public map for every member, and nothing of anyone's.
                '/map/:z/:x/:y',
                '/map/heights/:z/:x/:y',
            ].sort(),
        )
    })
})
