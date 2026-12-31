import { describe, expect, it } from 'vitest'
import { mostClimbM } from '../src/climb'
import { createApp } from './app'
import { climbJoin, climbOf, withClimb } from './climb'
import { resolveMatch } from './store'
import { allow, bucket, database, metadata } from './fixture'

const origin = 'https://example.org'
const DB = await database(),
    STREAMS = await bucket()
const env = { ...metadata, DB, STREAMS, AUTH_LIMIT: allow, INGEST_LIMIT: allow, GARMIN_ENABLED: '1' }
const as = (who: string) => createApp(metadata, async () => who + '@example.org')
const post = async (path: string, body: unknown, who = 'mia') =>
    as(who).request(
        origin + '/api/' + path,
        { method: 'POST', headers: { origin, 'x-split-viewer': who, 'content-type': 'application/json' }, body: JSON.stringify(body) },
        env,
    )
const sql = (text: string, ...values: unknown[]) =>
    DB.prepare(text)
        .bind(...values)
        .run()
const saved = async (id: string) =>
    DB.prepare(`SELECT ${climbOf} climb,c.typed_m typedM,c.checked_m checkedM FROM activities a ${climbJoin} WHERE a.id=?`)
        .bind(id)
        .first<{ climb: number | null; typedM: number | null; checkedM: number | null }>()

await sql("INSERT OR IGNORE INTO users(athlete_id,email,role) VALUES('eli','eli@example.org','member')")
await sql("INSERT OR IGNORE INTO athlete_settings(athlete_id) VALUES('eli')")
const workout = (id: string, owner: string, summary: object, pending = 0) =>
    sql(
        'INSERT INTO activities(id,owner,day,start,sport,duration,summary,quality,pending) VALUES(?,?,?,0,?,1800,?,1,?)',
        id,
        owner,
        '2030-01-01',
        'road_run',
        JSON.stringify(summary),
        pending,
    )
await workout('marathon', 'mia', { distanceM: 42_195, elevationGainM: 2020, elevationLossM: 2000 })
await workout('flat', 'mia', { distanceM: 5000 })
await workout('waiting', 'mia', { distanceM: 5000, elevationGainM: 900 }, 1)
await workout('theirs', 'eli', { distanceM: 10_000, elevationGainM: 900 })

