import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Actual, Plan, Session } from './plan'
import { WeekLog, type Rights } from './scheduleLog'
import { stateWords } from './scheduleParts'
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
        const plan = { ...mine, days: [{ day, sessions: both, ...kept }], actual: distance ? [did(day, distance)] : [], logs: [], ...change }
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
