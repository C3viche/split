import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Actual, Plan, Session } from './plan'
import { dayDraft, newSession, newStrides, readDay, type DayDraft } from './scheduleDraft'
import { QuickDay, StridesFields } from './scheduleForms'
import { brief, WeekLog, type Rights } from './scheduleLog'
import { sessionWords, stateWords, TileIcons } from './scheduleParts'
import { MonthView } from './scheduleMonth'
import { Season } from './scheduleSeason'
import { phasesOf, planWeeks } from './scheduleWeeks'
import { must } from './testing'

// Fictional athlete and made-up training. Today is a Wednesday.
const mile = 1609.344
const miles = (min: number, max = min) => ({ min: min * mile, max: max * mile })
const run = (min: number, max?: number, type?: string): Session => ({ sport: 'run', distanceM: miles(min, max), type })
const did = (day: string, distance: number): Actual => ({
    ...{ day, sport: 'run', strength: false, count: 1, distanceM: distance * mile, durationSec: 3600, avgHr: 150, logged: false },
})
const kept = { revision: 1, editor: 'mia' }
const block = { id: 'b', name: 'Build', start: '2030-01-07', end: '2030-01-27' }
const mine: Plan = {
    ...{ athlete: { id: 'mia', name: 'Mia Chen' }, own: true, canEdit: true, today: '2030-01-16', from: '2029-01-01', to: '2030-12-31' },
    blocks: [block],
    weeks: [
        { week: '2030-01-07', goals: { run: miles(30) }, phase: 'Endurance', ...kept },
        { week: '2030-01-14', goals: { run: miles(32) }, was: { run: miles(40) }, phase: 'Endurance', down: true, ...kept },
        { week: '2030-01-21', goals: { run: miles(44) }, phase: 'Peak', ...kept },
    ],
    days: [
        { day: '2030-01-14', sessions: [run(8, 8, 'Recovery')], ...kept },
        { day: '2030-01-15', sessions: [{ sport: 'gym', type: 'Push' }], ...kept },
        { day: '2030-01-16', sessions: [], ...kept },
        { day: '2030-01-17', sessions: [run(6), run(4)], was: [run(12)], ...kept },
        { day: '2030-01-20', sessions: [run(9, 13, 'Long run')], ...kept },
    ],
    actual: [did('2030-01-08', 5)],
    logs: [{ day: '2030-01-14', note: 'Sore calf' }],
}
const theirs: Plan = { ...mine, own: false, canEdit: false, logs: null }

function page(plan: Plan, open = ['2030-01-07', '2030-01-14', '2030-01-21']) {
    const phases = phasesOf(planWeeks(plan, block))
    const rights: Rights = { own: plan.own, canEdit: plan.canEdit, shared: !!plan.actual }
    const nothing = () => undefined
    const html = renderToStaticMarkup(
        <>
            <Season phases={phases} sport="run" unit="mi" pick={nothing} />
            <WeekLog
                {...{ phases, rights, open }}
                from=""
                main="run"
                unit="mi"
                today={plan.today}
                edits={{ day: nothing, days: nothing, week: nothing }}
                toggle={nothing}
            />
        </>,
    )
    const text = html
        .replace(/<[^>]+>/g, ' ')
        .replace(/[\u00a0\u2060\s]+/g, ' ')
        .trim()
    return { html, text }
}

