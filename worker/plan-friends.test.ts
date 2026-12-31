import { beforeEach, describe, expect, it } from 'vitest'
import type { GroupPlans, PlanSharing } from '../src/friendPlans'
import { must } from '../src/testing'
import { createApp } from './app'
import { allow, bucket, database, metadata } from './fixture'

const origin = 'https://example.org'
const DB = await database(),
    STREAMS = await bucket()
let statements = 0
/** Counts what one request asks of the database. */
const counted = new Proxy(DB, {
    get(db, key) {
        if (key === 'prepare')
            return (sql: string) => {
                statements++
                return db.prepare(sql)
            }
        const value: unknown = Reflect.get(db, key)
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(db) : value
    },
})
const env = { ...metadata, DB: counted, STREAMS, AUTH_LIMIT: allow, INGEST_LIMIT: allow, GARMIN_ENABLED: '1' }
const as = (who: string) => createApp(metadata, async () => who + '@example.org')
const get = (path: string, who: string) =>
    Promise.resolve(as(who).request(origin + '/api/' + path, { headers: { 'x-split-viewer': who } }, env))
const post = async (path: string, body: unknown, who: string, headers: Record<string, string> = {}) =>
    (
        await as(who).request(
            origin + '/api/' + path,
            {
                method: 'POST',
                headers: { origin, 'x-split-viewer': who, 'content-type': 'application/json', ...headers },
                body: JSON.stringify(body),
            },
            env,
        )
    ).status
const sql = (text: string, ...values: unknown[]) =>
    DB.prepare(text)
        .bind(...values)
        .run()

const today = new Date().toISOString().slice(0, 10)
const ago = (days: number) => new Date(Date.parse(today) - days * 86_400_000).toISOString().slice(0, 10)
const week = ago((new Date(today).getUTCDay() + 6) % 7)
const span = `from=${ago(3)}&to=${ago(-3)}`
const path = (group = 'club') => `plans?group=${group}&${span}`
const read = async (who = 'eli', group = 'club') => (await get(path(group), who)).text()
const plans = async (who = 'eli', group = 'club') => JSON.parse(await read(who, group)) as GroupPlans
const names = async (who = 'eli', group = 'club') => (await plans(who, group)).people.map(({ id }) => id)
const seen = async (who = 'eli') => must((await plans(who)).people.find(({ id }) => id === 'mia'))
const sharing = async (who = 'mia') => (await get('plan/sharing', who)).json<PlanSharing>()

const share = async (categories: string[] | null = ['workouts', 'mileage', 'heartRate']) => {
    await sql(
        "UPDATE athlete_settings SET visibility='group',categories=? WHERE athlete_id='mia'",
        categories && JSON.stringify(categories),
    )
    await sql("UPDATE members SET share_plan=1 WHERE owner='mia'")
}
const range = (metres: number) => ({ min: metres, max: metres })
const planned = (owner: string, day: string, metres: number, editor = owner) =>
    sql(
        'INSERT INTO plan_days(owner,day,data,editor) VALUES(?,?,?,?)',
        ...[owner, day, JSON.stringify({ sessions: [{ sport: 'run', distanceM: range(metres), detail: 'Hills' }] }), editor],
    )
const workout = (id: string, owner: string, day: string, sport: string, distanceM: number) =>
    sql(
        'INSERT INTO activities(id,owner,day,start,sport,duration,summary,quality) VALUES(?,?,?,0,?,2400,?,1)',
        ...[id, owner, day, sport, JSON.stringify({ distanceM, durationSec: 2400, avgHr: 143 })],
    )

