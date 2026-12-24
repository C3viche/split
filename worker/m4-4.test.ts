import { Encoder } from '@garmin/fitsdk'
import { it, expect } from 'vitest'
import { database, bucket, metadata, allow } from './fixture'
import { createApp } from './app'
import { parseFile } from './files'
import { must } from '../src/testing'

const xml =
    '<gpx><trk><type>running</type><trkseg><trkpt lat="10" lon="1"><time>2026-04-01T01:00:00Z</time></trkpt><trkpt lat="10" lon="1.001"><time>2026-04-01T01:01:00Z</time></trkpt></trkseg></trk></gpx>'
const DB = await database(),
    STREAMS = await bucket()
const app = createApp(metadata, async () => 'mia@example.org')
function upload(body: FormData, extra = {}) {
    return app.request(
        'https://example.org/api/activities/upload',
        {
            method: 'POST',
            body,
            headers: {
                origin: 'https://example.org',
                'x-split-viewer': 'mia',
                ...extra,
            },
        },
        { DB, STREAMS, AUTH_LIMIT: allow },
    )
}
it('accepts timed GPX once and checks actual size, type and origin', async () => {
    const body = new FormData()
    body.append('file', new Blob([xml]), 'run.gpx')
    body.append('zone', 'America/New_York')
    expect((await upload(body, { origin: 'https://other.org' })).status).toBe(403)
    expect((await upload(body, { 'content-length': '20000000' })).status).toBe(413)
    expect(await (await upload(body)).json()).toMatchObject({ results: [{ status: 'created' }] })
    expect(await (await upload(body)).json()).toMatchObject({ results: [{ status: 'duplicate' }] })
    const row = await DB.prepare('SELECT day,summary FROM activities').first<{ day: string; summary: string }>()
    expect(row?.day).toBe('2026-03-31')
    expect(JSON.parse(row!.summary)).toMatchObject({ durationSec: 60, tzOffsetMinutes: -240 })
})
it('rejects unsafe XML, bad FIT integrity and maps synthetic FIT', async () => {
    const encoder = new Encoder()
    const session = { mesgNum: 18, startTime: 1000000000, totalTimerTime: 60, totalDistance: 200, sport: 'running' }
    encoder.writeMesg(session)
    const fit = encoder.close()
    expect((await parseFile(fit, 'run.fit', 'UTC'))[0]).toMatchObject({ durationSec: 60, distanceM: 200, sport: 'road_run' })
    fit[fit.length - 1] = must(fit[fit.length - 1]) ^ 1
    await expect(parseFile(fit, 'bad.fit', 'UTC')).rejects.toThrow()
    await expect(parseFile(new TextEncoder().encode('<!DOCTYPE gpx>' + xml), 'bad.gpx', 'UTC')).rejects.toThrow()
})
it('uses the local time a FIT recording states, and the chosen zone only without one', async () => {
    const fit = (local?: number) => {
        const encoder = new Encoder()
        const write = (message: object) => encoder.writeMesg(message as Parameters<Encoder['writeMesg']>[0])
        write({ mesgNum: 18, startTime: 1000000000, totalTimerTime: 60, totalDistance: 200, sport: 'running' })
        write({ mesgNum: 34, timestamp: 1000000060, numSessions: 1, ...(local == null ? {} : { localTimestamp: 1000000060 + local * 60 }) })
        return encoder.close()
    }
    const zone = async (bytes: Uint8Array) => must((await parseFile(bytes, 'run.fit', 'Asia/Tokyo'))[0]).tzOffsetMinutes
    expect(await zone(fit(-300))).toBe(-300)
    expect(await zone(fit())).toBe(540)
    // Not a real offset, so it is not trusted.
    expect(await zone(fit(-301))).toBe(540)
})
