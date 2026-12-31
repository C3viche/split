import { Encoder, Profile } from '@garmin/fitsdk'
import { gzipSync, strToU8, unzipSync, zipSync } from 'fflate'
import { beforeEach, describe, expect, it } from 'vitest'
import { found, must } from '../src/testing'
import { decodeFit } from './files'
import { importGarmin, listed } from './garmin'
import { ingest } from './ingest'
import { segments } from './privacy'
import { bucket, database, metadata } from './fixture'
import { save } from './store'

const DB = await database(),
    STREAMS = await bucket()
const env = { ...metadata, DB, STREAMS }
const degrees = 2 ** 31 / 180
const day = 86400000
const ago = (days: number) => new Date(Date.now() - days * day).toISOString().slice(0, 10)

/** A run of 60 minutes that begins and ends at the same place, as a Garmin download. */
function fit(startMs: number) {
    const encoder = new Encoder(),
        start = new Date(startMs)
    const write = (message: object) => encoder.writeMesg(message as Parameters<Encoder['writeMesg']>[0])
    for (let i = 0; i < 360; i++)
        write({
            mesgNum: Profile.MesgNum.RECORD,
            timestamp: new Date(startMs + i * 10000),
            positionLat: Math.round((41.9 + Math.sin(i / 57) * 0.01) * degrees),
            positionLong: Math.round((-87.63 + (1 - Math.cos(i / 57)) * 0.01) * degrees),
            heartRate: 140,
        })
    write({
        mesgNum: Profile.MesgNum.SESSION,
        timestamp: start,
        startTime: start,
        totalElapsedTime: 3600,
        totalTimerTime: 3600,
        totalDistance: 9000,
        sport: 'running',
        subSport: 'street',
    })
    return zipSync({ 'w.fit': encoder.close() })
}
const startOf = (upstream: string) => Date.parse(ago((Number(upstream) % 100) + 40) + 'T10:00:00Z')

/** An earlier version stored this recording without its ends. */
async function stored(upstream: string) {
    const items = decodeFit(must(Object.values(unzipSync(fit(startOf(upstream))))[0]), upstream, 0)
    const [saved] = await save({ DB, STREAMS }, 'mia', 'garmin', items)
    const id = must(saved?.id)
    const key = found(await DB.prepare('SELECT object_key key FROM activities WHERE id=?').bind(id).first<string>('key'))
    const cut = segments(must(items[0]?.route), 300)
    await STREAMS.put(key, gzipSync(strToU8(JSON.stringify({ segments: cut, streams: items[0]?.streams ?? [] }))))
    await DB.prepare('UPDATE activities SET radius=300 WHERE id=?').bind(id).run()
    return id
}
interface Garmin {
    listed?: object[]
    limited?: string
    /** The older part of the list fails. */
    historyDown?: boolean
}
/** A made-up Garmin, which answers every download with a whole recording, and says when it was asked. */
function garmin({ listed = [], limited, historyDown }: Garmin = {}) {
    const downloads: string[] = []
    const provider = async (address: string) => {
        const url = new URL(address),
            path = url.pathname
        if (path.endsWith('/token')) return new Response('temporary')
        if (path.includes('/download-service/')) {
            const upstream = path.split('/').at(-1)!
            downloads.push(upstream)
            if (limited && downloads.length >= 2) return new Response('', { status: 429, headers: { 'retry-after': limited } })
            return new Response(fit(startOf(upstream)))
        }
        if (path.includes('/activitylist') && historyDown && url.searchParams.get('endDate')! <= ago(29))
            return new Response('', { status: 500 })
        if (path.includes('/activitylist')) return Response.json(url.searchParams.get('endDate')! > ago(29) ? listed : [])
        if (path.includes('dailysummaries')) return Response.json({ data: [] })
        return Response.json([])
    }
    return { provider, downloads }
}
const runOnce = (provider: (url: string) => Promise<Response>, room?: () => number) =>
    importGarmin({ split: request => ingest(env, request, 'g1'), key: async () => 'synthetic-key', provider, room })
const whole = async (id: string) => (await DB.prepare('SELECT radius FROM activities WHERE id=?').bind(id).first<number>('radius')) === 0
const connection = () => DB.prepare("SELECT state,retry FROM connections WHERE id='g1'").first<{ state: string; retry: number }>()

beforeEach(async () => {
    await DB.batch([
        DB.prepare('DELETE FROM activities'),
        DB.prepare('DELETE FROM connections'),
        DB.prepare('DELETE FROM history'),
        DB.prepare("INSERT INTO connections(id,owner,source,credential,health) VALUES('g1','mia','garmin','x',0)"),
        DB.prepare("INSERT INTO history(connection,target,done) VALUES('g1','2000-01-01',1)"),
    ])
})

