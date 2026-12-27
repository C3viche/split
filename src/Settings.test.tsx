import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { must } from './testing'
import { Dashboard } from './App'
import { squareCrop, type Account } from './account'
import { Blocks, offeredBlock } from './Blocks'
import { SettingsConflict } from './client'
import { Formulas } from './Formulas'
import { MaxHr } from './MaxHr'
import { lengthUnit, raceBody, RaceForm, remeasured, renamed, shownLength } from './RaceForm'
import type { Race } from './races'
import {
    failureMessage,
    GoalPanel,
    GroupSharing,
    GroupsPanel,
    ManagePanel,
    parseTab,
    PreferencesPanel,
    ProfilePanel,
    SettingsTabs,
    weeklyBody,
} from './Settings'

const account: Account = {
    profile: { displayName: 'Ana', fullName: 'Ana Maria Lopez', photo: null },
    preferences: { unit: 'mi', theme: 'dark' },
    goal: { weeklyDistanceM: 16093.44, races: [{ id: 'race-1', event: 'City 10K', date: '2030-05-01', target: '45:00' }] },
    visibility: 'group',
    admin: false,
    blocks: [],
    maxHr: { set: null, estimate: null },
    formulas: null,
    groups: [
        {
            id: 'g',
            name: 'Hill crew',
            shared: false,
            members: [
                { id: 'athlete-ana', displayName: 'Ana', fullName: 'Ana Maria Lopez', photo: null, you: true },
                { id: 'athlete-bo', displayName: 'Bo', fullName: 'Bo Diaz', photo: '/api/photos/bo', you: false },
            ],
        },
    ],
}
const admin: Account = {
    ...account,
    admin: true,
    people: [
        { id: 'athlete-ana', displayName: 'Ana', email: 'ana@example.com', pending: false },
        { id: 'athlete-bo', displayName: 'Bo', email: 'bo@example.com', pending: false },
        { id: 'athlete-new', displayName: 'Athlete', email: 'new@example.com', pending: true },
    ],
    allGroups: [{ id: 'g', name: 'Hill crew', members: ['athlete-ana', 'athlete-bo'], quiet: [] }],
}
const run = async () => true
// Athlete IDs may appear in markup attributes, never as visible text.
const visible = (html: string) => html.replace(/<[^>]*>/g, ' ')

it('asks about each group only when there are several, or when one was left off', () => {
    const shown = (visibility: Account['visibility'], ...shared: boolean[]) =>
        visible(
            renderToStaticMarkup(
                <GroupSharing
                    run={run}
                    account={{
                        ...account,
                        visibility,
                        groups: shared.map((on, i) => ({ ...must(account.groups[0]), id: 'g' + i, name: 'Crew ' + i, shared: on })),
                    }}
                />,
            ),
        )
    for (const html of [shown('group', true), shown('summary_only', true), shown('private', true), shown('private', false)])
        expect(html).toBe('')
    expect(shown('group', false)).toContain('Share with Crew 0')
    expect(shown('group', false)).toContain('No group is switched on')
    expect(shown('private', true, false)).toContain('still “Only me”')
    expect(shown('group', true, false)).toContain('Share with Crew 1')
    for (const html of [shown('group', true, false), shown('private', false, false)])
        expect(html).not.toMatch(/still “Only me”|No group is switched on/)
    expect(shown('private')).toContain('not in a group yet')
})

it('tells the admin who has not signed in or does not share yet', () => {
    const html = visible(
        renderToStaticMarkup(
            <ManagePanel
                run={run}
                account={{
                    ...admin,
                    allGroups: [
                        {
                            id: 'g',
                            name: 'Hill crew',
                            members: ['athlete-ana', 'athlete-bo', 'athlete-new'],
                            quiet: ['athlete-bo', 'athlete-new'],
                        },
                    ],
                }}
            />,
        ),
    )
    expect(html).toContain('bo@example.com · not sharing yet')
    expect(html).toContain('new@example.com · has not signed in')
    expect(html).not.toContain('ana@example.com ·')
})

it('says how many are missing from a group page, and only there', () => {
    const page = (group: object) =>
        visible(
            renderToStaticMarkup(
                <Dashboard
                    name="Split"
                    demo={false}
                    today="2026-12-23"
                    data={{
                        viewerId: 'a',
                        athletes: [{ id: 'a', name: 'Ana', colorIndex: 6 }],
                        activities: [],
                        goals: [],
                        groups: [{ id: 'g', name: 'Hill crew', athleteIds: ['a'], ...group }],
                    }}
                />,
            ),
        )
    expect(page({ sharing: true, quiet: 1 })).toContain('1 member is not sharing with Hill crew yet.')
    expect(page({ sharing: true, quiet: 2 })).toContain('2 members are not sharing with Hill crew yet.')
    expect(page({ sharing: false, quiet: 0 })).toContain('You are not sharing with Hill crew')
    for (const group of [{ sharing: true, quiet: 0 }, {}]) expect(page(group)).not.toMatch(/ot sharing with/)
})

