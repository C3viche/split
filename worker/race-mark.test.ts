import { beforeEach, describe, expect, it } from 'vitest'
import type { Lab } from '../src/analysis/lab'
import type { Progress } from '../src/analysis/progress'
import { categories, raceLimit, type NormalizedActivity } from '../src/data'
import { shift, todayIn } from '../src/metrics'
import type { Race } from '../src/races'
import { firsts, must } from '../src/testing'
import { createApp } from './app'
import { allow, bucket, database, metadata } from './fixture'
import { resolveMatch, save } from './store'

const origin = 'https://example.org'
const DB = await database(),
    STREAMS = await bucket()
const env = { ...metadata, DB, STREAMS, AUTH_LIMIT: allow, INGEST_LIMIT: allow, GARMIN_ENABLED: '1' }
const as = (who: string) => createApp(metadata, async () => who + '@example.org')
const get = async <T>(path: string, who = 'mia') =>
    (await as(who).request(origin + '/api/' + path, { headers: { 'x-split-viewer': who } }, env)).json<T>()
const post = async (path: string, body: unknown, who = 'mia', headers: Record<string, string> = {}) =>
    as(who).request(
        origin + '/api/' + path,
        {
            method: 'POST',
            headers: { origin, 'x-split-viewer': who, 'content-type': 'application/json', ...headers },
            body: JSON.stringify(body),
        },
        env,
    )
const status = async (path: string, body: unknown, who = 'mia', headers = {}) => (await post(path, body, who, headers)).status
const day = (days: number) => shift(todayIn(undefined), days)
const races = async (who = 'mia') => (await get<{ goal: { races: Race[] } }>('account', who)).goal.races
const listed = async (who = 'mia') => (await get<{ races: Race[] }>('dashboard?group=club', who)).races
const goals = async (who = 'mia') => (await get<{ data: { goals: object[] } }>('dashboard?group=club', who)).data.goals

let made = 0
/** Stores a workout of ten minutes at an even speed, and answers its id. */
async function add(on: string, { hr = 120, speed = 4, owner = 'mia', ...more }: Record<string, unknown> = {}) {
    const [{ id }] = firsts(
        await save({ DB, STREAMS }, String(owner), 'garmin', [
            {
                upstream: 'made-' + ++made,
                sport: 'road_run',
                durationSec: 1200,
                distanceM: 1200 * Number(speed),
                startTimeUtc: on + `T12:${String(made % 60).padStart(2, '0')}:00Z`,
                tzOffsetMinutes: 0,
                streams: Array.from({ length: 1201 }, (_, i) => ({ elapsedSec: i, speedMps: speed, ...(hr ? { hr } : {}) })),
                ...more,
            },
        ]),
        1,
    )
    return must(id)
}
const store = (list: object[]) => {
    const [main, ...others] = list
    return DB.prepare("UPDATE users SET goal=? WHERE athlete_id='mia'")
        .bind(JSON.stringify({ ...main, others }))
        .run()
}

beforeEach(async () => {
    await DB.batch([
        DB.prepare('DELETE FROM activities'),
        DB.prepare("UPDATE athlete_settings SET visibility='private',share_health_metrics=0,categories=NULL"),
        DB.prepare('UPDATE users SET goal=NULL,max_hr=NULL,formulas=NULL'),
        DB.prepare('UPDATE members SET shared=1'),
    ])
})

