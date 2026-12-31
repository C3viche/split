import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Account, OwnGroup } from '../account'
import type { Sharing } from '../data'
import { elsewhereText, GroupsPanel, seesText } from './Groups'
import { everything, withTicks } from './kinds'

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
    members: [
        { id: 'mia', displayName: 'Mia', fullName: 'Mia Chen', photo: null, you: true },
        { id: 'eli', displayName: 'Eli', fullName: null, photo: null, you: false },
    ],
    ...extra,
})
const sunday = (extra: Partial<OwnGroup> = {}) => club({ id: 'sunday', name: 'Sunday runners', ...extra })
const text = (html: string) => html.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ')
const viewer = { id: 'mia', name: 'Mia', colorIndex: 0 }
const account = (groups: OwnGroup[]) => ({ groups, hiddenM: 402 }) as Account
const panel = (groups: OwnGroup[], open?: string) =>
    renderToStaticMarkup(
        <GroupsPanel account={account(groups)} viewer={viewer} unit="mi" group={open} open={() => {}} change={async () => true} />,
    )

describe('the list of groups', () => {
    it('starts a new group as new, seeing nothing, and offers the choices', () => {
        const html = panel([club({ chosen: false })])
        expect(text(html)).toContain('New. They see nothing until you choose what to share.')
        expect(html).toContain('Choose what to share')
        expect(html).not.toContain('role="switch"')
        expect(html).not.toContain('See what they see')
    })
    it('says what a group sees, and offers pausing, a look and leaving', () => {
        const sharing: Sharing = { ...nothing, visibility: 'group', categories: ['workouts', 'mileage'] }
        const html = panel([club({ sharing, sees: ['workouts', 'mileage'] })])
        expect(text(html)).toContain('They see your workouts and mileage.')
        expect(html).toMatch(/role="switch"[^>]*aria-checked="true"/)
        expect(html).toContain('See what they see')
        expect(html).toContain('Leave')
        expect(text(html)).toContain('2 people: Eli')
    })
    it('says paused, and that the choices are kept', () => {
        const sharing: Sharing = { ...nothing, visibility: 'group', categories: ['workouts'] }
        const html = panel([club({ sharing, paused: true })])
        expect(text(html)).toContain('Paused. They see nothing until you turn sharing on again. Your choices are kept.')
        expect(html).toMatch(/aria-checked="false"/)
    })
    it('says weekly totals, and everything', () => {
        expect(text(renderToStaticMarkup(<p>{seesText(club({ sharing: { ...nothing, visibility: 'summary_only' } }))}</p>))).toContain(
            'weekly totals and goals',
        )
        const sharing: Sharing = withTicks({ ...nothing, visibility: 'group' }, everything)
        expect(text(renderToStaticMarkup(<p>{seesText(club({ sharing, sees: everything }))}</p>))).toContain('They see everything.')
    })
    it('says who sees more in another group', () => {
        const groups = [club({ elsewhere: [{ name: 'Eli Brooks', group: 'sunday' }] }), sunday()]
        expect(elsewhereText(must(groups[0]), groups)).toBe('Eli is also in Sunday runners and can see more there.')
        expect(
            elsewhereText(
                club({
                    elsewhere: [
                        { name: 'Eli', group: 'sunday' },
                        { name: 'Zoe', group: 'sunday' },
                    ],
                }),
                groups,
            ),
        ).toBe('Eli and Zoe are in another group with you and can see more there.')
    })
    it('says so when there is no group', () => {
        expect(panel([])).toContain('not in a group')
    })
})

function must<T>(value: T | undefined): T {
    if (value === undefined) throw new Error('missing')
    return value
}
