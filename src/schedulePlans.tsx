/** Making a plan, and changing its name and dates. */
import { useState } from 'react'
import { z } from 'zod'
import { loadPlan, RequestFailed, SettingsConflict, update } from './client'
import type { Goal } from './data'
import { planSports, type Plan, type Planners, type PlanSport } from './plan'
import { ahead } from './races'
import { FormModal, refusal } from './scheduleForms'
import { dated, sportNames } from './scheduleParts'
import { copied, startFor, weekCount, type Block } from './scheduleWeeks'
import { shift } from './metrics'
import { formatDay, Segments } from './ui'

const taken = 'Another plan covers some of these days. Choose other dates, or change that plan first.'
const firstOf = (name: string) => name.split(' ')[0] ?? name
const isDay = (text: string) => z.iso.date().safeParse(text).success

/** How long a training block usually is. Any other number of weeks can be typed. */
const lengths = [12, 16, 18]
const longest = 104

function Length({ weeks, set }: { weeks: string; set: (weeks: string) => void }) {
    const usual = lengths.includes(Number(weeks))
    const [other, setOther] = useState(!usual)
    const typing = other || !usual
    return (
        <div className="plan-length">
            <p aria-hidden="true">Weeks</p>
            <div>
                <Segments
                    label="Weeks"
                    options={[...lengths.map(count => [String(count), String(count)] as const), ['other', 'Other'] as const]}
                    selected={typing ? 'other' : weeks}
                    select={value => {
                        setOther(value === 'other')
                        if (value !== 'other') set(value)
                    }}
                />
                {typing && (
                    <input
                        aria-label="Number of weeks"
                        value={weeks}
                        onChange={event => set(event.target.value)}
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={3}
                    />
                )}
            </div>
        </div>
    )
}
/** What the plan is for. Goals and workouts in the others can be added to any plan. */
function MainSport({ sport, set }: { sport: PlanSport; set: (sport: PlanSport) => void }) {
    return (
        <div className="plan-length">
            <p aria-hidden="true">Sport</p>
            <div>
                <Segments
                    label="Sport"
                    options={planSports.map(value => [value, sportNames[value][0]] as const)}
                    selected={sport}
                    select={set}
                />
            </div>
        </div>
    )
}

/** The first day of a plan of that many weeks, or undefined when there is no such plan. */
function startOf(end: string, weeks: string) {
    const count = Number(weeks)
    return isDay(end) && Number.isInteger(count) && count >= 1 && count <= longest ? startFor(end, count) : undefined
}

/** The races of an athlete that are still to come, as far as the page knows them. */
function racesOf(goals: Goal[], athlete: string, today: string) {
    const goal = goals.find(item => item.athleteId === athlete)
    const all = [...(goal?.event ? [{ ...goal, event: goal.event }] : []), ...(goal?.others ?? [])]
    return ahead(
        all.map((race, i) => ({ ...race, id: String(i) })),
        today,
    ).flatMap(({ event, date }) => (date ? [{ event, date }] : []))
}

/** A plan that can be copied, and who it belongs to. */
interface Source {
    owner: string
    name: string
    block: Block
}

