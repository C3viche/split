import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { GroupTargetStatus } from '../src/analysis/group-targets'
import { monday, shift } from '../src/metrics'
import { createApp } from './app'
import { allow, bucket, database, metadata } from './fixture'
import { leaveTargets, recordGroupTargets } from './group-targets'
import { save } from './store'
import { recordTargets } from './targets'
import { must } from '../src/testing'

const origin = 'https://example.org'
const DB = await database()
const STREAMS = await bucket()
const env = { ...metadata, DB, STREAMS, AUTH_LIMIT: allow, INGEST_LIMIT: allow, GARMIN_ENABLED: '1' }
// Seeded: mia (admin) and eli are in "club"; eli and zoe are in "other". Here dev is in "club" too.
const as = (who: string) => createApp(metadata, async () => who + '@example.org')
const get = (path: string, who = 'mia') => as(who).request(origin + '/api/' + path, { headers: { 'x-split-viewer': who } }, env)
const post = (path: string, body: unknown, who = 'mia', to: object = env) =>
    Promise.resolve(
        as(who).request(
            origin + '/api/' + path,
            { method: 'POST', headers: { origin, 'x-split-viewer': who, 'content-type': 'application/json' }, body: JSON.stringify(body) },
            to,
        ),
    )

const today = new Date().toISOString().slice(0, 10)
const ago = (days: number) => shift(today, -days)
const mile = 1609.344
const recording = (speedMps: number) => Array.from({ length: 1601 }, (_, elapsedSec) => ({ elapsedSec, speedMps }))
let made = 0
const add = async (owner: string, day: string, extra: object = {}) =>
    must(
        (
            await save({ DB, STREAMS }, owner, 'garmin', [
                {
                    upstream: 'run' + ++made,
                    sport: 'road_run',
                    durationSec: 1600,
                    distanceM: 5000,
                    startTimeUtc: day + 'T00:00:01Z',
                    tzOffsetMinutes: 0,
                    ...extra,
                },
            ])
        )[0],
    ).id!
/** Runs a mile in 6:42. */
const fast = (owner: string, day: string, extra: object = {}) => add(owner, day, { streams: recording(4), ...extra })

const total = { kind: 'milestone', measure: 'distance', amount: 20_000, start: ago(30) }
const speed = { kind: 'speed', distanceM: mile, seconds: 420, start: ago(30) }
const habit = { kind: 'habit', measure: 'runs', amount: 1, weeks: 4, start: today }
async function create(mode: string, target: object, who = 'mia', group = 'club') {
    const res = await post('group-targets', { group, mode, target }, who)
    expect(res.status).toBe(201)
    return (await res.json<{ id: string }>()).id
}
const act = async (id: string, action: string, who = 'mia', body: object = {}) =>
    (await post(`group-targets/${id}/${action}`, body, who)).status
async function list(who = 'mia', group = 'club') {
    const res = await get('group-targets?group=' + group, who)
    expect(res.status).toBe(200)
    return (await res.json<{ targets: GroupTargetStatus[] }>()).targets
}
const one = async (id: string, who = 'mia') => (await list(who)).find(x => x.id === id)!
const names = async (id: string) => (await one(id)).members.map(x => x.id).sort()
const undo = async (id: string, who = 'mia') =>
    post(`group-targets/${id}/undo`, { day: (await one(id)).reached?.day ?? today, value: null }, who)
const row = (id: string) =>
    DB.prepare('SELECT reached,value,streak,left_at FROM targets WHERE id=?')
        .bind(id)
        .first<{ reached: string | null; value: number | null; streak: number; left_at: number | null }>()
const weeks = async (id: string) =>
    (
        await DB.prepare('SELECT week,met FROM target_weeks WHERE target=? ORDER BY week').bind(id).all<{ week: string; met: number }>()
    ).results.map(x => [x.week, x.met])
const joinClub = (...who: string[]) =>
    DB.batch(who.map(id => DB.prepare('INSERT OR IGNORE INTO members(group_id,owner) VALUES(?,?)').bind('club', id)))

