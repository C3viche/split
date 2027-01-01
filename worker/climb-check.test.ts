import { readFileSync } from 'node:fs'
import { PbfWriter } from 'pbf'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { Position } from '../src/analysis/route'
import { must } from '../src/testing'
import { fillLines } from './analyze'
import { climbColumns, climbJoin, climbOf, withClimb } from './climb'
import { checkClimbs } from './climb-check'
import { scheduled } from './coros'
import { bucket, database } from './fixture'
import { heightsKey, mapKey } from './map'
import { archive } from './pmtiles.fixture'
import { save } from './store'
import type { Bindings } from './app'

const DB = await database(),
    STREAMS = (await bucket()) as unknown as R2Bucket
const env = { DB, STREAMS }
const webp = new Uint8Array(readFileSync('fixtures/heights/flat.webp'))
/** The tile of the heights that holds the routes below, a real one of flat ground. */
const heightTiles = archive([{ z: 11, x: 525, y: 761, data: webp }], { maxZoom: 11, tileType: 4, packed: false })
/** North along a street for 3 km, a point every 11 m, inside that tile. */
const north = Array.from({ length: 270 }, (_, i) => ({ lat: 41.82 + i * 0.0001, lng: -87.63 }))
const run = {
    upstream: 'run',
    sport: 'road_run',
    durationSec: 900,
    distanceM: 3000,
    startTimeUtc: '2026-12-19T12:00:00Z',
    tzOffsetMinutes: 0,
    elevationGainM: 2020,
    route: north,
}
async function add(item: object = {}, owner = 'mia') {
    const [saved] = await save(env, owner, 'garmin', [{ ...run, ...item }])
    return must(saved).id!
}
interface Check {
    verdict: string | null
    climb_m: number | null
    why: string | null
    waiting: number
    method: number
}
const found = <T>(value: T | null): T => {
    if (!value) throw Error('Not found')
    return value
}
const check = async (id: string) => found(await DB.prepare('SELECT * FROM climb_checks WHERE activity=?').bind(id).first<Check>())
/** The climb that counts, read the way every page reads it. */
const counted = (id: string) =>
    DB.prepare(`SELECT ${climbOf} climbM FROM activities a ${climbJoin} WHERE a.id=?`).bind(id).first<number>('climbM')