export function NewPlan({
    viewer,
    plan,
    main,
    planners,
    goals,
    made,
    close,
}: {
    viewer: string
    /** The plan on the page. Its athlete is offered first, and its blocks can be copied. */
    plan: Plan
    /** The sport of the plan on the page, which is offered first. */
    main: PlanSport
    planners: Planners
    goals: Goal[]
    made: (athlete: string, block: Block, blank: boolean) => void
    close: () => void
}) {
    const mayWrite = planners.filter(person => person.canEdit)
    const [athlete, setAthlete] = useState(plan.canEdit ? plan.athlete.id : viewer)
    const races = racesOf(goals, athlete, plan.today)
    const [first] = races
    const [fields, setFields] = useState({ name: '', end: first?.date ?? '', weeks: '16', from: '', sport: main })
    const [problem, setProblem] = useState('')
    const [busy, setBusy] = useState(false)
    /** Set once the plan is there, so that a second try only copies. */
    const [added, setAdded] = useState<Block>()
    const sources: Source[] = [...plan.blocks].reverse().map(block => ({ owner: plan.athlete.id, name: plan.athlete.name, block }))
    const source = sources.find(({ block }) => block.id === fields.from)
    const start = startOf(fields.end, fields.weeks)
    const set = (part: Partial<typeof fields>) => setFields({ ...fields, ...part })
    const who = planners.find(person => person.id === athlete)

    async function copy({ owner, block }: Source, to: Block) {
        const [old, now] = await Promise.all([loadPlan(viewer, owner, block.start, block.end), loadPlan(viewer, athlete, to.start, to.end)])
        const next = copied(old, block, to)
        // What is already planned in these weeks is somebody's work.
        const days = next.days.filter(({ day }) => !now.days.some(item => item.day === day)),
            rows = next.weeks.filter(({ week }) => !now.weeks.some(item => item.week === week))
        if (rows.length) await update(viewer, 'plan/weeks', { athlete, weeks: rows.map(row => ({ ...row, revision: null })) })
        if (days.length) await update(viewer, 'plan/days', { athlete, days: days.map(row => ({ ...row, revision: null })) })
    }
    async function submit() {
        const name = fields.name.trim()
        if (!name) return setProblem('Give the plan a name, such as the race it leads to.')
        if (!isDay(fields.end)) return setProblem('Choose the last day of the plan.')
        if (!start) return setProblem(`A plan can be 1 to ${longest} weeks long.`)
        setBusy(true)
        setProblem('')
        let block = added
        try {
            if (!block) {
                const wanted = { name, start, end: fields.end, sport: fields.sport }
                block = {
                    ...wanted,
                    id: z.object({ id: z.string() }).parse(await update(viewer, 'plan/blocks', { athlete, block: wanted })).id,
                }
                setAdded(block)
            }
            if (source) await copy(source, block)
            return made(athlete, block, !source)
        } catch (error) {
            setProblem(
                block
                    ? 'The plan is there, but not all of it could be copied. Try again to copy the rest.'
                    : error instanceof SettingsConflict
                      ? taken
                      : refusal(error),
            )
        }
        setBusy(false)
    }
    return (
        <FormModal
            title="New plan"
            typed={!!fields.name.trim() && !added}
            {...{ busy, problem }}
            action={added ? 'Copy again' : 'Make the plan'}
            submit={() => void submit()}
            close={() => (added ? made(athlete, added, false) : close())}
        >
            <fieldset disabled={!!added}>
                {mayWrite.length > 1 && (
                    <label>
                        Whose plan
                        <select
                            value={athlete}
                            onChange={event => {
                                setAthlete(event.target.value)
                                set({ end: racesOf(goals, event.target.value, plan.today)[0]?.date ?? '' })
                            }}
                        >
                            {mayWrite.map(person => (
                                <option key={person.id} value={person.id}>
                                    {person.id === viewer ? 'Mine' : person.name}
                                </option>
                            ))}
                        </select>
                    </label>
                )}
                {athlete !== viewer && who && (
                    <small>
                        It becomes {firstOf(who.name)}’s plan, set against {firstOf(who.name)}’s training. Only what they share of it is
                        shown to you.
                    </small>
                )}
                <label>
                    Name
                    <input
                        value={fields.name}
                        onChange={event => set({ name: event.target.value })}
                        autoComplete="off"
                        maxLength={40}
                        placeholder="Spring marathon"
                    />
                </label>
                <MainSport sport={fields.sport} set={sport => set({ sport })} />
                {sources.length > 0 && (
                    <label>
                        Start from
                        <select
                            value={fields.from}
                            onChange={event => {
                                const block = sources.find(item => item.block.id === event.target.value)?.block
                                set({
                                    from: event.target.value,
                                    ...(block && { weeks: String(weekCount(block)), sport: block.sport ?? fields.sport }),
                                })
                            }}
                        >
                            <option value="">Blank weeks</option>
                            {sources.map(({ name, block }) => (
                                <option key={block.id} value={block.id}>
                                    A copy of {plan.own ? '' : firstOf(name) + '’s '}
                                    {block.name}, {formatDay(block.end, { month: 'short', year: 'numeric' })}
                                </option>
                            ))}
                        </select>
                    </label>
                )}
                {races.length > 0 && (
                    <label>
                        Ends with
                        <select
                            value={races.some(race => race.date === fields.end) ? fields.end : ''}
                            onChange={event => set({ end: event.target.value })}
                        >
                            {races.map(race => (
                                <option key={race.event + race.date} value={race.date}>
                                    {race.event}, {formatDay(race.date)}
                                </option>
                            ))}
                            <option value="">Another day</option>
                        </select>
                    </label>
                )}
                <label>
                    Last day
                    <input type="date" value={fields.end} onChange={event => set({ end: event.target.value })} />
                </label>
                <Length weeks={fields.weeks} set={weeks => set({ weeks })} />
            </fieldset>
            <p className="quiet" aria-live="polite">
                {start ? `Starts on Monday, ${dated(start)}. ` : ''}
                {source
                    ? 'Days keep their weekday, and anything already planned in these weeks stays.'
                    : 'Set a goal for each week next, and the days when they come closer.'}
            </p>
        </FormModal>
    )
}

