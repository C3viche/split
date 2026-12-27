import { expect, it, vi } from 'vitest'
import { buildProgress } from './analysis/progress'
import { loadProgress, loadRecording, loadSimilar, update } from './client'

it('starts COROS with an explicit origin-only referrer policy under the dashboard no-referrer policy', async () => {
    const fetch = vi.fn(async () => Response.json({ url: 'https://mcpus.coros.com/oauth2/authorize' }))
    vi.stubGlobal('fetch', fetch)
    try {
        await update('eli', 'coros/start', { health: true })
        expect(fetch).toHaveBeenCalledWith(
            '/api/coros/start',
            expect.objectContaining({
                method: 'POST',
                mode: 'same-origin',
                credentials: 'same-origin',
                redirect: 'error',
                referrerPolicy: 'strict-origin',
                headers: expect.objectContaining({ 'X-Split-Viewer': 'eli' }),
            }),
        )
    } finally {
        vi.unstubAllGlobals()
    }
})

const stub = (body: unknown) => {
    const fetch = vi.fn(async () => Response.json(body))
    vi.stubGlobal('fetch', fetch)
    return fetch
}
const asEli = expect.objectContaining({
    headers: { 'X-Split-Viewer': 'eli', 'X-Split-Zone': Intl.DateTimeFormat().resolvedOptions().timeZone },
})

it('asks for progress with only the choices made', async () => {
    const progress = buildProgress({
        athleteId: 'eli',
        today: '2030-03-04',
        discipline: 'run',
        rows: [],
        health: [],
        goal: null,
        blocks: [],
    })
    const fetch = stub(progress)
    try {
        expect(await loadProgress('eli')).toEqual(progress)
        expect(fetch).toHaveBeenLastCalledWith('/api/progress', asEli)
        await loadProgress('eli', 'mia', 'club & co', 'ride')
        expect(fetch).toHaveBeenLastCalledWith('/api/progress?athlete=mia&group=club+%26+co&discipline=ride', asEli)
        await loadProgress('eli', undefined, undefined, 'run', true)
        expect(fetch).toHaveBeenLastCalledWith('/api/progress?discipline=run&range=all', asEli)
    } finally {
        vi.unstubAllGlobals()
    }
})

it('loads a recording with its route, if there is one to see', async () => {
    const streams = [{ elapsedSec: 0, hr: 150 }]
    const segments = [
        [
            { lat: 1, lng: 2, t: 0 },
            { lat: 1, lng: 3, t: 4 },
        ],
        [
            { lat: 1, lng: 2 },
            { lat: 1, lng: 3 },
        ],
    ]
    try {
        stub({ streams })
        expect(await loadRecording('eli', 'a/b')).toEqual({ streams })
        const fetch = stub({ streams, segments })
        expect(await loadRecording('eli', 'a/b')).toEqual({ streams, segments })
        expect(fetch).toHaveBeenLastCalledWith('/api/activities/a%2Fb/streams', asEli)
        await loadRecording('eli', 'id', 'club')
        expect(fetch).toHaveBeenLastCalledWith('/api/activities/id/streams?group=club', asEli)
    } finally {
        vi.unstubAllGlobals()
    }
})

it('asks which other workouts took the same route', async () => {
    const fetch = stub({ ids: ['one', 'two'] })
    try {
        expect(await loadSimilar('eli', 'a/b')).toEqual(['one', 'two'])
        expect(fetch).toHaveBeenLastCalledWith('/api/activities/a%2Fb/similar', asEli)
    } finally {
        vi.unstubAllGlobals()
    }
})
