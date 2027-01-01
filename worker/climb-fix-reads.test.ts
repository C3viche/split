import { describe, expect, it } from 'vitest'
import type { Progress } from '../src/analysis/progress'
import type { TargetStatus } from '../src/analysis/targets'
import type { NormalizedActivity } from '../src/data'
import { categories } from '../src/data'
import { shift } from '../src/metrics'
import { must } from '../src/testing'
import { WorkoutListSchema } from '../src/workouts/rows'
import { createApp } from './app'
import { allow, bucket, database, metadata } from './fixture'
import { save } from './store'

const origin = 'https://example.org'
const DB = await database(),
    STREAMS = await bucket()
const env = { ...metadata, DB, STREAMS, AUTH_LIMIT: allow, INGEST_LIMIT: allow, GARMIN_ENABLED: '1' }
// Seeded: mia (admin) and eli share "club".
const as = (who: string) => createApp(metadata, async () => who + '@example.org')
const get = (path: string, who = 'mia') => as(who).request(origin + '/api/' + path, { headers: { 'x-split-viewer': who } }, env)
const post = (path: string, body: unknown, who = 'mia') =>
    as(who).request(
        origin + '/api/' + path,
        { method: 'POST', headers: { origin, 'x-split-viewer': who, 'content-type': 'application/json' }, body: JSON.stringify(body) },
        env,
    )
const json = async <T>(path: string, who = 'mia') => {
    const res = await get(path, who)
    expect(res.status).toBe(200)
    return res.json<T>()
}
const today = new Date().toISOString().slice(0, 10)
async function add(upstream: string, days: number, gain = 2020) {
    const [saved] = await save({ DB, STREAMS }, 'mia', 'garmin', [
        {
            upstream,
            sport: 'road_run',
            durationSec: 12_000,
            distanceM: 42_195,
            startTimeUtc: shift(today, -days) + 'T12:00:00Z',
            tzOffsetMinutes: 0,
            elevationGainM: gain,
            elevationLossM: 2000,
        },
    ])
    return must(saved).id!
}
await DB.prepare("UPDATE athlete_settings SET visibility='group',categories=?,share_health_metrics=0")
    .bind(JSON.stringify(categories))
    .run()
/** What Split found, as the scheduled run leaves it. */
const found = (id: string, verdict: string, climbM: number, recordedM = 2020) =>
    DB.prepare(
        `INSERT OR REPLACE INTO climb_checks(activity,object_key,recorded_m,method,verdict,climb_m,why,waiting)
        VALUES(?1,NULL,?2,1,?3,?4,'high',0)`,
    )
        .bind(id, recordedM, verdict, climbM)
        .run()
const week = async (who = 'mia') => {
    const { weeks } = await json<Progress>(`progress?athlete=mia`, who)
    return weeks.reduce((sum, w) => sum + (w.elevationM ?? 0), 0)
}

const fixed = await add('fixed', 2),
    suggested = await add('suggested', 4),
    idle = await add('idle', 5, 300)
await found(fixed, 'fix', 45)
await found(suggested, 'suggest', 60)

