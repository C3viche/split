import { expect, it } from 'vitest'
import { TrackPlanSchema } from './model'
import { SavedWorkoutsSchema, TrackWorkoutInputSchema } from './saved'
import type { TrackPlan } from './types'

const plan: TrackPlan = {
    ...{ reps: 6, repM: 800, restBy: 'time', restM: 200, restSec: 90, stand: false },
    ...{ startM: 0, kind: null, lapSec: null, field: 'soccer' },
}
const takes = (change: object) => TrackPlanSchema.safeParse({ ...plan, ...change }).success

it('takes a plan up to its bounds and nothing past them', () => {
    const bounds: [string, number[], number[]][] = [
        ['reps', [1, 40], [0, 41, 2.5]],
        ['repM', [50, 1609.344, 20_000], [49.9, 20_001]],
        ['restM', [0, 1609.344], [-1, 1610]],
        ['restSec', [0, 900], [-1, 901]],
        ['startM', [0, 399.9], [-1, 400]],
        ['lapSec', [39, 285], [38, 286]],
    ]
    for (const [key, good, bad] of bounds) {
        for (const value of good) expect(takes({ [key]: value }), `${key} ${value}`).toBe(true)
        for (const value of [...bad, NaN, Infinity, '100']) expect(takes({ [key]: value }), `${key} ${value}`).toBe(false)
    }
})

it('takes only the choices there are, and every one of them', () => {
    for (const change of [
        ...[{ restBy: 'time' }, { restBy: 'distance' }, { stand: true }, { lapSec: null }],
        ...[{ kind: null }, { kind: 'fast' }, { kind: 'vo2' }, { kind: 'threshold' }, { field: 'soccer' }, { field: 'football' }],
    ])
        expect(takes(change), JSON.stringify(change)).toBe(true)
    for (const change of [{ restBy: 'laps' }, { stand: 1 }, { kind: 'easy' }, { field: null }, { reps: null }, { more: 1 }])
        expect(takes(change), JSON.stringify(change)).toBe(false)
})

it('takes a name of 1 to 60 characters without the space around it', () => {
    const name = (name: string) => TrackWorkoutInputSchema.safeParse({ name, plan }).data?.name
    expect(name(' Tuesday ')).toBe('Tuesday')
    expect(name('x'.repeat(60))).toHaveLength(60)
    for (const bad of ['', '  ', 'x'.repeat(61), 'a\u202eb', 'a\nb']) expect(name(bad), JSON.stringify(bad)).toBeUndefined()
})

it('checks each workout that comes from the server', () => {
    const workout = { id: '00000000-0000-4000-8000-000000000001', name: 'Tuesday', plan, changed: 1_900_000_000_000 }
    expect(SavedWorkoutsSchema.parse([workout])).toEqual([workout])
    for (const bad of [{ id: 'x' }, { name: '' }, { plan: { ...plan, reps: 0 } }, { changed: 'now' }, { owner: 'mia' }])
        expect(SavedWorkoutsSchema.safeParse([{ ...workout, ...bad }]).success, JSON.stringify(bad)).toBe(false)
})
