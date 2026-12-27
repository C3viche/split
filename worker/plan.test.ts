import { beforeEach, describe, expect, it } from 'vitest'
import { categories } from '../src/data'
import type { Plan, Planners } from '../src/plan'
import { createApp } from './app'
import { allow, bucket, database, metadata } from './fixture'
import { actuals } from './plan'

const origin = 'https://example.org'
const DB = await database(),
    STREAMS = await bucket()
const env = { ...metadata, DB, STREAMS, AUTH_LIMIT: allow, INGEST_LIMIT: allow, GARMIN_ENABLED: '1' }
const as = (who: string) => createApp(metadata, async () => who + '@example.org')
const get = (path: string, who = 'mia') =>
    Promise.resolve(as(who).request(origin + '/api/' + path, { headers: { 'x-split-viewer': who } }, env))
const post = (path: string, body: unknown, who = 'mia') =>
    Promise.resolve(
        as(who).request(
            origin + '/api/' + path,
            {
                method: 'POST',
                headers: { origin, 'x-split-viewer': who, 'content-type': 'application/json' },
                body: JSON.stringify(body),
            },
            env,
        ),
    )
const span = 'from=2030-01-07&to=2030-01-20'
const plan = async (who = 'mia', athlete = 'mia') => (await get(`plan?athlete=${athlete}&${span}`, who)).json<Plan>()
const status = async (who: string, athlete = 'mia') => (await get(`plan?athlete=${athlete}&${span}`, who)).status
const run = (miles: number, detail?: string) => ({
    sessions: [{ sport: 'run', distanceM: { min: miles * 1609.344, max: miles * 1609.344 }, ...(detail ? { detail } : {}) }],
})
const day = (date: string, value: object | null, revision: number | null = null) => ({ day: date, plan: value, revision })
const sql = (text: string, ...values: unknown[]) =>
    DB.prepare(text)
        .bind(...values)
        .run()
/** Rows start at the time they were made. */
const made = expect.any(Number) as number
const workout = (id: string, date: string, sport: string, distanceM: number, durationSec: number, avgHr?: number) =>
    sql(
        "INSERT INTO activities(id,owner,day,start,sport,duration,summary,quality) VALUES(?,'mia',?,0,?,?,?,1)",
        ...[id, date, sport, durationSec, JSON.stringify({ distanceM, durationSec, avgHr })],
    )
const share = async (categories: string[] | null) => {
    await sql(
        "UPDATE athlete_settings SET visibility='group',categories=? WHERE athlete_id='mia'",
        categories && JSON.stringify(categories),
    )
    await sql("UPDATE members SET share_plan=1 WHERE owner='mia'")
}

beforeEach(async () => {
    for (const table of ['plan_days', 'plan_weeks', 'day_logs', 'plan_helpers', 'blocks', 'activities']) await sql('DELETE FROM ' + table)
    await sql("UPDATE athlete_settings SET visibility='private',categories=NULL")
    await sql("UPDATE members SET shared=1,share_plan=0 WHERE owner IN ('mia','eli')")
})

