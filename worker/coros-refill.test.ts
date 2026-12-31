import { gzipSync, strToU8 } from 'fflate'
import { beforeEach, expect, it } from 'vitest'
import { found, must } from '../src/testing'
import { refillCoros, type Judged, type Listed } from './coros-refill'
import { bucket, database } from './fixture'
import { segments } from './privacy'
import type { Run } from './refill'
import { save, type Item } from './store'

const DB = await database(),
    STREAMS = await bucket()
const env = { DB, STREAMS }
const run: Run = { id: 'c1', lease: '22222222-2222-4222-8222-222222222222', owner: 'mia', source: 'coros' }
const whole = Array.from({ length: 400 }, (_, i) => ({ lat: 41.9 + i * 0.0001, lng: -87.63, t: i * 5 }))
const item = (upstream: string, day: string): Item => ({
    upstream,
    session: 0,
    sport: 'road_run',
    durationSec: 2000,
    distanceM: 4000,
    startTimeUtc: day + 'T12:00:00Z',
    tzOffsetMinutes: 0,
    route: whole,
})
async function legacy(upstream: string, day: string) {
    const [saved] = await save(env, 'mia', 'coros', [item(upstream, day)])
    const id = must(saved?.id)
    const key = found(await DB.prepare('SELECT object_key key FROM activities WHERE id=?').bind(id).first<string>('key'))
    await STREAMS.put(key, gzipSync(strToU8(JSON.stringify({ segments: segments(whole, 300), streams: [] }))))
    await DB.prepare('UPDATE activities SET radius=300 WHERE id=?').bind(id).run()
    return id
}
const radius = async (id: string) => DB.prepare('SELECT radius FROM activities WHERE id=?').bind(id).first<number>('radius')

beforeEach(async () => {
    await DB.batch([
        DB.prepare('DELETE FROM activities'),
        DB.prepare('DELETE FROM connections'),
        DB.prepare("INSERT INTO connections(id,owner,source,lease,expires) VALUES('c1','mia','coros',?,?)").bind(
            run.lease,
            Date.now() + 240000,
        ),
    ])
})

function steps(over: { reserve?: () => Promise<boolean>; failWith?: Judged; listed?: Listed[] } = {}) {
    const downloaded: string[] = []
    return {
        downloaded,
        steps: {
            list: async () => over.listed ?? [{ id: '1', sport: 8 }],
            download: async (row: Listed) => {
                downloaded.push(row.id)
                if (over.failWith) throw Error('failed')
                return [{ ...item(row.id, '2026-05-01'), route: whole }]
            },
            reserve: over.reserve ?? (async () => true),
            late: () => false,
            judge: () => over.failWith ?? { why: 'other' },
        },
    }
}

it('puts back the whole route of a recording that COROS still lists', async () => {
    const id = await legacy('1', '2026-05-01')
    const { steps: fake, downloaded } = steps()
    expect(await refillCoros(env, run, 4, fake)).toBe(0)
    expect(downloaded).toEqual(['1'])
    expect(await radius(id)).toBe(0)
})

it('takes nothing from COROS once the day has no downloads left', async () => {
    const id = await legacy('1', '2026-05-01')
    const { steps: fake, downloaded } = steps({ reserve: async () => false })
    await refillCoros(env, run, 4, fake)
    expect(downloaded).toEqual([])
    expect(await radius(id)).toBe(300)
})

it('stops at a limit, says how long COROS wants to be left alone, and holds the account back', async () => {
    const id = await legacy('1', '2026-05-01')
    await legacy('2', '2026-04-01')
    const { steps: fake, downloaded } = steps({
        failWith: { why: 'limit', waitMs: 7200000 },
        listed: [
            { id: '1', sport: 8 },
            { id: '2', sport: 8 },
        ],
    })
    expect(await refillCoros(env, run, 4, fake)).toBe(7200000)
    expect(downloaded).toEqual(['1'])
    expect(await radius(id)).toBe(300)
    const again = steps()
    await refillCoros(env, run, 4, again.steps)
    expect(again.downloaded).toEqual([])
})

it('leaves a recording that COROS no longer lists as it is, and goes on with the others', async () => {
    const gone = await legacy('1', '2026-05-01')
    const kept = await legacy('2', '2026-04-20')
    const { steps: fake } = steps({ listed: [{ id: '2', sport: 8 }] })
    await refillCoros(env, run, 4, fake)
    expect(await radius(gone)).toBe(300)
    expect(await radius(kept)).toBe(0)
})