it('edits display name, full name and picture without showing athlete IDs', () => {
    const html = renderToStaticMarkup(<ProfilePanel account={account} run={run} viewer="athlete-ana" />)
    expect(html).toContain('value="Ana"')
    expect(html).toContain('value="Ana Maria Lopez"')
    expect(html).toContain('type="file"')
    expect(visible(html)).not.toContain('athlete-ana')
    expect(html).not.toContain('Remove picture')
})

const panel = (goal: Account['goal'], today = '2030-03-04') =>
    renderToStaticMarkup(<GoalPanel account={{ ...account, goal }} run={run} viewer="athlete-ana" today={today} />)

it('edits the weekly distance in the chosen unit, and lists races', () => {
    const html = panel(account.goal)
    expect(html).toContain('(mi)')
    expect(html).toContain('value="10"')
    expect(html).toContain('City 10K')
    expect(html).toContain('May 1, 2030 · 6.21 mi · Target 45:00')
    expect(html).toContain('Main race')
    expect(html).not.toContain('Make main')
    expect(visible(html)).not.toContain('race-1')
    expect(panel({ races: [] })).toContain('Add the race you are training for')
})

it('puts the main race first, then the others by day, and past ones apart', () => {
    const race = (event: string, date?: string): Race => ({ id: event, event, ...(date ? { date } : {}) })
    const races = [
        race('Marathon', '2030-06-01'),
        race('Someday'),
        race('Trail', '2030-07-01'),
        race('Tune-up', '2030-04-01'),
        race('Old', '2030-01-01'),
    ]
    const order = (html: string) => [...html.matchAll(/aria-label="Edit ([^"]+)"/g)].map(match => match[1])
    const html = panel({ races })
    expect(order(html)).toEqual(['Marathon', 'Tune-up', 'Trail', 'Someday', 'Old'])
    expect(html).toContain('Past races (1)')
    expect(html).toContain('aria-label="Make Tune-up the main race"')
    expect(html).not.toContain('aria-label="Make Old the main race"')
    // The day after the main race, the next one has taken over.
    expect(order(panel({ races }, '2030-06-02'))).toEqual(['Trail', 'Someday', 'Marathon', 'Tune-up', 'Old'])
})

it('keeps a race that was named from its workout among the past ones, with a way to the workout', () => {
    const past: Race = { id: 'p', event: 'Park 5K', date: '2030-03-04', activity: 'w', afterwards: true }
    const html = panel({ races: [...account.goal.races, past, { id: 'o', event: 'Old', date: '2030-01-01' }] })
    // Even on its own day, which is not over yet.
    expect(html).toContain('Past races (2)')
    expect(html).toContain('aria-label="See the workout of Park 5K"')
    expect(html).not.toMatch(/Make Park 5K the main race|See the workout of Old/)
    // Alone it is not something to train for.
    const alone = panel({ races: [past] })
    expect(alone).toContain('Add the race you are training for')
    expect(alone).not.toContain('Main race')
    expect(alone).toContain('Past races (1)')
    const edited = (race: Race) =>
        renderToStaticMarkup(<RaceForm viewer="a" unit="mi" race={race} close={() => {}} saved={() => {}} />).includes(
            'no longer be linked',
        )
    expect(edited(past)).toBe(true)
    expect(edited(account.goal.races[0]!)).toBe(false)
})

it('stops offering races at the limit', () => {
    const html = panel({ races: Array.from({ length: 20 }, (_, i) => ({ id: 'r' + i, event: 'Race ' + i })) })
    expect(html).toContain('You have 20 races')
    expect(html).not.toContain('Add a race')
})

it('offers stored preferences', () => {
    const html = renderToStaticMarkup(<PreferencesPanel account={account} run={run} />)
    expect(html).toMatch(/aria-pressed="true"[^>]*>Miles/)
    expect(html).toMatch(/aria-pressed="true"[^>]*>Dark/)
})

it('lists group members with full names and no management for members', () => {
    const html = renderToStaticMarkup(<GroupsPanel account={account} />)
    expect(html).toContain('Hill crew')
    expect(html).toContain('Bo Diaz')
    expect(html).toContain('src="/api/photos/bo"')
    expect(visible(html)).not.toContain('athlete-bo')
    expect(html).not.toMatch(/Remove|Delete|Invite/)
})

