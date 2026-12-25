import { afterEach, expect, it, vi } from 'vitest'
import { importGarmin } from './garmin'

const lease = '00000000-0000-4000-8000-000000000001'
afterEach(() => vi.useRealTimers())

const page = (first: number, length: number) =>
    Array.from({ length }, (_, i) => ({
        activityId: String(first + i),
        activityType: { typeKey: 'running' },
        startTimeGMT: `2026-12-01 ${String(i).padStart(2, '0')}:00:00`,
        startTimeLocal: `2026-12-01 ${String(i).padStart(2, '0')}:00:00`,
        duration: 200,
        distance: 1000,
    }))

/** A run whose clock moves one second with each download, against a Split that only takes notes. */
async function run({
    seconds,
    recent,
    older = [],
    cursor = null,
}: {
    seconds: number
    recent: object[]
    older?: object[]
    cursor?: string | null
}) {
    vi.useFakeTimers({ now: Date.parse('2026-12-24T12:00:00Z'), toFake: ['Date'] })
    const downloads: string[] = [],
        asked: string[] = []
    let finished: Record<string, unknown> = {}
    await importGarmin({
        key: async () => 'synthetic',
        stopAt: Date.now() + seconds * 1000,
        split: async request => {
            const step = new URL(request.url).pathname.split('/').pop()!
            const body = await request.json<{ items?: unknown[] }>()
            if (step === 'start')
                return Response.json({
                    lease,
                    health: true,
                    checked: null,
                    cursor,
                    history: { target: '2023-12-25', cursor: null, done: false },
                    records: true,
                    pointTimes: true,
                    sports: true,
                    reasons: true,
                    failures: 0,
                })
            if (step === 'finish') finished = body
            return Response.json({ results: (body.items ?? []).map(() => ({ status: 'created' })) })
        },
        provider: async address => {
            const { pathname, searchParams } = new URL(address)
            asked.push(pathname)
            if (pathname.endsWith('/token')) return new Response('temporary')
            if (pathname.startsWith('/download-service/')) {
                downloads.push(pathname.split('/').pop()!)
                vi.setSystemTime(Date.now() + 1000)
                return new Response(null, { status: 404 })
            }
            if (pathname.startsWith('/activitylist-service/'))
                return Response.json(searchParams.get('startDate') === '2023-12-25' ? older : recent)
            return new Response(null, { status: 404 })
        },
    })
    return { downloads, asked, finished }
}

it('stops taking recordings when its time is up, and leaves the page for the next run', async () => {
    const { downloads, asked, finished } = await run({ seconds: 3, recent: page(100, 10) })
    expect(downloads).toHaveLength(3)
    expect(asked.some(path => path.includes('dailysummaries'))).toBe(false)
    expect(finished.state).toBe('partial')
    expect(JSON.parse(String(finished.cursor))).toEqual({ startDate: '2026-11-25', endDate: '2026-12-24', offset: 0, incomplete: false })
    expect(finished.history).toBeUndefined()
})

it('goes back to the page it was on, or to the recheck a member asked for', async () => {
    const at = JSON.stringify({ startDate: '2026-11-25', endDate: '2026-12-24', offset: 20, incomplete: false })
    expect((await run({ seconds: 3, recent: page(100, 20), cursor: at })).finished.cursor).toBe(at)
    expect((await run({ seconds: 3, recent: page(100, 5), cursor: 'history' })).finished.cursor).toBe('history')
})

it('never moves history past recordings it had no time for', async () => {
    const { downloads, finished } = await run({ seconds: 4, recent: page(100, 1), older: page(200, 20) })
    expect(downloads).toHaveLength(4)
    const history = finished.history as { cursor: string; done: boolean }
    expect(JSON.parse(history.cursor)).toMatchObject({ offset: 0, end: '2026-11-25' })
    expect(history.done).toBe(false)
    // The check for new workouts was complete, so it is not repeated.
    expect(finished.cursor).toBe('')
})

it('without a key asks Garmin nothing and waits for a new one', async () => {
    const provider = vi.fn(),
        steps: unknown[] = []
    await importGarmin({
        key: async () => null,
        provider,
        split: async request => {
            steps.push(await request.json())
            return Response.json({ lease, health: true, checked: null, cursor: null })
        },
    })
    expect(provider).not.toHaveBeenCalled()
    expect(steps.at(-1)).toMatchObject({ state: 'reconnect' })
})
