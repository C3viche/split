import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { GroupTargetStatus } from './analysis/group-targets'
import { TargetSchema } from './data'
import { Consent, Mode } from './GoalForm'
import { GroupGoalList, GroupGoalsWaiting, JoinDialog, leaveQuestion as ask, takeBackQuestion, takenBack } from './GroupGoals'
import type { Unit } from './metrics'
import { must } from './testing'

const mile = 1609.344
/** A Wednesday. */
const today = '2026-12-23'
type Member = GroupTargetStatus['members'][number]
const person = (name: string, extra: Partial<Member> = {}): Member => ({
    id: name.toLowerCase(),
    name,
    photo: null,
    you: false,
    amount: 0,
    done: false,
    day: null,
    starts: null,
    ...extra,
})
const status = (mode: 'together' | 'everyone', target: object, extra: Partial<GroupTargetStatus> = {}): GroupTargetStatus => ({
    id: 'g',
    mode,
    current: 0,
    week: null,
    lost: false,
    streak: null,
    reached: null,
    checking: false,
    joined: true,
    manage: false,
    seen: false,
    members: [],
    ...extra,
    target: TargetSchema.parse({ start: '2026-11-30', ...target }),
})
const habit = { kind: 'habit', measure: 'distance', amount: 20 * mile, weeks: 8 }
const year = { kind: 'milestone', measure: 'distance', amount: 3000 * mile, start: '2026-01-01', end: '2026-12-31' }
const speed = { kind: 'speed', distanceM: mile, seconds: 360 }

const html = (targets: GroupTargetStatus[], unit: Unit = 'mi') =>
    renderToStaticMarkup(
        <GroupGoalList targets={targets} group="Track club" unit={unit} today={today} act={() => {}} add={() => {}} join={() => {}} />,
    )
const words = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
const view = (item: GroupTargetStatus, unit?: Unit) => words(html([item], unit))

