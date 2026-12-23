import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { categories, defaultCategories, type Category } from './data'
import { chosen, SharingChoices, SharingForm } from './Sharing'
import { quantities } from './WorkoutDetail'

const boxes = (html: string) => [...html.matchAll(/<input[^>]*type="checkbox"[^>]*>/g)].map(([input]) => ({
    name: /name="(\w+)"/.exec(input)![1], value: /value="(\w+)"/.exec(input)?.[1], checked: input.includes('checked=""'),
}))
const profile = (visibility: 'private' | 'summary_only' | 'group') => ({athleteId: 'mia', revision: 'r', confirmed: false,
    tokens: [], settings: {visibility, shareRoutes: false, categories: defaultCategories, privacyZoneRadiusM: 300}})

describe('the sharing list', () => {
    const html = renderToStaticMarkup(<SharingChoices ticked={defaultCategories} routes={false}/>)

    it('shows every category and the route map switch at once, under a few headings', () => {
        expect(boxes(html).map(box => box.value ?? box.name)).toEqual([...categories, 'routes'])
        expect(html.match(/<legend>[^<]*<\/legend>/g)).toEqual(
            ['Training', 'Performance', 'Heart and recovery', 'Maps'].map(name => `<legend>${name}</legend>`))
        for (const label of ['Workouts', 'Mileage', 'Goal and blocks', 'LT1', 'LT2', 'VO2max', 'Race predictions',
            'Fitness', 'Heart rate', 'Resting heart rate', 'HRV and sleep', 'Route maps'])
            expect(html).toContain(`<b>${label}</b>`)
        expect(html).not.toContain('<details')
    })

    it('ticks what is chosen and says what a hidden item still does', () => {
        expect(boxes(html).filter(box => !box.checked).map(box => box.value ?? box.name))
            .toEqual(['restingHr', 'hrvSleep', 'routes'])
        expect(html).toContain('Hidden data still feeds your estimates')
        // Unticking a total cannot hide the sessions it came from.
        expect(html).toContain('Single workouts still show their own while Workouts is ticked')
    })

    it('reads the ticks back from the form', () => {
        const form = new FormData()
        form.append('category', 'lt2')
        form.append('category', 'workouts')
        expect(chosen(form)).toEqual({categories: ['lt2', 'workouts'], shareRoutes: false})
        form.set('routes', 'on')
        expect(chosen(form).shareRoutes).toBe(true)
    })
})

describe('the one-time confirmation', () => {
    const render = (visibility: 'private' | 'summary_only' | 'group') =>
        renderToStaticMarkup(<SharingForm profile={profile(visibility)} busy={false} save={() => {}} later={() => {}}/>)

    it('shows the same list with the current level and nothing shared until confirmed', () => {
        for (const level of ['private', 'summary_only', 'group'] as const) {
            const html = render(level)
            expect(boxes(html)).toHaveLength(categories.length + 1)
            expect(html).toContain('Until you confirm, your groups see nothing new.')
            expect(html).toContain('>Confirm</button>')
            expect(html).toContain('Not now')
        }
        expect(render('private')).toContain('only you can see your training')
        expect(render('summary_only')).toContain('weekly totals and goals')
        expect(render('group')).toContain('your full workouts')
    })
})

it('says a trace is hidden rather than never recorded', () => {
    const run = {id: 'r', athleteId: 'eli', source: 'garmin' as const, sport: 'road_run' as const,
        startTimeUtc: '2026-12-01T00:00:00.000Z', tzOffsetMinutes: 0, durationSec: 60}
    const empty = (hidden?: Category[]) => quantities(run, 'km', {id: 'eli', name: 'Eli Brooks', colorIndex: 1, hidden})
        .find(q => q.label === 'Heart rate')!.empty
    expect(empty(['heartRate'])).toBe('Eli Brooks does not share heart rate.')
    expect(empty()).toContain('No heart rate recorded')
})
