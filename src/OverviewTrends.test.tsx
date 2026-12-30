import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { Arranging } from './arrangement'
import { overviewBoards } from './layout'
import { mockProgress } from './mock'
import { useSeries } from './series'
import { needsSeries, TrendCard, Trends } from './OverviewTrends'
import { OverviewCard } from './progressCards'

const viewer = { id: 'mia', name: 'Mia Chen', colorIndex: 0 }
const progress = mockProgress('2030-03-04', 'mia')
const card = (which: 'mileage' | 'fitness', data = progress) =>
    renderToStaticMarkup(<OverviewCard card={which} progress={data} unit="mi" name={viewer.name} more={<button>See all trends</button>} />)

it('keeps the place of both charts while they load, and says so once', () => {
    const load = vi.fn()
    function Charts() {
        const series = useSeries(load, 'mia', 'mia', undefined, 'run')
        return (
            <Trends series={series}>
                {(['mileage', 'fitness'] as const).map(card => (
                    <TrendCard key={card} card={card} viewer={viewer} unit="mi" open={() => {}} />
                ))}
            </Trends>
        )
    }
    const html = renderToStaticMarkup(
        <Arranging page="overview" board={overviewBoards.own} sent={null} save={async () => {}}>
            <Charts />
        </Arranging>,
    )
    expect(html.match(/<h2/g)).toHaveLength(2)
    expect(html).toContain('Mileage history')
    expect(html).toContain('Fitness, fatigue and form')
    expect(html.match(/Loading trends…/g)).toHaveLength(1)
    // Asked for after the page is drawn, which nothing here waits for.
    expect(load).not.toHaveBeenCalled()
})

it('shows the cards of Progress under one heading each, without block controls', () => {
    const html = card('mileage')
    expect(html).toMatch(/<h2[^>]*>Mileage history<\/h2>/)
    expect(html).toContain('See all trends')
    expect(html).toContain('Weekly distance')
    expect(progress.blocks.length).toBeGreaterThan(0)
    expect(html).not.toMatch(/Blocks<|Mark training blocks/)
    expect(card('mileage', { ...progress, blocks: [] })).not.toContain('Mark training blocks')
    expect(card('fitness')).toMatch(/<h2[^>]*>Fitness, fatigue and form<\/h2>/)
})

it('says what will appear for someone without workouts', () => {
    const none = { ...progress, weeks: [], days: [], blocks: [], earliest: null }
    expect(card('mileage', none)).toContain('Weekly distance appears here once')
    expect(card('fitness', none)).toContain('Workouts with heart rate give the training load')
})

it('asks for Progress while a chart or Today shows it, and not when all three are hidden', () => {
    const off = (...ids: string[]) => ids.map(id => ({ id, off: true as const }))
    expect(needsSeries([])).toBe(false)
    expect(needsSeries([{ id: 'training' }, ...off('today', 'mileage', 'fitness')])).toBe(false)
    expect(needsSeries([{ id: 'today' }, ...off('mileage', 'fitness')])).toBe(true)
    expect(needsSeries([{ id: 'mileage' }, ...off('today', 'fitness')])).toBe(true)
    expect(needsSeries([{ id: 'fitness' }, ...off('today', 'mileage')])).toBe(true)
})