describe('marking a workout as a race', () => {
    it('names it after the fact, on its own day and in its own sport', async () => {
        const run = await add(day(-3)),
            swim = await add(day(-2), { sport: 'swimming', speed: 1 })
        const res = await post(`activities/${run}/race`, { event: ' Harbor 5K ', raceDistanceM: 5000 })
        expect(res.status).toBe(201)
        const { id } = await res.json<{ id: string }>()
        expect(await status(`activities/${swim}/race`, { event: 'Lake swim' })).toBe(201)
        const all = [
            { id, event: 'Harbor 5K', date: day(-3), raceDistanceM: 5000, activity: run, afterwards: true },
            { id: expect.any(String), event: 'Lake swim', date: day(-2), sport: 'swim', activity: swim, afterwards: true },
        ]
        expect(await races()).toEqual(all)
        expect(await listed()).toEqual(all)
        // It was never a goal: nothing of it is on the overview, nor in the trends.
        expect(await goals()).toEqual([])
        expect((await get<Progress>('progress')).goal).toBeNull()
        // A second press changes nothing.
        expect(await (await post(`activities/${run}/race`, { event: 'Again' })).json()).toEqual({ id })
        expect(await races()).toEqual(all)
    })
    it('joins a race that was planned for that day, and leaves the rest of it alone', async () => {
        const [warmUp, run] = [await add(day(0)), await add(day(0))]
        const city = {
            id: 'city',
            event: 'City marathon',
            date: day(0),
            target: '3:05',
            course: 'london',
            fuel: [{ kind: 'gel', at: 0.5 }],
        }
        await store([city, { id: 'lake', event: 'Lake swim', date: day(0), sport: 'swim' }, { id: 'later', event: 'Later', date: day(9) }])
        const before = await goals()
        expect(await status(`activities/${run}/race`, { race: 'city' })).toBe(200)
        expect((await races())[0]).toEqual({ ...city, activity: run })
        expect(await goals()).toEqual(before)
        // It has its workout now. The others are another sport, another day and nobody's.
        for (const race of ['city', 'lake', 'later', 'none']) expect(await status(`activities/${warmUp}/race`, { race })).toBe(404)
        expect(await status(`activities/${run}/race/undo`, {})).toBe(200)
        expect((await races())[0]).toEqual(city)
        expect(await status(`activities/${warmUp}/race`, { race: 'city' })).toBe(200)
    })
    it('is undone, and a race that was named afterwards goes with it', async () => {
        const run = await add(day(-3))
        await store([{ id: 'later', event: 'Later', date: day(9) }])
        await post(`activities/${run}/race`, { event: 'Harbor 5K' })
        expect(await races()).toHaveLength(2)
        expect(await status(`activities/${run}/race/undo`, {})).toBe(200)
        expect((await races()).map(race => race.id)).toEqual(['later'])
        expect(await status(`activities/${run}/race/undo`, {})).toBe(404)
    })
    it('stops at the limit, but a planned race can still be joined', async () => {
        const run = await add(day(-3))
        await store(Array.from({ length: raceLimit }, (_, i) => ({ id: String(i), event: 'R' + i, date: day(-3) })))
        expect(await status(`activities/${run}/race`, { event: 'One more' })).toBe(409)
        expect(await races()).toHaveLength(raceLimit)
        expect(await status(`activities/${run}/race`, { race: '7' })).toBe(200)
    })
    it('is only for a run, a ride or a swim of one’s own', async () => {
        const theirs = await add(day(-3), { owner: 'eli' }),
            lift = await add(day(-3), { sport: 'strength', distanceM: undefined }),
            run = await add(day(-3))
        await DB.prepare("UPDATE athlete_settings SET visibility='group' WHERE athlete_id='eli'").run()
        for (const id of [theirs, lift, 'none']) {
            expect(await status(`activities/${id}/race`, { event: 'Taken' })).toBe(404)
            expect(await status(`activities/${id}/race/undo`, {})).toBe(404)
        }
        for (const body of [
            {},
            { event: '' },
            { event: 'R', date: day(-3) },
            { event: 'R', race: 'city' },
            { event: 'R', raceDistanceM: 0 },
        ])
            expect(await status(`activities/${run}/race`, body)).toBe(400)
        expect(await status(`activities/${run}/race/undo`, { extra: 1 })).toBe(400)
        expect(await status(`activities/${run}/race`, { event: 'R' }, 'mia', { origin: 'https://evil.org' })).toBe(403)
        expect([await races(), await races('eli')]).toEqual([[], []])
    })
    it('stays with its workout when it is renamed, and lets go when it moves to another day or sport', async () => {
        const run = await add(day(-3))
        const { id } = await (await post(`activities/${run}/race`, { event: 'Harbor 5K' })).json<{ id: string }>()
        const race = { event: 'Harbor run', date: day(-3), target: '20:00' }
        expect(await status(`races/${id}`, { race })).toBe(200)
        expect(await races()).toEqual([{ ...race, id, activity: run, afterwards: true }])
        expect(await status(`races/${id}`, { race: { ...race, date: day(40) } })).toBe(200)
        expect(await races()).toEqual([{ ...race, date: day(40), id }])
        // As one to train for it is the main one now.
        expect(await goals()).toMatchObject([{ event: 'Harbor run' }])
    })
    it('outlives its workout, and can be joined to the next recording of it', async () => {
        const run = await add(day(-3))
        await post(`activities/${run}/race`, { event: 'Harbor 5K' })
        await DB.prepare('DELETE FROM activities').run()
        const [race] = firsts(await races(), 1)
        expect(race).toEqual({ id: expect.any(String), event: 'Harbor 5K', date: day(-3), afterwards: true })
        expect(await listed()).toEqual([race])
        expect((await get<Progress>('progress')).weeks).toEqual([])
        const again = await add(day(-3))
        expect(await status(`activities/${again}/race`, { race: race.id })).toBe(200)
        expect((await races())[0]).toEqual({ ...race, activity: again })
    })
    it('goes along when two recordings of the workout become one', async () => {
        const plain = { streams: undefined }
        const run = await add(day(-3), { ...plain, startTimeUtc: day(-3) + 'T08:00:00Z' })
        await add(day(-3), { ...plain, startTimeUtc: day(-3) + 'T08:01:00Z' })
        await post(`activities/${run}/race`, { event: 'Harbor 5K' })
        // Two could be the same as this better one, so it waits to be asked about.
        const [{ id: better }] = firsts(
            await save({ DB, STREAMS }, 'mia', 'coros', [
                {
                    ...{ upstream: 'better', sport: 'road_run', durationSec: 1200, distanceM: 4800, tzOffsetMinutes: 0 },
                    startTimeUtc: day(-3) + 'T08:00:00Z',
                    streams: [
                        { elapsedSec: 0, speedMps: 4 },
                        { elapsedSec: 1200, speedMps: 4 },
                    ],
                },
            ]),
            1,
        )
        expect(await resolveMatch(DB, 'mia', must(better), run)).toBe(true)
        expect(await races()).toMatchObject([{ event: 'Harbor 5K', activity: better }])
    })
})

