import { expect, it } from 'vitest'
import { ownTowns } from './startView'

const places = [
    { name: 'Alder', lat: 1, lng: 1 },
    { name: 'Birch', lat: 2, lng: 2 },
]

it('starts where most of the latest runs were, and lists the towns by use', () => {
    const rows = [
        { sport: 'run', place: 1 },
        { sport: 'run', place: 1 },
        { sport: 'ride', place: 0 },
        { sport: 'ride', place: 0 },
        { sport: 'ride', place: 0 },
    ]
    const { home, all } = ownTowns(rows, places)
    expect(home?.name).toBe('Birch')
    expect(all.map(t => t.name)).toEqual(['Alder', 'Birch'])
})

it('has no start when no workout has a town, or the town is not one of the list', () => {
    expect(ownTowns([{ sport: 'run' }, { sport: 'run', place: 7 }], places)).toEqual({ home: undefined, all: [] })
    expect(ownTowns([], [])).toEqual({ home: undefined, all: [] })
})
