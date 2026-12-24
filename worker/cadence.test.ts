import { Encoder } from '@garmin/fitsdk'
import { zipSync } from 'fflate'
import { expect, it } from 'vitest'
import { decodeFit } from './files'
import { syncGarmin } from './garmin'
import { firsts, must } from '../src/testing'

// FIT counts a running cadence in strides, one for every two steps, and keeps its fraction apart.
function fit(sport: string, subSport: string, cadence: number, fraction?: number) {
    const encoder = new Encoder(),
        startTime = 1000000000
    // The SDK types omit common fields such as timestamp.
    const write = (message: object) => encoder.writeMesg(message as Parameters<Encoder['writeMesg']>[0])
    const part = (name: string) => (fraction === undefined ? {} : { [name]: fraction })
    write({ mesgNum: 20, timestamp: startTime, cadence, ...part('fractionalCadence') })
    write({ mesgNum: 20, timestamp: startTime + 1, heartRate: 150 })
    write({
        mesgNum: 19,
        timestamp: startTime + 90,
        startTime,
        sport,
        subSport,
        totalTimerTime: 90,
        totalDistance: 270,
        avgCadence: cadence,
        ...part('avgFractionalCadence'),
    })
    write({
        mesgNum: 18,
        timestamp: startTime + 90,
        startTime,
        sport,
        subSport,
        totalTimerTime: 90,
        totalDistance: 270,
        avgCadence: cadence,
        ...part('avgFractionalCadence'),
    })
    return encoder.close()
}
const cadences = (bytes: Uint8Array) => {
    const [item] = firsts(decodeFit(bytes, 'w', 'UTC'), 1)
    return [item.avgCadence, must(item.laps![0]).avgCadence, must(item.streams![0]).cadence]
}

it.each(['street', 'trail', 'track', 'treadmill', 'obstacle'])('counts the cadence of a %s run in steps a minute', subSport => {
    expect(cadences(fit('running', subSport, 86, 0.5))).toEqual([173, 173, 173])
})

it('counts a run cadence that has no fraction, and leaves a missing one missing', () => {
    expect(cadences(fit('running', 'street', 86))).toEqual([172, 172, 172])
    expect(must(must(decodeFit(fit('running', 'street', 86, 0.5), 'w', 'UTC')[0]).streams![1]).cadence).toBeUndefined()
})

it('leaves a pedal cadence as recorded', () => {
    expect(cadences(fit('cycling', 'road', 90))).toEqual([90, 90, 90])
})

it('keeps the cadence unit of the Garmin summary when the recording replaces it', async () => {
    const published: { avgCadence?: number }[] = []
    await syncGarmin(
        {
            GARMIN_PERSONAL_API_KEY: 'synthetic',
            SPLIT_TOKEN: 'synthetic',
            SPLIT: {
                fetch: async (req: Request) => {
                    const path = new URL(req.url).pathname.split('/').at(-1)!
                    const body = await req.json<{ items?: { avgCadence?: number }[] }>()
                    if (path === 'activities') published.push(...body.items!)
                    return Response.json(
                        path === 'start'
                            ? { lease: crypto.randomUUID(), health: false, checked: null, cursor: null }
                            : { results: [{ status: 'created' }] },
                    )
                },
            },
        },
        async url => {
            if (url.endsWith('/token')) return new Response('temporary')
            if (url.includes('/download')) return new Response(zipSync({ 'w.fit': fit('running', 'street', 86, 0.5) }))
            return Response.json([
                {
                    activityId: '1',
                    activityType: { typeKey: 'running' },
                    startTimeGMT: '2026-12-19 11:00:00',
                    startTimeLocal: '2026-12-19 06:00:00',
                    duration: 90,
                    distance: 270,
                    averageRunningCadenceInStepsPerMinute: 173,
                },
            ])
        },
    )
    // The summary first, then the same workout with what its recording adds.
    expect(published.map(x => x.avgCadence)).toEqual([173, 173])
})