beforeAll(() => DB.batch([DB.prepare("INSERT INTO training_groups VALUES('gone','Gone')")]))
beforeEach(async () => {
    await DB.batch([
        ...['targets', 'activities', 'members'].map(table => DB.prepare('DELETE FROM ' + table)),
        DB.prepare("INSERT OR IGNORE INTO users(athlete_id,email,role) VALUES('dev','dev@example.org','member')"),
        DB.prepare("INSERT OR IGNORE INTO athlete_settings(athlete_id) VALUES('dev')"),
        DB.prepare(
            "INSERT INTO members(group_id,owner) VALUES('club','mia'),('club','eli'),('club','dev'),('other','eli'),('other','zoe')",
        ),
    ])
})

/** A habit that began `back` weeks ago with these members in it. Their runs are added by the test. */
async function begun(mode: string, back: number, who: string[], weeks = 10) {
    const id = await create(mode, { ...habit, weeks }, who[0]),
        first = shift(monday(today), -7 * back)
    for (const other of who.slice(1)) expect(await act(id, 'join', other)).toBe(200)
    await DB.batch([
        DB.prepare("UPDATE targets SET data=json_set(data,'$.start',?) WHERE id=?").bind(first, id),
        DB.prepare('UPDATE target_members SET joined=? WHERE target=?').bind(first, id),
    ])
    return { id, week: (n: number, day = 0) => shift(first, 7 * n + day) }
}