export function EditPlan({
    viewer,
    plan,
    block,
    main,
    saved,
    close,
}: {
    viewer: string
    plan: Plan
    block: Block
    /** What the plan is for, or taken to be for. */
    main: PlanSport
    /** With undefined, the plan is gone. */
    saved: (block?: Block) => void
    close: () => void
}) {
    const [fields, setFields] = useState({ name: block.name, start: block.start, end: block.end })
    const [sport, setSport] = useState(main)
    const [weeks, setWeeks] = useState(String(weekCount(block)))
    const [removing, setRemoving] = useState(false)
    const [days, setDays] = useState(true)
    const [problem, setProblem] = useState('')
    const [busy, setBusy] = useState(false)
    const set = (part: Partial<typeof fields>) => setFields({ ...fields, ...part })
    /** The dates and the number of weeks follow each other. */
    function setDates(part: Partial<typeof fields>) {
        const next = { ...fields, ...part }
        setFields(next)
        if (isDay(next.start) && isDay(next.end) && next.end >= next.start) setWeeks(String(weekCount(next)))
    }
    function setLength(count: string) {
        setWeeks(count)
        const start = startOf(fields.end, count)
        if (start) set({ start })
    }
    const athlete = plan.athlete.id,
        path = 'plan/blocks/' + encodeURIComponent(block.id)
    async function send(work: () => Promise<unknown>, result?: Block) {
        setBusy(true)
        setProblem('')
        try {
            await work()
            return saved(result)
        } catch (error) {
            const changed = error instanceof RequestFailed && error.status === 412
            setProblem(
                changed
                    ? 'Somebody else changed this plan meanwhile. Close this and open it again.'
                    : error instanceof SettingsConflict
                      ? taken
                      : refusal(error),
            )
        }
        setBusy(false)
    }
    function submit() {
        // Only a sport that was chosen is sent, so that a new name does not settle it too.
        const next = { ...fields, name: fields.name.trim(), ...(sport !== main && { sport }) }
        if (!next.name) return setProblem('Give the plan a name.')
        if (!startOf(next.end, weeks)) return setProblem(`A plan can be 1 to ${longest} weeks long.`)
        if (!isDay(next.start) || !isDay(next.end) || next.end < next.start || next.end > shift(next.start, 729))
            return setProblem('The last day comes after the first, and a plan can last up to two years.')
        void send(() => update(viewer, path, { athlete, block: next, was: { name: block.name, start: block.start, end: block.end } }), {
            ...block,
            ...next,
        })
    }
    return (
        <FormModal
            title="Edit plan"
            typed={fields.name !== block.name || fields.start !== block.start || fields.end !== block.end || sport !== main}
            {...{ busy, problem, submit, close }}
            action="Save plan"
        >
            <label>
                Name
                <input value={fields.name} onChange={event => set({ name: event.target.value })} autoComplete="off" maxLength={40} />
            </label>
            <MainSport sport={sport} set={setSport} />
            <div className="form-pair">
                <label>
                    First day
                    <input type="date" value={fields.start} onChange={event => setDates({ start: event.target.value })} />
                </label>
                <label>
                    Last day
                    <input type="date" value={fields.end} onChange={event => setDates({ end: event.target.value })} />
                </label>
            </div>
            <Length weeks={weeks} set={setLength} />
            <small>What is planned stays on its dates. The plan is also a training block on the Progress page.</small>
            {removing ? (
                <div className="removing">
                    <label className="row">
                        <input type="checkbox" checked={days} onChange={event => setDays(event.target.checked)} />
                        Also remove its planned days and weekly goals
                    </label>
                    <small>Workouts and notes stay.</small>
                    <button
                        type="button"
                        className="soft-button danger"
                        disabled={busy}
                        onClick={() => void send(() => update(viewer, path + '/delete', { athlete, days }))}
                    >
                        Remove {block.name}
                    </button>
                    <button type="button" className="soft-button" onClick={() => setRemoving(false)}>
                        Keep it
                    </button>
                </div>
            ) : (
                <button type="button" className="danger quiet-danger" onClick={() => setRemoving(true)}>
                    Remove this plan…
                </button>
            )}
        </FormModal>
    )
}
