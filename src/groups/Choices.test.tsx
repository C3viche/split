import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { OwnGroup } from '../account'
import type { Sharing } from '../data'
import { Choices } from './Choices'
import { everything, kindText } from './kinds'

const nothing: Sharing = { visibility: 'private', categories: [], maps: [], plans: false }
const club = (extra: Partial<OwnGroup> = {}): OwnGroup => ({
    id: 'club',
    name: 'Training club',
    sharing: nothing,
    sees: [],
    paused: false,
    chosen: true,
    revision: 'r1',
    elsewhere: [],
    members: [{ id: 'mia', displayName: 'Mia', fullName: 'Mia Chen', photo: null, you: true }],
    ...extra,
})
const sunday = (extra: Partial<OwnGroup> = {}) => club({ id: 'sunday', name: 'Sunday runners', ...extra })
const text = (html: string) => html.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ')

describe('the choices of one group', () => {
    const choices = (group: OwnGroup, others: OwnGroup[] = [], hidden: number | null = 402) =>
        renderToStaticMarkup(
            <Choices viewer="mia" group={group} others={others} unit="mi" name="Mia" hidden={hidden} save={() => {}} cancel={() => {}} />,
        )
    it('shows the three levels and no ticks while the level is below full workouts', () => {
        const html = choices(club())
        expect(text(html)).toContain('NothingWeekly totalsFull workouts')
        expect(html).not.toContain('type="checkbox"')
        expect(html).toContain('disabled=""')
    })
    it('lets someone who never chose settle for what is ticked already', () => {
        const old: Sharing = { ...nothing, visibility: 'group', categories: ['workouts'] }
        expect(choices(club({ sharing: old }))).toContain('disabled=""')
        expect(choices(club({ sharing: old, chosen: false }))).not.toContain('disabled=""')
    })
    it('lists every tick under full workouts, and the maps apart, whatever the level', () => {
        const full: Sharing = { ...nothing, visibility: 'group', categories: ['mileage'] }
        const html = choices(club({ sharing: full }))
        for (const kind of everything.filter(kind => kind !== 'heatmap' && kind !== 'routes'))
            expect(html).toContain(`<b>${kindText[kind].label}</b>`)
        for (const sharing of [nothing, full]) expect(text(choices(club({ sharing })))).toContain('MapsNothing')
    })
    it('offers nothing, a heatmap, or a heatmap and routes, and routes need workouts', () => {
        const none = text(choices(club()))
        expect(none).toContain('NothingThey see no map of yours.')
        expect(none).toContain('HeatmapEvery street you went along in the last 12 months')
        expect(none).toContain('Heatmap and routesNeeds full workouts, with Workouts ticked.')
        const full: Sharing = { ...nothing, visibility: 'group', categories: ['workouts'] }
        expect(text(choices(club({ sharing: full })))).not.toContain('Needs full workouts')
    })
    it('says plainly that a heatmap shows the streets around home, as soon as one is chosen', () => {
        expect(text(choices(club()))).not.toContain('around your home')
        const heat: Sharing = { ...nothing, maps: ['heatmap'] }
        expect(text(choices(club({ sharing: heat })))).toContain(
            'The heatmap shows every street you went along, the ones around your home too. Hiding the start and finish of routes does not change that.',
        )
    })
    it('keeps route maps alone as a choice for someone who had them, until they change it', () => {
        const before: Sharing = { ...nothing, visibility: 'group', categories: ['workouts'], maps: ['routes'] }
        const html = choices(club({ sharing: before }))
        expect(text(html)).toContain('Route maps only')
        expect(html).toMatch(/type="radio"[^>]*checked=""[^>]*\/><span><b>Route maps only/)
        expect(text(choices(club()))).not.toContain('Route maps only')
    })
    it('says when the start and finish are shown whole, and hides them when it is not known', () => {
        const full: Sharing = { ...nothing, visibility: 'group', categories: ['workouts'], maps: ['heatmap', 'routes'] }
        expect(text(choices(club({ sharing: full }), [], 0))).toContain('The start and finish of each route are shown whole.')
        expect(text(choices(club({ sharing: full }), [], null))).toContain('The start and finish of each route are hidden.')
    })
    it('offers to copy only from a group that shares something', () => {
        const html = choices(club(), [sunday({ sharing: { ...nothing, visibility: 'summary_only' } })])
        expect(html).toContain('Copy from Sunday runners')
    })
})
