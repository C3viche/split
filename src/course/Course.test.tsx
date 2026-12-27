import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { mockProgress } from '../mock'
import { Course } from './Course'

vi.stubGlobal('matchMedia', () => ({ matches: false }))
const today = '2026-12-21'
const render = (sample?: Parameters<typeof Course>[0]['sample']) =>
    renderToStaticMarkup(
        <Course
            viewer="mia"
            today={today}
            athletes={[{ id: 'mia', name: 'Mia Chen', colorIndex: 2 }]}
            unit="mi"
            loader={async (_, id) => mockProgress(today, id ?? 'mia')}
            sample={sample}
            back={null}
        />,
    )

it('shows a race on the course its name leads to', () => {
    const html = render({ athleteId: 'mia', event: 'London Marathon', date: '2027-03-01' })
    expect(html).toContain('London Marathon')
    expect(html).not.toContain('On the course of')
    expect(html).toContain('Week 7 of 16')
})
it('says when another course stands in, and keeps one that was picked', () => {
    expect(render({ athleteId: 'mia', event: 'Paris Marathon', date: '2027-03-01' })).toContain('On the course of the Boston Marathon')
    expect(render({ athleteId: 'mia', event: 'Paris Marathon', date: '2027-03-01', course: 'rennsteig' })).toContain(
        'On the course of the Rennsteig Marathon',
    )
})
it('says which part of a longer course a shorter race is run on', () => {
    expect(render({ athleteId: 'mia', event: 'Town 10K', date: '2027-03-01', course: 'london' })).toContain(
        'On the last 6.2 miles of the London Marathon',
    )
})
it('asks for a race when there is none, and waits for the account of a member', () => {
    const html = render({ athleteId: 'mia' })
    expect(html).toContain('No race yet')
    expect(html).toContain('Add a race')
    expect(html).not.toContain('week 1')
    expect(render()).toContain('Building your course')
})
