import { PbfWriter } from 'pbf'
import { afterEach, expect, it } from 'vitest'
import { mercator } from '../src/analysis/routeView'
import type { Position } from '../src/analysis/route'
import { firsts, must } from '../src/testing'
import type { Bindings } from './app'
import { scheduled } from './coros'
import { bucket, database } from './fixture'
import { mapKey, reader } from './map'
import { nameLines, townNear } from './places'
import { archive } from './pmtiles.fixture'
import { save } from './store'

const DB = await database(),
    // The local bucket differs from the platform's type only in the Headers that it names.
    STREAMS = (await bucket()) as unknown as R2Bucket
const env = { DB, STREAMS }
const across = 512,
    extent = 4096
type Tags = Record<string, string | number>
interface Town extends Position {
    tags: Tags
}
/** The tile at zoom 9 that a place is in. */
const tileOf = ({ lat, lng }: Position) => {
    const { x, y } = mercator(lat, lng)
    return { x: Math.floor(x * across), y: Math.floor(y * across) }
}
/** Writes a vector tile with one point for each town, by the published format. */
function tile(towns: Town[], { x, y }: { x: number; y: number }, layerName = 'places') {
    const pbf = new PbfWriter()
    pbf.writeMessage(
        3,
        (_, layer) => {
            const values = towns.flatMap(({ tags }) => Object.values(tags)),
                keys = towns.flatMap(({ tags }) => Object.keys(tags))
            layer.writeVarintField(15, 2)
            layer.writeStringField(1, layerName)
            let at = 0
            for (const town of towns) {
                const spot = mercator(town.lat, town.lng)
                const zigzag = (value: number) => (value < 0 ? -value * 2 - 1 : value * 2)
                const tags = Object.keys(town.tags).flatMap(() => [at, at++])
                layer.writeMessage(
                    2,
                    (_, feature) => {
                        feature.writePackedVarint(2, tags)
                        feature.writeVarintField(3, 1)
                        const local = (whole: number, tileAt: number) => zigzag(Math.round((whole * across - tileAt) * extent))
                        feature.writePackedVarint(4, [9, local(spot.x, x), local(spot.y, y)])
                    },
                    undefined,
                )
            }
            for (const key of keys) layer.writeStringField(3, key)
            for (const value of values)
                layer.writeMessage(
                    4,
                    (_, item) => (typeof value === 'number' ? item.writeVarintField(5, value) : item.writeStringField(1, value)),
                    undefined,
                )
            layer.writeVarintField(5, extent)
        },
        undefined,
    )
    return pbf.finish()
}
const town = (name: string, at: Position, rank: number, tags: Tags = {}): Town => ({
    ...at,
    tags: { kind: 'locality', name, population_rank: rank, ...tags },
})
/** Every town in the tile that it is in. */
function mapOf(towns: Town[]) {
    const tiles = new Map<string, Town[]>()
    for (const each of towns) {
        const { x, y } = tileOf(each)
        tiles.set(`${x} ${y}`, [...(tiles.get(`${x} ${y}`) ?? []), each])
    }
    return archive(
        [...tiles].map(([place, list]) => {
            const [x, y] = firsts(place.split(' ').map(Number), 2)
            return { z: 9, x, y, data: tile(list, { x, y }) }
        }),
    )
}
const upload = (towns: Town[]) => STREAMS.put(mapKey, mapOf(towns))
/** The bucket, saying where in the map file each read began. A new object also gets a new reader. */
function watched(refuse: (reads: number[]) => boolean = () => false) {
    const reads: number[] = []
    const bucket = {
        head: (key: string) => STREAMS.head(key),
        get: async (key: string, options: { range: { offset: number } }) => {
            reads.push(options.range.offset)
            if (refuse(reads)) throw Error('Unavailable')
            return STREAMS.get(key, options)
        },
    } as unknown as R2Bucket
    return { reads, bucket }
}
async function near(towns: Town[], at: Position, { bucket } = watched()) {
    await upload(towns)
    return townNear(reader(bucket), at)
}
const km = 1 / 111.32
/** Moved by kilometers. */
const from = ({ lat, lng }: Position, north: number, east = 0) => ({
    lat: lat + north * km,
    lng: lng + (east * km) / Math.cos((lat * Math.PI) / 180),
})
/** In the middle of a tile, so that 15 km around it stay inside. */
const middle = { lat: 41.77, lng: -87.54 }

afterEach(async () => {
    await STREAMS.delete(mapKey)
    await DB.prepare('DELETE FROM activities').run()
})

it('takes the largest town within 15 km, and not one beyond', async () => {
    const small = town('Small', from(middle, 1), 3)
    expect(await near([small, town('Large', from(middle, 12), 12)], middle)).toMatchObject({ name: 'Large' })
    expect(await near([small, town('Large', from(middle, 16), 12)], middle)).toMatchObject({ name: 'Small' })
})