beforeEach(async () => {
    for (const table of ['plan_days', 'plan_weeks', 'day_logs', 'plan_helpers', 'blocks', 'activities']) await sql('DELETE FROM ' + table)
    await sql("UPDATE athlete_settings SET visibility='private',categories=NULL")
    await sql("DELETE FROM members WHERE owner='mia' OR owner='dev'")
    await sql("INSERT INTO members(group_id,owner,shared) VALUES('club','mia',1)")
    await sql('UPDATE members SET shared=1,share_plan=0')
    await sql('UPDATE users SET joined=1')
    // Mia is on day 40 of a plan. She ran and lifted yesterday, and typed in a ride the day before.
    await sql("INSERT INTO blocks(id,owner,name,start_day,end_day) VALUES('b','mia','Spring build',?,?)", ago(40), ago(-40))
    await planned('mia', ago(1), 9000)
    await planned('mia', ago(30), 5000)
    await planned('mia', ago(60), 7000)
    await sql("INSERT INTO plan_days(owner,day,data) VALUES('mia',?,'{\"sessions\":[]}')", ago(0))
    await sql(
        "INSERT INTO plan_weeks(owner,week,data) VALUES('mia',?,?)",
        week,
        JSON.stringify({ goals: { run: range(50000) }, phase: 'Endurance', note: 'Week note' }),
    )
    await workout('a', 'mia', ago(1), 'road_run', 8800)
    await workout('b', 'mia', ago(1), 'strength', 0)
    await workout('c', 'mia', ago(30), 'road_run', 5100)
    const log = {
        ...{ note: 'Private thought', gym: 'Push', restingHr: 41.5, chestStrap: true },
        logged: [{ sport: 'ride', distanceM: 20000, durationSec: 3333, avgHr: 127, shoe: crypto.randomUUID() }],
    }
    await sql("INSERT INTO day_logs VALUES('mia',?,?)", ago(2), JSON.stringify(log))
})

describe('who is in a group’s plans', () => {
    it('leaves out whoever does not share, without a trace', async () => {
        const text = await read()
        expect(JSON.parse(text)).toMatchObject({ group: 'club', people: [{ id: 'eli', you: true }] })
        // The same answer as if Mia were not in the group at all.
        await sql("DELETE FROM members WHERE owner='mia'")
        expect(await read()).toBe(text)
        expect(text).not.toMatch(/mia/i)
    })

    it('shows whoever shares plans with this group, the viewer first', async () => {
        await share()
        expect(await names()).toEqual(['eli', 'mia'])
        expect(await seen()).toMatchObject({ name: 'Mia Chen', you: false, canEdit: false, trained: true })
        expect(await names('mia')).toEqual(['mia'])
    })

    it.each(['summary_only', 'private'])('leaves out a profile that is %s, even with plans shared', async visibility => {
        await share()
        await sql("UPDATE athlete_settings SET visibility=? WHERE athlete_id='mia'", visibility)
        expect(await read()).not.toMatch(/mia/i)
    })

    it('leaves out whoever left the group or does not share with it', async () => {
        await share()
        await sql("UPDATE members SET shared=0 WHERE owner='mia'")
        expect(await names()).toEqual(['eli'])
        // Sharing with another group the two are in opens the plan there, and not here.
        await sql("INSERT INTO members(group_id,owner,shared,share_plan,level) VALUES('other','mia',1,1,'group')")
        expect(await names()).toEqual(['eli'])
        expect(await names('eli', 'other')).toEqual(['eli', 'mia'])
        await sql("DELETE FROM members WHERE owner='mia'")
        expect(await names()).toEqual(['eli'])
        expect(await names('eli', 'other')).toEqual(['eli'])
    })

    it('does not answer about a group the viewer is not in, nor one that does not exist', async () => {
        await share()
        for (const [who, group] of [
            ['zoe', 'club'],
            ['mia', 'other'],
            ['mia', 'nowhere'],
        ] as const)
            expect((await get(path(group), who)).status).toBe(404)
        expect(await names('zoe', 'other')).not.toContain('mia')
    })

    it('shows a helper the plan alone', async () => {
        await sql("INSERT INTO plan_helpers VALUES('mia','eli')")
        const mia = await seen()
        expect(mia).toMatchObject({ canEdit: true, trained: false })
        expect(mia.days.map(({ day }) => day)).toEqual([ago(30), ago(1), today])
        expect(mia.days.every(({ done, gym }) => !done.length && !gym)).toBe(true)
        // Someone who helps from another group has nothing here, and Mia's help goes one way.
        await sql("INSERT INTO plan_helpers VALUES('mia','zoe')")
        expect(await names('zoe', 'other')).toEqual(['zoe'])
        expect(await names('mia')).toEqual(['mia'])
    })
})

