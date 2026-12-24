import { expect, test } from 'vitest'
import { buildProgress, type Progress } from '../src/analysis/progress'
import { analyzeWorkout } from '../src/analysis/workout'
import { shift } from '../src/metrics'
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
