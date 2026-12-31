import { expect, test } from 'vitest'
import { buildProgress, type Progress } from '../src/analysis/progress'
import { analyzeWorkout } from '../src/analysis/workout'
import { looksTooHigh } from '../src/climb'
import { shift } from '../src/metrics'
import type { Plan, Planners } from '../src/plan'
import { currentBlock, planWeeks } from '../src/scheduleWeeks'
import { firsts } from '../src/testing'
import { createApp } from './app'
import { allow, bucket, database, metadata } from './fixture'
import { fillPractice, people, practiceDay, practiceMorning } from './practice'

const today = '2026-12-24'

function progressOf(owner: string): Progress {
    const days = Array.from({ length: 26 * 7 }, (_, i) => shift(today, -i)).reverse()
    return buildProgress({
        athleteId: owner,
        today,
        discipline: 'run',
        blocks: [],
        goal: { event: 'Marathon', target: '3:05:00' },
        rows: days.flatMap(day =>
            practiceDay(owner, day, today).map(({ streams = [], ...item }) => ({
                ...item,
                day,
                analysis: analyzeWorkout({ sport: item.sport, streams }),
            })),
        ),
        health: days.map(day => ({ ...practiceMorning(owner, day, today), day })),
    })
}

test.each(Object.keys(people))('%s has a value for every chart', owner => {
    const { weeks, days, maxHr } = progressOf(owner)
    // The current week may not have a hard run yet.
    const week = weeks.at(-2)!,
        day = days.at(-1)!
    expect(Object.entries({ ...week, ...day }).flatMap(([name, value]) => (value === null ? [name] : []))).toEqual([])
    expect(Math.abs(maxHr! - people[owner]!.max)).toBeLessThan(6)
})

test('friends can be looked at, and one shares no health readings', async () => {
    const env = { DB: await database(), STREAMS: await bucket() }
    await fillPractice(env, new Date('2026-12-24T20:00:00Z'), 2)
    const app = createApp(metadata, async () => 'mia@example.org')
    const hidden = async (athlete: string) =>
        (
            await (
                await app.request(
                    `https://example.org/api/progress?group=club&athlete=${athlete}`,
                    {},
                    {
                        ...env,
                        ...metadata,
                        AUTH_LIMIT: allow,
                        INGEST_LIMIT: allow,
                        ACCESS_AUD: 'test',
                        ACCESS_ISSUER: 'https://example.org',
                        ASSETS: { fetch: async () => new Response() },
                    },
                )
            ).json<Progress>()
        ).hidden
    expect([await hidden('eli'), await hidden('dev'), await hidden('zoe')]).toEqual([[], [], ['restingHr', 'hrvSleep']])
})

test('filling twice stores every workout once, and leaves the owner’s own changes', async () => {
    const env = { DB: await database(), STREAMS: await bucket() },
        now = new Date('2026-12-24T20:00:00Z')
    const total = async () => (await env.DB.prepare('SELECT count(*) n FROM activities').first<{ n: number }>())!.n
    await fillPractice(env, now, 2)
    const stored = await total()
    expect(stored).toBeGreaterThan(40)
    await env.DB.prepare("UPDATE users SET goal='{\"weeklyDistanceM\":1000}',display_name='M' WHERE athlete_id='mia'").run()
    await fillPractice(env, now, 2)
    expect(await total()).toBe(stored)
    expect(await env.DB.prepare("SELECT goal,display_name FROM users WHERE athlete_id='mia'").first()).toEqual({
        goal: '{"weeklyDistanceM":1000}',
        display_name: 'M',
    })
})

test('there is a current plan, a finished one, and friends who share theirs', async () => {
    const env = { DB: await database(), STREAMS: await bucket() }
    const now = new Date('2026-12-24T20:00:00Z')
    await fillPractice(env, now, 2)
    const app = createApp(metadata, async () => 'mia@example.org')
    const get = async <T>(path: string) => {
        const bindings = {
            ...env,
            ...metadata,
            AUTH_LIMIT: allow,
            INGEST_LIMIT: allow,
            ACCESS_AUD: 'test',
            ACCESS_ISSUER: 'https://example.org',
        }
        const ask = app.request('https://example.org/api/' + path, {}, { ...bindings, ASSETS: { fetch: async () => new Response() } })
        return (await ask).json<T>()
    }
    expect((await get<Planners>('planners')).map(p => [p.id, p.canEdit])).toEqual([
        ['mia', true],
        ['dev', true],
        ['eli', false],
    ])
    const plan = { ...(await get<Plan>('plan?from=2026-01-01&to=2027-12-01')), today: '2026-12-24' }
    const block = currentBlock(plan.blocks, plan.today)!
    expect(plan.blocks.map(b => [b.name, b.end >= plan.today])).toContainEqual(['Base', false])
    expect(block.name).toBe('Race build')
    const ahead = planWeeks(plan, block).filter(week => week.when === 'ahead')
    const [next, later] = firsts(ahead, 2)
    const sessions = next.days.map(day => day.plan!.sessions)
    expect(sessions.map(day => day.length)).toContain(0)
    expect(sessions.map(day => day.filter(s => s.sport === 'run').length)).toContain(2)
    expect(sessions.flat().some(({ distanceM }) => distanceM && distanceM.min < distanceM.max)).toBe(true)
    expect(next.plan?.was?.run?.min).toBeGreaterThan(next.plan!.goals.run!.min)
    // Later weeks have a goal and no days yet.
    expect([later.detailed, !!later.plan?.goals.run]).toEqual([false, true])
    // A plan that was changed by hand stays as it is.
    await env.DB.prepare("UPDATE plan_days SET data='{\"sessions\":[]}' WHERE owner='mia'").run()
    await fillPractice(env, now, 2)
    expect(await env.DB.prepare("SELECT count(DISTINCT data) n FROM plan_days WHERE owner='mia'").first('n')).toBe(1)
})

test('one run of Mia’s has a climb that looks too high, so that fixing it can be tried', () => {
    const days = Array.from({ length: 26 * 7 }, (_, i) => shift(today, -i))
    const wrong = (owner: string) =>
        days.flatMap(day => practiceDay(owner, day, today)).filter(item => looksTooHigh({ ...item, treadmill: undefined }))
    expect(wrong('mia')).toHaveLength(1)
    expect(wrong('eli')).toHaveLength(0)
})

test('the friends share different maps with the club', async () => {
    const env = { DB: await database(), STREAMS: await bucket() }
    await fillPractice(env, new Date('2026-12-24T20:00:00Z'), 2)
    const { results } = await env.DB.prepare("SELECT owner,maps FROM members WHERE group_id='club'").all<{ owner: string; maps: string }>()
    expect(Object.fromEntries(results.map(row => [row.owner, row.maps]))).toMatchObject({
        eli: '["heatmap","routes"]',
        zoe: '["heatmap"]',
        mia: '[]',
    })
})
