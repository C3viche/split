import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { Dashboard } from './App'

const view = (goal: Record<string, unknown>) =>
    renderToStaticMarkup(
        <Dashboard
            name="Split"
            today="2030-03-04"
            demo={false}
            data={{
                viewerId: 'a',
                athletes: [{ id: 'a', name: 'Runner', colorIndex: 6, photo: '/api/photos/x' }],
                groups: [],
                activities: [],
                goals: [{ athleteId: 'a', weeklyDistanceM: 40000, ...goal }],
            }}
        />,
    )

it('shows a weekly goal without a race, and the profile picture', () => {
    const html = view({})
    expect(html).toContain('No upcoming race')
    expect(html).toContain('40')
    expect(html).toContain('Weekly progress')
    expect(html).not.toContain('Target <b>')
    expect(html).toContain('src="/api/photos/x"')
})

it('counts down to a race', () => {
    const html = view({ event: 'Marathon', date: '2030-03-14', target: '3:05' })
    expect(html).toContain('10 days')
    expect(html).toContain('3:05')
})

it('shows a race without a weekly distance, a date or a target', () => {
    const html = view({ event: 'Spartan', weeklyDistanceM: undefined })
    expect(html).toContain('Spartan')
    expect(html).not.toContain('Spartan ·')
    expect(html).not.toMatch(/Weekly progress|Target <b>|NaN|undefined/)
    expect(view({ event: 'Spartan', target: '1:45:00', weeklyDistanceM: undefined })).toContain('Target <b>')
})

it('lists the races around the main one, and says which comes next', () => {
    const others = [{ event: 'Hill 10K', date: '2030-03-05' }, { event: 'Trail 50K', date: '2030-09-01' }, { event: 'Someday' }]
    const text = (goal: Record<string, unknown>) => view(goal).replace(/<[^>]+>/g, '')
    const html = text({ event: 'Marathon', date: '2030-04-14', others })
    expect(html).toContain('Next: Hill 10K · 1 day')
    expect(html).toContain('Also: Trail 50K · 181 days')
    expect(html).toContain('1 more')
    expect(text({ event: 'Marathon', date: '2030-03-05', others: others.slice(1) })).toMatch(/Also: Trail 50K.*Also: Someday/)
    expect(text({ event: 'Marathon', date: '2030-03-14' })).not.toMatch(/Next:|Also:/)
})
