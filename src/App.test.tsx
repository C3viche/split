import { renderToStaticMarkup } from 'react-dom/server'
import { it, expect, vi } from 'vitest'
import { Dashboard, demoLoaders } from './App'
import type { Category, DashboardData } from './data'
import type { Layout } from './layout'
import { MockAdapter } from './mock'
import { must } from './testing'

it('labels mock views and omits the badge when demo mode is off', async () => {
    const today = '2026-12-21'
    const data = await new MockAdapter().load(today)
    const render = (demo: boolean) => renderToStaticMarkup(<Dashboard name="Training" today={today} data={data} demo={demo} />)
    expect(render(true)).toContain('Demo data')
    expect(render(false)).not.toContain('Demo data')
})

it('provides privacy controls and labels summary rows without invented workouts', async () => {
    const today = '2026-12-21'
    const data = await new MockAdapter().load(today)
    data.activities = data.activities.filter(a => a.athleteId !== 'eli')
    data.summaries = [
        { athleteId: 'eli', count: 2, distanceM: 12300, durationSec: 3600, paceSecPerKm: null, elevationM: null, partialElevation: false },
    ]
    const html = renderToStaticMarkup(<Dashboard name="Training" today={today} data={data} demo />)
    expect(html).toContain('Privacy settings')
    expect(html).toContain('Summary only')
    expect(html).toContain('7.6 mi')
})

it('shows miles unless preferences say otherwise, with no unit switch outside settings', async () => {
    const today = '2026-12-21'
    const data = await new MockAdapter().load(today)
    data.activities = []
    data.summaries = [
        { athleteId: 'eli', count: 2, distanceM: 12300, durationSec: 3600, paceSecPerKm: null, elevationM: null, partialElevation: false },
    ]
    const render = (unit?: 'km') =>
        renderToStaticMarkup(<Dashboard name="Training" today={today} data={data} demo preferences={unit && { unit, theme: 'system' }} />)
    expect(render()).toContain('7.6 mi')
    expect(render('km')).toContain('12.3 km')
    for (const html of [render(), render('km')]) expect(html).not.toContain('Distance units')
})

it('loads sample trends and recordings in demo mode', async () => {
    const today = '2026-12-23'
    const data = await new MockAdapter().load(today)
    vi.stubGlobal('location', { hash: '#progress' })
    const html = renderToStaticMarkup(<Dashboard name="Training" today={today} data={data} demo />)
    vi.unstubAllGlobals()
    expect(html).toContain('Loading trends')
    expect(html).not.toContain('the demo does not include them')

    const loaders = demoLoaders(today)
    expect((await loaders.progress('mia')).athleteId).toBe('mia')
    expect((await loaders.progress('mia', 'eli')).athleteId).toBe('eli')
    const run = data.activities.find(a => a.athleteId === 'mia' && a.sport === 'road_run')!
    const recording = await loaders.streams(run.id)
    expect(recording.streams.length).toBeGreaterThan(100)
    expect(recording.segments!.flat().every(point => point.t !== undefined)).toBe(true)
    expect((await loaders.similar(run.id)).length).toBeGreaterThan(0)
})

it('leads from the recent activities to all workouts, which are a page of their own', async () => {
    const today = '2026-12-23'
    const data = await new MockAdapter().load(today)
    const render = () => renderToStaticMarkup(<Dashboard name="Training" today={today} data={data} demo />)
    expect(render()).toContain('href="#workouts"')
    vi.stubGlobal('location', { hash: '#workouts' })
    const html = render()
    vi.unstubAllGlobals()
    // The page itself comes in a file of its own.
    expect(html).toContain('<main></main>')
    expect(html).not.toContain('Recent activities')
})