describe('saving a climb', () => {
    it('keeps the typed climb apart from the summary, and 0 counts', async () => {
        expect((await post('activities/marathon/climb', { climbM: 43 })).status).toBe(200)
        expect(await saved('marathon')).toEqual({ climb: 43, typedM: 43, checkedM: null })
        expect((await post('activities/marathon/climb', { climbM: 0 })).status).toBe(200)
        expect((await saved('marathon'))?.climb).toBe(0)
        const stored = await DB.prepare("SELECT summary->>'$.elevationGainM' g FROM activities WHERE id='marathon'").first()
        expect(stored).toEqual({ g: 2020 })
    })
    it('goes back to the recorded climb, and leaves nothing behind', async () => {
        await post('activities/marathon/climb', { climbM: 43 })
        expect((await post('activities/marathon/climb', { climbM: null })).status).toBe(200)
        expect(await saved('marathon')).toEqual({ climb: 2020, typedM: null, checkedM: null })
        expect(await DB.prepare("SELECT count(*) n FROM activity_climbs WHERE activity='marathon'").first()).toEqual({ n: 0 })
    })
    it('confirms the recorded climb, and keeps what was typed beside it', async () => {
        expect((await post('activities/marathon/climb', { confirm: true })).status).toBe(200)
        expect(await saved('marathon')).toEqual({ climb: 2020, typedM: null, checkedM: 2020 })
        await post('activities/marathon/climb', { climbM: 50 })
        expect(await saved('marathon')).toEqual({ climb: 50, typedM: 50, checkedM: 2020 })
        await post('activities/marathon/climb', { climbM: null })
        expect(await saved('marathon')).toEqual({ climb: 2020, typedM: null, checkedM: 2020 })
        await sql("DELETE FROM activity_climbs WHERE activity='marathon'")
    })
    it('has nothing to confirm without a recorded climb', async () => {
        expect((await post('activities/flat/climb', { confirm: true })).status).toBe(400)
    })
    it('refuses what is not a climb', async () => {
        for (const body of [
            { climbM: -1 },
            { climbM: mostClimbM + 1 },
            { climbM: 'high' },
            { climbM: 5, extra: 1 },
            {},
            { confirm: false },
        ])
            expect((await post('activities/marathon/climb', body)).status, JSON.stringify(body)).toBe(400)
        expect(await saved('marathon')).toEqual({ climb: 2020, typedM: null, checkedM: null })
    })
    it("does not change another member's workout, and answers as for one that is not there", async () => {
        const other = await post('activities/theirs/climb', { climbM: 1 })
        const none = await post('activities/nothing/climb', { climbM: 1 })
        expect([other.status, await other.json()]).toEqual([none.status, await none.json()])
        expect(other.status).toBe(404)
        expect((await post('activities/theirs/climb', { confirm: true })).status).toBe(404)
        expect((await post('activities/theirs/climb', { climbM: null })).status).toBe(404)
        expect(await saved('theirs')).toEqual({ climb: 900, typedM: null, checkedM: null })
        expect((await post('activities/waiting/climb', { climbM: 1 })).status).toBe(404)
    })
    it('goes with the workout', async () => {
        await workout('gone', 'mia', { distanceM: 5000, elevationGainM: 900 })
        await post('activities/gone/climb', { climbM: 5 })
        await sql("DELETE FROM activities WHERE id='gone'")
        expect(await DB.prepare("SELECT count(*) n FROM activity_climbs WHERE activity='gone'").first()).toEqual({ n: 0 })
    })
})

describe('withClimb', () => {
    const summary = JSON.stringify({ distanceM: 1, elevationGainM: 2020, elevationLossM: 2000 })
    it('is the summary as it was when nothing was said', () => {
        expect(withClimb(summary, { typedM: null, checkedM: null })).toEqual(JSON.parse(summary))
    })
    it('counts the typed climb, without the loss, and says what was recorded', () => {
        expect(withClimb(summary, { typedM: 43, checkedM: null })).toEqual({
            distanceM: 1,
            elevationGainM: 43,
            climbAdjusted: true,
            climbRecordedM: 2020,
        })
        expect(withClimb(JSON.stringify({ distanceM: 1 }), { typedM: 0, checkedM: null })).toEqual({
            distanceM: 1,
            elevationGainM: 0,
            climbAdjusted: true,
        })
    })
    it('counts a confirmation only while the recorded climb is the one confirmed', () => {
        expect(withClimb(summary, { typedM: null, checkedM: 2020 })).toMatchObject({ climbChecked: true, elevationLossM: 2000 })
        expect(withClimb(summary, { typedM: null, checkedM: 1999 })).not.toHaveProperty('climbChecked')
    })
})

it('goes along when a better recording of the same workout takes its place', async () => {
    const day = '2030-02-02',
        start = Date.parse(day + 'T08:00:00Z')
    const recording = (id: string, quality: number, pending: number) =>
        sql(
            "INSERT INTO activities(id,owner,day,start,sport,duration,summary,quality,pending) VALUES(?,'mia',?,?,'road_run',1800,?,?,?)",
            id,
            day,
            start,
            JSON.stringify({ source: 'garmin', sport: 'road_run', startTimeUtc: day + 'T08:00:00Z', durationSec: 1800, distanceM: 5000 }),
            quality,
            pending,
        )
    await recording('old', 1, 0)
    await recording('new', 9, 1)
    await post('activities/old/climb', { climbM: 12 })
    expect(await resolveMatch(DB, 'mia', 'new', 'old')).toBe(true)
    expect(await saved('new')).toMatchObject({ typedM: 12 })
})