it('shows each membership as a sharing choice that starts off', () => {
    const html = renderToStaticMarkup(<GroupSharing account={account} run={run} />)
    expect(html).toContain('Share with Hill crew')
    expect(html).not.toContain('checked=""')
})

it('lets the admin manage groups and invitations and names the manual Access step', () => {
    const html = renderToStaticMarkup(<ManagePanel account={admin} run={run} />)
    for (const label of [
        'Create group',
        'Rename',
        'Delete group',
        'Remove',
        'Add to group',
        'Invite',
        'Cloudflare Access',
        'Cancel invitation',
        'new@example.com',
    ])
        expect(html).toContain(label)
    expect(visible(html)).not.toContain('athlete-new')
})

it('shows the management tab to the admin only', () => {
    const tabs = (isAdmin: boolean) => renderToStaticMarkup(<SettingsTabs tab="profile" admin={isAdmin} select={() => {}} />)
    for (const label of ['Profile', 'Goals', 'Privacy', 'Connected accounts', 'Preferences', 'Groups', 'Account'])
        expect(tabs(false)).toContain(label)
    expect(tabs(false)).not.toContain('Manage members')
    expect(tabs(true)).toContain('Manage members')
})

it('reads the settings tab from the address', () => {
    expect(parseTab('#settings/privacy')).toBe('privacy')
    expect(parseTab('#settings')).toBe('profile')
    expect(parseTab('#settings/nonsense')).toBe('profile')
    // A part of a tab.
    expect(parseTab('#settings/goals/max-hr')).toBe('goals')
    expect(parseTab('')).toBeNull()
})

it('crops a centred square', () => {
    expect(squareCrop(400, 200)).toEqual({ x: 100, y: 0, side: 200, size: 200 })
    expect(squareCrop(3000, 4000)).toEqual({ x: 0, y: 500, side: 3000, size: 256 })
})

it('offers Settings from the dashboard and asks a new member to set up a profile', () => {
    const view = (name: string) =>
        renderToStaticMarkup(
            <Dashboard
                name="Split"
                today="2030-03-04"
                demo={false}
                data={{ viewerId: 'a', athletes: [{ id: 'a', name, colorIndex: 6 }], groups: [], activities: [], goals: [] }}
            />,
        )
    expect(view('Athlete')).toContain('aria-label="Settings"')
    expect(view('Athlete')).toContain('Set up your profile')
    expect(view('Ana')).not.toContain('Set up your profile')
})

const race: Race = { id: 'main', event: 'Marathon', date: '2027-04-11', target: '3:10' }
const marathon = { weeklyDistanceM: 80_000, races: [race] }
const training: Account = { ...account, preferences: { unit: 'km', theme: 'dark' }, goal: marathon }

const now = '2026-12-23'

it('offers 16 weeks ending on race day and saves nothing until accepted', () => {
    const spy = vi.fn(run)
    const html = renderToStaticMarkup(<Blocks account={training} run={spy} today={now} />)
    expect(offeredBlock(marathon, [], now)).toEqual({ name: 'Marathon', start: '2026-12-21', end: '2027-04-11' })
    expect(html).toContain('value="2026-12-21"')
    expect(html).toContain('value="2027-04-11"')
    expect(html).toContain('16 weeks')
    expect(html).toContain('Add this block')
    expect(spy).not.toHaveBeenCalled()
})

it('offers no block without a race date or when one already ends on race day', () => {
    const blocks = [{ id: 'b', name: 'Spring', start: '2027-01-04', end: '2027-04-11' }]
    expect(offeredBlock(marathon, blocks, now)).toBeUndefined()
    expect(offeredBlock({ weeklyDistanceM: 80_000, races: [] }, [], now)).toBeUndefined()
    expect(offeredBlock({ races: [{ id: 'x', event: 'Someday' }] }, [], now)).toBeUndefined()
    expect(renderToStaticMarkup(<Blocks account={{ ...training, blocks }} run={run} today={now} />)).not.toContain('Add this block')
})

it('offers no block once race day has passed', () => {
    expect(offeredBlock(marathon, [], '2027-04-11')).toBeDefined()
    expect(offeredBlock(marathon, [], '2027-04-12')).toBeUndefined()
    const next = { id: 'next', event: 'Trail', date: '2027-08-01' }
    expect(offeredBlock({ races: [race, next] }, [], '2027-04-12')).toMatchObject({ name: 'Trail', end: '2027-08-01' })
    expect(renderToStaticMarkup(<Blocks account={training} run={run} today="2027-04-12" />)).not.toContain('Add this block')
})

