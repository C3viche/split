import { expect, it } from 'vitest'
import type { WorkoutRow } from './rows'
import { rowsAround } from './useMap'

const poway = { name: 'Poway', lat: 32.96, lng: -117.04 },
    sanDiego = { name: 'San Diego', lat: 32.72, lng: -117.16 },
    davis = { name: 'Davis', lat: 38.54, lng: -121.74 }
const row = (id: string, more: Partial<WorkoutRow>): WorkoutRow => ({
    ...{ id, day: '2026-12-30', minute: 420, sport: 'road_run', durationSec: 3600 },
    ...more,
})

it('keeps what is on the same map as the place, and leaves out what has no route', () => {
    const rows = [
        row('here', { route: true, place: 0 }),
        row('next town', { route: true, place: 1 }),
        row('far', { route: true, place: 2 }),
        row('treadmill', {}),
        row('not read yet', { route: true }),
    ]
    const found = rowsAround(rows, poway, [poway, sanDiego, davis], () => undefined)
    expect(found.map(({ id }) => id)).toEqual(['here', 'next town'])
})