describe('group goals', () => {
    it('are made, joined, left, renamed, told of, taken back and deleted', async () => {
        await fast('mia', ago(5))
        const id = await create('everyone', speed)
        expect(await act(id, 'join', 'eli')).toBe(200)
        expect(await one(id)).toEqual({
            id,
            mode: 'everyone',
            target: speed,
            current: 1,
            week: null,
            lost: false,
            streak: null,
            reached: null,
            checking: false,
            joined: true,
            manage: true,
            seen: false,
            members: [
                { id: 'eli', name: 'Athlete', photo: null, you: false, amount: null, done: false, day: null, starts: null },
                { id: 'mia', name: 'Mia Chen', photo: null, you: true, amount: 402.4, done: true, day: ago(5), starts: null },
            ],
        })
        expect(await one(id, 'dev')).toMatchObject({ joined: false, manage: false })
        expect(await act(id, 'rename', 'mia', { name: ' Fast mile ' })).toBe(200)
        expect((await one(id)).target).toEqual({ ...speed, name: 'Fast mile' })
        expect(await act(id, 'rename', 'mia', { name: null })).toBe(200)
        expect((await one(id)).target).toEqual(speed)
        await fast('eli', ago(2))
        expect(await one(id)).toMatchObject({ current: null, reached: { day: ago(2), value: null }, members: [] })
        expect(await act(id, 'seen')).toBe(200)
        expect(await one(id)).toMatchObject({ seen: true })
        const res = await undo(id)
        expect([res.status, await res.json()]).toEqual([200, { reached: false }])
        expect(await one(id)).toMatchObject({ current: 1, reached: null, members: [{ id: 'eli', amount: null }, { id: 'mia' }] })
        expect(await act(id, 'leave', 'eli')).toBe(200)
        expect(await names(id)).toEqual(['mia'])
        expect(await act(id, 'delete')).toBe(200)
        expect(await list()).toEqual([])
    })

    it('are nobody’s business outside the group', async () => {
        const id = await create('together', total)
        await act(id, 'join', 'dev')
        const refused = async (who: string) => {
            expect((await get('group-targets?group=club', who)).status).toBe(404)
            expect((await post('group-targets', { group: 'club', mode: 'together', target: total }, who)).status).toBe(404)
            for (const [action, body] of [
                ['join', {}],
                ['leave', {}],
                ['rename', { name: 'x' }],
                ['undo', { day: today, value: null }],
                ['seen', {}],
                ['delete', {}],
            ] as const)
                expect(await act(id, action, who, body), action).toBe(404)
        }
        await refused('zoe')
        // Someone who joined and even made it, and was removed a moment ago.
        await DB.prepare("UPDATE targets SET creator='dev' WHERE id=?").bind(id).run()
        await DB.prepare("DELETE FROM members WHERE group_id='club' AND owner='dev'").run()
        await refused('dev')
        expect(await one(id)).toMatchObject({ target: total, members: [{ id: 'mia' }] })
        expect((await get('group-targets')).status).toBe(404)
        expect(await act('none', 'join')).toBe(404)
    })

    it('refuse what does not belong in a request', async () => {
        const id = await create('together', total)
        for (const action of ['join', 'leave', 'seen', 'delete']) expect(await act(id, action, 'mia', { who: 'eli' }), action).toBe(400)
        for (const body of [{}, { name: '' }, { name: 'x'.repeat(41) }, { name: 'a\u202eb' }])
            expect(await act(id, 'rename', 'mia', body)).toBe(400)
        const status = async (mode: string, target: object, extra: object = {}) =>
            (await post('group-targets', { group: 'club', mode, target, ...extra })).status
        expect(await status('together', speed)).toBe(400)
        expect(await status('everyone', { ...habit, start: ago(1) })).toBe(400)
        expect(await status('everyone', { ...speed, start: ago(1096) })).toBe(400)
        expect(await status('everyone', { ...speed, end: ago(1) })).toBe(400)
        expect(await status('together', total, { creator: 'eli' })).toBe(400)
        expect(await status('together', { ...habit, start: ago(20) })).toBe(201)
        expect(await status('everyone', habit)).toBe(201)
    })

    it('say when what is already there meets one, and store nothing', async () => {
        for (const days of [9, 8, 7, 6]) await add('mia', ago(days))
        const res = await post('group-targets', { group: 'club', mode: 'together', target: total })
        expect([res.status, await res.json()]).toEqual([200, { met: { day: ago(6), value: null } }])
        expect(await list()).toEqual([])
        // Having done it already does not keep someone from asking the others to.
        await fast('mia', ago(5))
        await create('everyone', speed)
    })

    it('are ten unreached ones at most, also when two arrive at once', async () => {
        await Promise.all(Array.from({ length: 3 }, () => post('targets', { ...total, amount: 900_000 })))
        for (let i = 0; i < 9; i++) await create('together', { ...total, amount: 900_000 }, i % 2 ? 'mia' : 'eli')
        const ask = (who = 'mia') => post('group-targets', { group: 'club', mode: 'together', target: total }, who)
        expect((await Promise.all([ask(), ask('eli')])).map(x => x.status).sort()).toEqual([201, 409])
        expect((await post('targets', { ...total, amount: 900_000 })).status).toBe(201)
        expect((await post('group-targets', { group: 'other', mode: 'together', target: total }, 'eli')).status).toBe(201)
        // A win that is not saved yet does not take up a place.
        for (const days of [9, 8, 7, 6]) await add('eli', ago(days))
        const { id } = (await list()).find(x => x.target.kind === 'milestone' && x.target.amount === 20_000)!
        await act(id, 'join', 'eli')
        expect((await ask()).status).toBe(201)
    })
})