it('has Workouts in the menu, and Lab beside Progress', async () => {
    const today = '2026-12-23'
    const data = await new MockAdapter().load(today)
    vi.stubGlobal('location', { hash: '#lab' })
    const html = renderToStaticMarkup(<Dashboard name="Training" today={today} data={data} demo />)
    vi.unstubAllGlobals()
    const names = [...html.matchAll(/aria-label="([^"]+)" aria-pressed="(true|false)"/g)].map(([, name, open]) => [name, open])
    expect(names.slice(0, 4)).toEqual([
        ['Schedule', 'false'],
        ['Workouts', 'false'],
        // Lab is found under this name, so it stays marked there.
        ['Progress', 'true'],
        ['Course', 'false'],
    ])
    expect(must(html.split('aria-label="Progress and Lab"')[1]).split('</nav>')[0]).toMatch(
        /href="#progress">Progress<\/a><a href="#lab" aria-current="page">Lab</,
    )
})

it('opens a year from the address, beside the workouts', async () => {
    const today = '2026-12-23'
    const data = await new MockAdapter().load(today)
    const at = (hash: string) => {
        vi.stubGlobal('location', { hash })
        const html = renderToStaticMarkup(<Dashboard name="Training" today={today} data={data} demo />)
        vi.unstubAllGlobals()
        return html
    }
    for (const hash of ['#year', '#year/2025']) expect(at(hash)).toContain('<main></main>')
    for (const hash of ['#year/', '#year/25', '#year/2025/1']) expect(at(hash)).toBe(at(''))
})

/** A group dashboard in which Eli, a peer, holds something back. */
async function withEli(hidden: Category[], change: (data: DashboardData) => void = () => {}) {
    const today = '2026-12-23'
    const data = await new MockAdapter().load(today)
    data.athletes = data.athletes.map(a => (a.id === 'eli' ? { ...a, hidden } : a))
    if (hidden.includes('workouts')) data.activities = data.activities.filter(a => a.athleteId !== 'eli')
    if (hidden.includes('goal')) data.goals = data.goals.filter(g => g.athleteId !== 'eli')
    change(data)
    const html = renderToStaticMarkup(
        <Dashboard name="Training" today={today} data={data} demo={false} preferences={{ unit: 'km', theme: 'system' }} />,
    )
    const row = html.split('<tr').find(part => part.includes('Eli Brooks') && part.includes('data-title="Run distance"'))!
    const cell = (title: string) =>
        must(new RegExp(`data-title="${title}">(.*?)</td>`).exec(row)![1])
            .replace(/<[^>]+>/g, ' ')
            .trim()
    const race = html
        .split('class="race"')
        .find(part => part.includes('Eli Brooks'))!
        .split('</section>')[0]
    return { html, row, cell, race }
}
const totals = ['Run distance', 'vs. last week', 'Training time', 'Run pace', 'Run gain']

it('leaves hidden mileage blank rather than zero, and keeps the workouts it may show', async () => {
    const { html, row, cell, race } = await withEli(['mileage'])
    for (const title of ['Run distance', 'vs. last week', 'Training time', 'Run gain']) expect(cell(title), title).toBe('—')
    expect(cell('Workouts')).toMatch(/\d/)
    expect(row).not.toContain('class="trend"')
    expect(row).not.toMatch(/0\.0 km|0:00/)
    expect(race).toContain('aria-label="Weekly progress">—<')
    expect(html).toContain('Not charted: Eli does not share mileage.')
})

it('shows totals without workouts, and does not call them a summary', async () => {
    const { html, row, cell } = await withEli(['workouts'], data => {
        data.volume = [
            { athleteId: 'eli', date: '2026-12-23', distanceM: 12_300, durationSec: 3600, elevationM: 80, partialElevation: false },
        ]
    })
    expect(cell('Run distance')).toBe('12.3 km')
    expect(cell('Training time')).toBe('1:00:00')
    expect(cell('Run gain')).toContain('80')
    expect(cell('Workouts')).toBe('—')
    expect(cell('Run pace')).toBe('—')
    expect(cell('Last activity')).toBe('—')
    expect(row).not.toContain('Summary only')
    expect(row).toContain('class="trend"')
    expect(html).not.toContain('Not charted')
    // Offered in the chart, not in the list of workouts.
    const chart = must(html.split('aria-label="Visible athletes"')[1]).split('</div>')[0]
    expect(chart).toContain('Eli')
    expect(html).toMatch(/aria-valuetext="[^"]*Eli Brooks 12\.3 km running · 1:00:00 12\.3 km/)
    expect(must(html.split('aria-label="Training comparison"')[1]).split('</section>')[1]).not.toMatch(/<option[^>]*>Eli/)
})