describe('what is shown of someone else', () => {
    it('is what was planned and done, for the days asked for and all of the current plan', async () => {
        await share()
        expect(await seen()).toEqual({
            ...{ id: 'mia', name: 'Mia Chen', photo: null, you: false, canEdit: false, trained: true },
            block: { name: 'Spring build', start: ago(40), end: ago(-40) },
            days: [
                {
                    day: ago(30),
                    planned: { sports: [{ sport: 'run', distanceM: range(5000), durationSec: null }], gym: false, other: false },
                    done: [{ sport: 'run', distanceM: 5100, durationSec: 2400 }],
                    gym: false,
                },
                {
                    day: ago(1),
                    planned: { sports: [{ sport: 'run', distanceM: range(9000), durationSec: null }], gym: false, other: false },
                    done: [{ sport: 'run', distanceM: 8800, durationSec: 2400 }],
                    gym: true,
                },
                { day: today, planned: { sports: [], gym: false, other: false }, done: [], gym: false },
            ],
            weeks: [{ week, goals: { run: range(50000) }, phase: 'Endurance', down: false }],
        })
    })

    it('is the plan alone without Mileage, and nothing says that they trained', async () => {
        await share(['workouts', 'heartRate'])
        const mia = await seen()
        expect(mia.trained).toBe(false)
        expect(mia.days.map(({ day }) => day)).toEqual([ago(30), ago(1), today])
        expect(mia.days.every(({ done, gym }) => !done.length && !gym)).toBe(true)
    })

    it('says nothing of strength training without Workouts', async () => {
        await share(['mileage'])
        const mia = await seen()
        expect(mia.trained).toBe(true)
        expect(mia.days.some(({ gym }) => gym)).toBe(false)
    })

    it('never holds notes, resting heart rate, heart rate, typed in details or who edited', async () => {
        await share()
        await planned('mia', ago(3), 4000, 'zoe')
        await sql("INSERT INTO plan_helpers VALUES('mia','eli')")
        expect(await read()).not.toMatch(/Private|Push|41\.5|127|143|shoe|note|chest|logged|avgHr|editor|zoe|Hills/)
    })

    it('leaves out training that was typed in, which only its owner sees', async () => {
        await share()
        await sql("INSERT INTO plan_helpers VALUES('mia','eli')")
        const rides = (person: { days: { done: { sport: string }[] }[] }) =>
            person.days.flatMap(({ done }) => done.filter(({ sport }) => sport === 'ride'))
        expect(rides(await seen())).toEqual([])
        expect(rides(must((await plans('mia')).people[0]))).toHaveLength(1)
    })

    it('is as much for the viewer, whose own gym notes count', async () => {
        const mia = must((await plans('mia')).people[0])
        expect(mia).toMatchObject({ you: true, canEdit: true, trained: true })
        expect(mia.days.filter(({ gym }) => gym).map(({ day }) => day)).toEqual([ago(2), ago(1)])
        expect(await read('mia')).not.toContain('Private')
    })
})

it('asks the database as little for many people as for one', async () => {
    statements = 0
    await read()
    const alone = statements
    await share()
    await sql("INSERT INTO members(group_id,owner,shared,share_plan) VALUES('club','dev',1,1)")
    await sql("UPDATE athlete_settings SET visibility='group' WHERE athlete_id='dev'")
    statements = 0
    expect(await names()).toEqual(['eli', 'dev', 'mia'])
    expect(statements).toBe(alone)
    expect(alone).toBeLessThan(12)
})

it('refuses a missing group, a backward stretch and one that is too long', async () => {
    for (const query of [span, `group=club&from=${ago(0)}&to=${ago(1)}`, `group=club&from=${ago(200)}&to=${ago(0)}`, 'group=club'])
        expect((await get('plans?' + query, 'eli')).status).toBe(400)
})

