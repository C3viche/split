import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { FriendDay, FriendPlan, PlanSharing } from './friendPlans'
import { WhosePlan } from './PlanFriends'
import { GroupPlansBody } from './planFriendsGroup'
import { sharedWith, SharingForm } from './planFriendsSharing'

const words = (markup: string) =>
    markup
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .replace(/ ([.,:’])/g, '$1')
const club = (plans: boolean) => ({ id: 'club', name: 'Training club', plans })
const other = (plans: boolean) => ({ id: 'other', name: 'Trail friends', plans })
const sharing = (extra: Partial<PlanSharing> = {}): PlanSharing => ({
    ...{ helpers: [], candidates: [] },
    groups: [club(false), other(false)],
    ...extra,
})

describe('whose plan is open', () => {
    it('names the viewer first, and marks in words whose plan they can change', () => {
        const planners = [
            { id: 'mia', name: 'Mia Chen', photo: null, canEdit: true },
            { id: 'eli', name: 'Eli Brooks', photo: null, canEdit: false },
            { id: 'zoe', name: 'Zoe Grant', photo: null, canEdit: true },
        ]
        const html = renderToStaticMarkup(<WhosePlan planners={planners} viewer="mia" current="eli" open={() => {}} />)
        const buttons = html.split('<button').slice(1)
        expect(buttons.map(words).map(text => text.includes('you can change this plan'))).toEqual([false, false, true])
        expect(buttons.map(button => button.includes('aria-pressed="true"'))).toEqual([false, true, false])
        expect(words(html)).toContain('You')
    })
})

describe('sharing', () => {
    it('says in a line who sees the plans', () => {
        const helper = { id: 'eli', name: 'Eli Brooks', photo: null, together: true }
        expect(sharedWith(sharing())).toBe('Only you can see your plans.')
        expect(sharedWith(sharing({ helpers: [helper] }))).toBe('Only you and your helpers can see your plans.')
        expect(sharedWith(sharing({ helpers: [{ ...helper, together: false }] }))).toBe('Only you can see your plans.')
        expect(sharedWith(sharing({ groups: [club(true), other(false)] }))).toBe('Your plans are shared with Training club.')
        expect(sharedWith(sharing({ groups: [club(true), other(true)] }))).toBe(
            'Your plans are shared with Training club and Trail friends.',
        )
    })
    it('says for every group whether it sees the plans, and links to its choices', () => {
        const html = renderToStaticMarkup(
            <SharingForm sharing={sharing({ groups: [club(true), other(false)] })} busy={false} act={() => {}} />,
        )
        expect([...html.matchAll(/<b>([^<]+)<\/b><small>([^<]+)<\/small>/g)].map(([, name, says]) => [name, says])).toEqual([
            ['Training club', 'Can look at your plans.'],
            ['Trail friends', 'Cannot see your plans.'],
        ])
        expect([...html.matchAll(/href="([^"]+)"/g)].map(([, href]) => href)).toEqual(['#settings/groups/club', '#settings/groups/other'])
        expect(words(html)).not.toContain('profile is closed')
    })
    it('says what a helper can and cannot do, before one is chosen', () => {
        const candidates = [{ id: 'eli', name: 'Eli Brooks', photo: null }]
        const text = words(renderToStaticMarkup(<SharingForm sharing={sharing({ candidates })} busy={false} act={() => {}} />))
        expect(text).toContain('A helper can see and change all your plans')
        expect(text).toContain('cannot see your training beyond what you share')
        expect(text).toContain('never your notes')
        expect(text).toContain('Let them help')
    })
})

describe('a group’s plans', () => {
    /** A Thursday. */
    const today = '2030-03-14'
    const km = (value: number) => ({ min: value * 1000, max: value * 1000 })
    const day = (date: string, plannedKm: number, doneKm?: number): FriendDay => ({
        day: date,
        planned: { sports: [{ sport: 'run', distanceM: km(plannedKm), durationSec: null }], gym: false, other: false },
        done: doneKm === undefined ? [] : [{ sport: 'run', distanceM: doneKm * 1000, durationSec: 1 }],
        gym: false,
    })
    const block = { name: 'Spring', start: '2030-03-04', end: '2030-04-28' }
    const person = (id: string, name: string, extra: Partial<FriendPlan> = {}): FriendPlan => ({
        ...{ id, name, photo: null, you: false, canEdit: false, trained: true, block, weeks: [] },
        days: [day('2030-03-12', 10, 9.5), day('2030-03-13', 10), day('2030-03-15', 10)],
        ...extra,
    })
    const view = (people: FriendPlan[]) =>
        words(
            renderToStaticMarkup(
                <GroupPlansBody
                    plans={{ group: 'club', today, from: '2030-02-11', to: '2030-04-14', people }}
                    group="Training club"
                    unit="km"
                    open={() => {}}
                />,
            ),
        )
    const mia = person('mia', 'Mia Chen', { you: true })

    it('leads with the percent of the plan, with planned and done beside it', () => {
        const text = view([mia, person('eli', 'Eli Brooks')])
        expect(text).toContain('32% 9.5 / 30.0 km')
        expect(text).toContain('Done: 9.5 / 10.0 km')
        expect(text).toContain('Nothing recorded: Planned 10.0 km')
        expect(text).toContain('To do: Planned 10.0 km')
        // The week and the build are two things: only until now for the second.
        expect(text).toContain('48% of plan so far')
        expect(text).toContain('Spring, day 11 of 56')
    })
    it('shows the plan alone of someone whose training is not shared, and says so', () => {
        const dev = person('dev', 'Dev Shah', { trained: false, days: [day('2030-03-12', 7), day('2030-03-15', 8)] })
        const text = view([mia, dev])
        const row = text.slice(text.indexOf('Dev Shah'), text.indexOf('MC Open', text.indexOf('Dev Shah')))
        expect(row).toContain('Not shared 15.0 km planned')
        expect(row).not.toMatch(/Missed|To do|%/)
    })
    it('does not hint at anyone when no one else’s plan is open', () => {
        expect(view([mia])).toBe(' Plans that members of Training club share with you will appear here. ')
    })
})
