import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { categories, defaultCategories, type Category } from './data'
import { chosen, SharingChoices, SharingForm } from './Sharing'
import { quantities } from './WorkoutDetail'

const boxes = (html: string) =>
    [...html.matchAll(/<input[^>]*type="checkbox"[^>]*>/g)].map(([input]) => ({
        name: /name="(\w+)"/.exec(input)![1],
        value: /value="(\w+)"/.exec(input)?.[1],
        checked: input.includes('checked=""'),
    }))
const profile = (visibility: 'private' | 'summary_only' | 'group') => ({
    athleteId: 'mia',
    revision: 'r',
    confirmed: false,
    tokens: [],
    settings: { visibility, shareRoutes: false, categories: defaultCategories, privacyZoneRadiusM: 300 },
})

describe('the sharing list', () => {
    const html = renderToStaticMarkup(<SharingChoices ticked={defaultCategories} routes={false} />)

    it('shows every category and the route map switch at once, under a few headings', () => {
        expect(boxes(html).map(box => box.value ?? box.name)).toEqual([...categories, 'routes'])
        expect(html.match(/<legend>[^<]*<\/legend>/g)).toEqual(
            ['Training', 'Performance', 'Heart and recovery', 'Maps'].map(name => `<legend>${name}</legend>`),
        )
        for (const label of [
            'Workouts',
            'Mileage',
            'Goal and blocks',
            'LT1',
            'LT2',
            'VO2max',
            'Race predictions',
            'Fitness',
            'Heart rate',
            'Resting heart rate',
            'HRV and sleep',
            'Route maps',
        ])
            expect(html).toContain(`<b>${label}</b>`)
        expect(html).not.toContain('<details')
    })

    it('ticks what is chosen and says what a hidden item still does', () => {
        expect(
            boxes(html)
                .filter(box => !box.checked)
                .map(box => box.value ?? box.name),
        ).toEqual(['restingHr', 'hrvSleep', 'routes'])
        expect(html).toContain('Hidden data still feeds your estimates')
        // Unticking a total cannot hide the sessions it came from.
        expect(html).toContain('Single workouts still show their own while Workouts is ticked')
    })

    it('reads the ticks back from the form', () => {
        const form = new FormData()
        form.append('category', 'lt2')
        form.append('category', 'workouts')
        expect(chosen(form)).toEqual({ categories: ['lt2', 'workouts'], shareRoutes: false })
        form.set('routes', 'on')
        expect(chosen(form).shareRoutes).toBe(true)
    })
})

describe('the sharing question', () => {
    const group = (name: string, shared: boolean) => ({ id: name, name, shared, members: [] })
    const render = (visibility: 'private' | 'summary_only' | 'group', ...groups: ReturnType<typeof group>[]) =>
        renderToStaticMarkup(<SharingForm profile={profile(visibility)} groups={groups} busy={false} save={() => {}} later={() => {}} />)
    const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([^<]*)/g)].map(match => match[1])

    it('says outright whether answering shares anything', () => {
        // The switch alone shares nothing at "Only me", so both cases still ask.
        for (const shared of [false, true]) {
            const html = render('private', group('Club', shared))
            expect(html).toContain('Club cannot see your training yet.')
            expect(buttons(html)).toEqual(['Share with Club', 'Keep private', 'Not now'])
        }
        expect(buttons(render('group', group('Club', true), group('Crew', false)))).toEqual([
            'Share with Crew',
            'Leave as it is',
            'Not now',
        ])
        expect(render('summary_only', group('Club', false))).toContain('Sharing shows your weekly totals and goals')
    })
    it('only confirms the list when there is nobody new to share with', () => {
        expect(buttons(render('group', group('Club', true)))).toEqual(['Confirm', 'Not now'])
        expect(render('group', group('Club', true))).toContain('Your groups see your full workouts')
        expect(buttons(render('private'))).toEqual(['Confirm', 'Not now'])
        expect(render('private')).toContain('not in a group yet')
    })
    it('shows the same list either way', () => {
        for (const html of [render('private'), render('private', group('Club', false)), render('group', group('Club', true))])
            expect(boxes(html)).toHaveLength(categories.length + 1)
    })
    it('counts many groups instead of naming them', () =>
        expect(render('private', ...'abcd'.split('').map(name => group(name, false)))).toContain('Your 4 groups cannot see'))
})

it('says a trace is hidden rather than never recorded', () => {
    const run = {
        id: 'r',
        athleteId: 'eli',
        source: 'garmin' as const,
        sport: 'road_run' as const,
        startTimeUtc: '2026-12-01T00:00:00.000Z',
        tzOffsetMinutes: 0,
        durationSec: 60,
    }
    const empty = (hidden?: Category[]) =>
        quantities(run, 'km', { id: 'eli', name: 'Eli Brooks', colorIndex: 1, hidden }).find(q => q.label === 'Heart rate')!.empty
    expect(empty(['heartRate'])).toBe('Eli Brooks does not share heart rate.')
    expect(empty()).toContain('No heart rate recorded')
})
