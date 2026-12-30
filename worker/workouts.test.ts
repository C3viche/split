import { beforeEach, expect, it } from 'vitest'
import { LinesSchema, WorkoutListSchema } from '../src/workouts/rows'
import { unpackLine } from '../src/workouts/line'
import { firsts, must } from '../src/testing'
import { createApp } from './app'
import { allow, bucket, database, metadata } from './fixture'
import { save } from './store'

const origin = 'https://example.org'
const DB = await database(),
    STREAMS = await bucket()
const env = { ...metadata, DB, STREAMS, AUTH_LIMIT: allow, INGEST_LIMIT: allow }
// Seeded: mia and eli share "club"; dev is in no group.
const get = (path: string, who = 'mia', headers: Record<string, string> = {}) =>
    createApp(metadata, async () => who + '@example.org').request(
        origin + '/api/' + path,
        { headers: { 'x-split-viewer': who, ...headers } },
        env,
    )
async function list(who = 'mia') {
    const res = await get('workouts', who)
    expect(res.status).toBe(200)
    const body: unknown = await res.json()
    const parsed = WorkoutListSchema.parse(body)
    // Nothing beyond what the page is told about.
    expect(body).toEqual(parsed)
    return parsed
}
async function linesOf(year: number, who = 'mia') {
    const res = await get('workouts/lines?year=' + year, who)
    expect(res.status).toBe(200)
    return LinesSchema.parse(await res.json()).lines
}
const north = (lat = 41.9, lng = -87.63) => Array.from({ length: 200 }, (_, i) => ({ lat: lat + i * 0.0001, lng }))
async function add(upstream: string, extra: object = {}, owner = 'mia') {
    const [{ id }] = firsts(
        await save({ DB, STREAMS }, owner, 'garmin', [
            {
                upstream,
                sport: 'road_run',
                durationSec: 900,
                distanceM: 2000,
                startTimeUtc: '2026-05-01T12:00:00Z',
                tzOffsetMinutes: 0,
                route: north(),
                ...extra,
            },
        ]),
        1,
    )
    return id!
}
const name = (id: string, place = 'Chicago', lat = 41.88, lng = -87.63) =>
    DB.prepare("UPDATE route_lines SET map='map',place=?,lat=?,lng=? WHERE activity=?").bind(place, lat, lng, id).run()
const hide = (radius: number, who = 'mia') =>
    DB.prepare('UPDATE athlete_settings SET privacy_zone_radius_m=? WHERE athlete_id=?').bind(radius, who).run()

beforeEach(async () => {
    await DB.batch([
        DB.prepare('DELETE FROM activities'),
        DB.prepare("UPDATE athlete_settings SET visibility='group',share_routes=1,privacy_zone_radius_m=200"),
    ])
})

it('lists every workout as a short row, newest first, with its town', async () => {
    const run = await add('run', { avgPaceSecPerKm: 450, elevationGainM: 12, avgHr: 150, maxHr: 180, trainingLoad: 80 })
    const again = await add('again', { startTimeUtc: '2026-05-03T06:30:00Z' })
    const away = await add('away', { startTimeUtc: '2026-05-04T06:30:00Z', route: north(40, -105.28) })
    const inside = await add('inside', {
        startTimeUtc: '2019-05-02T12:00:00Z',
        treadmill: true,
        route: undefined,
        streams: [{ elapsedSec: 0, hr: 150 }],
    })
    const gym = await add('gym', { startTimeUtc: '2018-05-02T12:00:00Z', sport: 'strength', distanceM: undefined, route: undefined })
    await name(run)
    await name(again)
    await name(away, 'Boulder', 40.01, -105.27)
    const { today, ...rest } = await list()
    expect(today).toMatch(/^\d{4}-/)
    expect(rest).toEqual({
        rows: [
            { id: away, day: '2026-05-04', minute: 390, sport: 'road_run', durationSec: 900, distanceM: 2000, route: true, place: 0 },
            { id: again, day: '2026-05-03', minute: 390, sport: 'road_run', durationSec: 900, distanceM: 2000, route: true, place: 1 },
            {
                ...{ id: run, day: '2026-05-01', minute: 720, sport: 'road_run', durationSec: 900, distanceM: 2000 },
                ...{ avgPaceSecPerKm: 450, elevationGainM: 12, avgHr: 150, route: true, place: 1 },
            },
            { id: inside, day: '2019-05-02', minute: 720, sport: 'road_run', treadmill: true, durationSec: 900, distanceM: 2000 },
            { id: gym, day: '2018-05-02', minute: 720, sport: 'strength', durationSec: 900 },
        ],
        places: [
            { name: 'Boulder', lat: 40.01, lng: -105.27 },
            { name: 'Chicago', lat: 41.88, lng: -87.63 },
        ],
        waiting: 0,
    })
})