describe('the weeks of a plan', () => {
    it('tells every state in words', () => {
        const { text } = page(mine)
        expect(text).toMatch(/8 mi Recovery Missed/)
        expect(text).toMatch(/Push Missed/)
        expect(text).toContain('Rest day')
        expect(text).toMatch(/9–13 mi Long run To do/)
        expect(text).toContain('Down week')
    })
    it('shows what a goal and a day were before they were cut', () => {
        const { html } = page(mine)
        expect(html).toMatch(/<s><span class="sr-only">Before it was cut: <\/span>40<\/s>/)
        expect(html).toMatch(/Before it was cut: <\/span>12[^<]*<\/s>/)
        // An imported plan may have the same goal twice, which was never cut.
        const twice = { ...mine, days: [], weeks: mine.weeks.map(week => ({ ...week, was: week.goals })) }
        expect(page(twice).html).not.toContain('<s>')
    })
    it('takes a week with only a goal for what it is', () => {
        const { text } = page(mine, ['2030-01-21'])
        expect(text).toContain('The days are still open.')
        expect(text).toContain('Plan the days')
    })
    it('names each week for a screen reader, with one stop for the Tab key', () => {
        const { html } = page(mine)
        expect(html).toContain('aria-label="Week 1, Jan 7 – 13, Endurance, goal 30 mi, 5 done"')
        expect(html).toContain('aria-label="Week 3, Jan 21 – 27, Peak, goal 44 mi"')
        expect(html.match(/tabindex="0"/gi)).toHaveLength(1)
    })
})

describe('a day with a run and the gym', () => {
    const both = [run(5), { sport: 'gym' as const }]
    const words = (day: string, distance: number, change: Partial<Plan> = {}) => {
        const plan = {
            ...mine,
            days: [{ day, sessions: both, ...kept }],
            actual: distance ? [did(day, distance)] : [],
            logs: [],
            ...change,
        }
        const found = planWeeks(plan, block).flatMap(week => week.days)
        return stateWords(must(found.find(item => item.day === day)), 'mi', plan.today, plan.own)
    }
    it('says what is left of it', () => {
        expect(words('2030-01-14', 5)).toBe('Gym not done')
        expect(words('2030-01-16', 5)).toBe('Gym to go')
        expect(words('2030-01-14', 3)).toBe('2 mi short')
        expect(words('2030-01-14', 0)).toBe('Missed')
        const logs = [{ day: '2030-01-14', gym: 'Push' }]
        expect(words('2030-01-14', 5, { logs })).toBe('Done')
        expect(words('2030-01-14', 0, { logs })).toBe('5 mi short')
        expect(words('2030-01-16', 0, { logs: [{ day: '2030-01-16', gym: 'Push' }] })).toBe('5 mi to go')
        const lifted: Actual = { ...did('2030-01-14', 0), sport: 'other', strength: true }
        expect(words('2030-01-14', 0, { actual: [did('2030-01-14', 5), lifted] })).toBe('Done')
    })
    it('is done with the run alone when it is someone else’s', () => {
        expect(words('2030-01-14', 5, { own: false, logs: null })).toBe('Done')
        expect(words('2030-01-14', 3, { own: false, logs: null })).toBe('2 mi short')
    })
})