it('takes the nearer one of two as large, and one without a rank last', async () => {
    const towns = [town('Far', from(middle, 0, 9), 5), town('Near', from(middle, 0, -4), 5)]
    expect(await near(towns, middle)).toMatchObject({ name: 'Near' })
    expect(await near([...towns, { ...from(middle, 1), tags: { kind: 'locality', name: 'Unranked' } }], middle)).toMatchObject({
        name: 'Near',
    })
})

it('takes the nearest one when none is within 15 km', async () => {
    expect(await near([town('Large', from(middle, 24), 12), town('Small', from(middle, -18), 1)], middle)).toMatchObject({ name: 'Small' })
})

it('gives the town’s own position and its English name', async () => {
    const at = from(middle, 3, 2)
    const found = await near([town('東京', at, 5, { 'name:en': 'Tokyo' })], middle)
    expect(found).toEqual({ name: 'Tokyo', lat: expect.closeTo(at.lat, 3) as number, lng: expect.closeTo(at.lng, 3) as number })
    expect(await near([town('東京', at, 5)], middle)).toMatchObject({ name: '東京' })
})

it('passes over what is not a named town', async () => {
    expect(
        await near(
            [town('Quarter', middle, 12, { kind: 'neighbourhood' }), town(' ', middle, 12), town('Town', from(middle, 9), 1)],
            middle,
        ),
    ).toMatchObject({ name: 'Town' })
    expect(await near([town('Quarter', middle, 12, { kind: 'neighbourhood' })], middle)).toBeNull()
    expect(await near([town('Elsewhere', { lat: 10, lng: 10 }, 12)], middle)).toBeNull()
})

it('looks across the edge of a tile, and reads no more than four', async () => {
    // The corner where four tiles meet, and a town diagonally across from it.
    const { x, y } = tileOf(middle)
    const corner = {
        lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / across))) * 180) / Math.PI,
        lng: (x / across) * 360 - 180,
    }
    const at = from(corner, -1, 1)
    const map = watched(),
        far = watched()
    expect(tileOf(at)).toEqual({ x, y })
    expect(await near([town('Small', from(at, -2), 1), town('Large', from(corner, 5, -5), 9)], at, map)).toMatchObject({ name: 'Large' })
    // The header and directory, and then the tiles, of which only two are there.
    expect(map.reads).toHaveLength(3)
    // Far north tiles are small, so that the circle touches more of them than are read.
    const north = { lat: 80, lng: 15 }
    const list = Array.from({ length: 9 }, (_, i) => town('Town ' + i, from(north, 12 * (Math.floor(i / 3) - 1), 12 * ((i % 3) - 1)), 1))
    expect(await near(list, north, far)).toMatchObject({ name: 'Town 4' })
    expect(far.reads).toHaveLength(5)
})

it('looks across the date line', async () => {
    const east = { lat: -16.8, lng: 179.98 },
        west = { lat: -16.8, lng: -179.95 }
    expect(await near([town('Over there', west, 5)], east)).toEqual({
        name: 'Over there',
        lat: expect.closeTo(-16.8, 3) as number,
        lng: expect.closeTo(-179.95, 3) as number,
    })
    expect(await near([town('Over here', east, 5)], west)).toMatchObject({ name: 'Over here', lng: expect.closeTo(179.98, 3) as number })
    // Tiles repeat a little of their neighbors, here a town past the line.
    const { y } = tileOf(west)
    await STREAMS.put(mapKey, archive([{ z: 9, x: 511, y, data: tile([town('Repeated', { lat: -16.8, lng: 180.02 }, 5)], { x: 511, y }) }]))
    expect((await townNear(reader(watched().bucket), east))?.lng).toBeCloseTo(-179.98, 3)
})

const start = { lat: 41.9, lng: -87.63 }
async function add(day: number, at: Position = start, extra: object = {}) {
    const route = Array.from({ length: 200 }, (_, i) => ({ lat: at.lat + i * 0.0001, lng: at.lng }))
    const [{ id }] = firsts(
        await save(env, 'mia', 'garmin', [
            {
                upstream: 'day' + day,
                sport: 'road_run',
                durationSec: 900,
                distanceM: 2000,
                startTimeUtc: new Date(Date.UTC(2026, 0, day, 12)).toISOString(),
                tzOffsetMinutes: 0,
                route,
                ...extra,
            },
        ]),
        1,
    )
    return id!
}
type Named = { activity: string; map: string | null; place: string | null; lat: number | null; lng: number | null }
const named = async () => (await DB.prepare('SELECT activity,map,place,lat,lng FROM route_lines ORDER BY rowid').all<Named>()).results
const etag = async () => must((await STREAMS.head(mapKey))?.etag)

