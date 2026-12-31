import { Encoder } from '@garmin/fitsdk'
import { describe, expect, it } from 'vitest'
import { must } from '../src/testing'
import { refillGarmin } from './garmin-refill'

const start = 1_000_000_000
const write = (encoder: Encoder, message: object) => encoder.writeMesg(message as Parameters<Encoder['writeMesg']>[0])
/** A recording of a minute with a route of 20 positions. */
function fit() {
    const encoder = new Encoder()
    for (let i = 0; i < 20; i++)
        write(encoder, {
            mesgNum: 20,
            timestamp: start + i * 3,
            positionLat: 500_000_000 + i * 10_000,
            positionLong: -1_000_000_000,
            heartRate: 140,
        })
    write(encoder, { mesgNum: 18, timestamp: start + 60, startTime: start, sport: 'running', totalTimerTime: 60, totalDistance: 200 })
    return encoder.close()
}
const file = () => new Response(fit())
const status = (code: number, headers: Record<string, string> = {}) => new Response('', { status: code, headers })

/** Records every call to Split and every download, and answers each download from the given outcomes. */
function steps(
    upstreams: string[],
    outcomes: Record<string, () => Response | Error>,
    over: { room?: () => number; late?: () => boolean } = {},
) {
    const sent: object[] = [],
        asked: string[] = []
    const run = refillGarmin({
        send: async body => {
            sent.push(body)
            return Object.keys(body).length ? { ok: true } : { upstreams }
        },
        download: async upstream => {
            asked.push(upstream)
            const outcome = must(outcomes[upstream])()
            if (outcome instanceof Error) throw outcome
            return outcome
        },
        unpack: bytes => bytes,
        refused: code => (code === 429 ? 'limit' : code === 401 || code === 403 ? 'refused' : code === 404 ? 'missing' : 'server'),
        failed: () => 'network',
        waitOf: response => Number(response.headers.get('retry-after')) * 1000,
        late: over.late ?? (() => false),
        room: over.room ?? (() => 100),
    })
    return { run, sent, asked }
}

describe('asking Garmin for recordings again', () => {
    it('sends the route of each recording, and the next one to ask for, in the same call', async () => {
        const { run, sent, asked } = steps(['1', '2'], { '1': file, '2': file })
        expect(await run).toBe(0)
        expect(asked).toEqual(['1', '2'])
        expect(sent).toHaveLength(3)
        const [, first, second] = sent as { done: { upstream: string; routes: { session: number; route: unknown[] }[] }; next?: string }[]
        expect(first).toMatchObject({ done: { upstream: '1', routes: [{ session: 0 }] }, next: '2' })
        expect(first?.done.routes[0]?.route).toHaveLength(20)
        expect(second?.next).toBeUndefined()
        // Nothing but positions leaves for Split: no readings, no times of day.
        expect(JSON.stringify(sent)).not.toContain('heartRate')
    })
    it('stops at the first 429, asks for no other recording, and says how long Garmin wants to be left alone', async () => {
        const { run, sent, asked } = steps(['1', '2', '3'], { '1': file, '2': () => status(429, { 'retry-after': '900' }), '3': file })
        expect(await run).toBe(900000)
        expect(asked).toEqual(['1', '2'])
        expect(sent.at(-1)).toEqual({ done: { upstream: '2', why: 'limit', retryMs: 900000 }, next: undefined })
    })
    it('stops when Garmin refuses the key or fails, or the network does', async () => {
        for (const outcome of [() => status(401), () => status(403), () => status(500), () => Error('down')]) {
            const { run, asked } = steps(['1', '2'], { '1': outcome, '2': file })
            expect(await run).toBe(0)
            expect(asked).toEqual(['1'])
        }
    })
    it('goes on after a recording that Garmin no longer has or that is damaged', async () => {
        const { run, asked, sent } = steps(['1', '2', '3'], {
            '1': () => status(404),
            '2': () => new Response('not a recording'),
            '3': file,
        })
        await run
        expect(asked).toEqual(['1', '2', '3'])
        expect(sent.map(body => ('done' in body ? (body.done as { why?: string }).why : undefined))).toEqual([
            undefined,
            'missing',
            'damaged',
            undefined,
        ])
    })
    it('stops when the time is up, and asks for nothing when the run has no downloads left for it', async () => {
        let calls = 0
        const late = steps(['1', '2', '3'], { '1': file, '2': file, '3': file }, { late: () => ++calls > 2 })
        await late.run
        expect(late.asked).toEqual(['1', '2'])
        const none = steps(['1'], { '1': file }, { room: () => 0 })
        expect(await none.run).toBe(0)
        expect(none.sent).toEqual([])
    })
    it('stops when the downloads of the run are used up meanwhile', async () => {
        let left = 2
        const spent = steps(['1', '2', '3', '4'], Object.fromEntries(['1', '2', '3', '4'].map(id => [id, file])), { room: () => left-- })
        await spent.run
        expect(spent.asked).toEqual(['1', '2'])
    })
})