describe('the small tile of a day', () => {
    const gym: Session = { sport: 'gym' },
        ride: Session = { sport: 'ride', distanceM: miles(30) }
    const dayOf = (sessions: Session[] | undefined, actual: Actual[] = []) => {
        const plan = { ...mine, days: sessions ? [{ day: '2030-01-17', sessions, ...kept }] : [], actual, logs: [] }
        const days = planWeeks(plan, block).flatMap(week => week.days)
        return must(days.find(({ day }) => day === '2030-01-17'))
    }
    const short = (...from: Parameters<typeof dayOf>) => brief(dayOf(...from), 'run', 'mi')
    const tile = (sessions: Session[]) => {
        const { html } = page({ ...mine, days: [{ day: '2030-01-17', sessions, ...kept }], logs: [] }, [])
        return must(/Thursday, Jan 17:.*?<span class="cell-body"([^>]*)>(.*?)<\/span><span class="cell-mark"/.exec(html)?.slice(1))
    }
    it('names every activity, the main sport first', () => {
        expect(short([gym, run(5)])).toEqual({ sport: 'run', text: '5', all: ['run', 'gym'] })
        expect(short([run(6), run(4)])).toEqual({ sport: 'run', text: '10', all: ['run', 'run'] })
        expect(short([gym, ride])).toEqual({ sport: 'gym', all: ['gym', 'ride'] })
        expect(short([])).toEqual({ all: [] })
        expect(short(undefined)).toEqual({ all: [] })
    })
    it('names every sport done on a day that was not planned', () => {
        const other = (sport: Actual['sport'], strength = false): Actual => ({ ...did('2030-01-17', 3), sport, strength })
        const done = [other('ride'), did('2030-01-17', 5), other('other', true)]
        expect(short(undefined, done)).toEqual({ sport: 'run', text: '5', all: ['run', 'ride', 'gym'] })
        expect(short([], done).all).toEqual(['run', 'ride', 'gym'])
        // Beside a plan, what was planned is what counts.
        expect(short([run(5)], done).all).toEqual(['run'])
    })
    it('has three icons at most, then a number', () => {
        const icons = (sports: Session['sport'][]) => renderToStaticMarkup(<TileIcons sports={sports} />)
        expect(icons(['run', 'gym']).match(/<svg/g)).toHaveLength(2)
        expect(icons(['run', 'gym', 'ride'])).not.toContain('+')
        const six = icons(['run', 'run', 'gym', 'ride', 'swim', 'other'])
        expect(six.match(/<svg/g)).toHaveLength(3)
        expect(six).toContain('+3')
        expect(six).toMatch(/^<span[^>]* aria-hidden="true"/)
    })
    it('puts the distance over the icons, and is as before with one activity', () => {
        expect(tile([gym, run(5)]).join('')).toMatch(/<b>5<\/b><span class="tile-icons"/)
        expect(tile([run(8)])).toEqual([' aria-hidden="true"', '<b>8</b>'])
        const [attributes, body] = tile([ride]) as [string, string]
        expect(attributes).toBe(' aria-hidden="true"')
        expect(body).toMatch(/^<svg [^>]*width="14".*<\/svg><b>30<\/b>$/)
        expect(tile([gym])[1]).toMatch(/^<svg [^>]*width="14"[^>]*lucide-dumbbell.*<\/svg>$/)
        expect(tile([])[1]).toMatch(/^<svg [^>]*width="16"[^>]*lucide-moon.*<\/svg>$/)
    })
})

describe('strides', () => {
    const after = { count: 6, when: 'after', distanceM: 100 } as const,
        quick: Session = { ...run(6, 6, 'Recovery'), strides: after }
    it('are said wherever the run is spelled out', () => {
        const said = (strides: Session['strides']) => sessionWords({ ...run(6, 6, 'Recovery'), strides }, 'mi')
        expect(said(after)).toBe('6 mi Recovery + 6 × 100 m strides after')
        expect(said({ count: 6, when: 'before', durationSec: 20 })).toBe('6 mi Recovery + 6 × 20 s strides before')
        expect(said({ count: 6, when: 'after' })).toBe('6 mi Recovery + 6 strides after')
        const plan = { ...mine, days: [{ day: '2030-01-17', sessions: [quick, run(4)], ...kept }] }
        expect(page(plan).text).toMatch(/6 mi Recovery \+ 6 × 100 m strides after 4 mi/)
        // The small tile has no room for them, but a screen reader does.
        const { html } = page(plan, [])
        expect(html).toContain('planned 6 mi Recovery + 6 × 100 m strides after and 4 mi')
        expect(must(html.split('Thursday, Jan 17')[1]?.split('</li>')[0]).split('cell-body')[1]).not.toContain('strides')
    })
    it('are in the wide calendar too', () => {
        const plan = { ...mine, days: [{ day: '2030-01-17', sessions: [quick], ...kept }] }
        const nothing = () => undefined
        const html = renderToStaticMarkup(
            <MonthView
                {...{ phases: phasesOf(planWeeks(plan, block)), month: '2030-01', today: plan.today }}
                {...{ rights: { own: true, canEdit: true, shared: true }, edits: { day: nothing, days: nothing, week: nothing } }}
                main="run"
                unit="mi"
            />,
        )
        expect(html).toContain('+ 6 × 100 m strides after')
    })
})

