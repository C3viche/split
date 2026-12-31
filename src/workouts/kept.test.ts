import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Sport } from '../data'
import { checkSearch, indexOf, isStart, joinPlaces, readKept, routeSearch, searchOf, startOf, writeKept } from './kept'
import type { WorkoutRow } from './rows'

const row = (day: string, sport: Sport = 'road_run'): WorkoutRow => ({ id: day + sport, day, minute: 420, sport, durationSec: 3600 })
const today = '2026-12-30'
const chicago = { name: 'Chicago', lat: 41.88, lng: -87.63 }
afterEach(() => vi.unstubAllGlobals())

describe('the start', () => {
    it('is the runs of this year for someone who mostly runs, and everything for anyone else', () => {
        const runner = [row(today), row('2026-05-01'), row('2026-05-02', 'cycling')]
        expect(startOf({ rows: runner, today }, 'mi').search).toMatchObject({ kind: 'run', from: '2026-01-01', to: '2026-12-31' })
        expect(startOf({ rows: [row(today), row('2026-05-02', 'cycling'), row(today, 'cycling')], today }, 'mi').search.kind).toBe('all')
    })
    it('is the last year with workouts when this one is empty', () => {
        expect(startOf({ rows: [row('2023-05-01'), row('2021-05-01')], today }, 'mi').search.from).toBe('2023-01-01')
        expect(startOf({ rows: [], today }, 'mi').search).toMatchObject({ kind: 'all', from: '2026-01-01' })
    })
    it('is told from a search that something was changed in', () => {
        const start = startOf({ rows: [row(today)], today }, 'mi')
        expect(isStart({ ...start, order: 'longest', at: chicago }, start)).toBe(true)
        expect(isStart({ ...start, place: chicago }, start)).toBe(false)
        const near = { least: 5, most: null }
        expect(isStart({ ...start, search: { ...start.search, ranges: { distance: near } } }, start)).toBe(false)
        // A range that was given up again is none.
        expect(isStart({ ...start, search: { ...start.search, ranges: { distance: undefined } } }, start)).toBe(true)
    })
})

describe('what is kept', () => {
    const start = startOf({ rows: [row(today)], today }, 'mi')
    it('finds its place again wherever it stands in the list, and drops one that is gone', () => {
        const places = [{ name: 'Chicago', lat: 10, lng: 10 }, chicago]
        expect(indexOf(chicago, places)).toBe(1)
        expect(searchOf({ ...start, place: chicago }, places, 'mi').place).toBe(1)
        expect(searchOf({ ...start, place: chicago }, [], 'mi').place).toBeNull()
        expect(searchOf({ ...start, place: 'none' }, [], 'mi').place).toBe('none')
    })
    it('is read in the unit of now', () => {
        const kept = { ...start, search: { ...start.search, ranges: { distance: { least: 10, most: null } } } }
        expect(searchOf(kept, [], 'km').ranges.distance?.least).toBeCloseTo(16.1, 0)
        expect(searchOf(kept, [], 'mi').ranges.distance?.least).toBe(10)
    })
    it('is kept for each person, and not believed when it is not one', () => {
        const stored = new Map<string, string>()
        vi.stubGlobal('sessionStorage', {
            getItem: (key: string) => stored.get(key) ?? null,
            setItem: (key: string, value: string) => stored.set(key, value),
        })
        writeKept('mia', { ...start, place: chicago })
        expect(readKept('mia')).toEqual({ ...start, place: chicago })
        expect(readKept('eli')).toBeNull()
        for (const wrong of ['{', '{"search":{}}', JSON.stringify({ ...start, order: 'best' })]) {
            stored.set('split-workouts-mia', wrong)
            expect(readKept('mia')).toBeNull()
        }
    })
    it('does without storage', () => {
        const refuse = () => {
            throw Error('denied')
        }
        vi.stubGlobal('sessionStorage', { getItem: refuse, setItem: refuse })
        expect(() => writeKept('mia', start)).not.toThrow()
        expect(readKept('mia')).toBeNull()
    })
})

describe('the search for one route', () => {
    it('is every workout over it in all years, and the map stays where it is', () => {
        const start = { ...startOf({ rows: [row(today)], today }, 'mi'), at: chicago, place: chicago }
        const found = routeSearch(start, { id: 'a', sport: 'cycling' }, ['b', 'c'])
        expect(found.search).toEqual({ kind: 'ride', ranges: {}, from: null, to: null, ids: ['a', 'b', 'c'] })
        expect(found).toMatchObject({ at: chicago, place: null, whole: true })
    })
    it('asks for everything when its sport has no name of its own', () => {
        expect(routeSearch(startOf({ rows: [], today }, 'mi'), { id: 'a', sport: 'unknown' }, []).search.kind).toBe('all')
    })
})

describe('the runs with a climb that looks wrong', () => {
    it('are every one of them, in every year, and are a change from the start', () => {
        const start = startOf({ rows: [row(today)], today }, 'mi')
        const kept = checkSearch(start)
        expect(kept.search).toMatchObject({ kind: 'run', from: null, to: null, ids: null, check: true })
        expect(kept.whole).toBe(true)
        expect(isStart(kept, start)).toBe(false)
        expect(
            isStart({ ...kept, search: { ...kept.search, check: undefined, from: start.search.from, to: start.search.to } }, start),
        ).toBe(true)
    })
})

describe('the towns of several people', () => {
    it('are each in the list once, and keep pointing at the right one', () => {
        const davis = { name: 'Davis', lat: 38.54, lng: -121.74 },
            near = { ...chicago, lat: 41.9 }
        const { places, index } = joinPlaces([chicago], [davis, near])
        expect(places).toEqual([chicago, davis])
        expect(index).toEqual([1, 0])
    })
    it('stay apart when only the name is the same', () => {
        const other = { name: 'Chicago', lat: 40.0, lng: -95.0 }
        expect(joinPlaces([chicago], [other])).toEqual({ places: [chicago, other], index: [1] })
    })
})

it('counts the area of the map as no change, and gives it up for one route', () => {
    const start = startOf({ rows: [row(today)], today }, 'mi'),
        around = { ...start, at: chicago, around: true as const }
    expect(isStart(around, start)).toBe(true)
    expect(routeSearch(around, { id: 'a', sport: 'road_run' }, []).around).toBeUndefined()
    expect(checkSearch(around).around).toBeUndefined()
})
