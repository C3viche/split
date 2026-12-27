/** Plans of a group beside each other: one week day by day, and whole builds from their first day. */
import { useCallback, useId, useMemo, useState } from 'react'
import {
    Bike,
    ChevronLeft,
    ChevronRight,
    Circle,
    CircleCheck,
    CircleMinus,
    CirclePlus,
    CircleX,
    Moon,
    WavesLadder,
    type LucideIcon,
} from 'lucide-react'
import { loadGroupPlans } from './client'
import type { Athlete } from './data'
import {
    amountText,
    buildOf,
    dayState,
    dayStates,
    initials,
    measure,
    pairText,
    weekOf,
    type Build,
    type DayState,
    type FriendDay,
    type FriendPlan,
    type GroupPlans,
    type PlanSharing,
} from './friendPlans'
import { useFresh } from './Goals'
import { shortName, Swatch } from './Group'
import { monday, shift, type Unit } from './metrics'
import { compareLimit, toggleSlot } from './peers'
import { planSports, type PlanSport } from './plan'
import { one, TimeChart, tone, type Mark } from './progressChart'
import { color, formatDay, Segments } from './ui'

/** How many weeks to each side of this one can be looked at. They are read at once, so moving between them is instant. */
const reach = 4
/** The viewer and three others. */
const drawnLimit = compareLimit + 1
const sportNames: Record<PlanSport, string> = { run: 'Run', ride: 'Ride', swim: 'Swim' }
/** Running is what most of it is, so only the others are marked. */
const sportIcons: Partial<Record<PlanSport, LucideIcon>> = { ride: Bike, swim: WavesLadder }
const stateIcons: Record<DayState, LucideIcon> = {
    done: CircleCheck,
    short: CircleMinus,
    missed: CircleX,
    extra: CirclePlus,
    rest: Moon,
    ahead: Circle,
}

function Sport({ sport }: { sport: PlanSport }) {
    const Icon = sportIcons[sport]
    return Icon ? (
        <>
            <Icon size={14} aria-hidden="true" className="pf-sport" />
            <span className="sr-only">{sportNames[sport]} </span>
        </>
    ) : null
}

function State({ state }: { state: DayState }) {
    const Icon = stateIcons[state]
    return <Icon size={16} aria-hidden="true" data-state={state} />
}

/** "8.1 / 8.0 mi" with a sign for how it went, which a screen reader hears in words. */
function Day({ person, entry, today, unit }: { person: FriendPlan; entry: FriendDay | undefined; today: string; unit: Unit }) {
    const state = dayState(person, entry, today)
    if (!entry) return <span className="pf-none">–</span>
    const { planned, done, gym } = entry
    const sports = planSports.filter(sport => [...(planned?.sports ?? []), ...done].some(item => item.sport === sport))
    const lines = sports.map(sport => {
        const goal = planned?.sports.find(item => item.sport === sport),
            did = done.find(item => item.sport === sport)
        const minutes = goal && !goal.distanceM && goal.durationSec ? Math.round(goal.durationSec / 60) + ' min' : null
        const distance = did || goal?.distanceM ? pairText(did?.distanceM ?? null, goal?.distanceM ?? null, sport, unit) : null
        const text = [distance, minutes].filter(Boolean).join(' / ') || sportNames[sport]
        return (
            <span key={sport} className="pf-amount">
                <Sport sport={sport} />
                {/* On its own a number could be either. */}
                {!did && <span className="sr-only">Planned </span>}
                {text}
            </span>
        )
    })
    const resting = planned && !planned.sports.length && !planned.gym && !planned.other
    return (
        <span className="pf-day" data-planned={!done.length && !gym}>
            {state && <State state={state} />}
            <span>
                {state && <span className="sr-only">{dayStates[state]}: </span>}
                {lines}
                {resting && !done.length && !gym && <span className="pf-amount">Rest</span>}
                {(planned?.gym || gym) && <span className="pf-amount">Gym</span>}
                {planned?.other && <span className="pf-amount">Other</span>}
            </span>
        </span>
    )
}

/** How much of a week's plan is done, by sport, with the percent first: raw distance always favors the same person. */
function WeekTotal({ person, week, unit }: { person: FriendPlan; week: string; unit: Unit }) {
    const totals = weekOf(person, week)
    const plan = person.weeks.find(item => item.week === week)
    return (
        <div className="pf-total">
            {!person.trained && <span className="pf-unshared">Not shared</span>}
            {!totals.length && person.trained && <span className="pf-none">Nothing planned</span>}
            {totals.map(({ sport, goal, doneM, percent }) => (
                <div key={sport}>
                    {percent !== null && <b>{percent}%</b>}
                    <small>
                        <Sport sport={sport} />
                        {pairText(doneM, goal, sport, unit)}
                        {doneM === null ? ' planned' : !goal && ', no goal'}
                    </small>
                    {percent !== null && (
                        <span className="pf-meter" aria-hidden="true">
                            <i style={{ width: Math.min(100, percent) + '%' }} />
                        </span>
                    )}
                </div>
            ))}
            {plan?.down && <small>Down week</small>}
        </div>
    )
}