describe('the plan of someone else', () => {
    it('never says "your", and has nothing to edit without their consent', () => {
        const { html, text } = page(theirs)
        expect(html).not.toMatch(/\byour?s?\b/i)
        expect(text).not.toMatch(/Edit|Plan the days|Set a goal/)
        expect(page({ ...theirs, canEdit: true }).text).toMatch(/Edit days/)
    })
    it('does not say that the gym was missed, which only they can know', () => {
        const { text } = page(theirs)
        expect(text).toMatch(/8 mi Recovery Nothing recorded/)
        expect(text).not.toMatch(/Push Missed/)
        expect(text).toContain('Gym 1 planned')
        const lifted: Actual = { ...did('2030-01-15', 0), sport: 'other', strength: true }
        const two = { ...theirs, days: [...theirs.days, { day: '2030-01-18', sessions: [{ sport: 'gym' as const }], ...kept }] }
        expect(page({ ...two, actual: [lifted] }).text).toContain('2 planned, 1 recorded')
    })
    it('judges nothing when their mileage is not shared', () => {
        const { text } = page({ ...theirs, actual: null })
        expect(text).not.toMatch(/Missed|To do|short|%|\bdone\b/i)
        expect(text).toContain('9–13 mi Long run')
    })
})

/** Every element that a component without state renders. */
function* elements(node: ReactNode): Generator<ReactElement<Record<string, unknown> & { children?: ReactNode }>> {
    if (Array.isArray(node)) for (const item of node as ReactNode[]) yield* elements(item)
    if (!isValidElement<Record<string, unknown> & { children?: ReactNode }>(node)) return
    yield node
    yield* elements(node.props.children)
}
/** The controls among them, by their accessible name. */
const controls = (node: ReactNode) =>
    new Map([...elements(node)].flatMap(({ props }) => (props['aria-label'] ? [[props['aria-label'] as string, props] as const] : [])))