describe('a plan of one’s own', () => {
    it('keeps days, weeks and notes, and sets workouts against them', async () => {
        expect(
            (await post('plan/days', { athlete: 'mia', days: [day('2030-01-08', run(9)), day('2030-01-09', { sessions: [] })] })).status,
        ).toBe(200)
        const week = { goals: { run: { min: 80000, max: 90000 } }, phase: 'Endurance' }
        expect((await post('plan/weeks', { athlete: 'mia', weeks: [{ week: '2030-01-07', plan: week, revision: null }] })).status).toBe(200)
        expect((await post('plan/log', { day: '2030-01-08', log: { note: 'Felt good.\nLegs fine.' } })).status).toBe(200)
        await workout('a', '2030-01-08', 'road_run', 8000, 2400, 140)
        await workout('b', '2030-01-08', 'trail_run', 6000, 1200, 170)
        await workout('c', '2030-01-08', 'strength', 0, 1800)
        const mine = await plan()
        expect(mine).toMatchObject({ own: true, canEdit: true })
        expect(mine.days).toEqual([
            { ...run(9), day: '2030-01-08', revision: made, editor: 'mia' },
            { sessions: [], day: '2030-01-09', revision: made, editor: 'mia' },
        ])
        expect(mine.weeks).toEqual([{ ...week, week: '2030-01-07', revision: made, editor: 'mia' }])
        expect(mine.logs).toEqual([{ day: '2030-01-08', note: 'Felt good.\nLegs fine.' }])
        expect(mine.actual).toEqual([
            { day: '2030-01-08', sport: 'run', strength: false, count: 2, distanceM: 14000, durationSec: 3600, avgHr: 150, logged: false },
            { day: '2030-01-08', sport: 'other', strength: true, count: 1, distanceM: 0, durationSec: 1800, avgHr: null, logged: false },
        ])
    })

    it('lists every plan, however long ago, with the days of the stretch asked for', async () => {
        for (const [name, start, end] of [
            ['Long ago', '2021-01-04', '2021-04-25'],
            ['Build', '2030-01-07', '2030-03-31'],
        ])
            expect((await post('plan/blocks', { athlete: 'mia', block: { name, start, end } })).status).toBe(201)
        expect((await post('plan/days', { athlete: 'mia', days: [day('2021-01-05', run(4)), day('2030-01-08', run(6))] })).status).toBe(200)
        const { blocks, days } = await plan()
        expect(blocks.map(({ name }) => name)).toEqual(['Long ago', 'Build'])
        expect(days.map(({ day }) => day)).toEqual(['2030-01-08'])
    })

    it('writes nothing when any of the days has changed since it was read', async () => {
        await post('plan/days', { athlete: 'mia', days: [day('2030-01-08', run(9))] })
        const stale = [day('2030-01-10', run(5)), day('2030-01-08', run(4), null)]
        expect((await post('plan/days', { athlete: 'mia', days: stale })).status).toBe(409)
        expect((await plan()).days.map(d => d.day)).toEqual(['2030-01-08'])
        const first = (await plan()).days[0]!.revision
        expect((await post('plan/days', { athlete: 'mia', days: [day('2030-01-08', run(4), first)] })).status).toBe(200)
        expect((await plan()).days[0]).toMatchObject({ revision: first + 1, ...run(4) })
        // A day that is gone cannot be changed either, nor one that was made again.
        expect((await post('plan/days', { athlete: 'mia', days: [day('2030-01-08', null, first + 1)] })).status).toBe(200)
        expect((await post('plan/days', { athlete: 'mia', days: [day('2030-01-08', run(4), first + 1)] })).status).toBe(409)
        expect((await plan()).days).toEqual([])
        expect((await post('plan/days', { athlete: 'mia', days: [day('2030-01-08', run(7))] })).status).toBe(200)
        for (const old of [first, first + 1])
            expect((await post('plan/days', { athlete: 'mia', days: [day('2030-01-08', run(4), old)] })).status).toBe(409)
        expect((await plan()).days[0]).toMatchObject(run(7))
        expect(await DB.prepare('SELECT count(*) n FROM guards').first('n')).toBe(0)
    })

    it('keeps strides on a run, and refuses them on anything else', async () => {
        const strides = { count: 6, when: 'after', distanceM: 100 }
        const save = (session: object) => post('plan/days', { athlete: 'mia', days: [day('2030-01-08', { sessions: [session] })] })
        for (const wrong of [
            { sport: 'ride', strides },
            { sport: 'gym', strides },
            { sport: 'run', strides: { ...strides, durationSec: 20 } },
            { sport: 'run', strides: { ...strides, count: 21 } },
            { sport: 'run', strides: { ...strides, distanceM: 401 } },
            { sport: 'run', strides: { ...strides, when: 'during' } },
            { sport: 'run', strides: { ...strides, pace: 200 } },
        ])
            expect((await save(wrong)).status, JSON.stringify(wrong)).toBe(400)
        expect((await plan()).days).toEqual([])
        expect((await save({ sport: 'run', strides })).status).toBe(200)
        expect((await plan()).days).toMatchObject([{ sessions: [{ sport: 'run', strides }] }])
    })

    it('refuses the same day twice, a week that is not a Monday and a backward range', async () => {
        expect((await post('plan/days', { athlete: 'mia', days: [day('2030-01-08', run(4)), day('2030-01-08', run(5))] })).status).toBe(400)
        const weeks = [{ week: '2030-01-08', plan: { goals: {} }, revision: null }]
        expect((await post('plan/weeks', { athlete: 'mia', weeks })).status).toBe(400)
        const backward = { sessions: [{ sport: 'run', distanceM: { min: 9, max: 5 } }] }
        expect((await post('plan/days', { athlete: 'mia', days: [day('2030-01-08', backward)] })).status).toBe(400)
    })

    it('takes a plan of two years in one write', async () => {
        const days = Array.from({ length: 700 }, (_, i) =>
            day(new Date(Date.UTC(2030, 0, 7 + i)).toISOString().slice(0, 10), run(8, 'x'.repeat(300))),
        )
        expect((await post('plan/days', { athlete: 'mia', days })).status).toBe(200)
        expect(await DB.prepare('SELECT count(*) n FROM plan_days').first('n')).toBe(700)
        // Only plans may be that long.
        expect((await post('profile', { displayName: 'x'.repeat(5000), fullName: '' })).status).toBe(413)
        expect((await post('plan/log', { day: '2030-01-08', log: { note: 'x'.repeat(600_000) } })).status).toBe(413)
    })
})