const Mark = ({ text, stroke }: { text: string; stroke: string }) => (
    <span className="pf-initials" aria-hidden="true" style={tone(stroke)}>
        {text}
    </span>
)

interface Shown {
    people: FriendPlan[]
    marks: string[]
    colors: string[]
    today: string
    unit: Unit
    open: (athlete: string) => void
}

export function GroupWeek({ people, marks, colors, today, unit, week, open }: Shown & { week: string }) {
    const days = Array.from({ length: 7 }, (_, i) => shift(week, i))
    const entryOf = (person: FriendPlan, day: string) => person.days.find(entry => entry.day === day)
    const name = (person: FriendPlan, i: number) => (
        <button type="button" className="pf-name" onClick={() => open(person.id)}>
            <Mark text={marks[i] ?? ''} stroke={colors[i] ?? ''} />
            <span>
                <span className="sr-only">Open the plan of </span>
                {person.name}
                {person.you && <span className="you">You</span>}
            </span>
        </button>
    )
    const used = new Set(people.flatMap(person => days.map(day => dayState(person, entryOf(person, day), today))))
    return (
        <>
            {/* The same week twice, of which the width of the page leaves one: a table, or days with everyone under them. */}
            <table className="pf-table">
                <caption className="sr-only">The week of {formatDay(week)}, done and planned</caption>
                <thead>
                    <tr>
                        <th scope="col">Athlete</th>
                        <th scope="col">Of the week’s plan</th>
                        {days.map(day => (
                            <th scope="col" key={day} aria-current={day === today ? 'date' : undefined}>
                                {formatDay(day, { weekday: 'short' })} {formatDay(day, { day: 'numeric' })}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {people.map((person, i) => (
                        <tr key={person.id}>
                            <th scope="row">{name(person, i)}</th>
                            <td>
                                <WeekTotal person={person} week={week} unit={unit} />
                            </td>
                            {days.map(day => (
                                <td key={day} data-today={day === today || undefined}>
                                    <Day person={person} entry={entryOf(person, day)} today={today} unit={unit} />
                                </td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
            <div className="pf-stack">
                <ul className="pf-people">
                    {people.map((person, i) => (
                        <li key={person.id}>
                            {name(person, i)}
                            <WeekTotal person={person} week={week} unit={unit} />
                        </li>
                    ))}
                </ul>
                <dl className="pf-days">
                    {days.map(day => (
                        <div key={day} data-today={day === today || undefined}>
                            <dt>
                                {formatDay(day, { weekday: 'short' })} <span>{formatDay(day, { day: 'numeric' })}</span>
                            </dt>
                            <dd>
                                <ul>
                                    {people.map((person, i) => (
                                        <li key={person.id}>
                                            <Mark text={marks[i] ?? ''} stroke={colors[i] ?? ''} />
                                            <span className="sr-only">{person.name}: </span>
                                            <Day person={person} entry={entryOf(person, day)} today={today} unit={unit} />
                                        </li>
                                    ))}
                                </ul>
                            </dd>
                        </div>
                    ))}
                </dl>
            </div>
            <ul className="pf-key" aria-label="Signs">
                {(Object.keys(dayStates) as DayState[])
                    .filter(state => used.has(state))
                    .map(state => (
                        <li key={state}>
                            <State state={state} />
                            {dayStates[state]}
                        </li>
                    ))}
                <li>Done / planned</li>
            </ul>
        </>
    )
}

/** Everyone's current plan from its own first day, so that builds with different race dates can be compared. */
export function GroupBuilds({ people, colors, today, unit }: Omit<Shown, 'marks' | 'open'>) {
    const heading = useId(),
        hint = useId()
    const bySport = useMemo(
        () =>
            planSports.flatMap(sport => {
                const builds = people.flatMap((person, i) => {
                    const build = buildOf(person, sport, today)
                    return build ? [{ ...build, color: colors[i] ?? '' }] : []
                })
                return builds.length ? [{ sport, builds }] : []
            }),
        [people, colors, today],
    )
    const [picked, setPicked] = useState<PlanSport>('run')
    const [chosen, setChosen] = useState<(string | null)[]>()
    const current = bySport.find(({ sport }) => sport === picked) ?? bySport[0]
    // Two others to begin with. A line has to be found among them, and everyone is in the table.
    const slots = useMemo(() => {
        const peers = (current?.builds ?? []).filter(({ person }) => !person.you).map(({ person }) => person.id)
        const held = chosen?.map(id => (id !== null && peers.includes(id) ? id : null))
        return held ?? Array.from({ length: compareLimit }, (_, i) => (i < 2 ? (peers[i] ?? null) : null))
    }, [current, chosen])
    const everyone = people.map(({ name }) => name)
    const chart = useMemo(() => {
        if (!current) return null
        const { sport, builds } = current
        const names = people.map(({ name }) => name)
        const drawn = [
            ...builds.filter(({ person }) => person.you),
            ...slots.flatMap(id => builds.find(({ person }) => person.id === id) ?? []),
        ]
        if (!drawn.length) return null
        const length = Math.max(...drawn.map(build => build.length))
        const { of, name: unitName } = measure(sport, unit)
        const text = one(value => value.toLocaleString('en-US', { maximumFractionDigits: 0 }) + ' ' + unitName)
        const line = (build: Build & { color: string }, faint: boolean): Mark<number> => {
            const slot = slots.indexOf(build.person.id)
            const metres = faint ? build.planned : build.done
            return {
                name: build.person.you ? (faint ? 'Your plan' : 'You') : shortName(build.person.name, names) + (faint ? ', plan' : ''),
                kind: 'line',
                color: build.color,
                value: row => {
                    const value = metres?.[row]
                    return value === undefined ? null : of(value)
                },
                format: text,
                faint,
                ...(slot >= 0 ? { peer: slot } : {}),
            }
        }
        const weeks = Math.ceil(length / 7),
            step = [1, 2, 4, 8, 13, 26].find(every => weeks / every <= 7) ?? 52
        return {
            rows: Array.from({ length }, (_, i) => i),
            marks: drawn.flatMap(build => [...(build.done ? [line(build, false)] : []), line(build, true)]),
            across: {
                name: 'Day',
                ticks: Array.from({ length: Math.ceil(weeks / step) }, (_, i) => String(i * step * 7)),
                format: (row: string) => 'Week ' + (Number(row) / 7 + 1),
                // Where the viewer is now, or whoever comes first.
                at: Math.min(length, drawn[0]?.dayNumber ?? 1) - 1,
            },
            tick: (value: number) => value.toLocaleString('en-US') + ' ' + unitName,
        }
    }, [current, slots, people, unit])
    if (!current) return null
    const { sport, builds } = current
    const full = slots.every(Boolean)
    return (
        <section className="pf-builds" aria-labelledby={heading}>
            <div className="pf-head">
                <h3 id={heading}>Builds from day one</h3>
                {bySport.length > 1 && (
                    <Segments
                        label="Sport"
                        options={bySport.map(item => [item.sport, sportNames[item.sport]] as const)}
                        selected={sport}
                        select={setPicked}
                    />
                )}
            </div>
            <p className="pf-lead">Total distance since the first day of each person’s current plan, whenever that was.</p>
            <ul className="pf-build-list">
                {builds.map(({ person, name, length, dayNumber, percent, done, planned, color: stroke }) => {
                    const slot = slots.indexOf(person.id),
                        blocked = slot < 0 && full
                    const total = done?.at(-1)
                    return (
                        <li key={person.id}>
                            {person.you ? (
                                <span className="pf-you">
                                    <i style={{ background: stroke }} aria-hidden="true" />
                                    You
                                </span>
                            ) : (
                                <button
                                    type="button"
                                    className="compare-chip"
                                    aria-pressed={slot >= 0}
                                    aria-disabled={blocked || undefined}
                                    aria-describedby={blocked ? hint : undefined}
                                    onClick={() => {
                                        if (!blocked) setChosen(toggleSlot(slots, person.id))
                                    }}
                                >
                                    {slot >= 0 ? <Swatch slot={slot} stroke={stroke} /> : <span className="pf-off" aria-hidden="true" />}
                                    <span>{shortName(person.name, everyone)}</span>
                                    <span className="sr-only"> on the chart</span>
                                </button>
                            )}
                            <span className="pf-share">
                                {percent !== null ? (
                                    <>
                                        <b>{percent}%</b> of plan so far
                                    </>
                                ) : done ? (
                                    'Just begun'
                                ) : (
                                    'Not shared'
                                )}
                            </span>
                            <span className="pf-sum">
                                {total === undefined
                                    ? `${amountText(planned.at(-1) ?? 0, sport, unit)} ${measure(sport, unit).name} planned`
                                    : `${amountText(total, sport, unit)} ${measure(sport, unit).name}`}
                            </span>
                            <small>
                                {name}, day {dayNumber} of {length}
                            </small>
                        </li>
                    )
                })}
            </ul>
            {full && builds.length > drawnLimit && (
                <p id={hint} className="pf-lead">
                    The chart carries three others at most. Turn one off to add another.
                </p>
            )}
            {chart && (
                <div className="pf-chart">
                    <TimeChart
                        label={`Total ${sportNames[sport].toLowerCase()} distance since the first day of the plan`}
                        rows={chart.rows}
                        day={String}
                        when={row => `Day ${row + 1}, week ${Math.floor(row / 7) + 1}`}
                        through={String}
                        marks={chart.marks}
                        tick={chart.tick}
                        across={chart.across}
                        zero
                        caption="Thin lines are what was planned, to the end of the plan."
                    />
                </div>
            )}
        </section>
    )
}

/** Colors by id, so that nobody changes color when the order or the week does. */
function colorsOf(people: FriendPlan[]) {
    const ids = people.map(({ id }) => id).sort()
    return people.map(({ id, name }) => color({ id, name, colorIndex: 6 + ids.indexOf(id) } satisfies Athlete))
}

export function GroupPlansBody({
    plans,
    group,
    unit,
    open,
}: {
    plans: GroupPlans
    group: string
    unit: Unit
    open: (athlete: string) => void
}) {
    const { people, today } = plans
    const thisWeek = monday(today)
    const [week, setWeek] = useState(thisWeek)
    const colors = useMemo(() => colorsOf(people), [people])
    if (people.length < 2) return <p className="pf-lead">Plans that members of {group} share with you will appear here.</p>
    const marks = initials(people.map(({ name }) => name))
    const step = (by: number) => {
        const to = shift(week, 7 * by),
            blocked = to < plans.from || shift(to, 6) > plans.to
        const Icon = by < 0 ? ChevronLeft : ChevronRight
        return (
            <button
                type="button"
                className="icon"
                aria-label={by < 0 ? 'Week before' : 'Week after'}
                aria-disabled={blocked || undefined}
                onClick={() => {
                    if (!blocked) setWeek(to)
                }}
            >
                <Icon size={18} aria-hidden="true" />
            </button>
        )
    }
    return (
        <>
            <div className="pf-week">
                {step(-1)}
                <span aria-live="polite">
                    {week === thisWeek && <b>This week</b>} {formatDay(week)} – {formatDay(shift(week, 6))}
                </span>
                {step(1)}
                {week !== thisWeek && (
                    <button type="button" className="text-btn" onClick={() => setWeek(thisWeek)}>
                        This week
                    </button>
                )}
            </div>
            <GroupWeek people={people} marks={marks} colors={colors} today={today} unit={unit} week={week} open={open} />
            <GroupBuilds people={people} colors={colors} today={today} unit={unit} />
        </>
    )
}

export function GroupPlansView({
    viewer,
    unit,
    today,
    groups,
    open,
}: {
    viewer: string
    unit: Unit
    today: string
    groups: PlanSharing['groups']
    open: (athlete: string) => void
}) {
    const [picked, setPicked] = useState<string>()
    const heading = useId()
    const group = groups.find(({ id }) => id === picked) ?? groups[0]
    const id = group?.id ?? ''
    const from = shift(monday(today), -7 * reach),
        to = shift(from, 14 * reach + 6)
    const { data, failed, reload } = useFresh(useCallback(() => loadGroupPlans(viewer, id, from, to), [viewer, id, from, to]))
    if (!group) return null
    return (
        <section className="pf-group" aria-labelledby={heading} aria-busy={!data && !failed}>
            <div className="pf-head">
                <h2 id={heading}>{groups.length > 1 ? 'Group' : group.name}</h2>
                {groups.length > 1 && (
                    <select aria-label="Group" value={group.id} onChange={event => setPicked(event.target.value)}>
                        {groups.map(({ id, name }) => (
                            <option key={id} value={id}>
                                {name}
                            </option>
                        ))}
                    </select>
                )}
            </div>
            {data ? (
                <GroupPlansBody key={id} plans={data} group={group.name} unit={unit} open={open} />
            ) : failed ? (
                <p role="alert" className="pf-lead">
                    Couldn’t load the plans of {group.name}.{' '}
                    <button type="button" className="text-btn" onClick={() => void reload()}>
                        Try again
                    </button>
                </p>
            ) : (
                <div className="pf-ghost">
                    <span className="sr-only">Loading…</span>
                    <i />
                    <i />
                    <i />
                </div>
            )}
        </section>
    )
}