it('names the town of every line, reading each tile once, and then reads nothing', async () => {
    await upload([town('Chicago', { lat: 41.88, lng: -87.63 }, 12), town('Boulder', { lat: 40.01, lng: -105.27 }, 8)])
    const first = await add(1),
        second = await add(2, { lat: 41.91, lng: -87.64 }),
        away = await add(3, { lat: 40, lng: -105.28 })
    await add(4, start, { route: undefined, streams: [{ elapsedSec: 0, hr: 150 }] })
    const { bucket, reads } = watched()
    expect(await nameLines({ DB, STREAMS: bucket })).toBe(3)
    // One for the header and directory, and one for each of the two tiles that exist.
    expect(reads).toHaveLength(3)
    const map = await etag()
    const chicago = { map, place: 'Chicago', lat: expect.closeTo(41.88, 3) as number, lng: expect.closeTo(-87.63, 3) as number }
    expect(await named()).toEqual([
        { activity: first, ...chicago },
        { activity: second, ...chicago },
        { activity: away, map, place: 'Boulder', lat: expect.closeTo(40.01, 3) as number, lng: expect.closeTo(-105.27, 3) as number },
        { activity: expect.any(String) as string, map: null, place: null, lat: null, lng: null },
    ])
    expect(await nameLines({ DB, STREAMS: bucket })).toBe(0)
    expect(reads).toHaveLength(3)
})

it('does nothing without a map file or storage, and names them once there is one', async () => {
    await add(1)
    expect(await nameLines(env)).toBe(0)
    expect(await nameLines({ DB })).toBe(0)
    expect(await named()).toMatchObject([{ map: null, place: null }])
    await upload([town('Chicago', start, 12)])
    expect(await nameLines(env)).toBe(1)
    expect(await named()).toMatchObject([{ place: 'Chicago' }])
})

it('remembers that a map has no town there, and asks the next map', async () => {
    const abroad = await add(1, { lat: 38.7, lng: -9.18 })
    await add(2)
    const chicago = town('Chicago', start, 12)
    await upload([chicago])
    // The one that finds nothing does not keep the other from its turn.
    expect(await nameLines(env, 1)).toBe(1)
    expect(await nameLines(env, 1)).toBe(1)
    expect(await nameLines(env)).toBe(0)
    expect(await named()).toMatchObject([{ activity: abroad, map: await etag(), place: null }, { place: 'Chicago' }])
    await upload([chicago, town('Lisbon', { lat: 38.72, lng: -9.14 }, 11)])
    expect(await nameLines(env)).toBe(1)
    expect(await named()).toMatchObject([{ map: await etag(), place: 'Lisbon' }, { place: 'Chicago' }])
})

it('leaves lines that an earlier recording made, and those whose tile could not be read', async () => {
    await upload([town('Chicago', start, 12), town('Boulder', { lat: 40.01, lng: -105.27 }, 8)])
    const old = await add(1)
    await DB.prepare("UPDATE route_lines SET object_key='earlier' WHERE activity=?").bind(old).run()
    const recent = await add(2)
    await add(3, { lat: 40, lng: -105.28 })
    // The first tile asked for, after the header, is the one of the newest workout.
    const { bucket } = watched(reads => reads.length === 2)
    expect(await nameLines({ DB, STREAMS: bucket })).toBe(1)
    expect((await named()).filter(x => x.place).map(x => x.activity)).toEqual([recent])
    expect(await nameLines(env)).toBe(1)
    expect((await named()).map(x => x.place)).toEqual([null, 'Chicago', 'Boulder'])
})

it('leaves the rest for the next run after many tiles', async () => {
    // One for each day in the middle of a tile of its own.
    const spots = Array.from({ length: 26 }, (_, i) => ({ lat: middle.lat, lng: middle.lng - 360 * (i / across) }))
    await upload(spots.map((at, i) => town('Town ' + i, at, 1)))
    for (const [i, at] of spots.entries()) await add(i + 1, at)
    const first = await nameLines(env)
    expect(first).toBeGreaterThan(5)
    expect(first).toBeLessThan(26)
    let all = first
    for (let run = 0; run < 5; run++) all += await nameLines(env)
    expect(all).toBe(26)
    expect(new Set((await named()).map(x => x.place)).size).toBe(26)
})

it('counts a tile that is no map tile as empty', async () => {
    await add(1)
    const { x, y } = tileOf(start)
    await STREAMS.put(mapKey, archive([{ z: 9, x, y, data: new Uint8Array([255, 255, 255]) }]))
    expect(await nameLines(env)).toBe(1)
    expect(await named()).toMatchObject([{ map: await etag(), place: null }])
})

it('names lines from the schedule after making them, and a damaged map does not stop it', async () => {
    await add(1)
    await DB.prepare('DELETE FROM route_lines').run()
    await STREAMS.put(mapKey, new Uint8Array(200))
    await expect(scheduled(env as unknown as Bindings)).resolves.toBeUndefined()
    expect(await named()).toMatchObject([{ place: null }])
    await upload([town('Chicago', start, 12)])
    await scheduled(env as unknown as Bindings)
    expect(await named()).toMatchObject([{ place: 'Chicago' }])
})
