import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Plan, Planners, Session } from './plan'
import { besideOf, besideNote, BesidePicker, BesideTile } from './scheduleBeside'
import { MonthView } from './scheduleMonth'
import { phasesOf, planWeeks } from './scheduleWeeks'

// Fictional athletes and made-up plans.
const mile = 1609.344
const run = (length: number, type?: string): Session => ({ sport: 'run', distanceM: { min: length * mile, max: length * mile }, type })
const kept = { revision: 1, editor: null }
const planners: Planners = [
    { id: 'mia', name: 'Mia Chen', photo: null, canEdit: true },
    { id: 'eli', name: 'Eli Ortiz', photo: null, canEdit: false },
    { id: 'zoe', name: 'Zoe Park', photo: null, canEdit: false },
]
const block = { id: 'b', name: 'Build', start: '2030-01-07', end: '2030-01-27' }
const mine: Plan = {
    ...{ athlete: { id: 'mia', name: 'Mia Chen' }, own: true, canEdit: true, today: '2030-01-16', from: '2029-12-31', to: '2030-12-31' },
    ...{ blocks: [block], weeks: [], days: [{ day: '2030-01-15', sessions: [run(8, 'Recovery')], ...kept }], actual: [], logs: [] },
}
const elis: Plan = {
    ...{ ...mine, athlete: { id: 'eli', name: 'Eli Ortiz' }, own: false, canEdit: false, logs: null },
    blocks: [{ id: 'e', name: 'Spring', start: '2030-01-14', end: '2030-02-24' }],
    days: [
        { day: '2030-01-08', sessions: [run(99)], ...kept },
        { day: '2030-01-15', sessions: [{ ...run(6, 'Long run'), strides: { count: 6, when: 'after', distanceM: 100 } }], ...kept },
        { day: '2030-01-16', sessions: [], ...kept },
        { day: '2030-01-17', sessions: [{ sport: 'gym' }, run(5)], ...kept },
    ],
}
const eli = besideOf(elis, planners)
const words = (html: string) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/[\u00a0\u2060\s]+/g, ' ')
        .trim()
const nothing = () => undefined
const month = (beside?: typeof eli) =>
    renderToStaticMarkup(
        <MonthView
            {...{ beside, phases: phasesOf(planWeeks(mine, block)), month: '2030-01', main: 'run', unit: 'mi', today: mine.today }}
            rights={{ own: true, canEdit: true, shared: true }}
            edits={{ day: nothing, days: nothing, week: nothing }}
        />,
    )

describe('a friend’s plan in one’s own calendar', () => {
    it('has their planned day under one’s own', () => {
        const text = words(month(eli))
        expect(text).toContain('8 mi Recovery')
        expect(text).toContain('Eli: 6 mi Long run + 6 × 100 m strides after')
        expect(text).toContain('Eli: Rest')
        expect(text).toContain('Eli: Gym 5 mi')
        expect(text).toContain('with Eli’s under yours')
    })
    it('leaves out days that are in none of their plans', () => {
        expect(eli.on('2030-01-08')).toBeUndefined()
        expect(words(month(eli))).not.toContain('99')
    })
    it('changes nothing while nobody is chosen', () => {
        expect(month()).not.toMatch(/beside|Eli/)
    })
    it('fits a small tile, where further activities are a number', () => {
        const tile = (day: string) => words(renderToStaticMarkup(<BesideTile beside={eli} day={day} unit="mi" />))
        expect(tile('2030-01-15')).toBe('6')
        expect(tile('2030-01-17')).toBe('5 +1')
        expect(tile('2030-01-08')).toBe('')
    })
    it('lists everyone but the viewer, and nobody', () => {
        const html = renderToStaticMarkup(<BesidePicker {...{ viewer: 'mia', planners }} chosen="eli" choose={nothing} />)
        expect(html.match(/<option/g)).toHaveLength(3)
        expect(html).not.toContain('Mia')
        expect(words(html)).toMatch(/^With Eli/)
        expect(words(renderToStaticMarkup(<BesidePicker {...{ viewer: 'mia', planners }} choose={nothing} />))).toMatch(/^Show with mine/)
        expect(renderToStaticMarkup(<BesidePicker {...{ viewer: 'mia' }} planners={planners.slice(0, 1)} choose={nothing} />)).toBe('')
    })
    it('says why there is nothing to see', () => {
        expect(besideNote({ name: 'Eli', failed: true, beside: undefined, days: [], month: '2030-01' })).toBe(
            'Eli’s plan can’t be opened right now.',
        )
        expect(besideNote({ name: 'Eli', failed: false, beside: eli, days: ['2030-03-04'], month: '2030-03' })).toBe(
            'Eli has nothing planned in March.',
        )
        expect(besideNote({ name: 'Eli', failed: false, beside: eli, days: ['2030-01-15'], month: '2030-01' })).toBe('')
        expect(besideNote({ name: 'Eli', failed: false, beside: undefined, days: [], month: '2030-01' })).toBe('')
    })
})