async function shown(id: string) {
    const row = await DB.prepare(`SELECT a.summary,${climbColumns} FROM activities a ${climbJoin} WHERE a.id=?`)
        .bind(id)
        .first<{ summary: string }>()
    return withClimb(found(row).summary, found(row) as never) as Record<string, unknown>
}
const crossing = (from: number, to: number, bridge = true) => ({ bridge, points: north.slice(from, to) })
/** A vector tile of roads at zoom 14 that holds the lines, by the published format. */
function roads(lines: { bridge: boolean; points: Position[] }[]) {
    const z = 14,
        across = 2 ** z,
        extent = 4096
    const x = Math.floor(((-87.63 + 180) / 360) * across)
    const sin = Math.sin((41.83 * Math.PI) / 180)
    const y = Math.floor((0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * across)
    const local = ({ lat, lng }: Position) => {
        const s = Math.sin((lat * Math.PI) / 180)
        return [
            Math.round((((lng + 180) / 360) * across - x) * extent),
            Math.round(((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * across - y) * extent),
        ] as const
    }
    const zigzag = (value: number) => (value < 0 ? -value * 2 - 1 : value * 2)
    const pbf = new PbfWriter()
    pbf.writeMessage(
        3,
        (_, layer) => {
            layer.writeVarintField(15, 2)
            layer.writeStringField(1, 'roads')
            for (const { bridge, points } of lines) {
                layer.writeMessage(
                    2,
                    (_, feature) => {
                        feature.writePackedVarint(2, [bridge ? 0 : 1, 0, 2, 1])
                        feature.writeVarintField(3, 2)
                        let [px, py] = [0, 0]
                        const commands: number[] = []
                        points.forEach((point, i) => {
                            const [qx, qy] = local(point)
                            if (i === 0) commands.push(9)
                            else if (i === 1) commands.push(((points.length - 1) << 3) | 2)
                            commands.push(zigzag(qx - px), zigzag(qy - py))
                            ;[px, py] = [qx, qy]
                        })
                        feature.writePackedVarint(4, commands)
                    },
                    undefined,
                )
            }
            for (const key of ['is_bridge', 'is_tunnel', 'kind']) layer.writeStringField(3, key)
            layer.writeMessage(4, (_, value) => value.writeVarintField(7, 1), undefined)
            layer.writeMessage(4, (_, value) => value.writeStringField(1, 'major_road'), undefined)
            layer.writeVarintField(5, extent)
        },
        undefined,
    )
    return archive([{ z, x, y, data: pbf.finish() }], { maxZoom: 14 })
}
const withHeights = () => STREAMS.put(heightsKey, heightTiles)
beforeEach(withHeights)
afterEach(async () => {
    await STREAMS.delete(heightsKey)
    await STREAMS.delete(mapKey)
    await DB.prepare('DELETE FROM activities').run()
})
const ready = async (item: object = {}) => {
    const id = await add(item)
    await fillLines(env)
    return id
}

it('waits for a route before judging, and does nothing without the heights', async () => {
    const id = await ready()
    expect(await check(id)).toMatchObject({ waiting: 1, verdict: null })
    await STREAMS.delete(heightsKey)
    expect(await checkClimbs(env)).toBe(0)
    expect(await check(id)).toMatchObject({ waiting: 1 })
})

it('corrects a climb that is far too high, keeps the recorded one, and counts the ground', async () => {
    const id = await ready()
    expect(await counted(id)).toBe(2020)
    expect(await checkClimbs(env)).toBe(1)
    const stored = await check(id)
    // Streets are not there, so a bridge may be, and nothing is corrected by itself.
    expect(stored).toMatchObject({ verdict: 'suggest', why: 'high', waiting: 0, method: 1 })
    expect(must(stored.climb_m)).toBeLessThan(40)
    expect(await counted(id)).toBe(2020)
    expect(await shown(id)).toMatchObject({ elevationGainM: 2020, climbSuggestedM: stored.climb_m, climbSuggestWhy: 'high' })
})

it('corrects by itself when the streets say that no big bridge is there', async () => {
    await STREAMS.put(mapKey, roads([crossing(100, 103)]))
    const id = await ready()
    await checkClimbs(env)
    const stored = await check(id)
    expect(stored.verdict).toBe('fix')
    expect(await counted(id)).toBe(stored.climb_m)
    expect(await shown(id)).toMatchObject({ elevationGainM: stored.climb_m, climbFixed: true, climbRecordedM: 2020 })
    expect(await shown(id)).not.toHaveProperty('elevationLossM')
})

it('only suggests where a big bridge is', async () => {
    await STREAMS.put(mapKey, roads([crossing(60, 160)]))
    const id = await ready()
    await checkClimbs(env)
    expect(await check(id)).toMatchObject({ verdict: 'suggest' })
    expect(await counted(id)).toBe(2020)
})

it('believes a climb that the ground supports, and what it cannot judge', async () => {
    await STREAMS.put(mapKey, roads([]))
    const honest = await ready({ elevationGainM: 20 })
    const walk = await ready({ upstream: 'swim', sport: 'swimming', elevationGainM: 2020, startTimeUtc: '2026-12-18T12:00:00Z' })
    await checkClimbs(env)
    expect(await check(honest)).toMatchObject({ verdict: 'fine', climb_m: null, waiting: 0 })
    expect(await check(walk)).toMatchObject({ verdict: 'unknown' })
    expect(await counted(honest)).toBe(20)
})

it('does not judge again what it judged, and judges a new recorded climb or method again', async () => {
    await STREAMS.put(mapKey, roads([]))
    const id = await ready()
    await checkClimbs(env)
    expect(await checkClimbs(env)).toBe(0)
    await DB.prepare("UPDATE activities SET summary=json_set(summary,'$.elevationGainM',15)").run()
    expect(await check(id)).toMatchObject({ waiting: 1 })
    // The old correction no longer counts for a climb that it was not made for.
    expect(await counted(id)).toBe(15)
    await checkClimbs(env)
    expect(await check(id)).toMatchObject({ verdict: 'fine', waiting: 0 })
    await DB.prepare('UPDATE climb_checks SET method=0').run()
    expect(await checkClimbs(env)).toBe(1)
    expect(await check(id)).toMatchObject({ method: 1 })
})

it('judges the newest first, a few at a time, and stops at its time', async () => {
    const [old, recent] = [
        await ready({ upstream: 'old', startTimeUtc: '2026-12-10T12:00:00Z' }),
        await ready({ upstream: 'recent', startTimeUtc: '2026-12-20T12:00:00Z' }),
    ]
    expect(await checkClimbs(env, 1)).toBe(1)
    expect(await check(recent)).toMatchObject({ waiting: 0 })
    expect(await check(old)).toMatchObject({ waiting: 1 })
    let clock = 0
    expect(await checkClimbs(env, 5, () => (clock += 10_000))).toBe(0)
    expect(await check(old)).toMatchObject({ waiting: 1 })
})

it('never touches a climb that was typed, or confirmed as right', async () => {
    await STREAMS.put(mapKey, roads([]))
    const typed = await ready(),
        confirmed = await ready({ upstream: 'b', startTimeUtc: '2026-12-18T12:00:00Z' })
    await DB.batch([
        DB.prepare('INSERT INTO activity_climbs(activity,typed_m) VALUES(?,?)').bind(typed, 140),
        DB.prepare('INSERT INTO activity_climbs(activity,checked_m) VALUES(?,?)').bind(confirmed, 2020),
    ])
    await checkClimbs(env)
    expect(await check(typed)).toMatchObject({ verdict: 'unknown' })
    expect(await check(confirmed)).toMatchObject({ verdict: 'unknown' })
    expect(await counted(typed)).toBe(140)
    expect(await counted(confirmed)).toBe(2020)
})

it('is undone for good by confirming the recorded climb, and ended by typing one', async () => {
    await STREAMS.put(mapKey, roads([]))
    const id = await ready()
    await checkClimbs(env)
    expect(await counted(id)).toBe((await check(id)).climb_m)
    await DB.prepare('INSERT INTO activity_climbs(activity,checked_m) VALUES(?,?)').bind(id, 2020).run()
    expect(await counted(id)).toBe(2020)
    expect(await shown(id)).toMatchObject({ climbChecked: true })
    expect(await shown(id)).not.toHaveProperty('climbFixed')
    // Not even a new method brings it back.
    await DB.prepare('UPDATE climb_checks SET method=0').run()
    await checkClimbs(env)
    expect(await counted(id)).toBe(2020)
    await DB.prepare('UPDATE activity_climbs SET typed_m=140,checked_m=NULL').run()
    expect(await counted(id)).toBe(140)
})

it('is set in motion by the scheduled run, which goes on if judging fails', async () => {
    await STREAMS.put(mapKey, roads([]))
    const id = await ready()
    await scheduled({ ...env, GARMIN_ENABLED: '' } as unknown as Bindings)
    expect(await check(id)).toMatchObject({ waiting: 0, verdict: 'fix' })
    await DB.prepare('UPDATE climb_checks SET waiting=1').run()
    await STREAMS.put(heightsKey, new Uint8Array([1, 2, 3]))
    await expect(scheduled({ ...env, GARMIN_ENABLED: '' } as unknown as Bindings)).resolves.not.toThrow()
    expect(await check(id)).toMatchObject({ waiting: 1 })
})

it('takes a damaged height tile as missing, so that its workouts do not wait forever', async () => {
    await STREAMS.put(
        heightsKey,
        archive([{ z: 11, x: 525, y: 761, data: webp.slice(0, 5000) }], { maxZoom: 11, tileType: 4, packed: false }),
    )
    const id = await ready()
    expect(await checkClimbs(env)).toBe(1)
    expect(await check(id)).toMatchObject({ waiting: 0, verdict: 'unknown' })
    expect(await counted(id)).toBe(2020)
})