it('offers no block over weeks another block already covers', () => {
    const covering = (start: string, end: string) => offeredBlock(marathon, [{ id: 'b', name: 'B', start, end }], now)
    expect(covering('2026-11-01', '2026-12-21')).toBeUndefined()
    expect(covering('2027-02-01', '2027-03-01')).toBeUndefined()
    expect(covering('2027-04-11', '2027-05-01')).toBeUndefined()
    expect(covering('2026-11-01', '2026-12-20')).toBeDefined()
    expect(covering('2027-04-12', '2027-05-01')).toBeDefined()
})

it('lists blocks with edit and delete', () => {
    const blocks = [{ id: 'block-1', name: 'Base', start: '2026-06-01', end: '2026-08-30' }]
    const html = renderToStaticMarkup(<Blocks account={{ ...training, blocks }} run={run} />)
    expect(html).toContain('Jun 1, 2026')
    expect(html).toContain('Aug 30, 2026')
    expect(html).toContain('<summary aria-label="Edit Base">Edit</summary>')
    expect(html).toContain('value="2026-06-01"')
    expect(html).toContain('aria-label="Delete Base"')
    expect(html).toContain('Add a block')
    expect(visible(html)).not.toContain('block-1')
})

it('stops offering new blocks at the limit', () => {
    const blocks = Array.from({ length: 50 }, (_, i) => ({ id: 'b' + i, name: 'Block ' + i, start: '2020-01-01', end: '2020-01-01' }))
    const html = renderToStaticMarkup(<Blocks account={{ ...training, blocks }} run={run} />)
    expect(html).toContain('50 blocks')
    expect(html).not.toContain('Add a block')
    expect(html).not.toContain('Add this block')
})

it('says why a block was refused', () => {
    expect(failureMessage('blocks', new SettingsConflict(), 'Failed.')).toBe('Blocks cannot overlap. Change the dates.')
    expect(failureMessage('blocks/b', new SettingsConflict(), 'Failed.')).toBe('Blocks cannot overlap. Change the dates.')
    expect(failureMessage('blocks', Error(), 'Failed.')).toBe('Failed.')
    expect(failureMessage('admin/invite/cancel', new SettingsConflict(), 'Failed.')).toBe('That person has already signed in.')
})

it('prefills the distance of a recognised race and leaves obstacle races blank', () => {
    const { unit } = training.preferences
    const shown = (known: Race) =>
        renderToStaticMarkup(<RaceForm viewer="a" unit={unit} race={known} close={() => {}} saved={() => {}} />).match(
            /<input[^>]*name="distance"[^>]*>/,
        )![0]
    expect(shown(race)).toContain(`value="${shownLength(42195, unit)}"`)
    expect(shown({ ...race, event: 'Spartan Beast' })).toContain('value=""')
    expect(shown({ ...race, raceDistanceM: 42000 })).toContain(`value="${shownLength(42000, unit)}"`)
    const none = { event: '', sport: 'run' as const, length: '', unit: 'mi' as const }
    const named = renamed(none, { event: 'Marathon' }, 'mi')
    expect(named).toEqual({ event: 'Marathon', sport: 'run', length: '26.22', unit: 'mi' })
    expect(renamed(named, { event: '1500 m' }, 'mi')).toEqual({ event: '1500 m', sport: 'run', length: '1500', unit: 'm' })
    expect(renamed(renamed(named, { event: '1500 m' }, 'mi'), { event: 'Marathon' }, 'mi')).toEqual(named)
    expect(renamed(named, { event: 'Spartan' }, 'mi')).toMatchObject({ length: '' })
    expect(renamed({ event: 'City run', sport: 'run', length: '18', unit: 'mi' }, { event: 'Marathon' }, 'mi')).toMatchObject({
        length: '18',
    })
})

