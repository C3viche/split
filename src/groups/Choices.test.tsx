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
    it('lists every kind under full workouts, and a map needs workouts', () => {
        const full: Sharing = { ...nothing, visibility: 'group', categories: ['mileage'], maps: ['routes'] }
        const html = choices(club({ sharing: full }))
        for (const kind of everything) expect(html).toContain(`<b>${kindText[kind].label}</b>`)
        expect(html).toContain('Needs Workouts.')
        expect(html).not.toContain('Heatmap')
    })
    it('says how far the start and finish are hidden, in the member’s unit', () => {
        const full: Sharing = { ...nothing, visibility: 'group', categories: ['workouts'], maps: ['routes'] }
        expect(text(choices(club({ sharing: full })))).toContain('The first and last 0.25 miles of each route are hidden.')
    })
    it('says when the start and finish are shown whole, and hides them when it is not known', () => {
        const full: Sharing = { ...nothing, visibility: 'group', categories: ['workouts'], maps: ['routes'] }
        expect(text(choices(club({ sharing: full }), [], 0))).toContain('The start and finish of each route are shown whole.')
        expect(text(choices(club({ sharing: full }), [], null))).toContain('The start and finish of each route are hidden.')
    })
    it('offers to copy only from a group that shares something', () => {
        const html = choices(club(), [sunday({ sharing: { ...nothing, visibility: 'summary_only' } })])
        expect(html).toContain('Copy from Sunday runners')
    })
})
