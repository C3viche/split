import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { accessOf, shareProgress } from '../worker/privacy'
import type { Progress } from './analysis/progress'
import { categories, type Category } from './data'
import { shift } from './metrics'
import { mockProgress } from './mock'
import { RaceRoad } from './RaceRoad'

// Fictional sample data, with a marathon 42 days away, a weekly goal and two training blocks.
const today = '2026-12-24'
const sample = mockProgress(today, 'mia')
const render = (progress?: Progress, more: Partial<Parameters<typeof RaceRoad>[0]> = {}) =>
    renderToStaticMarkup(
        <RaceRoad
            title="My progress"
            progress={progress}
            failed={false}
            roadless={false}
            unit="mi"
            own
            range="6M"
            blocks={{ on: true, toggle: () => {} }}
            {...more}
        />,
    )
const theirs = (progress: Progress, ...ticked: Category[]) =>
    render(
        shareProgress(
            progress,
            accessOf(
                {
                    athleteId: 'mia',
                    visibility: 'group',
                    shareRoutes: false,
                    shareHealthMetrics: false,
                    privacyZoneRadiusM: 200,
                    hideEnds: true,
                    categories: ticked,
                },
                'eli',
            ),
        ),
        { own: false, title: 'Mia’s progress' },
    )
const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

it('shows the race, what it is held against and the way there', () => {
    const html = render(sample)
    expect(html).toMatch(/<h1[^>]*><span class="sr-only">My progress: <\/span>42 days<\/h1>/)
    expect(words(html)).toMatch(/to the Marathon, Feb 4 Edit goal See the course Year in review On course for \d:\d\d:\d\d Target 3:10:00/)
    expect(html).toContain('class="road-flag"')
    expect(html).toContain('Weekly goal 49.7 mi')
    expect(words(html)).toMatch(/Base .*Marathon build/)
    // Read and moved like a chart.
    expect(html).toMatch(/role="slider" tabindex="0" aria-label="Running distance by week"[^>]*aria-valuetext="This week so far/)
    expect(html).not.toMatch(/NaN|undefined|Infinity/)
})

it('leaves training blocks out when they are off, and offers to mark some when there are none', () => {
    expect(render(sample, { blocks: { on: false, toggle: () => {} } })).not.toContain('Marathon build')
    expect(render({ ...sample, blocks: [] })).toContain('Mark training blocks')
    expect(theirs({ ...sample, blocks: [] }, ...categories)).not.toContain('Mark training blocks')
})

it('opens without a race on the fitness, and offers to add one on the member’s own page only', () => {
    for (const goal of [null, { ...sample.goal!, date: shift(today, -1) }]) {
        const html = render({ ...sample, goal })
        expect(html).toMatch(/\d+ fitness<\/h1>/)
        expect(html).toContain('Add a race')
        expect(html).not.toMatch(/road-flag|days to|On course/)
        expect(html).toContain('class="road"')
        expect(theirs({ ...sample, goal }, ...categories)).not.toMatch(/Add a race|Edit goal|#settings/)
    }
})

it('shows only what is shared, and says nothing of the rest', () => {
    expect(theirs(sample, 'fitness', 'goal', 'predictions')).not.toMatch(/class="road"| mi\b/)
    expect(theirs(sample, 'mileage', 'goal')).not.toMatch(/On course|on course|fitness/)
    const raceless = theirs(sample, 'mileage', 'fitness', 'predictions')
    expect(raceless).toMatch(/\d+ fitness<\/h1>/)
    expect(raceless).not.toMatch(/Marathon|road-flag|on course|Weekly goal/i)
    expect(theirs(sample)).toMatch(/<h1[^>]*>Mia’s progress<\/h1>/)
    for (const ticked of [[], ['mileage'], ['goal'], [...categories]] as Category[][])
        expect(words(theirs(sample, ...ticked))).not.toMatch(/\byour?\b|\bmy\b/i)
})

it('holds its height while loading, and none for a road that will not come', () => {
    expect(render()).toContain('class="road"')
    expect(render()).toMatch(/<h1 class="sr-only">My progress/)
    expect(render(undefined, { roadless: true })).not.toContain('class="road"')
    expect(render(undefined, { failed: true })).not.toContain('class="road"')
    expect(render({ ...sample, weeks: [], days: [], earliest: null })).not.toContain('class="road"')
})