it('leaves every total blank when neither is shared', async () => {
    const { cell, row } = await withEli(['workouts', 'mileage'])
    for (const title of [...totals, 'Workouts', 'Last activity']) expect(cell(title), title).toBe('—')
    expect(row).not.toContain('class="trend"')
})

it('says a hidden goal is not shared rather than that there is no race', async () => {
    const { race } = await withEli(['goal'])
    expect(race).toContain('Goal not shared')
    expect(race).not.toContain('No upcoming race')
})

it('keeps the cards in one order, each with a title', async () => {
    const { html } = await withEli([])
    const titles = [...html.matchAll(/<h2[^>]*>([^<]+)/g)].map(match => must(match[1]).trim())
    expect(titles).toEqual([
        'Today for Mia',
        'Training',
        'Goals',
        'Group goals',
        'Mileage history',
        'Fitness, fatigue and form',
        'Recent activities',
        'This week',
    ])
    expect(html).toContain('>Last 28 days<')
})

it('shows the cards as the member arranged them, and says how many are hidden', async () => {
    const today = '2026-12-23',
        data = await new MockAdapter().load(today)
    const page = (layout: Layout | null) => {
        const html = renderToStaticMarkup(<Dashboard name="Training" today={today} data={data} demo={false} layout={layout} />)
        return { html, order: [...html.matchAll(/data-card="(\w+)"/g)].map(match => match[1]) }
    }
    expect(page(null).order).toEqual(['today', 'training', 'goals', 'group', 'mileage', 'fitness', 'activities', 'week'])
    expect(page(null).html).not.toMatch(/\d cards? hidden|tile-grip|edit-bar/)
    const mine = page([
        { id: 'week', w: 6, h: 9 },
        { id: 'later' },
        { id: 'mileage', off: true },
        { id: 'fitness', off: true },
        { id: 'training' },
    ])
    // Cards the stored layout does not name follow the one before them in the standard order.
    expect(mine.order).toEqual(['today', 'week', 'activities', 'training', 'goals', 'group'])
    expect(mine.html).toContain('2 cards hidden')
    expect(mine.html).not.toContain('Loading trends')
})

it('keeps the title short and the readings personal even when another member is first and both charts are hidden', async () => {
    const today = '2026-12-23',
        data = await new MockAdapter().load(today)
    data.athletes.reverse()
    data.goals = [{ athleteId: 'eli', event: 'Friend race', date: today }]
    data.dailyMetrics = [
        { athleteId: 'mia', date: today, restingHr: 48 },
        { athleteId: 'eli', date: today, restingHr: 71 },
    ]
    const render = (hidden: boolean) =>
        renderToStaticMarkup(
            <Dashboard
                name="Split"
                today={today}
                data={data}
                demo={false}
                layout={[
                    { id: 'mileage', off: true },
                    { id: 'fitness', off: true },
                    ...(hidden ? [{ id: 'today', off: true as const }] : []),
                ]}
            />,
        )
    const html = render(false).replace(/<\/?small>/g, '')
    const titles = (html: string) => [...html.matchAll(/<h1[^>]*>(.*?)<\/h1>/g)].map(match => match[1])
    expect(titles(html)).toEqual(['Morning Miles'])
    expect(html).toContain('48 bpm')
    expect(html).not.toContain('71 bpm')
    expect(render(true)).not.toContain('Your readings')
    data.groups = []
    expect(titles(render(false))).toEqual(['My training'])
})