describe('estimates with a workout marked as a race', () => {
    const last = async (path = 'progress', who = 'mia') => must((await get<Progress>(path, who)).weeks.at(-1))
    /** Two runs that tell the max heart rate, and an easy looking one. */
    const training = async (more = {}) => {
        await add(day(-5), { hr: 185, speed: 3 })
        await add(day(-4), { hr: 184, speed: 3 })
        return add(day(-3), { hr: 120, speed: 5, ...more })
    }
    it('count its best efforts, and nothing else changes', async () => {
        for (const hr of [120, 0]) {
            await DB.prepare('DELETE FROM activities').run()
            await DB.prepare('UPDATE users SET goal=NULL').run()
            const run = await training({ hr })
            const before = await get<Progress>('progress')
            await post(`activities/${run}/race`, { event: 'Harbor 5K' })
            const after = await get<Progress>('progress')
            const vo2max = must(after.weeks.at(-1)).vo2max!
            expect(vo2max).toBeGreaterThan(must(before.weeks.at(-1)).vo2max! + 10)
            const without = ({ weeks, ...rest }: Progress) => ({
                ...rest,
                weeks: weeks.map(week => ({ ...week, vo2max: 0, vo2Efforts: 0, threshold: 0, thresholdLow: 0, thresholdHigh: 0 })),
            })
            expect(without(after)).toEqual(without(before))
            // The paces of the track come from it.
            expect(after.weeks.at(-1)!.vo2Efforts).toBeGreaterThan(before.weeks.at(-1)!.vo2Efforts!)
            expect((await get<Lab>('lab')).progress.weeks.at(-1)?.vo2max).toBe(vo2max)
            await post(`activities/${run}/race/undo`, {})
            expect(await get<Progress>('progress')).toEqual(before)
        }
    })
    it('leave a treadmill out, race or not', async () => {
        const run = await training({ treadmill: true }),
            before = await last()
        await post(`activities/${run}/race`, { event: 'Gym 5K' })
        expect(await last()).toEqual(before)
    })
    it('are the same for a friend, who is not told of the race', async () => {
        const run = await training()
        await post(`activities/${run}/race`, { event: 'Secret 5K' })
        const share = (ticked: readonly string[]) =>
            DB.prepare("UPDATE athlete_settings SET visibility='group',categories=? WHERE athlete_id='mia'")
                .bind(JSON.stringify(ticked))
                .run()
        const path = 'progress?athlete=mia&group=club'
        // Also when they share their goals: a race that was named afterwards was never one.
        for (const ticked of [categories, categories.filter(category => category !== 'goal')]) {
            await share(ticked)
            expect((await last(path, 'eli')).vo2max).toBe((await last()).vo2max)
            const workout = await get<NormalizedActivity>(`activities/${run}?group=club`, 'eli')
            expect(workout.id).toBe(run)
            const told = JSON.stringify([await get(path, 'eli'), await get('dashboard?group=club', 'eli'), workout])
            for (const word of ['Secret', 'afterwards', '"race"', '"activity"']) expect(told).not.toContain(word)
        }
    })
})