it('gives the whole route back to a recording whose ends were cut, after the check for new workouts', async () => {
    const id = await stored('101')
    const { provider, downloads } = garmin()
    await runOnce(provider)
    expect(downloads).toEqual(['101'])
    expect(await whole(id)).toBe(true)
    expect((await connection())?.state).toBe('empty')
})

it('downloads a new workout before any old one', async () => {
    const id = await stored('101')
    const fresh = {
        activityId: '555',
        activityType: { typeKey: 'running' },
        startTimeGMT: ago(1) + ' 10:00:00',
        startTimeLocal: ago(1) + ' 10:00:00',
        duration: 3600,
        distance: 9000,
    }
    const { provider, downloads } = garmin({ listed: [fresh] })
    await runOnce(provider)
    expect(downloads).toEqual(['555', '101'])
    expect(await whole(id)).toBe(true)
})

it('asks for nothing while there may be more new workouts than one page', async () => {
    const id = await stored('101')
    const row = (n: number) => ({
        activityId: String(900 + n),
        activityType: { typeKey: 'running' },
        startTimeGMT: ago(1) + ' 10:' + String(n).padStart(2, '0') + ':00',
        startTimeLocal: ago(1) + ' 10:' + String(n).padStart(2, '0') + ':00',
        duration: 3600,
        distance: 9000,
    })
    const full = garmin({ listed: Array.from({ length: 20 }, (_, n) => row(n)) })
    await runOnce(full.provider)
    expect(full.downloads).not.toContain('101')
    expect(await whole(id)).toBe(false)
})

it('stops at once when Garmin says to slow down, holds the account back, and leaves the rest as it is', async () => {
    const ids = [await stored('101'), await stored('102'), await stored('103')]
    const { provider, downloads } = garmin({ limited: '1800' })
    const before = Date.now()
    await runOnce(provider)
    expect(downloads).toHaveLength(2)
    expect((await Promise.all(ids.map(whole))).filter(Boolean)).toHaveLength(1)
    const { retry } = found(await connection())
    expect(retry - before).toBeGreaterThanOrEqual(1800000 - 1000)
    const again = garmin()
    await DB.prepare('UPDATE connections SET retry=0').run()
    await runOnce(again.provider)
    // The account is held back for hours, whatever the retry time says.
    expect(again.downloads).toEqual([])
})

it('asks for no more than the run has room for', async () => {
    await stored('101')
    await stored('102')
    let room = 1
    const { provider, downloads } = garmin()
    await runOnce(provider, () => room--)
    expect(downloads).toHaveLength(1)
})

it('does not start for a connection that is gone', async () => {
    const id = await stored('101')
    await DB.prepare('DELETE FROM connections').run()
    const { provider, downloads } = garmin()
    await runOnce(provider)
    expect(downloads).toEqual([])
    expect(await whole(id)).toBe(false)
})

describe('waiting for history', () => {
    const health = (end: string | null) =>
        DB.batch([
            DB.prepare('UPDATE connections SET health=1'),
            DB.prepare('UPDATE history SET done=0,cursor=?').bind(JSON.stringify({ end, offset: 0, healthEnd: ago(1) })),
        ])
    it('waits for the workouts of history to be listed, and not for the weeks of health after them', async () => {
        const id = await stored('101')
        await health(null)
        const { provider, downloads } = garmin()
        await runOnce(provider)
        expect(downloads).toEqual(['101'])
        expect(await whole(id)).toBe(true)
        // Health is still being read back, so history as a whole is not done.
        expect(await DB.prepare('SELECT done FROM history').first<number>('done')).toBe(0)
    })
    it('does not start while workouts of history are still to be listed', async () => {
        const id = await stored('101')
        await health(ago(400))
        const { provider, downloads } = garmin({ historyDown: true })
        await runOnce(provider)
        expect(downloads).not.toContain('101')
        expect(await whole(id)).toBe(false)
    })
    it('knows when the workouts are listed', () => {
        const cursor = (end: string | null) => JSON.stringify({ end, offset: 0, healthEnd: '2026-01-01' })
        expect(listed({ cursor: cursor(null), done: false })).toBe(true)
        expect(listed({ cursor: null, done: true })).toBe(true)
        expect(listed({ cursor: cursor('2020-01-01'), done: false })).toBe(false)
        expect([listed(undefined), listed({ cursor: null, done: false }), listed({ cursor: 'damaged', done: false })]).toEqual([
            false,
            false,
            false,
        ])
    })
})