describe('group goals', () => {
    it('invite a first one, beside the name of the group', () => {
        const text = words(html([]))
        expect(text).toContain('Group goals Track club')
        expect(text).toContain('Add a group goal')
        expect(text).toContain('Add up everyone’s runs, or have each person do it on their own.')
        expect(html([])).not.toContain('<li')
    })

    it('keep their place while they load, and say when they cannot be', () => {
        const waiting = renderToStaticMarkup(<GroupGoalsWaiting group="Track club" room={412} />)
        expect(words(waiting)).toContain('Group goals Track club Loading group goals…')
        expect(waiting).toContain('min-height:412px')
        expect(waiting).toContain('aria-busy="true"')
        const failed = renderToStaticMarkup(<GroupGoalsWaiting group="Track club" room={412} retry={() => {}} />)
        expect(words(failed)).toMatch(/Couldn’t load the goals of Track club. .*Try again/)
        expect(failed).not.toContain('min-height')
    })

    it('hold their buttons while a change is on its way, for that goal alone', () => {
        const two = [status('everyone', habit, { manage: true }), { ...status('everyone', speed), id: 'other' }]
        const markup = renderToStaticMarkup(
            <GroupGoalList
                targets={two}
                group="Track club"
                unit="mi"
                today={today}
                busy="g"
                act={() => {}}
                add={() => {}}
                join={() => {}}
            />,
        )
        const [first, second] = markup.split('id="group-goal-other"')
        expect(must(first).match(/aria-disabled="true"/g)).toHaveLength(3)
        expect(must(first)).toContain('aria-busy="true"')
        expect(second).not.toMatch(/aria-disabled|aria-busy/)
    })

    it('show what the group ran together and what each added', () => {
        const text = view(
            status('together', year, {
                current: 1840 * mile,
                members: [person('Ada', { amount: 720 * mile, you: true }), person('Ben', { amount: 1120 * mile })],
            }),
        )
        expect(text).toContain('Together: 3,000 mi in 2026')
        expect(text).toContain('1,840 of 3,000 mi')
        expect(text).toContain('Ada You 720 mi')
        expect(text).toContain('Ben 1,120 mi')
        expect(text).toContain('By Dec 31')
        expect(
            view(
                status('together', habit, { current: 2, week: 12.4 * mile, streak: 3, members: [person('Ada', { amount: 12.4 * mile })] }),
            ),
        ).toMatch(/2 of 8 weeks .*This week 12.4 of 20 mi · Best 3 in a row.*This week A Ada 12.4 mi/)
    })

    it('show who has met the week of an Everyone streak, in words as well as a mark', () => {
        const item = status('everyone', habit, {
            current: 5,
            streak: 6,
            members: [
                person('Ada', { amount: 22 * mile, done: true }),
                person('Ben', { amount: 14 * mile }),
                person('Cy', { amount: null, starts: '2026-12-28' }),
                person('Dee', { amount: 19.96 * mile }),
            ],
        })
        const text = view(item)
        expect(text).toContain('Everyone: 20 mi a week, 8 weeks')
        expect(text).toContain('5 of 8 weeks')
        expect(text).toContain('Best 6 in a row')
        expect(text).toContain('This week A Ada Met: 22 mi')
        expect(text).toContain('Ben 14 of 20 mi')
        expect(text).toContain('Cy Starts Dec 28')
        // A near miss does not read as the amount.
        expect(text).toContain('Dee 19.9 of 20 mi')
        expect(html([item]).match(/<svg[^>]*lucide-check/g)).toHaveLength(1)
        const missed = 'This week counts as missed, because someone left partway. The streak starts again on Monday.'
        expect(text).not.toContain(missed)
        expect(view({ ...item, lost: true })).toContain(missed)
        expect(view(item, 'km')).toMatch(/Everyone: 32.2 km a week.*Met: 35.4 km.*22.5 of 32.2 km/)
    })

    it('show who has done a goal that is done once, and when', () => {
        const text = view(
            status('everyone', speed, {
                current: 1,
                checking: true,
                members: [
                    person('Ada', { amount: 350, done: true, day: '2026-12-02' }),
                    person('Ben', { amount: 360.2 }),
                    person('Cy', { amount: null }),
                ],
            }),
        )
        expect(text).toContain('Everyone: Mile in 6:00')
        expect(text).toContain('1 of 3 done')
        expect(text).toContain('Ada Done Dec 2, best 5:50')
        expect(text).toContain('Ben Best 6:01')
        expect(text).toContain('Cy No time yet')
        expect(text).toContain('Older runs are still being checked.')
        expect(
            view(
                status(
                    'everyone',
                    { kind: 'milestone', measure: 'climb', amount: 3048 },
                    { current: 0, members: [person('Ada', { amount: 304.8 }), person('Ben')] },
                ),
            ),
        ).toMatch(/0 of 2 done .*Ada 1,000 of 10,000 ft .*Ben 0 of 10,000 ft/)
    })

    it('say what an Everyone goal still waits for', () => {
        const one = status('everyone', speed, { current: 1, members: [person('Ada', { amount: 350, done: true, day: '2026-12-02' })] })
        expect(view(one)).toContain('Needs at least two people.')
        expect(view({ ...one, mode: 'together', target: TargetSchema.parse(year) })).not.toContain('Needs at least')
        // Somebody left, and nobody has run since.
        const two = { ...one, current: 2, members: [...one.members, person('Ben', { amount: 340, done: true, day: '2026-12-03' })] }
        expect(view(two)).toContain('The next run that counts completes it.')
        expect(view({ ...two, current: 1 })).not.toContain('The next run')
        // No run counts after the last day.
        for (const item of [one, two])
            expect(view({ ...item, target: TargetSchema.parse({ ...speed, start: '2026-11-01', end: '2026-12-10' }) })).not.toMatch(
                /The next run|Needs at least/,
            )
    })

    it('say what a named goal asks for', () => {
        expect(view(status('everyone', { ...habit, name: 'Winter miles' }))).toMatch(/Winter miles .*Everyone: 20 mi a week, 8 weeks/)
        expect(view(status('everyone', { ...speed, name: 'Fast one' }, { reached: { day: today, value: null }, seen: true }))).toMatch(
            /Fast one Everyone: Mile in 6:00 · Reached today/,
        )
    })

    it('offer joining or leaving, and changes only to whoever manages it', () => {
        const buttons = (extra: Partial<GroupTargetStatus>) =>
            [...html([status('everyone', habit, extra)]).matchAll(/<button[^>]*aria-label="([^"]*)"/g)].map(x => x[1])
        const title = 'Everyone: 20 mi a week, 8 weeks'
        expect(buttons({ joined: false })).toEqual(['Join ' + title])
        expect(buttons({})).toEqual(['Leave ' + title])
        expect(buttons({ manage: true })).toEqual(['Leave ' + title, 'Rename ' + title, 'Delete ' + title])
    })

    it('stop at ten unfinished ones', () => {
        const ten = Array.from({ length: 10 }, (_, i) => ({ ...status('everyone', habit), id: String(i) }))
        expect(words(html(ten))).toContain('Track club has 10 unfinished goals')
        expect(words(html(ten))).not.toContain('Add a group goal')
    })
})