it('says which day it is where the viewer is', async () => {
    const day = async (zone: string) => (await (await get('workouts', 'mia', { 'x-split-zone': zone })).json<{ today: string }>()).today
    expect((await day('Pacific/Kiritimati')) > (await day('Pacific/Pago_Pago'))).toBe(true)
})

it('is empty for someone without workouts', async () => {
    expect(await list()).toMatchObject({ rows: [], places: [], waiting: 0 })
    expect(await linesOf(2026)).toEqual({})
})

it('takes one town that moved a little between two maps as one place, and not another of its name', async () => {
    const [one, two, three] = [
        await add('1'),
        await add('2', { startTimeUtc: '2026-05-02T12:00:00Z' }),
        await add('3', { startTimeUtc: '2026-05-03T12:00:00Z' }),
    ]
    await name(three, 'Portland', 45.52, -122.67)
    await name(two, 'Portland', 45.5202, -122.6742)
    await name(one, 'Portland', 43.66, -70.26)
    const { rows, places } = await list()
    expect(places).toEqual([
        { name: 'Portland', lat: 45.52, lng: -122.67 },
        { name: 'Portland', lat: 43.66, lng: -70.26 },
    ])
    expect(rows.map(row => row.place)).toEqual([0, 0, 1])
})

it('sends the lines of one year, by the day where the workout was', async () => {
    const before = await add('before', { startTimeUtc: '2026-01-01T02:00:00Z', tzOffsetMinutes: -360 })
    const first = await add('first', { startTimeUtc: '2025-12-31T14:00:00Z', tzOffsetMinutes: 660 })
    const last = await add('last', { startTimeUtc: '2027-01-01T02:00:00Z', tzOffsetMinutes: -360 })
    await add('without', { route: undefined, streams: [{ elapsedSec: 0, hr: 150 }] })
    expect(Object.keys(await linesOf(2025))).toEqual([before])
    const lines = await linesOf(2026)
    expect(Object.keys(lines).sort()).toEqual([first, last].sort())
    const [line] = firsts(unpackLine(must(lines[first])), 1)
    // Without the hidden start.
    expect(must(line[0]).lat).toBeGreaterThan(41.9015)
    expect(await linesOf(1999)).toEqual({})
})

it.each(['', '?year=', '?year=26', '?year=20266', '?year=2026-01', '?year=%202026', '?year=2O26', "?year=2026'", '?year=-026'])(
    'refuses lines%s',
    async query => {
        const res = await get('workouts/lines' + query)
        expect(res.status).toBe(400)
        expect(await res.json()).toEqual({ error: 'Invalid request' })
    },
)

it('never gives one member anything of another, whatever they share and however they ask', async () => {
    const id = await add('run')
    await name(id)
    const line = must((await linesOf(2026))[id])
    const shared = await add('own', { route: north(45) }, 'eli')
    // eli may open the workout itself, with its route.
    expect((await get(`activities/${id}/streams?group=club`, 'eli')).status).toBe(200)
    for (const who of ['eli', 'zoe', 'dev'])
        for (const query of ['', 'athlete=mia', 'group=club', 'owner=mia', 'viewer=mia', 'id=' + id])
            for (const path of ['workouts?', 'workouts/lines?year=2026&']) {
                const res = await get(path + query, who)
                expect(res.status).toBe(200)
                const text = await res.text()
                for (const theirs of [id, line, 'Chicago']) expect(text, who + ' ' + path + query).not.toContain(theirs)
            }
    expect((await list('eli')).rows.map(row => row.id)).toEqual([shared])
    expect(Object.keys(await linesOf(2026, 'eli'))).toEqual([shared])
    expect((await list('mia')).rows.map(row => row.id)).toEqual([id])
})

it('answers nobody who is signed out or not a member, as other reads do', async () => {
    const out = createApp(metadata, async () => {
        throw Error()
    })
    for (const path of ['workouts', 'workouts/lines?year=2026', 'lab']) {
        expect((await out.request(origin + '/api/' + path, {}, env)).status).toBe(403)
        expect((await get(path, 'stranger')).status).toBe(403)
        // A page left open after someone else signed in.
        expect((await get(path, 'mia', { 'x-split-viewer': 'eli' })).status).toBe(403)
    }
})

