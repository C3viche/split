import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { Actual, Plan, Session } from './plan'
import { todayCard } from './Today'

const today = '2026-12-27'
const run: Session = { sport: 'run', distanceM: { min: 6000, max: 6000 }, type: 'Easy' }
const logged: Actual = {
    day: today,
    sport: 'run',
    count: 1,
    distanceM: 3000,
    durationSec: 900,
    avgHr: null,
    logged: false,
    strength: false,
}
const readings = [{ label: 'Sleep last night', date: today, value: '7h 30m', comparison: 'Usual 7h 20m' }]
function plan(sessions?: Session[], actual: Actual[] = []): Plan {
    return {
        today,
        from: today,
        to: today,
        athlete: { id: 'mia', name: 'Mia Chen' },
        own: true,
        canEdit: true,
        blocks: [{ name: 'Race build', id: 'a', start: today, end: today }],
        days: sessions ? [{ day: today, sessions, revision: 1, editor: null }] : [],
        weeks: [],
        logs: [],
        actual,
    }
}
const props = { today, unit: 'km' as const, name: 'Mia', tone: 'teal', readings, failed: false, retry: async () => {}, open: () => {} }
const show = (data?: Plan) => renderToStaticMarkup(todayCard({ ...props, plan: data }))
const words = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')

it('omits an empty card before the grid assigns space, but keeps readings without a plan', () => {
    expect(todayCard({ ...props, readings: [], plan: plan() })).toBeUndefined()
    expect(show(plan())).toContain('Nothing planned')
    expect(words(show(plan()))).toContain('7 h 30 m')
    expect(show(plan())).toContain('Usual 7h 20m')
    expect(show(plan())).toContain('href="#progress"')
    expect(show(plan())).toContain('href="#schedule"')
    const only = renderToStaticMarkup(todayCard({ ...props, readings: [], plan: plan([]) }))
    expect(only).toContain('Rest day')
    expect(only).toContain('No sessions scheduled')
    expect(only).not.toContain('Your readings')
})
it('keeps load and retry states distinct from no plan', () => {
    expect(show()).toContain('Loading')
    const html = renderToStaticMarkup(todayCard({ ...props, failed: true }))
    expect(html).toContain('Try again')
    expect(words(html)).toContain('7 h 30 m')
    expect(html).not.toContain('Nothing planned')
})
it('shows rest and the extra run together', () => {
    const html = show(plan([], [logged]))
    expect(html).toContain('Rest day')
    expect(html).toContain('3 km')
    expect(html).toContain('Not in the plan')
    expect(html).not.toContain('No sessions scheduled')
})
it('describes strides and aggregates two runs without claiming which is done', () => {
    const html = show(plan([{ ...run, strides: { count: 6, distanceM: 100, when: 'after' } }, run], [logged]))
    expect(html).toContain('6 × 100 m strides after')
    expect(html).toContain('9 km to go')
    expect(html).not.toContain('Done')
})
it('says what remains after the run of a double, including a typed gym session', () => {
    const data = plan([run, { sport: 'gym' }], [{ ...logged, distanceM: 6000 }])
    expect(words(show(data))).toMatch(/6 km Easy Done gym To do/)
    expect(show(data)).toContain('6 km')
    data.logs = [{ day: today, gym: 'Legs' }]
    expect(show(data)).toContain('Done')
    expect(show(data)).not.toMatch(/to go|To do/)
})
it('leaves a day outside the active block out of the plan', () => {
    const data = plan([run])
    data.blocks = []
    expect(show(data)).toContain('Nothing planned')
})
it('says how far each part of a double is when the sports differ', () => {
    const ride: Session = { sport: 'ride', distanceM: { min: 20000, max: 20000 } }
    expect(words(show(plan([run, ride], [logged])))).toMatch(/6 km Easy 3 km to go 20 km ride To do 3 km run logged/)
    // Two runs and the gym: only the gym can be told apart.
    const html = words(show(plan([run, run, { sport: 'gym' }], [logged])))
    expect(html).toMatch(/6 km Easy 6 km Easy gym To do 3 km run logged 9 km to go/)
})
it('explains missing comparisons once', () => {
    const few = [
        { label: 'Sleep last night', date: today, value: '7h 30m', recorded: '3 nights recorded' },
        { label: 'Resting HR', date: today, value: '48 bpm', recorded: '3 days of resting HR recorded' },
    ]
    const html = renderToStaticMarkup(todayCard({ ...props, readings: few, plan: plan([run]) }))
    expect(html).toContain('3 nights recorded. More readings needed to compare.')
    expect(html).not.toContain('3 days of')
    expect(show(plan([run]))).not.toContain('More readings')
})
it('keeps the method and the retry outside the links that open the pages', () => {
    const html = renderToStaticMarkup(todayCard({ ...props, failed: true }))
    for (const link of html.match(/<a [^]*?<\/a>/g) ?? []) expect(link).not.toContain('<button')
    expect(html.match(/<a /g)).toHaveLength(2)
    expect(html.match(/<button/g)).toHaveLength(2)
})
const fitness = { label: 'Fitness', date: today, value: '54', comparison: 'Up 4 in 12 weeks' }
const watch = [
    ...readings,
    { label: 'HRV · 7d avg', date: today, value: '61 ms', comparison: 'Usual 52–68 ms' },
    { label: 'Resting HR', date: today, value: '48 bpm', comparison: 'Usual 50 bpm' },
]
const card = (changes: object) => renderToStaticMarkup(todayCard({ ...props, plan: plan([run]), ...changes }))
it('shows fitness beside the readings of a watch, and alone without them', () => {
    const all = card({ readings: [...watch, fitness] })
    expect(all.match(/<dt/g)).toHaveLength(4)
    expect(words(all)).toMatch(/Resting HR 48 bpm Usual 50 bpm Fitness 54 Up 4 in 12 weeks/)
    expect(all).toContain('data-four="now"')
    const alone = card({ readings: [fitness] })
    expect(alone).toContain('Your readings')
    expect(alone.match(/<dt/g)).toHaveLength(1)
    expect(alone).not.toContain('data-four')
})
it('keeps the place of a fourth reading while Progress loads and when it has none', () => {
    const loading = card({ readings: watch, room: 'loading' })
    expect(loading).toContain('data-four="now"')
    expect(words(loading)).toMatch(/Fitness Loading…/)
    const empty = card({ readings: watch, room: 'empty' })
    expect(empty).toContain('data-four="room"')
    expect(empty).not.toContain('Fitness')
    expect(card({ readings: watch })).not.toContain('data-four')
})
it('has readings to wait for while only fitness may come, and none once it does not', () => {
    expect(words(card({ readings: [], room: 'loading' }))).toMatch(/Your readings .*Fitness Loading…/)
    expect(card({ readings: [], room: 'empty' })).not.toContain('Your readings')
    expect(todayCard({ ...props, readings: [], room: 'loading', plan: plan() })).toBeDefined()
    expect(todayCard({ ...props, readings: [], room: 'empty', plan: plan() })).toBeUndefined()
})