describe('removing a plan', () => {
    const add = async (name: string, start: string, end: string) =>
        (await (await post('plan/blocks', { athlete: 'mia', block: { name, start, end } })).json<{ id: string }>()).id
    const left = async () => {
        const { blocks, days, weeks, logs } = await plan()
        return [blocks.map(b => b.name), days.map(d => d.day), weeks.map(w => w.week), logs?.length]
    }
    let first = ''
    beforeEach(async () => {
        first = await add('First', '2030-01-07', '2030-01-16')
        await add('Second', '2030-01-17', '2030-02-10')
        const days = ['2030-01-08', '2030-01-16', '2030-01-17'].map(date => day(date, run(5)))
        await post('plan/days', { athlete: 'mia', days })
        const weeks = ['2030-01-07', '2030-01-14'].map(week => ({ week, plan: { goals: {}, phase: 'Base' }, revision: null }))
        await post('plan/weeks', { athlete: 'mia', weeks })
        await post('plan/log', { day: '2030-01-08', log: { note: 'Kept' } })
    })

    it('takes its days and weeks along when asked, but none of the plan beside it, and never a note', async () => {
        expect((await post(`plan/blocks/${first}/delete`, { athlete: 'mia', days: true })).status).toBe(200)
        // The week of January 14 belongs to both.
        expect(await left()).toEqual([['Second'], ['2030-01-17'], ['2030-01-14'], 1])
        expect((await post(`plan/blocks/${first}/delete`, { athlete: 'mia', days: true })).status).toBe(404)
    })

    it('changes its name and dates only when nobody else has meanwhile', async () => {
        const was = (await plan()).blocks.find(({ id }) => id === first)!
        const before = { name: was.name, start: was.start, end: was.end }
        const change = (block: object, from: object = before) => post(`plan/blocks/${first}`, { athlete: 'mia', block, was: from })
        expect((await change({ ...before, name: 'Renamed' })).status).toBe(200)
        expect((await change({ ...before, start: '2030-01-08' })).status).toBe(412)
        expect((await plan()).blocks.find(({ id }) => id === first)).toEqual({ ...was, name: 'Renamed' })
        expect((await post(`plan/blocks/${first}`, { athlete: 'mia', block: before })).status).toBe(400)
    })

    it('keeps what a plan is for until another sport is chosen', async () => {
        const dates = { name: 'Third', start: '2030-02-11', end: '2030-02-24' }
        const made = await post('plan/blocks', { athlete: 'mia', block: { ...dates, sport: 'ride' } })
        const { id } = await made.json<{ id: string }>()
        const sport = async (of: string) => (await plan()).blocks.find(block => block.id === of)?.sport
        const change = (of: string, block: object, was: object) => post(`plan/blocks/${of}`, { athlete: 'mia', block, was })
        expect(await sport(id)).toBe('ride')
        expect((await change(id, { ...dates, name: 'Tour' }, dates)).status).toBe(200)
        expect(await sport(id)).toBe('ride')
        // As the training blocks in Settings are saved, which know nothing of sports.
        expect((await post('blocks/' + id, { ...dates, name: 'Tour' })).status).toBe(200)
        expect(await sport(id)).toBe('ride')
        expect((await change(id, { ...dates, sport: 'swim' }, { ...dates, name: 'Tour' })).status).toBe(200)
        expect(await sport(id)).toBe('swim')
        expect(await sport(first)).toBeUndefined()
        expect((await post('plan/blocks', { athlete: 'mia', block: { ...dates, sport: 'gym' } })).status).toBe(400)
        expect((await post('plan/blocks', { athlete: 'mia', block: { ...dates, sport: 'run' } })).status).toBe(409)
    })

    it('can leave what was planned', async () => {
        expect((await post(`plan/blocks/${first}/delete`, { athlete: 'mia', days: false })).status).toBe(200)
        expect(await left()).toEqual([['Second'], ['2030-01-08', '2030-01-16', '2030-01-17'], ['2030-01-07', '2030-01-14'], 1])
    })

    it('is for the athlete and their helpers', async () => {
        await share(null)
        const remove = (who: string, athlete = 'mia') => post(`plan/blocks/${first}/delete`, { athlete, days: true }, who)
        expect((await remove('eli')).status).toBe(404)
        // A plan is not found under someone else's name either.
        expect((await remove('eli', 'eli')).status).toBe(404)
        expect((await post(`plan/blocks/${first}/delete`, { athlete: 'mia' })).status).toBe(400)
        expect((await left())[0]).toEqual(['First', 'Second'])
        await sql("INSERT INTO plan_helpers VALUES('mia','eli')")
        expect((await remove('eli')).status).toBe(200)
    })
})