describe('a climb that Split corrected', () => {
    it('counts in the list of workouts, marked for its owner only', async () => {
        const { rows } = WorkoutListSchema.parse(await json('workouts'))
        expect(rows.find(row => row.id === fixed)).toMatchObject({ elevationGainM: 45, climbFixed: true })
        expect(rows.find(row => row.id === suggested)).toMatchObject({ elevationGainM: 2020, climbSuggested: true })
        expect(rows.find(row => row.id === idle)).toMatchObject({ elevationGainM: 300 })
        const others = WorkoutListSchema.parse(await json('workouts', 'eli')).rows
        expect(others).toEqual([])
    })
    it('shows the owner what was recorded and a suggestion', async () => {
        expect(await json('activities/' + fixed)).toMatchObject({ elevationGainM: 45, climbFixed: true, climbRecordedM: 2020 })
        expect(await json('activities/' + fixed)).not.toHaveProperty('elevationLossM')
        expect(await json('activities/' + suggested)).toMatchObject({ elevationGainM: 2020, climbSuggestedM: 60, climbSuggestWhy: 'high' })
    })
    it('counts in Progress and in a goal for climbing, without the recorded one', async () => {
        expect(await week()).toBe(45 + 2020 + 300)
        const res = await post('targets', { kind: 'milestone', measure: 'climb', amount: 5000, start: shift(today, -30) })
        expect(res.status).toBe(201)
        const { targets } = await json<{ targets: TargetStatus[] }>('targets')
        expect(targets[0]?.current).toBe(45 + 2020 + 300)
    })
    it('counts for a peer as a plain number, with nothing else to see', async () => {
        for (const path of [`activities/${fixed}`, `activities/${suggested}`, 'activities', 'dashboard']) {
            const body = await json<{ items?: NormalizedActivity[]; data?: { activities: NormalizedActivity[] } } & NormalizedActivity>(
                path,
                'eli',
            )
            const items = body.id ? [body] : (body.items ?? body.data?.activities ?? [])
            const item = must(items.find(each => each.id === fixed || each.id === suggested))
            expect(item.elevationGainM, path).toBe(item.id === fixed ? 45 : 2020)
            for (const field of ['climbFixed', 'climbSuggestedM', 'climbSuggestWhy', 'climbRecordedM', 'climbChecked'])
                expect(item, path).not.toHaveProperty(field)
        }
        expect(await week('eli')).toBe(45 + 2020 + 300)
    })
    it('stops counting for a recorded climb that it was not made for', async () => {
        await DB.prepare("UPDATE activities SET summary=json_set(summary,'$.elevationGainM',500) WHERE id=?").bind(fixed).run()
        expect(await json('activities/' + fixed)).toMatchObject({ elevationGainM: 500 })
        await DB.prepare("UPDATE activities SET summary=json_set(summary,'$.elevationGainM',2020) WHERE id=?").bind(fixed).run()
    })
    it('is a suggestion until the member takes it, as their own number', async () => {
        expect((await post(`activities/${suggested}/climb`, { climbM: 60 })).status).toBe(200)
        expect(await json('activities/' + suggested)).toMatchObject({ elevationGainM: 60, climbAdjusted: true, climbRecordedM: 2020 })
        expect(await json('activities/' + suggested)).not.toHaveProperty('climbSuggestedM')
    })
    it('is undone by confirming the recorded climb, and stays undone', async () => {
        expect((await post(`activities/${fixed}/climb`, { confirm: true })).status).toBe(200)
        expect(await json('activities/' + fixed)).toMatchObject({ elevationGainM: 2020, climbChecked: true })
        expect(await json('activities/' + fixed)).not.toHaveProperty('climbFixed')
        const { rows } = WorkoutListSchema.parse(await json('workouts'))
        expect(rows.find(row => row.id === fixed)).toMatchObject({ elevationGainM: 2020, climbChecked: true })
        expect(rows.find(row => row.id === fixed)).not.toHaveProperty('climbFixed')
        expect(await week()).toBe(2020 + 60 + 300)
    })
    it('gives way to a typed climb', async () => {
        await found(idle, 'fix', 20, 300)
        expect(await json('activities/' + idle)).toMatchObject({ elevationGainM: 20, climbFixed: true })
        await post(`activities/${idle}/climb`, { climbM: 250 })
        expect(await json('activities/' + idle)).toMatchObject({ elevationGainM: 250, climbAdjusted: true })
        await post(`activities/${idle}/climb`, { climbM: null })
        // Back to the recorded one, and the old correction for it counts again only if Split is asked again.
        expect(await json('activities/' + idle)).toMatchObject({ elevationGainM: 20, climbFixed: true })
    })
})

describe('the version before', () => {
    it('keeps working beside the table: its statements run and leave the findings alone', async () => {
        const id = await add('older', 6)
        await found(id, 'fix', 45)
        // What it does with a typed climb, and with a line, as it wrote them before the table was there.
        await DB.batch([
            DB.prepare('INSERT INTO activity_climbs(activity,typed_m) VALUES(?,?)').bind(id, 140),
            DB.prepare('UPDATE activity_climbs SET typed_m=NULL WHERE activity=?').bind(id),
            DB.prepare('DELETE FROM activity_climbs WHERE typed_m IS NULL AND checked_m IS NULL AND activity=?').bind(id),
            DB.prepare("INSERT INTO route_lines(activity,object_key,version,line) SELECT id,'older',1,'x' FROM activities WHERE id=?").bind(
                id,
            ),
        ])
        const older = await DB.prepare(
            `SELECT coalesce(c.typed_m,a.summary->>'$.elevationGainM') climbM FROM activities a
            LEFT JOIN activity_climbs c ON c.activity=a.id WHERE a.id=?`,
        )
            .bind(id)
            .first<number>('climbM')
        expect(older).toBe(2020)
        expect(await DB.prepare('SELECT verdict FROM climb_checks WHERE activity=?').bind(id).first('verdict')).toBe('fix')
    })
    it('loses what it left behind with the workout', async () => {
        await DB.prepare('DELETE FROM activities').run()
        expect(await DB.prepare('SELECT count(*) n FROM climb_checks').first('n')).toBe(0)
    })
})
