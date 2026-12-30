import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildProgress } from './analysis/progress'
import {
    changeTrackWorkout,
    deleteTrackWorkout,
    loadProgress,
    loadRecording,
    loadLines,
    loadSimilar,
    loadWorkouts,
    loadTrackWorkouts,
    saveTrackWorkout,
    SettingsConflict,
    update,
} from './client'
import type { SavedWorkout } from './track/types'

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
        await loadSimilar('eli', 'a', true)
        expect(fetch).toHaveBeenLastCalledWith('/api/activities/a/similar?all=1', asEli)
    } finally {
        vi.unstubAllGlobals()
    }
})

it('loads the viewer’s workouts and the routes of a year, and refuses what it cannot read', async () => {
    const row = { id: 'one', day: '2026-05-01', minute: 720, sport: 'road_run', durationSec: 900, distanceM: 2000, place: 0 }
    const list = { today: '2026-12-30', rows: [row], places: [{ name: 'Chicago', lat: 41.88, lng: -87.63 }], waiting: 2 }
    try {
        let fetch = stub(list)
        expect(await loadWorkouts('eli')).toEqual(list)
        expect(fetch).toHaveBeenLastCalledWith('/api/workouts', asEli)
        stub({ ...list, rows: [{ ...row, minute: 1440 }] })
        await expect(loadWorkouts('eli')).rejects.toThrow()
        fetch = stub({ lines: { one: '_p~iF~ps|UgE?' } })
        expect(await loadLines('eli', 2026)).toEqual({ one: '_p~iF~ps|UgE?' })
        expect(fetch).toHaveBeenLastCalledWith('/api/workouts/lines?year=2026', asEli)
        stub({ lines: null })
        await expect(loadLines('eli', 2026)).rejects.toThrow()
    } finally {
        vi.unstubAllGlobals()
    }
})

describe('saved track workouts', () => {
    const id = '00000000-0000-4000-8000-000000000001'
    const workout: SavedWorkout = {
        ...{ id, name: 'Tuesday', changed: 1_900_000_000_000 },
        plan: {
            ...{ reps: 6, repM: 800, restBy: 'time', restM: 200, restSec: 90, stand: false },
            ...{ startM: 0, kind: null, lapSec: null, field: 'soccer' },
        },
    }
    const { name, plan, changed } = workout
    const sent = (body: unknown) => expect.objectContaining({ method: 'POST', body: JSON.stringify(body) }) as unknown
    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it('are loaded for the viewer, and refused when one is malformed', async () => {
        const fetch = stub([workout])
        expect(await loadTrackWorkouts('eli')).toEqual([workout])
        expect(fetch).toHaveBeenLastCalledWith('/api/track/workouts', asEli)
        stub([{ ...workout, plan: { ...plan, reps: 0 } }])
        await expect(loadTrackWorkouts('eli')).rejects.toThrow()
    })

    it('are saved, changed with the time they were read with, and deleted', async () => {
        let fetch = stub({ id, changed })
        expect(await saveTrackWorkout('eli', { name, plan })).toEqual({ id, changed })
        expect(fetch).toHaveBeenLastCalledWith('/api/track/workouts', sent({ name, plan }))
        fetch = stub({ ok: true, changed: changed + 5 })
        expect(await changeTrackWorkout('eli', workout)).toEqual({ changed: changed + 5 })
        expect(fetch).toHaveBeenLastCalledWith('/api/track/workouts/' + id, sent({ name, plan, was: changed }))
        fetch = stub({ ok: true })
        await deleteTrackWorkout('eli', id)
        expect(fetch).toHaveBeenLastCalledWith(`/api/track/workouts/${id}/delete`, sent({}))
    })

    it('say when another page changed it first', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => Response.json({ error: 'Workout changed' }, { status: 409 })),
        )
        await expect(changeTrackWorkout('eli', workout)).rejects.toBeInstanceOf(SettingsConflict)
    })
})
