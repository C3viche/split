import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Athlete } from '../data'
import type { Unit } from '../metrics'
import { OwnRaces } from '../ownRaces'
import type { Race } from '../races'
import { demoLog } from './demo'
import type { WorkoutList } from './rows'
import { demoSource } from './source'
import { Year } from './YearPage'

const today = '2026-12-30',
    { list } = demoLog(today)
const props = {
    source: demoSource(today),
    viewer: { id: 'mia', name: 'Mia Chen' } as Athlete,
    theme: 'light' as const,
    demo: true,
    day: today,
    retry: () => undefined,
    back: 'Overview',
}
interface Shown {
    asked?: number | null
    failed?: boolean
    unit?: Unit
    races?: Race[]
}
const render = (shown?: WorkoutList, { asked = null, failed = false, unit = 'mi', races = [] }: Shown = {}) =>
    renderToStaticMarkup(
        <OwnRaces value={races}>
            <Year {...props} list={shown} failed={failed} unit={unit} asked={asked} />
        </OwnRaces>,
    )
/** The text alone, as it is read. */
const read = (html: string) =>
    html
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .replace(/ ,/g, ',')
const longest = list.rows.filter(({ day, sport }) => day >= '2026' && sport === 'road_run').sort((a, b) => b.distanceM! - a.distanceM!)[0]!

describe('the Year page', () => {
    it('adds up the year up to now, with its sports, moments and months', () => {
        const html = render(list),
            text = read(html)
        expect(text).toMatch(/Year in review: 2026 \d+ hours on \d+ of 364 days, \d+ h (ahead of|behind) 2025/)
        expect(text).toMatch(/Run [\d,]+ mi \d+ h Ride [\d,]+ mi \d+ h Swim [\d.]+ mi \d+ h Strength \d+ sessions/)
        expect(text).toMatch(/Climbed [\d,]+ ft Moments/)
        expect(text).toMatch(/Biggest running week [\d.]+ mi \w+ \d+ to \w+ \d+ Longest training run/)
        expect(text).toContain('The fastest is of at least 3 mi.')
        expect(html).toMatch(/aria-label="January, \d+ miles run. See the workouts"/)
        expect(text).toContain('Pick a day to see what you did.')
        expect(html).toContain('aria-label="Play the year"')
        expect(text).toContain('World Chicago')
        expect(text.toLowerCase()).not.toContain('streak')
    })
    it('compares a year that is over with the whole of the one before', () => {
        const text = read(render(list, { asked: 2025 }))
        expect(text).toMatch(/2025 \d+ hours on \d+ of 365 days/)
        expect(text).not.toContain('ahead of')
    })
    it('has nothing to say about the year before a first year', () => {
        const first = list.rows.filter(row => row.day >= '2026')
        expect(read(render({ ...list, rows: first }))).toMatch(/on \d+ of 364 days Not|on \d+ of 364 days See the moments/)
    })
    it('names a race and leaves it out of the longest training run', () => {
        const race = { id: 'r', event: 'City Marathon', date: longest.day, activity: longest.id } as unknown as Race
        const before = read(render(list)),
            text = read(render(list, { races: [race] }))
        const run = (text: string) => /Longest training run ([\d.]+) mi/.exec(text)?.[1]
        expect(text).toMatch(/Moments City Marathon \d+:\d\d/)
        expect(Number(run(text))).toBeLessThanOrEqual(Number(run(before)))
    })
    it('reads in kilometers', () => {
        const html = render(list, { unit: 'km' })
        expect(read(html)).toMatch(/Run [\d,]+ km/)
        expect(read(html)).toMatch(/Climbed [\d,]+ m /)
        expect(read(html)).toContain('at least 5 km')
        expect(html).toContain('kilometers run')
    })
    it('opens on the year that just ended in January and February', () => {
        expect(read(render({ ...list, today: '2027-01-04' }))).toContain('Year in review: 2026')
        expect(read(render({ ...list, today: '2027-03-01' }))).toContain('Year in review: 2027 Nothing yet Your first workout of 2027')
    })
    it('says so when a year has nothing, and leads to one that has', () => {
        const html = render(list, { asked: 2019 })
        expect(read(html)).toContain('2019 No workouts Your log has nothing from 2019. Look back on 20')
        expect(html).toMatch(/href="#year\/20\d\d"/)
        expect(html).not.toContain('Moments')
        expect(html).not.toContain('NaN')
        expect(read(html)).not.toContain('Pick a day')
        expect(read(render(list, { asked: 2031 }))).toContain('2031 has not begun.')
    })
    it('says how many routes are still to come', () => {
        expect(read(render({ ...list, waiting: 1412 }))).toContain('Adding routes: 1,412 to go')
    })
    it('has a state of its own while it loads, when that failed and for an empty log', () => {
        expect(read(render())).toContain('Opening your log…')
        expect(read(render(undefined, { failed: true }))).toContain('Your workouts did not load. Try again')
        const empty = read(render({ ...list, rows: [], places: [] }))
        expect(empty).toContain('No workouts yet.')
        expect(empty).toContain('your year adds up here')
    })
})