describe('someone else’s plan', () => {
    beforeEach(async () => {
        await post('plan/days', { athlete: 'mia', days: [day('2030-01-08', run(9))] })
        await post('plan/log', { day: '2030-01-08', log: { note: 'Private thought' } })
        await workout('a', '2030-01-08', 'road_run', 8000, 2400, 140)
        await workout('c', '2030-01-08', 'strength', 0, 1800)
    })

    it('stays closed until its owner shares plans with a group both are in', async () => {
        expect(await status('eli')).toBe(404)
        await sql("UPDATE athlete_settings SET visibility='group' WHERE athlete_id='mia'")
        expect(await status('eli')).toBe(404)
        await share(null)
        expect(await status('eli')).toBe(200)
        expect(await status('zoe')).toBe(404)
        await sql("UPDATE members SET shared=0 WHERE owner='mia'")
        expect(await status('eli')).toBe(404)
        await sql("UPDATE members SET shared=1 WHERE owner='mia'")
        await sql("UPDATE athlete_settings SET visibility='summary_only' WHERE athlete_id='mia'")
        expect(await status('eli')).toBe(404)
    })

    it('never carries notes, and shows training only as far as it is shared', async () => {
        await share(['workouts', 'mileage', 'heartRate'])
        const full = await plan('eli')
        expect(full).toMatchObject({ own: false, canEdit: false, logs: null })
        expect(full.actual).toHaveLength(2)
        expect(full.actual?.[0]).toMatchObject({ sport: 'run', distanceM: 8000, avgHr: 140 })
        await share(['mileage'])
        expect((await plan('eli')).actual).toEqual([
            { day: '2030-01-08', sport: 'run', strength: false, count: 1, distanceM: 8000, durationSec: 2400, avgHr: null, logged: false },
        ])
        await share(['workouts'])
        expect((await plan('eli')).actual).toBeNull()
        expect(JSON.stringify([full, await plan('eli')])).not.toContain('Private thought')
    })

    it('never carries training that was typed in, not even in a total', async () => {
        const typed = [{ sport: 'run', distanceM: 7777 }]
        await post('plan/log', { day: '2030-01-10', log: { note: 'Watch was flat', logged: typed } })
        const runs = (item: Plan) => item.actual?.filter(({ sport }) => sport === 'run').map(({ day, distanceM }) => [day, distanceM])
        expect(runs(await plan())).toEqual([
            ['2030-01-08', 8000],
            ['2030-01-10', 7777],
        ])
        await share([...categories])
        expect(runs(await plan('eli'))).toEqual([['2030-01-08', 8000]])
        await sql("INSERT INTO plan_helpers VALUES('mia','eli')")
        expect(runs(await plan('eli'))).toEqual([['2030-01-08', 8000]])
        expect(JSON.stringify(await plan('eli'))).not.toMatch(/7777|flat/)
        // A helper with whom nothing is shared.
        await sql("UPDATE athlete_settings SET visibility='private'")
        expect((await plan('eli')).actual).toBeNull()
    })

    it('can be read but not written by the group', async () => {
        await share(null)
        expect((await post('plan/days', { athlete: 'mia', days: [day('2030-01-09', run(3))] }, 'eli')).status).toBe(404)
        const block = { name: 'Build', start: '2030-01-07', end: '2030-02-03' }
        expect((await post('plan/blocks', { athlete: 'mia', block }, 'eli')).status).toBe(404)
    })

    it('can be written by a helper, who sees the plan and none of the training', async () => {
        await sql("INSERT INTO plan_helpers VALUES('mia','eli')")
        const block = { name: 'Build', start: '2030-01-07', end: '2030-02-03' }
        expect((await post('plan/blocks', { athlete: 'mia', block }, 'eli')).status).toBe(201)
        expect((await post('plan/days', { athlete: 'mia', days: [day('2030-01-09', run(3))] }, 'eli')).status).toBe(200)
        const seen = await plan('eli')
        expect(seen).toMatchObject({ canEdit: true, actual: null, logs: null, blocks: [{ name: 'Build' }] })
        expect(seen.days.map(d => d.editor)).toEqual(['mia', 'eli'])
        // It is Mia's plan, and nothing was added to Eli's.
        expect((await plan('eli', 'eli')).days).toEqual([])
        expect((await (await get('planners', 'eli')).json<Planners>()).map(p => [p.id, p.canEdit])).toEqual([
            ['eli', true],
            ['mia', true],
        ])
    })

    it('closes to a helper who is no longer in a group with the owner', async () => {
        await sql("INSERT INTO plan_helpers VALUES('mia','zoe')")
        expect(await status('zoe')).toBe(404)
        expect((await post('plan/days', { athlete: 'mia', days: [day('2030-01-09', run(3))] }, 'zoe')).status).toBe(404)
    })

    it('does not tell a reader who else helps', async () => {
        await share(null)
        await sql("UPDATE plan_days SET editor='zoe'")
        expect((await plan('eli')).days[0]?.editor).toBeNull()
    })
})

it('counts typed training only for a sport with nothing recorded that day', () => {
    const recorded = [{ day: '2030-01-08', sport: 'road_run' as const, summary: JSON.stringify({ distanceM: 8000, durationSec: 2400 }) }]
    const logged = [
        { sport: 'run' as const, distanceM: 9000 },
        { sport: 'swim' as const, distanceM: 1500 },
    ]
    expect(actuals(recorded, [{ day: '2030-01-08', logged }]).map(a => [a.sport, a.distanceM, a.logged])).toEqual([
        ['run', 8000, false],
        ['swim', 1500, true],
    ])
})