describe('a day in the form for a whole week', () => {
    const monday = '2030-01-14',
        push: Session = { sport: 'gym', type: 'Push', durationSec: 2700, detail: 'Bench 3 × 8.' },
        easy: Session = { ...run(6, 6, 'Recovery'), durationSec: 3000, detail: 'Flat.' }
    const open = (sessions: Session[] | undefined) => {
        const base = sessions && { day: monday, sessions, ...kept }
        let draft: DayDraft = dayDraft('mi')(base)
        const day = () =>
            QuickDay({ row: { key: monday, base, draft }, unit: 'mi', main: 'run', names: 'n', change: next => (draft = next) })
        const at = (name: string) => must(controls(day()).get(name), name)
        return {
            names: () => [...controls(day()).keys()],
            html: () => renderToStaticMarkup(day()),
            pressed: (name: string) => at(name)['aria-pressed'],
            press: (name: string) => (at(name).onClick as () => void)(),
            type: (name: string, value: string) => (at(name).onChange as (event: object) => void)({ target: { value } }),
            draft: () => draft,
            saved: () => readDay(draft, 'mi', base),
        }
    }
    it('has a line for each activity, and names them for a screen reader', () => {
        const two = open([easy, push])
        expect(two.names()).toEqual([
            'Add an activity on Monday',
            ...['Monday, activity 1', 'Monday, activity 1, distance in mi', 'Monday, activity 1, type'],
            ...['Monday, activity 1, strides', 'Remove Monday, activity 1'],
            ...['Monday, activity 2', 'Monday, activity 2, type', 'Remove Monday, activity 2'],
        ])
        expect(two.html()).not.toMatch(/Change it from the day itself|Nothing yet|Rest day/)
        expect(open([easy]).names()).toEqual([
            'Add an activity on Monday',
            'Monday',
            'Monday, distance in mi',
            'Monday, type',
            'Monday, strides',
        ])
        expect(open([easy]).html()).toMatch(/Nothing yet.*Rest day/)
    })
    it('adds up to six, and none to a rest day or an empty one', () => {
        const adds = (sessions: Session[] | undefined) => open(sessions).names().includes('Add an activity on Monday')
        expect([1, 5, 6].map(count => adds(Array<Session>(count).fill(run(1))))).toEqual([true, true, false])
        expect([adds([]), adds(undefined)]).toEqual([false, false])
    })
    it('adds the gym to a day of the main sport, and the main sport to any other', () => {
        const added = (sessions: Session[]) => {
            const day = open(sessions)
            day.press('Add an activity on Monday')
            return day.draft().sessions.at(-1)
        }
        expect(added([easy])).toEqual(newSession('gym'))
        expect(added([easy, push])).toEqual(newSession('run'))
        expect(added([push])).toEqual(newSession('run'))
    })
    it('changes one activity and leaves the time and workout of the others', () => {
        const day = open([easy, push])
        day.type('Monday, activity 2, type', 'Pull')
        expect(day.saved()).toEqual({ value: { sessions: [easy, { ...push, type: 'Pull' }] } })
        day.type('Monday, activity 1, distance in mi', '7')
        day.type('Monday, activity 1, type', '')
        expect(day.saved()).toEqual({
            value: {
                sessions: [
                    { sport: 'run', distanceM: miles(7), durationSec: 3000, detail: 'Flat.' },
                    { ...push, type: 'Pull' },
                ],
            },
        })
        day.type('Monday, activity 2', 'ride')
        expect(day.draft().sessions.map(({ sport }) => sport)).toEqual(['run', 'ride'])
    })
    it('removes one and keeps the other as it was', () => {
        const day = open([push, easy])
        day.press('Remove Monday, activity 1')
        expect(day.draft()).toMatchObject({ rest: false, sessions: [{ sport: 'run', distance: '6', type: 'Recovery', detail: 'Flat.' }] })
        expect(day.names()).toContain('Monday, distance in mi')
        // It is the only line now, so it can become a rest day or nothing.
        day.type('Monday', 'rest')
        expect(day.saved()).toMatchObject({ value: { sessions: [] } })
        day.type('Monday', '')
        expect(day.saved()).toEqual({ value: null })
        day.type('Monday', 'swim')
        expect(day.draft().sessions).toEqual([newSession('swim')])
    })
    it('turns strides on and off, and leaves those set another way until then', () => {
        const strides = { count: 8, when: 'before', durationSec: 20 } as const
        const day = open([{ ...easy, strides }, push])
        expect(day.pressed('Monday, activity 1, strides')).toBe(true)
        day.type('Monday, activity 1, type', 'Endurance')
        expect(day.saved()).toMatchObject({ value: { sessions: [{ type: 'Endurance', strides }, push] } })
        day.press('Monday, activity 1, strides')
        expect(day.pressed('Monday, activity 1, strides')).toBe(false)
        expect(day.saved()).toEqual({ value: { sessions: [{ ...easy, type: 'Endurance' }, push] } })
        day.press('Monday, activity 1, strides')
        expect(day.draft().sessions[0]?.strides).toEqual(newStrides)
        // Changed to a ride they go, and the day still saves.
        day.type('Monday, activity 1', 'ride')
        expect(day.names()).not.toContain('Monday, activity 1, strides')
        expect(day.saved()).toHaveProperty('value.sessions.0.sport', 'ride')
        expect(day.saved()).not.toHaveProperty('value.sessions.0.strides')
    })
})

it('has fields for strides, which start from the usual ones', () => {
    let strides: typeof newStrides | undefined
    const fields = () => StridesFields({ strides, number: 2, change: next => (strides = next) })
    expect(renderToStaticMarkup(fields())).toMatch(/^<button.*Add strides<\/button>$/)
    ;(must([...elements(fields())][0]).props.onClick as () => void)()
    expect(strides).toEqual({ count: '6', when: 'after', length: '100', by: 'm' })
    expect(renderToStaticMarkup(fields())).toMatch(/Before the run.*After the run/)
    ;(must(controls(fields()).get('Remove strides')).onClick as () => void)()
    expect(strides).toBeUndefined()
})