describe('joining and leaving', () => {
    const joined = (id: string, who = 'eli') =>
        DB.prepare('SELECT joined FROM target_members WHERE target=? AND owner=?').bind(id, who).first('joined')

    it('keeps the first day when joining twice, and takes a new one after leaving', async () => {
        const id = await create('together', total)
        await act(id, 'join', 'eli')
        await DB.prepare("UPDATE target_members SET joined='2026-01-01' WHERE owner='eli'").run()
        expect(await act(id, 'join', 'eli')).toBe(200)
        expect(await joined(id)).toBe('2026-01-01')
        await act(id, 'leave', 'eli')
        expect(await joined(id)).toBeNull()
        await act(id, 'join', 'eli')
        expect(await joined(id)).toBe(today)
    })

    it('is over once the goal is reached, saved or not', async () => {
        const id = await create('everyone', speed)
        await act(id, 'join', 'eli')
        await fast('mia', ago(4))
        await fast('eli', ago(3))
        // Nothing has saved it, and the one who joins has not done it.
        expect(await act(id, 'join', 'dev')).toBe(409)
        expect(await row(id)).toMatchObject({ reached: ago(3), value: null })
        expect(await joined(id, 'dev')).toBeNull()
    })

    it('takes a pooled total down by what the leaver added', async () => {
        const id = await create('together', total)
        await act(id, 'join', 'eli')
        await add('mia', ago(4))
        await add('eli', ago(3))
        expect((await one(id)).current).toBe(10_000)
        await act(id, 'leave', 'eli')
        expect(await one(id)).toMatchObject({ current: 5000, members: [{ id: 'mia', amount: 5000 }] })
    })

    it('does not erase a missed week, also for someone who joins again', async () => {
        const { id, week } = await begun('everyone', 3, ['mia', 'eli', 'dev'])
        for (const n of [0, 1, 2]) {
            await add('mia', week(n, 1))
            await add('dev', week(n, 1))
        }
        await add('eli', week(0, 1))
        await add('eli', week(1, 1))
        // The Monday after, and later that week: Eli leaves and comes back.
        const before = await DB.prepare("SELECT joined FROM target_members WHERE owner='eli'").first('joined')
        await leaveTargets(DB, 'eli', { group: 'club' }, new Date(week(3) + 'T09:00:00Z'))
        expect(await weeks(id)).toEqual([
            [week(0), 1],
            [week(1), 1],
            [week(2), 0],
            [week(3), 0],
        ])
        await act(id, 'join', 'eli')
        expect(await joined(id)).not.toBe(before)
        expect(await one(id)).toMatchObject({ current: 0, streak: 2 })
        // A run that arrives late changes nothing any more.
        await add('eli', week(2, 2))
        expect(await one(id)).toMatchObject({ current: 0 })
    })

    it('keeps the weeks through the route as well', async () => {
        const { id, week } = await begun('everyone', 3, ['mia', 'eli', 'dev'])
        for (const day of [week(0, 1), week(1, 1), week(2, 1), today]) for (const who of ['mia', 'dev']) await add(who, day)
        for (const day of [week(0, 1), week(2, 1), today]) await add('eli', day)
        await act(id, 'leave', 'eli')
        expect(await weeks(id)).toEqual([
            [week(0), 1],
            [week(1), 0],
            [week(2), 1],
            [week(3), 1],
        ])
        expect(await one(id)).toMatchObject({ current: 2 })
    })

    it('does not let someone out of the week that is under way, also when they join again', async () => {
        const { id, week } = await begun('everyone', 1, ['mia', 'eli', 'dev'], 2)
        for (const who of ['mia', 'eli', 'dev']) await add(who, week(0, 1))
        for (const who of ['mia', 'dev']) await add(who, week(1))
        expect(await one(id)).toMatchObject({ current: 1 })
        await act(id, 'leave', 'eli')
        await act(id, 'join', 'eli')
        expect(await weeks(id)).toEqual([
            [week(0), 1],
            [week(1), 0],
        ])
        await add('mia', today, { startTimeUtc: new Date(Date.now() + 60_000).toISOString() })
        await recordGroupTargets(DB)
        // The others are told, so nobody runs for a week that cannot count.
        expect(await one(id)).toMatchObject({ current: 0, streak: 1, reached: null, lost: true })
    })

    it('leaves the week that is under way to the others when the leaver has met it', async () => {
        const { id, week } = await begun('everyone', 1, ['mia', 'eli', 'dev'])
        for (const who of ['mia', 'eli', 'dev']) await add(who, week(0, 1))
        for (const who of ['mia', 'eli']) await add(who, week(1))
        await act(id, 'leave', 'eli')
        expect(await weeks(id)).toEqual([[week(0), 1]])
        await add('dev', today)
        expect(await one(id)).toMatchObject({ current: 2, lost: false })
    })

    it('gives the others the whole day of grace, wherever the leaver is', async () => {
        // Monday evening in Los Angeles is already Tuesday in UTC.
        const monday = (day: string) => new Date(day + 'T01:00:00Z'),
            zone = 'America/Los_Angeles'
        const { id, week } = await begun('everyone', 3, ['mia', 'eli', 'dev'])
        for (const n of [0, 1, 2]) for (const who of ['mia', 'dev']) await add(who, week(n, 1))
        for (const n of [0, 1]) await add('eli', week(n, 1))
        await leaveTargets(DB, 'dev', { target: id }, monday(week(3, 1)), zone)
        expect(await weeks(id)).toEqual([
            [week(0), 1],
            [week(1), 1],
            [week(3), 0],
        ])
        const pooled = await begun('together', 2, ['mia', 'eli', 'dev'])
        await DB.prepare('DELETE FROM activities').run()
        await add('mia', pooled.week(0, 1))
        await leaveTargets(DB, 'dev', { target: pooled.id }, monday(pooled.week(2, 1)), zone)
        expect(await weeks(pooled.id)).toEqual([[pooled.week(0), 1]])
        await add('eli', pooled.week(1, 6))
        expect(await one(pooled.id)).toMatchObject({ streak: 2 })
    })

    it('counts a week as over as soon as it is somewhere', async () => {
        const { id, week } = await begun('everyone', 2, ['mia', 'eli', 'dev'])
        for (const n of [0, 1]) for (const who of ['mia', 'dev']) await add(who, week(n, 1))
        await add('eli', week(0, 1))
        // Sunday evening in UTC is already Monday in Sydney.
        await leaveTargets(DB, 'eli', { group: 'club' }, new Date(week(1, 6) + 'T21:00:00Z'), 'Australia/Sydney')
        expect(await weeks(id)).toEqual([
            [week(0), 1],
            [week(1), 0],
        ])
        // A device cannot turn the clock back.
        const other = await begun('everyone', 2, ['mia', 'eli', 'dev'])
        await leaveTargets(DB, 'eli', { target: other.id }, new Date(other.week(2) + 'T09:00:00Z'), 'Etc/GMT+12')
        expect(await weeks(other.id)).toEqual([
            [other.week(0), 1],
            [other.week(1), 0],
        ])
    })

    it('never completes a goal: that takes the next run', async () => {
        const id = await create('everyone', speed)
        for (const who of ['eli', 'dev']) await act(id, 'join', who)
        await fast('mia', ago(4))
        await fast('eli', ago(3))
        await act(id, 'leave', 'dev')
        await recordGroupTargets(DB)
        expect(await one(id)).toMatchObject({ current: 2, reached: null })
        await add('mia', today, { streams: recording(3), startTimeUtc: new Date(Date.now() + 60_000).toISOString() })
        expect(await one(id)).toMatchObject({ reached: { day: expect.any(String) as string } })
        expect((await one(id)).reached!.day >= today).toBe(true)
    })

    it('saves a win that is there before anyone goes', async () => {
        const id = await create('together', total)
        await act(id, 'join', 'eli')
        await add('mia', ago(4))
        for (const days of [3, 2, 1]) await add('eli', ago(days))
        await act(id, 'leave', 'eli')
        expect(await one(id)).toMatchObject({ reached: { day: ago(1) } })
        expect(await row(id)).toMatchObject({ reached: ago(1) })
    })

    it('deletes an open goal with the last member, and keeps a reached one', async () => {
        const open = await create('together', total),
            done = await create('together', { ...total, amount: 5000 })
        await add('mia', ago(3))
        await act(open, 'leave')
        await act(done, 'leave')
        expect((await list()).map(x => [x.id, x.reached])).toEqual([[done, { day: ago(3), value: null }]])
    })

    it('holds against a departure while the job is saving', async () => {
        const id = await create('everyone', speed)
        await act(id, 'join', 'eli')
        await fast('mia', ago(4))
        await fast('eli', ago(3))
        let left = false
        const slow = new Proxy(DB, {
            get(db, key) {
                if (key === 'batch')
                    return async (statements: D1PreparedStatement[]) => {
                        // The reading comes first, then the saving.
                        const result = left ? undefined : await db.batch(statements)
                        if (!result) return db.batch(statements)
                        left = true
                        await DB.prepare("DELETE FROM target_members WHERE owner='eli'").run()
                        return result
                    }
                const value = Reflect.get(db, key) as unknown
                return typeof value === 'function' ? (value.bind(db) as unknown) : value
            },
        })
        await recordGroupTargets(slow)
        expect(left).toBe(true)
        expect(await row(id)).toMatchObject({ reached: null })
    })
})