it('takes the race distance in miles, kilometres or metres', () => {
    expect([lengthUnit(1500, 'mi'), lengthUnit(42195, 'mi'), lengthUnit(undefined, 'km')]).toEqual(['m', 'mi', 'km'])
    const meters = (length: string, unit: 'mi' | 'km' | 'm', event = 'City run', stored?: number) =>
        raceBody({ date: '', target: '', event, sport: 'run', length, unit }, stored).raceDistanceM
    expect(meters('10', 'mi')).toBeCloseTo(16093.44, 2)
    expect(meters('12.5', 'km')).toBeCloseTo(12500, 6)
    expect(meters('1500', 'm')).toBe(1500)
    // What the field rounds is still saved exactly.
    expect(meters('26.22', 'mi', 'Marathon')).toBe(42195)
    expect(meters('9.94', 'mi', 'City run', 16000)).toBe(16000)
    // A known distance is converted. One typed by hand may have been meant in the new unit.
    expect(remeasured({ event: 'Marathon', sport: 'run', length: '26.22', unit: 'mi' }, 'km')).toMatchObject({
        length: '42.195',
        unit: 'km',
    })
    expect(remeasured({ event: 'City run', sport: 'run', length: '10', unit: 'mi' }, 'km')).toMatchObject({ length: '10', unit: 'km' })
})

it('saves every part of a race, and leaves out what is blank', () => {
    const fields = { event: ' Marathon ', sport: 'run' as const, date: '2027-04-11', target: ' 3:10 ', length: '42', unit: 'km' as const }
    expect(raceBody(fields, 42000)).toEqual({ event: 'Marathon', date: '2027-04-11', target: '3:10', raceDistanceM: 42000 })
    expect(raceBody({ ...fields, length: '' }, 42000)).not.toHaveProperty('raceDistanceM')
    expect(raceBody({ event: 'Spartan', sport: 'run', date: '', target: ' ', length: '', unit: 'km' })).toEqual({ event: 'Spartan' })
    expect(raceBody({ ...fields, sport: 'swim' })).toMatchObject({ sport: 'swim' })
})

it('fills in the distance a sport gives a name, and keeps one that was typed', () => {
    const run = renamed({ event: '', sport: 'run', length: '', unit: 'km' }, { event: 'Ironman Nice' }, 'km')
    expect(run.length).toBe('')
    expect(renamed(run, { sport: 'swim' }, 'km')).toMatchObject({ sport: 'swim', length: '3.8', unit: 'km' })
    expect(renamed({ ...run, length: '3.9' }, { sport: 'swim' }, 'km')).toMatchObject({ length: '3.9' })
    expect(renamed(renamed(run, { sport: 'swim' }, 'km'), { sport: 'ride' }, 'km').length).toBe('180.2')
    expect(renamed(renamed({ ...run, event: 'Lake 5K' }, { sport: 'swim' }, 'km'), { sport: 'ride' }, 'km').length).toBe('')
})

it('keeps the exact weekly distance unless it was edited', () => {
    expect(weeklyBody('10', 16100, 'mi')).toEqual({ weeklyDistanceM: 16100 })
    expect(weeklyBody('90', 80_000, 'km')).toEqual({ weeklyDistanceM: 90_000 })
    expect(weeklyBody('', 80_000, 'km')).toEqual({ weeklyDistanceM: null })
})

describe('max heart rate', () => {
    const show = (maxHr: Account['maxHr']) => renderToStaticMarkup(<MaxHr account={{ ...account, maxHr }} run={run} />)
    const input = (html: string) => html.match(/<input[^>]*name="max"[^>]*>/)![0]

    it('is prefilled with the estimate to confirm or correct', () => {
        const html = show({ set: null, estimate: 186 })
        expect(input(html)).toContain('value="186"')
        expect(input(html)).toMatch(/min="100".*max="220"/)
        expect(html).toContain('Automatic')
        expect(html).toMatch(/too low if you have not run hard/)
        expect(html).not.toContain('Use automatic')
    })

    it('shows the athlete’s own beside the estimate, with a way back', () => {
        const html = show({ set: 194, estimate: 186 })
        expect(input(html)).toContain('value="194"')
        expect(html).toContain('186 bpm')
        expect(html).toContain('Use automatic')
    })

    it('starts empty, and says why, without an estimate', () => {
        const html = show({ set: null, estimate: null })
        expect(input(html)).toContain('value=""')
        expect(html).toContain('two workouts')
        expect(html).not.toMatch(/null|NaN/)
    })
})

describe('formulas', () => {
    const show = (formulas: Account['formulas']) => renderToStaticMarkup(<Formulas account={{ ...account, formulas }} run={run} />)
    const chosen = (html: string) => html.match(/aria-pressed="true"[^>]*>([^<]+)</)![1]

    it('offers women’s, men’s or neither, and says what the choice changes', () => {
        expect(chosen(show(null))).toBe('Not set')
        expect(chosen(show('women'))).toBe('Women’s')
        expect(chosen(show('men'))).toBe('Men’s')
        const text = visible(show(null))
        expect(text).toMatch(/training load/)
        expect(text).toMatch(/Only you can see this/)
        expect(text).toMatch(/Not set uses the men’s/)
    })
})