describe('a win of the group', () => {
    const won = status('everyone', speed, { current: null, reached: { day: today, value: null } })

    it('is shown once to each member who had joined, and then kept in a closed list', () => {
        expect(html([won])).toContain('goal-won')
        expect(view(won)).toContain('Everyone: Mile in 6:00. Reached today.')
        expect(html([won])).toContain('>Done<')
        for (const item of [
            { ...won, seen: true },
            { ...won, joined: false },
        ]) {
            expect(html([item])).not.toContain('goal-won')
            expect(view(item)).toContain('Reached group goals (1)')
        }
    })

    it('is taken back by whoever manages it', () => {
        expect(view(won)).not.toContain('This is not right')
        expect(view({ ...won, manage: true })).toContain('This is not right')
        expect(view({ ...won, seen: true })).not.toMatch(/This is not right|Delete|Leave|Join/)
        expect(view({ ...won, seen: true, manage: true })).toMatch(/This is not right.*Delete/)
    })
})

describe('taking a win back', () => {
    it('says first what is counted again, and that a goal nobody is in is deleted', () => {
        const deleted = ' If nobody is in it any more, it is deleted.'
        expect(takeBackQuestion(status('everyone', speed))).toBe(
            'Leave out the run of whoever did it last and open the goal again? The workout itself stays.' + deleted,
        )
        expect(takeBackQuestion(status('together', year))).toBe(
            'Count this goal again? It opens if the workouts no longer add up to it.' + deleted,
        )
        expect(takeBackQuestion(status('together', habit))).toBe(
            'Count this goal again? It opens if its weeks no longer add up. Weeks settled when someone left do not change.' + deleted,
        )
    })

    it('says what came of it, also when settled weeks and not workouts still reach it', () => {
        expect(takenBack(status('everyone', speed), 'Fast one', { reached: false })).toBe('Opened again: “Fast one”.')
        expect(takenBack(status('everyone', speed), 'Fast one', { reached: false, deleted: true })).toBe(
            'Taken back. Nobody is in “Fast one” any more, so it is deleted.',
        )
        expect(takenBack(status('together', year), 'Our year', { reached: true })).toBe('Counted again, and the goal is still reached.')
        expect(takenBack(status('together', habit), 'Winter', { reached: true })).toBe(
            'Counted again, and the goal is still reached. Weeks settled when someone left do not change.',
        )
    })
})

describe('what joining says', () => {
    const consent = 'People in Track club will see your name, and how far you are on this goal.'

    it('comes before joining and with making one', () => {
        const dialog = words(renderToStaticMarkup(<JoinDialog title="Mile in 6:00" group="Track club" join={() => {}} close={() => {}} />))
        expect(dialog).toContain(consent)
        expect(dialog).toContain('Join this goal')
        expect(dialog).toContain('Mile in 6:00')
        const making = words(renderToStaticMarkup(<Consent group="Track club" creating />))
        expect(making).toContain(consent)
        expect(making).toContain('You join by adding it.')
    })

    it('asks how, for what can be added up', () => {
        const how = (kind: 'habit' | 'speed') => renderToStaticMarkup(<Mode kind={kind} mode="together" choose={() => {}} />)
        expect(words(how('habit'))).toMatch(/Together: everyone’s runs add up.*Everyone: each person does it/)
        expect(how('habit').match(/checked=""/g)).toHaveLength(1)
        expect(how('habit').indexOf('checked')).toBeLessThan(how('habit').indexOf('value="everyone"'))
        expect(words(how('speed'))).toContain('Each person does it.')
        expect(how('speed')).not.toContain('<input')
    })

    it('says before leaving what goes and what stays', () => {
        const two = [person('Ada', { you: true }), person('Ben')]
        const plain = 'Leave this goal? Your name and numbers disappear from it.'
        const leaveQuestion = (item: GroupTargetStatus, day = today, utc = day) => ask(item, day, utc)
        expect(leaveQuestion(status('everyone', speed, { members: two }))).toBe(plain)
        const finished = ' Finished weeks stay as they were.'
        const owed = ' You have not reached this week’s amount, so this week will count as missed for everyone.'
        expect(leaveQuestion(status('everyone', habit, { members: two }))).toBe(plain + owed + finished)
        expect(leaveQuestion(status('together', habit, { members: two }))).toBe(plain + finished)
        for (const you of [{ done: true }, { amount: null, starts: '2026-12-28' }])
            expect(leaveQuestion(status('everyone', habit, { members: [{ ...must(two[0]), ...you }, must(two[1])] }))).toBe(
                plain + finished,
            )
        // Monday in Sydney while it is Sunday in UTC: the server does not count the new week yet.
        expect(leaveQuestion(status('everyone', habit, { members: two }), '2026-12-21', '2026-12-20')).toBe(plain + finished)
        expect(leaveQuestion(status('everyone', habit, { members: two }), '2026-12-20', '2026-12-21')).toBe(plain + owed + finished)
        expect(leaveQuestion(status('everyone', habit, { members: two, lost: true }))).toBe(plain + finished)
        expect(leaveQuestion(status('everyone', habit, { members: two.slice(0, 1) }))).toBe(
            plain + ' Nobody else has joined it, so it is deleted.',
        )
    })
})