describe('sharing one’s own plans', () => {
    const chosen = async (who?: string) => (await sharing(who)).groups.filter(({ plans }) => plans).map(({ id }) => id)
    const share = async (group: string, plans: boolean, visibility = 'group') => {
        const revision = await DB.prepare("SELECT edition FROM members WHERE owner='mia' AND group_id=?")
            .bind(group)
            .first<string>('edition')
        const body = { visibility, categories: ['workouts'], maps: [], plans }
        return post(`groups/${group}/sharing`, body, 'mia', { 'x-split-revision': revision ?? 'new' })
    }

    it('counts only where whole workouts are shared, and the answer says so', async () => {
        expect(await sharing()).toMatchObject({ groups: [{ id: 'club', name: 'Training club', plans: false }] })
        for (const visibility of ['private', 'summary_only']) {
            expect(await share('club', true, visibility)).toBe(200)
            expect(await chosen()).toEqual([])
            expect(await names()).toEqual(['eli'])
        }
        expect(await share('club', true)).toBe(200)
        expect(await chosen()).toEqual(['club'])
        expect(await names()).toEqual(['eli', 'mia'])
        await sql("UPDATE members SET shared=0 WHERE owner='mia'")
        expect(await chosen()).toEqual([])
        expect(await names()).toEqual(['eli'])
        expect(await share('club', false)).toBe(200)
        expect(await names()).toEqual(['eli'])
        // Nobody else's choice moved.
        expect(await chosen('eli')).toEqual([])
    })

    it('is made for each group, and opens the plans to that group alone', async () => {
        // Eli is in both groups, Zoe only in the other one.
        await sql("INSERT INTO members(group_id,owner) VALUES('other','mia')")
        const opens = async (who: string) => (await get(`plan?athlete=mia&${span}`, who)).status
        const planners = async (who: string) => (await get('planners', who)).text()
        expect(await share('club', true)).toBe(200)
        expect(await chosen()).toEqual(['club'])
        expect([await opens('eli'), await opens('zoe')]).toEqual([200, 404])
        expect(await names('eli', 'club')).toEqual(['eli', 'mia'])
        expect(await read('eli', 'other')).not.toMatch(/mia/i)
        expect(await read('zoe', 'other')).not.toMatch(/mia/i)
        expect(await planners('zoe')).not.toMatch(/mia/i)

        expect(await share('other', true)).toBe(200)
        expect(await share('club', false)).toBe(200)
        expect(await chosen()).toEqual(['other'])
        expect(await opens('zoe')).toBe(200)
        expect(await names('eli', 'club')).toEqual(['eli'])
        // Out of the group and in again, it has to be chosen again.
        await sql("DELETE FROM members WHERE group_id='other' AND owner='mia'")
        await sql("INSERT INTO members(group_id,owner) VALUES('other','mia')")
        expect(await opens('zoe')).toBe(404)
    })

    it('is not taken for a group the member is not in', async () => {
        for (const group of ['other', 'nowhere']) expect(await share(group, true)).toBe(404)
        expect(await chosen()).toEqual([])
    })
})

describe('letting someone help', () => {
    it('is only for people in a group with the owner', async () => {
        const eli = { id: 'eli', name: 'Athlete', photo: null }
        expect(await sharing()).toMatchObject({ helpers: [], candidates: [eli] })
        for (const helper of ['zoe', 'mia', 'nobody']) expect(await post('plan/helpers', { helper, on: true }, 'mia')).toBe(404)
        expect(await post('plan/helpers', { helper: 'eli', on: true }, 'mia')).toBe(200)
        expect(await post('plan/helpers', { helper: 'eli', on: true }, 'mia')).toBe(200)
        expect(await sharing()).toMatchObject({ helpers: [{ ...eli, together: true }], candidates: [] })
        expect((await plans()).people[1]).toMatchObject({ id: 'mia', canEdit: true })
        // It is Mia's to give. Being helped by Eli lets nobody do anything with his.
        expect((await sharing('eli')).helpers).toEqual([])
    })

    it('is taken back by the owner, also from someone no longer in a group with them', async () => {
        await post('plan/helpers', { helper: 'eli', on: true }, 'mia')
        await sql("DELETE FROM members WHERE owner='mia'")
        expect(await sharing()).toMatchObject({ helpers: [{ id: 'eli', together: false }], candidates: [] })
        expect(await post('plan/helpers', { helper: 'eli', on: true }, 'mia')).toBe(404)
        expect(await post('plan/helpers', { helper: 'eli', on: false }, 'mia')).toBe(200)
        expect((await sharing()).helpers).toEqual([])
    })

    it('ends when the helper steps down, which nobody else can do for them', async () => {
        await sql("INSERT INTO plan_helpers VALUES('mia','eli'),('mia','zoe')")
        // From Zoe this is about her own help, not Eli's.
        expect(await post('plan/helping/stop', { athlete: 'mia' }, 'zoe')).toBe(200)
        expect((await sharing()).helpers.map(({ id }) => id)).toEqual(['eli'])
        // A helper cannot take on or dismiss helpers of the owner's.
        expect(await post('plan/helpers', { helper: 'zoe', on: true, athlete: 'mia' }, 'eli')).toBe(400)
        expect(await post('plan/helping/stop', { athlete: 'mia' }, 'eli')).toBe(200)
        expect((await sharing()).helpers).toEqual([])
        expect(await names()).toEqual(['eli'])
    })

    it('offers nobody who has never signed in', async () => {
        await sql("UPDATE users SET joined=0 WHERE athlete_id='eli'")
        expect((await sharing()).candidates).toEqual([])
    })
})
