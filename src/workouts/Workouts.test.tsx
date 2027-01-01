import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Athlete } from '../data'
import type { Unit } from '../metrics'
import { demoLog } from './demo'
import { checkSearch, startOf, writeKept, type Kept } from './kept'
import type { WorkoutList } from './rows'
import { demoSource } from './source'
import { kindsIn, placesIn } from './choices'
import { emptySearch } from './search'
import { Log } from './Workouts'

const today = '2026-12-30',
    { list } = demoLog(today)
const viewer = { id: 'mia', name: 'Mia Chen' } as Athlete
const props = {
    source: demoSource(today),
    viewer,
    theme: 'light' as const,
    demo: true,
    day: today,
    retry: () => undefined,
    back: 'Overview',
}
const render = (shown?: WorkoutList, { failed = false, unit = 'mi' }: { failed?: boolean; unit?: Unit } = {}) =>
    renderToStaticMarkup(<Log {...props} list={shown} failed={failed} unit={unit} />)
/** The text alone, as it is read. */
const read = (html: string) =>
    html
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .replace(/ ,/g, ',')
function keep(change: (start: Kept) => Partial<Kept>) {
    const stored = new Map<string, string>()
    vi.stubGlobal('sessionStorage', {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => stored.set(key, value),
    })
    const start = startOf(list, 'mi')
    writeKept('mia', { ...start, ...change(start) })
}
afterEach(() => vi.unstubAllGlobals())

describe('the Workouts page', () => {
    it('starts with the runs of this year, their sums and the list', () => {
        const html = render(list),
            text = read(html)
        expect(text).toContain('Runs of any distance at any pace, anywhere in 2026')
        expect(text).toMatch(/\d+ runs [\d,]+ mi \d+ h/)
        expect(html.match(/data-pick=/g)).toHaveLength(40)
        expect(text).toMatch(/Show more, \d+ left/)
        expect(text).toContain('World Chicago')
        expect(text).toContain('had no route and are not on the map.')
        expect(text).not.toContain('Start over')
        expect(html).toContain('href="https://www.openstreetmap.org/copyright"')
        expect(text).toContain('heights from Terrain Tiles')
    })
    it('reads in kilometers', () => {
        expect(read(render(list, { unit: 'km' }))).toMatch(/runs [\d,]+ km/)
    })
    it('keeps what was searched for, in the unit of now', () => {
        keep(start => ({ search: { ...start.search, ranges: { distance: { least: 10, most: null } } }, order: 'longest' }))
        expect(read(render(list))).toContain('Runs of over 10 mi at any pace')
        expect(read(render(list, { unit: 'km' }))).toContain('Runs of over 16.1 km at any pace')
        expect(read(render(list))).toContain('Start over')
        expect(read(render(list))).toContain('Sort: Longest')
    })
    it('says which filter to give up when nothing is found', () => {
        keep(start => ({ search: { ...start.search, ranges: { distance: { least: 90, most: null } } } }))
        const text = read(render(list))
        expect(text).toContain('Nothing matches all of this. It would with: Any distance,')
        expect(text).toContain('0 runs')
    })
    it('says how many lack what is asked for, and how many routes are still to come', () => {
        keep(start => ({ search: { ...start.search, ranges: { heartRate: { least: 100, most: null } } } }))
        const bare = list.rows.map((row, i) => (i % 2 ? row : { ...row, avgHr: undefined }))
        const text = read(render({ ...list, rows: bare, waiting: 1412 }))
        expect(text).toMatch(/Left out: \d+ without a heart rate/)
        expect(text).toContain('Adding routes: 1,412 to go')
    })
    it('has a state of its own while it loads, when that failed and for an empty log', () => {
        const waiting = render()
        expect(read(waiting)).toContain('Opening your log…')
        expect(waiting).toContain('inert')
        const failed = render(undefined, { failed: true })
        expect(failed).toContain('role="alert"')
        expect(read(failed)).toContain('Your workouts did not load. Try again')
        const empty = read(render({ ...list, rows: [], places: [] }))
        expect(empty).toContain('No workouts yet.')
        expect(empty).not.toContain('Drag across the days')
    })
})

describe('the choices', () => {
    const search = { ...emptySearch(2026), kind: 'run' as const }
    it('are the sports of the log, with how many each would find', () => {
        const kinds = kindsIn(list.rows, search, 'mi')
        expect(kinds.slice(0, 2).map(({ name }) => name)).toEqual(['Everything', 'Runs'])
        expect(kinds.map(({ kind }) => kind)).toEqual(expect.arrayContaining(['trail_run', 'ride', 'swim', 'strength']))
        expect(kinds[0]!.count).toBeGreaterThan(kinds[1]!.count)
        // One without any workout left stays, because it is the one that is chosen.
        expect(kindsIn(list.rows, { ...search, kind: 'yoga' }, 'mi').at(-1)).toMatchObject({ kind: 'yoga', count: 0 })
    })
    it('are the towns, the most used first, and those without a route', () => {
        const { all, towns, none } = placesIn(list.rows, search, 'mi')
        expect(list.places[towns[0]!.index]!.name).toBe('Chicago')
        expect(towns.reduce((sum, { count }) => sum + count, none)).toBe(all)
        expect(none).toBeGreaterThan(0)
    })
})

describe('runs whose climb looks wrong', () => {
    const run = (id: string, elevationGainM: number, more: object = {}) => ({
        id,
        day: '2026-10-11',
        minute: 480,
        sport: 'road_run' as const,
        durationSec: 12_000,
        distanceM: 42_195,
        elevationGainM,
        ...more,
    })
    const own = (rows: WorkoutList['rows'], demo = false) =>
        read(renderToStaticMarkup(<Log {...props} demo={demo} list={{ ...list, rows }} failed={false} unit="mi" />))
    it('are counted in one plain line, for the viewer’s own log', () => {
        expect(own([run('a', 2020), run('b', 2020), run('c', 100)])).toContain('2 runs have a climb that looks wrong')
        expect(own([run('a', 2020), run('b', 100)])).toContain('1 run has a climb that looks wrong')
    })
    it('are left out of the count once fixed or confirmed, and the line goes away with the last', () => {
        const rows = [run('a', 40, { climbAdjusted: true }), run('b', 2020, { climbChecked: true }), run('c', 100)]
        expect(own(rows)).not.toContain('looks wrong')
    })
    it('leave out what Split corrected, and include what it suggests another number for', () => {
        expect(own([run('a', 90, { climbFixed: true }), run('b', 2020, { climbFixed: true })])).not.toContain('looks wrong')
        expect(own([run('a', 90, { climbSuggested: true }), run('b', 100)])).toContain('1 run has a climb that looks wrong')
        expect(own([run('a', 2020, { climbSuggested: true })])).toContain('1 run has a climb that looks wrong')
    })
    it('are not offered in the demo, where nothing can be fixed', () => {
        expect(own([run('a', 2020)], true)).not.toContain('looks wrong')
    })
    it('are shown alone with a way back once asked for', () => {
        keep(start => checkSearch(start))
        const text = own([run('a', 2020), run('b', 100)])
        expect(text).toContain('with a climb that looks wrong')
        expect(text).toContain('Start over')
        expect(text).toContain('1 run')
    })
})