describe('someone who goes by another way', () => {
    async function goals() {
        const { id, week } = await begun('everyone', 2, ['mia', 'dev', 'eli'])
        for (const who of ['mia', 'eli']) for (const n of [0, 1]) await add(who, week(n, 1))
        await add('dev', week(1, 1))
        const pooled = await create('together', { ...total, amount: 900_000 })
        await act(pooled, 'join', 'dev')
        return { id, week, pooled }
    }
    const gone = async (id: string, pooled: string) => {
        expect(await names(id)).toEqual(['eli', 'mia'])
        expect(await names(pooled)).toEqual(['mia'])
        expect((await row(id))!.left_at).toBeGreaterThan(Date.now() - 60_000)
        expect(JSON.stringify(await list())).not.toMatch(/"dev"/)
    }

    it('is removed by the admin: the name and numbers go, the weeks stay', async () => {
        const { id, week, pooled } = await goals()
        expect((await post('admin/groups/club/members/remove', { athleteId: 'dev' })).status).toBe(200)
        await gone(id, pooled)
        expect(await weeks(id)).toEqual([
            [week(0), 0],
            [week(1), 1],
            [week(2), 0],
        ])
    })

    it('deletes their account: the name and numbers go, the weeks stay', async () => {
        const { id, week, pooled } = await goals(),
            theirs = await create('together', total, 'dev')
        await act(theirs, 'join', 'mia')
        expect((await post('delete', { confirm: 'DELETE' }, 'dev')).status).toBe(200)
        await gone(id, pooled)
        expect(await weeks(id)).toEqual([
            [week(0), 0],
            [week(1), 1],
            [week(2), 0],
        ])
        // What they made for others stays, under the admin.
        expect(await one(theirs)).toMatchObject({ manage: true })
        expect(await one(theirs, 'eli')).toMatchObject({ manage: false })
    })

    it('is deleted by something that knows nothing of goals', async () => {
        const { id, pooled } = await goals()
        await DB.prepare("DELETE FROM members WHERE group_id='club' AND owner='dev'").run()
        await gone(id, pooled)
        await joinClub('dev')
        await act(id, 'join', 'dev')
        await act(pooled, 'join', 'dev')
        await DB.prepare("DELETE FROM users WHERE athlete_id='dev'").run()
        await gone(id, pooled)
    })

    it('leaves the other groups alone', async () => {
        const here = await create('together', total, 'eli'),
            there = await create('together', total, 'eli', 'other')
        await act(here, 'join')
        await act(there, 'join', 'zoe')
        await post('admin/groups/club/members/remove', { athleteId: 'eli' })
        expect(await names(here)).toEqual(['mia'])
        expect(
            must((await list('zoe', 'other'))[0])
                .members.map(x => x.id)
                .sort(),
        ).toEqual(['eli', 'zoe'])
    })

    it('takes a deleted group’s goals along', async () => {
        await DB.prepare("INSERT INTO members(group_id,owner) VALUES('gone','mia')").run()
        await create('together', total, 'mia', 'gone')
        expect((await post('admin/groups/gone/delete', {})).status).toBe(200)
        for (const table of ['targets', 'target_members'])
            expect(await DB.prepare('SELECT count(*) n FROM ' + table).first('n'), table).toBe(0)
    })
})

