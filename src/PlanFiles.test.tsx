import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Plan, Planners } from './plan'
import { PlanFiles } from './PlanFiles'
import { firstChoice } from './planSheetExportForm'
import { contents, outcome, PlanRow, savedText } from './planSheetImportForm'
import type { FoundPlan } from './planSheetRead'
import { changes, drafts, ready, type Choice, type Edit } from './planSheetSave'
import { must } from './testing'

const miles = (n: number) => ({ min: n * 1609.344, max: n * 1609.344 })
const found = (more: Partial<FoundPlan> = {}): FoundPlan => ({
    ...{
        tabs: ['Spring'],
        name: 'Spring',
        person: 'Mia Lee',
        start: '2030-01-07',
        end: '2030-01-20',
        unsure: [],
        planOnly: false,
        worded: 0,
    },
    days: [
        {
            ...{ day: '2030-01-08', plan: { sessions: [{ sport: 'run', distanceM: miles(9) }] }, log: { note: 'Fine' } },
            typed: [{ sport: 'run', distanceM: 1609.344 * 9.1 }],
        },
        { day: '2030-01-19', plan: { sessions: [] }, log: {}, typed: [] },
    ],
    weeks: [{ week: '2030-01-07', plan: { goals: { run: miles(30) } } }],
    ...more,
})
const planners: Planners = [
    { id: 'mia', name: 'Mia', photo: null, canEdit: true },
    { id: 'eli', name: 'Eli', photo: null, canEdit: true },
    { id: 'zoe', name: 'Zoe', photo: null, canEdit: false },
]
const plan: Plan = {
    athlete: { id: 'mia', name: 'Mia' },
    ...{ own: true, canEdit: true, today: '2030-01-10', from: '2030-01-01', to: '2030-02-01', blocks: [], days: [], weeks: [] },
    ...{ actual: [], logs: [] },
}
const row = (plans: FoundPlan[], edits: Edit[] = [], at = 0, checked = false) => {
    const draft = must(drafts(plans, edits, planners)[at])
    return renderToStaticMarkup(<PlanRow {...{ draft, planners, checked }} unit="mi" change="Adds 2 planned days." result={() => {}} />)
}

it('offers the import only where the viewer may change the plan', () => {
    const page = (canEdit: boolean) =>
        renderToStaticMarkup(
            <PlanFiles viewer="mia" unit="mi" plan={{ ...plan, own: canEdit, canEdit }} planners={planners} changed={() => {}} />,
        )
    expect(page(true)).toContain('a spreadsheet')
    expect(page(false)).toContain('to Excel')
    expect(page(false)).not.toContain('a spreadsheet')
})

it('starts the export with the plan that is on now', () => {
    const blocks = [
        { id: 'a', name: 'A', start: '2029-01-01', end: '2029-03-01' },
        { id: 'b', name: 'B', start: '2030-01-01', end: '2030-03-01' },
        { id: 'c', name: 'C', start: '2030-04-01', end: '2030-05-01' },
    ]
    expect(firstChoice({ ...plan, blocks })).toBe('b')
    expect(firstChoice({ ...plan, blocks, today: '2030-03-15' })).toBe('b')
    expect(firstChoice({ ...plan, blocks, today: '2028-01-01' })).toBe('a')
    expect(firstChoice(plan)).toBeUndefined()
})

