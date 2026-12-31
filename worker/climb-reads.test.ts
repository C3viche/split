import { describe, expect, it } from 'vitest'
import type { Lab } from '../src/analysis/lab'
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
const day = shift(today, -2)
async function add(upstream: string, extra: object = {}, owner = 'mia') {
    const [saved] = await save({ DB, STREAMS }, owner, 'garmin', [
        {
            upstream,
            sport: 'road_run',
            durationSec: 12_000,
            distanceM: 42_195,
            startTimeUtc: day + 'T12:00:00Z',
            tzOffsetMinutes: 0,
            elevationGainM: 2020,
            elevationLossM: 2000,
            ...extra,
        },
    ])
    return must(saved).id!
}
await DB.prepare("UPDATE athlete_settings SET visibility='group',categories=?,share_health_metrics=0")
    .bind(JSON.stringify(categories))
    .run()
const mine = await add('mine'),
    theirs = await add('theirs', { startTimeUtc: shift(today, -3) + 'T12:00:00Z' }, 'eli')
await post(`activities/${mine}/climb`, { climbM: 43 })
await post(`activities/${theirs}/climb`, { climbM: 40 }, 'eli')
const week = async (who = 'mia', athlete = who) => {
    const { weeks } = await json<Progress>(`progress?athlete=${athlete}`, who)
    return weeks.find(w => w.elevationM)?.elevationM ?? null
}

describe('the typed climb counts', () => {
    it('in the list of workouts, marked as adjusted', async () => {
        const { rows } = WorkoutListSchema.parse(await json('workouts'))
        expect(rows).toMatchObject([{ id: mine, elevationGainM: 43, climbAdjusted: true }])
    })
    it('in the list of workouts when the recorded one was confirmed', async () => {
        const id = await add('checked', { startTimeUtc: shift(today, -4) + 'T12:00:00Z' })
        await post(`activities/${id}/climb`, { confirm: true })
        const { rows } = WorkoutListSchema.parse(await json('workouts'))
        expect(rows.find(row => row.id === id)).toMatchObject({ elevationGainM: 2020, climbChecked: true })
        expect(rows.find(row => row.id === id)).not.toHaveProperty('climbAdjusted')
        await DB.prepare('DELETE FROM activities WHERE id=?').bind(id).run()
    })
    it('in the workout, without the loss and with what was recorded, for its owner', async () => {
        const item = await json<NormalizedActivity>('activities/' + mine)
        expect(item).toMatchObject({ elevationGainM: 43, climbAdjusted: true, climbRecordedM: 2020 })
        expect(item).not.toHaveProperty('elevationLossM')
    })
    it('in the weekly climb of Progress and the Lab', async () => {
        expect(await week()).toBe(43)
        const lab = await json<Lab>('lab')
        expect(JSON.stringify(lab)).toContain('43')
        expect(JSON.stringify(lab)).not.toContain('2020')
    })
    it('in the list of workouts and the overview, as the owner sees them', async () => {
        const { items } = await json<{ items: NormalizedActivity[] }>('activities')
        expect(items.find(item => item.id === mine)).toMatchObject({ elevationGainM: 43, climbAdjusted: true })
        const { data } = await json<{ data: { activities: NormalizedActivity[] } }>('dashboard')
        expect(data.activities.find(item => item.id === mine)).toMatchObject({ elevationGainM: 43, climbAdjusted: true })
    })
    it('in a goal for climbing', async () => {
        const res = await post('targets', { kind: 'milestone', measure: 'climb', amount: 500, start: shift(today, -30) })
        expect(res.status).toBe(201)
        const { targets } = await json<{ targets: TargetStatus[] }>('targets')
        expect(targets[0]?.current).toBe(43)
    })
})

describe('a peer', () => {
    it('sees the typed climb, marked as adjusted, and never the recorded one', async () => {
        const seen = async (path: string) => {
            const body = await json<{ items?: NormalizedActivity[]; data?: { activities: NormalizedActivity[] } } & NormalizedActivity>(
                path,
                'eli',
            )
            return body.id ? body : (body.items ?? body.data?.activities ?? []).find(item => item.id === mine)
        }
        for (const path of [`activities/${mine}`, 'activities', 'dashboard']) {
            const item = must(await seen(path))
            expect(item, path).toMatchObject({ elevationGainM: 43, climbAdjusted: true })
            expect(Object.keys(item), path).not.toEqual(expect.arrayContaining(['climbRecordedM']))
            expect(item, path).not.toHaveProperty('climbChecked')
            expect(item, path).not.toHaveProperty('elevationLossM')
        }
    })
    it('sees weekly climbs worked out from the typed one', async () => {
        expect(await week('eli', 'mia')).toBe(43)
    })
    it("cannot read the owner's list of workouts", async () => {
        const { rows } = WorkoutListSchema.parse(await json('workouts', 'eli'))
        expect(rows.map(row => row.id)).toEqual([theirs])
    })
})

describe('describe the owner’s own', () => {
    it('goes back to the recorded climb', async () => {
        await post(`activities/${mine}/climb`, { climbM: null })
        expect(await week()).toBe(2020)
        const item = await json<NormalizedActivity>('activities/' + mine)
        expect(item).toMatchObject({ elevationGainM: 2020, elevationLossM: 2000 })
        expect(item).not.toHaveProperty('climbAdjusted')
    })
})