describe('who manages a goal', () => {
    it('is its creator or the admin, while they are in the group', async () => {
        const id = await create('everyone', speed, 'eli')
        for (const who of ['mia', 'dev']) await act(id, 'join', who)
        for (const [action, body] of [
            ['rename', { name: 'Mine' }],
            ['undo', { day: today, value: null }],
            ['delete', {}],
        ] as const)
            expect(await act(id, action, 'dev', body), action).toBe(403)
        expect(await act(id, 'rename', 'eli', { name: 'Ours' })).toBe(200)
        expect(await act(id, 'rename', 'mia', { name: 'The mile' })).toBe(200)
        // Leaving the goal is not leaving the group.
        await act(id, 'leave', 'eli')
        expect(await one(id, 'eli')).toMatchObject({ joined: false, manage: true })
        await DB.prepare("DELETE FROM members WHERE group_id='club' AND owner='eli'").run()
        for (const [action, body] of [
            ['rename', { name: 'Mine' }],
            ['delete', {}],
        ] as const)
            expect(await act(id, action, 'eli', body)).toBe(404)
        expect((await one(id)).target.name).toBe('The mile')
        expect(await act(id, 'delete', 'mia')).toBe(200)
    })
})

describe('a win', () => {
    async function won() {
        const id = await create('everyone', speed)
        await act(id, 'join', 'eli')
        await fast('mia', ago(6))
        const last = await fast('eli', ago(3))
        return { id, last }
    }

    it('is told to each member once, and to all again after it is taken back', async () => {
        const { id } = await won()
        expect(await act(id, 'seen', 'eli')).toBe(200)
        expect(await one(id, 'eli')).toMatchObject({ seen: true })
        expect(await one(id)).toMatchObject({ seen: false })
        expect(await act(id, 'seen')).toBe(200)
        expect(await act(id, 'seen', 'dev')).toBe(404)
        await undo(id)
        expect([(await one(id)).seen, (await one(id, 'eli')).seen]).toEqual([false, false])
        expect(await act(id, 'seen')).toBe(409)
    })

    it('is taken back by leaving out the run of whoever did it last', async () => {
        const { id, last } = await won()
        await recordGroupTargets(DB)
        expect((await post(`group-targets/${id}/undo`, { day: ago(6), value: null })).status).toBe(409)
        await undo(id)
        expect((await DB.prepare('SELECT target,run FROM target_exclusions').all()).results).toEqual([{ target: id, run: last }])
        await recordGroupTargets(DB)
        expect(await one(id)).toMatchObject({ current: 1, reached: null })
        await fast('eli', ago(1))
        expect(await one(id)).toMatchObject({ reached: { day: ago(1) } })
    })

    it('counts a total again when it is taken back, and clears the streak', async () => {
        const id = await create('together', { ...total, amount: 10_000 })
        await add('mia', ago(4))
        const second = await add('mia', ago(3))
        await recordGroupTargets(DB)
        expect(await (await undo(id)).json()).toEqual({ reached: true })
        await DB.prepare('DELETE FROM activities WHERE id=?').bind(second).run()
        await DB.prepare('UPDATE targets SET streak=9,reached=? WHERE id=?').bind(ago(3), id).run()
        expect(await (await undo(id)).json()).toEqual({ reached: false })
        expect(await row(id)).toMatchObject({ reached: null, streak: 0 })
    })

    it('goes with the goal when it is taken back and nobody is left in it', async () => {
        const pooled = await create('together', { ...total, amount: 5000 }),
            { id } = await won()
        await recordGroupTargets(DB)
        await act(id, 'leave', 'eli')
        await act(id, 'leave')
        await act(pooled, 'leave')
        for (const goal of [id, pooled]) {
            const res = await undo(goal)
            expect([res.status, await res.json()]).toEqual([200, { reached: false, deleted: true }])
        }
        expect(await list()).toEqual([])
        expect(await DB.prepare('SELECT count(*) n FROM targets').first('n')).toBe(0)
    })

    it('stays when weeks that were settled still reach it, with nobody left', async () => {
        const { id, week } = await begun('together', 2, ['mia', 'eli'], 2)
        for (const n of [0, 1]) await add('mia', week(n, 1))
        await act(id, 'leave')
        await act(id, 'leave', 'eli')
        const res = await undo(id)
        expect([res.status, await res.json()]).toEqual([200, { reached: true }])
        await recordGroupTargets(DB)
        expect((await row(id))!.reached).not.toBeNull()
    })

    it('is not taken back in place of another that came in between', async () => {
        const { id, last } = await won()
        await fast('eli', ago(2))
        await recordGroupTargets(DB)
        let armed = false,
            between = false
        const slow = new Proxy(DB, {
            get(db, key) {
                if (key === 'prepare')
                    return (sql: string) => {
                        armed ||= sql.startsWith('UPDATE targets SET reached=NULL')
                        return db.prepare(sql)
                    }
                if (key === 'batch')
                    return async (statements: D1PreparedStatement[]) => {
                        if (armed && !between) {
                            between = true
                            // The other manager was first, the next win is saved, and Eli has been told of it.
                            await DB.batch([
                                DB.prepare('INSERT INTO target_exclusions VALUES(?,?)').bind(id, last),
                                DB.prepare('UPDATE targets SET reached=NULL,run=NULL WHERE id=?').bind(id),
                            ])
                            await recordGroupTargets(DB)
                            await act(id, 'seen', 'eli')
                        }
                        return db.batch(statements)
                    }
                const value = Reflect.get(db, key) as unknown
                return typeof value === 'function' ? (value.bind(db) as unknown) : value
            },
        })
        expect((await post(`group-targets/${id}/undo`, { day: ago(3), value: null }, 'mia', { ...env, DB: slow })).status).toBe(409)
        expect(between).toBe(true)
        expect(await row(id)).toMatchObject({ reached: ago(2) })
        expect(await one(id, 'eli')).toMatchObject({ seen: true })
    })

    it('keeps its first saved day, whatever arrives or goes later', async () => {
        const { id, last } = await won()
        expect(await recordGroupTargets(DB)).toBe(1)
        await fast('eli', ago(20))
        await DB.prepare('DELETE FROM activities WHERE id=?').bind(last).run()
        await recordGroupTargets(DB)
        expect(await one(id)).toMatchObject({ reached: { day: ago(3) } })
        await act(id, 'leave', 'eli')
        expect(await one(id)).toMatchObject({ reached: { day: ago(3) } })
    })

    it('saves the best streak', async () => {
        const { id, week } = await begun('together', 3, ['mia', 'eli'])
        const runs = [await add('mia', week(0, 1)), await add('eli', week(1, 1))]
        await recordGroupTargets(DB)
        expect(await row(id)).toMatchObject({ streak: 2 })
        await DB.prepare('DELETE FROM activities WHERE id=?').bind(runs[0]).run()
        await recordGroupTargets(DB)
        expect(await one(id)).toMatchObject({ streak: 2, reached: null })
    })

    it('waits for older runs of a member to be read', async () => {
        const id = await create('everyone', speed)
        await act(id, 'join', 'eli')
        await fast('dev', ago(5))
        await DB.prepare('UPDATE analysis SET version=1').run()
        // Not a word about someone who did not join.
        expect(await one(id)).toMatchObject({ checking: false })
        await fast('eli', ago(5))
        await DB.prepare('UPDATE analysis SET version=1').run()
        expect(await one(id)).toMatchObject({ checking: true })
    })
})

it('leaves solo goals to themselves', async () => {
    const id = await create('together', { ...total, amount: 5000 })
    const own = (await (await post('targets', total)).json<{ id: string }>()).id
    await add('mia', ago(3))
    // The Worker deployed before this one runs these two on the new tables.
    expect(await recordTargets(DB)).toBe(0)
    expect((await (await get('targets')).json<{ targets: { id: string }[] }>()).targets.map(x => x.id)).toEqual([own])
    expect((await post(`targets/${id}/delete`, {})).status).toBe(404)
    expect(await act(own, 'delete')).toBe(404)
    expect(await recordGroupTargets(DB)).toBe(1)
})
