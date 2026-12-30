import { beforeEach, expect, it } from 'vitest'
import { routeCells } from '../src/analysis/route'
import { pairs } from '../src/pairs'
import { backfill } from './analyze'
import { createApp } from './app'
import { allow, bucket, database, metadata } from './fixture'
import { readObject, save } from './store'
import { firsts, must } from '../src/testing'

const origin = 'https://example.org'
const DB = await database(),
    STREAMS = await bucket()
const env = { ...metadata, DB, STREAMS, AUTH_LIMIT: allow, INGEST_LIMIT: allow }
// Seeded: mia and eli share "club"; dev is in no group.
const get = (path: string, who = 'mia') =>
    createApp(metadata, async () => who + '@example.org').request(origin + '/api/' + path, { headers: { 'x-split-viewer': who } }, env)

// A square with 1 km sides near 40° north, a point every 10 m, moved east by `eastM`.
function loop(eastM = 0) {
    const corners: [number, number][] = [
        [0, 0],
        [1000, 0],
        [1000, 1000],
        [0, 1000],
        [0, 0],
    ]
    return pairs(corners).flatMap(([[fromEast, fromNorth], [east, north]]) =>
        Array.from({ length: 101 }, (_, step) => ({
            lat: 40 + (fromNorth + ((north - fromNorth) * step) / 100) / 111_320,
            lng: -105 + (fromEast + ((east - fromEast) * step) / 100 + eastM) / 85_276,
        })),
    )
}
async function add(day: number, extra: object = {}, owner = 'mia') {
    const [{ id }] = firsts(
        await save({ DB, STREAMS }, owner, 'garmin', [
            {
                upstream: owner + day,
                sport: 'road_run',
                durationSec: 1500,
                distanceM: 4000,
                startTimeUtc: new Date(Date.UTC(2026, 0, day, 12)).toISOString(),
                tzOffsetMinutes: 0,
                route: loop(),
                ...extra,
            },
        ]),
        1,
    )
    return id!
}
async function similar(id: string) {
    const res = await get('activities/' + id + '/similar')
    expect(res.status).toBe(200)
    return res.json()
}
const stored = (id: string) => DB.prepare('SELECT route FROM analysis WHERE activity=?').bind(id).first<string>('route')
const object = (id: string) =>
    DB.prepare('SELECT object_key FROM activities WHERE id=?')
        .bind(id)
        .first<string>('object_key')
        .then(key => readObject(STREAMS, key!))

beforeEach(async () => {
    await DB.batch([DB.prepare('DELETE FROM activities'), DB.prepare("UPDATE athlete_settings SET visibility='group',share_routes=1")])
})

it('lists my other workouts over the same route, newest first', async () => {
    const first = await add(1)
    const asked = await add(2, { route: loop(8) })
    const trail = await add(3, { sport: 'trail_run' })
    const longer = await add(4, { distanceM: 4400 })
    await add(5, { distanceM: 4500 })
    await add(6, { sport: 'cycling' })
    await add(7, { route: loop(2000) })
    await add(8, { route: undefined })
    const waiting = await add(9)
    await DB.prepare('UPDATE activities SET pending=1 WHERE id=?').bind(waiting).run()
    await add(10, {}, 'eli')
    expect(await similar(asked)).toEqual({ ids: [longer, trail, first] })
})

it('answers only the owner, whatever they share', async () => {
    const id = await add(1)
    await add(2)
    // eli sees the workout and its route, but not what else the owner has run there.
    expect((await get('activities/' + id, 'eli')).status).toBe(200)
    for (const who of ['eli', 'dev']) {
        const res = await get('activities/' + id + '/similar', who)
        expect(res.status).toBe(404)
        expect(await res.json()).toEqual({ error: 'Not found' })
    }
    expect((await get('activities/nothing/similar')).status).toBe(404)
    await DB.prepare('UPDATE activities SET pending=1 WHERE id=?').bind(id).run()
    expect((await get('activities/' + id + '/similar')).status).toBe(404)
})

it('finds none for a workout without a route or a distance', async () => {
    await add(1)
    expect(await similar(await add(2, { route: undefined }))).toEqual({ ids: [] })
    expect(await similar(await add(3, { sport: 'strength', distanceM: undefined }))).toEqual({ ids: [] })
})

it('lists at most the 20 newest', async () => {
    const ids = []
    for (let day = 1; day <= 23; day++) ids.push(await add(day))
    expect(await similar(must(ids[0]))).toEqual({ ids: ids.slice(3).reverse() })
})

it('lists every one that was compared when asked for all, still to the owner alone', async () => {
    const ids = []
    for (let day = 1; day <= 23; day++) ids.push(await add(day))
    const path = `activities/${must(ids[0])}/similar?all=`
    expect(await (await get(path + '1')).json()).toEqual({ ids: ids.slice(1).reverse() })
    // Anything else is the usual answer.
    expect(await (await get(path + '0')).json()).toEqual({ ids: ids.slice(3).reverse() })
    expect((await get(path + '1', 'eli')).status).toBe(404)
})

it('fingerprints the trimmed route that is stored, not the whole one', async () => {
    const id = await add(1)
    const cells = JSON.parse((await stored(id))!) as string[]
    expect(cells).toEqual(routeCells((await object(id)).segments))
    const whole = routeCells([loop()])!
    expect(cells.length).toBeLessThan(whole.length)
    // The cell the athlete set out from is inside the privacy zone.
    expect(cells).not.toContain(whole[0])
})

it('fingerprints stored recordings when they are backfilled', async () => {
    const streams = [
        { elapsedSec: 0, hr: 150 },
        { elapsedSec: 1, hr: 150 },
    ]
    const first = await add(1, { streams }),
        second = await add(2)
    await DB.prepare('DELETE FROM analysis').run()
    expect(await similar(first)).toEqual({ ids: [] })
    expect(await backfill({ DB, STREAMS })).toBe(2)
    expect(await similar(first)).toEqual({ ids: [second] })
})

it('keeps the fingerprint out of everything the API returns', async () => {
    const id = await add(1)
    await add(2)
    const cells = JSON.parse((await stored(id))!) as string[]
    for (const path of ['activities/' + id, 'activities/' + id + '/similar', 'activities', 'progress', 'dashboard']) {
        const res = await get(path)
        expect(res.status, path).toBe(200)
        const body = await res.text()
        for (const cell of cells) expect(body, path).not.toContain(cell)
    }
})