it('keeps the answers out of every cache', async () => {
    await add('run')
    for (const path of ['workouts', 'workouts/lines?year=2026', 'workouts/lines'])
        expect((await get(path)).headers.get('cache-control')).toBe('no-store')
})

it('withholds the line and town, and not the workout, when more is hidden now than was cut from it', async () => {
    const id = await add('run')
    await name(id)
    const row = { id, day: '2026-05-01', minute: 720, sport: 'road_run', durationSec: 900, distanceM: 2000 }
    const shown = async () => {
        const { rows, places } = await list()
        return { rows, places, lines: Object.keys(await linesOf(2026)) }
    }
    const chicago = { name: 'Chicago', lat: 41.88, lng: -87.63 }
    const all = { rows: [{ ...row, route: true, place: 0 }], places: [chicago], lines: [id] },
        nothing = { rows: [row], places: [], lines: [] }
    expect(await shown()).toEqual(all)
    await hide(201)
    expect(await shown()).toEqual(nothing)
    await hide(100)
    expect(await shown()).toEqual(all)
    // Another member's setting is not mine.
    await hide(1000, 'eli')
    expect(await shown()).toEqual(all)
    // Nothing is known of how much was cut.
    await DB.prepare('UPDATE activities SET radius=NULL').run()
    await hide(100)
    expect(await shown()).toEqual(nothing)
})

it('ignores the line of an earlier recording, and counts what has yet to be looked through', async () => {
    const id = await add('run')
    const other = await add('other', { startTimeUtc: '2026-05-02T12:00:00Z' })
    await add('gym', { startTimeUtc: '2026-05-03T12:00:00Z', sport: 'strength', distanceM: undefined, route: undefined })
    await name(id)
    await name(other)
    await DB.prepare("UPDATE route_lines SET object_key='earlier' WHERE activity=?").bind(id).run()
    const { rows, waiting } = await list()
    expect(rows.map(row => row.place)).toEqual([undefined, 0, undefined])
    expect(waiting).toBe(1)
    expect(Object.keys(await linesOf(2026))).toEqual([other])
    await DB.prepare('DELETE FROM route_lines').run()
    expect(await list()).toMatchObject({ waiting: 2, places: [] })
})

it('leaves out what waits for review', async () => {
    await add('run')
    await DB.batch([DB.prepare('UPDATE activities SET pending=1'), DB.prepare("UPDATE route_lines SET object_key='earlier'")])
    expect(await list()).toMatchObject({ rows: [], waiting: 0 })
    expect(await linesOf(2026)).toEqual({})
})

it('gives the day and minute by the clock where the workout was', async () => {
    await add('ahead', { startTimeUtc: '2024-02-28T18:45:30Z', tzOffsetMinutes: 330 })
    await add('behind', { startTimeUtc: '2024-03-01T04:10:00.500Z', tzOffsetMinutes: -300 })
    await add('midnight', { startTimeUtc: '2024-03-01T05:00:00Z', tzOffsetMinutes: -300 })
    await add('early', { startTimeUtc: '1969-12-31T23:59:30Z' })
    expect((await list()).rows.map(({ day, minute }) => [day, minute])).toEqual([
        ['2024-03-01', 0],
        ['2024-02-29', 23 * 60 + 10],
        ['2024-02-29', 15],
        ['1969-12-31', 1439],
    ])
    expect(Object.keys(await linesOf(2024))).toHaveLength(3)
})

it('answers 5,000 workouts at once', async () => {
    await DB.prepare(
        `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM n WHERE i<4999)
        INSERT INTO activities SELECT 'many'||i,'mia',date(1500000000+i*50000,'unixepoch'),(1500000000+i*50000)*1000,'road_run',3000,
        json_object('id','many'||i,'athleteId','mia','source','garmin','sport','road_run','startTimeUtc','2026-05-01T12:00:00Z',
        'tzOffsetMinutes',0,'durationSec',3000,'distanceM',10000,'avgPaceSecPerKm',300,'elevationGainM',50,'avgHr',150),
        'object'||i,200,1,0 FROM n`,
    ).run()
    await DB.prepare(
        `INSERT INTO route_lines SELECT id,object_key,1,'_p~iF~ps|UgE?','map','Town '||(start%7),start%7,0 FROM activities WHERE owner='mia'`,
    ).run()
    const { rows, places, waiting } = await list()
    expect(rows).toHaveLength(5000)
    expect(places).toHaveLength(7)
    expect(waiting).toBe(0)
})