describe('a plan found in a file', () => {
    it('is the viewer’s when it has their name, with notes and training', () => {
        const [draft] = drafts([found()], [], planners)
        expect(draft).toMatchObject({ owner: 'mia', training: true, problem: null })
        expect(row([found()])).toContain('2 planned days, 1 day of training (9 mi), and 1 weekly goal')
    })

    it('with another name has to be given to somebody', () => {
        const other = [found({ person: 'Sam Park' })]
        const [draft] = drafts(other, [], planners)
        expect(must(draft).problem?.field).toBe('owner')
        expect(ready(must(draft))).toBe(false)
        const html = row(other, [], 0, true)
        expect(html).toContain('The tab says Sam Park. Choose…')
        expect(html).toContain('aria-invalid="true"')
        // Only those whose plans the viewer may change.
        expect(html).toContain('>Eli</option>')
        expect(html).not.toContain('Zoe')
        // Sam's runs are not the viewer's unless they say so.
        expect(drafts(other, [{ owner: 'mia' }], planners)[0]).toMatchObject({ owner: 'mia', training: false, problem: null })
        expect(drafts(other, [{ on: false }], planners)[0]).toMatchObject({ on: false, problem: null })
    })

    it('for someone else leaves notes and training out, and says so without "your"', () => {
        const html = row([found()], [{ owner: 'eli', training: true }])
        expect(html).toContain('The notes and training on this tab are left out')
        expect(html).not.toMatch(/\byour\b/i)
        expect(drafts([found()], [{ owner: 'eli', training: true }], planners)[0]?.training).toBe(false)
    })

    it('ends where the next one begins, and says what that leaves out', () => {
        const next = found({ name: 'Next', start: '2030-01-14', end: '2030-02-20' })
        expect(drafts([found(), next], [], planners).map(({ end, problem }) => [end, problem])).toEqual([
            ['2030-01-13', null],
            ['2030-02-20', null],
        ])
        expect(row([found(), next])).toContain('It ends where your next plan begins. 1 day after that is left out.')
        // Dates chosen by hand are not moved, so an overlap has to be put right.
        expect(must(drafts([found(), next], [{ end: '2030-01-20' }], planners)[0]).problem?.text).toContain('also in Next')
        // With the other one left out there is nothing in the way.
        expect(drafts([found(), next], [{}, { on: false }], planners)[0]).toMatchObject({ end: '2030-01-20', shortened: false })
    })

    it('needs a name, and dates in order that span two years at most', () => {
        const problem = (edit: Edit) => drafts([found()], [edit], planners)[0]?.problem?.field
        expect([problem({ name: ' ' }), problem({ start: '' }), problem({ end: '2029-01-01' }), problem({ end: '2033-01-01' })]).toEqual([
            ...['name', 'dates', 'dates', 'dates'],
        ])
    })

    it('shows the cells that were not clear, as text', () => {
        const html = row([found({ unsure: [{ cell: 'O10', text: '<b>??</b>', read: 'kept as text' }] })])
        expect(html).toContain('1 cell to check')
        expect(html).toContain('“&lt;b&gt;??&lt;/b&gt;” kept as text')
    })
})

describe('what an import says', () => {
    const choice = drafts([found()], [], planners)[0] as Choice
    const old = { revision: 3, editor: null }

    it('tells new days from those that are kept or replaced', () => {
        expect(outcome(changes(choice, plan, false), false)).toBe('Adds 2 planned days, 1 week, and notes and training of 1 day.')
        const existing: Plan = { ...plan, days: [{ day: '2030-01-08', sessions: [], ...old }] }
        expect(outcome(changes(choice, existing, false), false)).toBe(
            'Adds 1 planned day, 1 week, and notes and training of 1 day. 1 day or week already in Split stays as it is.',
        )
        expect(outcome(changes(choice, existing, true), true)).toContain('Replaces 1 day or week that is there already.')
    })

    it('names the plan the days go into', () => {
        const existing: Plan = { ...plan, blocks: [{ id: 'x', name: 'Base', start: '2030-01-01', end: '2030-01-10' }] }
        expect(outcome(changes(choice, existing, false), false)).toContain(
            'The days go into Base, which keeps its name and dates. 1 day falls outside it and will show once a plan covers it.',
        )
    })

    it('counts what was saved', () => {
        const nothing = { plans: 0, days: 0, weeks: 0, logs: 0, shoes: 0, noShoes: false }
        expect(savedText(nothing)).toBe('Everything was in Split already, so nothing changed.')
        expect(savedText({ ...nothing, plans: 1, days: 1200, logs: 1, noShoes: true })).toBe(
            'Brought in 1 plan, 1,200 planned days, and notes and training of 1 day. Split could not take the shoes, so the runs are there without them.',
        )
        expect(contents(found(), 'km')).toContain('(15 km)')
    })
})
