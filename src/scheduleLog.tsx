/** The weeks of a plan under their phases. An open week shows its days, planned beside done. */
import type { CSSProperties } from 'react'
import { ArrowDownRight, ChevronDown, Dumbbell, Moon, NotebookPen, Pencil } from 'lucide-react'
import type { Unit } from './metrics'
import type { PlanSport, Session } from './plan'
import { isPlanSport } from './scheduleDraft'
import {
    doneText,
    doneWords,
    sessionWords,
    span,
    spoken,
    sportNames,
    states,
    stateWords,
    Struck,
    TileIcons,
    weekTone,
} from './scheduleParts'
import { minutesText, rangeAmount, rangeText, stridesText, unitOf } from './scheduleUnits'
import { planned, same, type Day, type Phase, type Sport, type Week } from './scheduleWeeks'
import { formatDay } from './ui'

/** How a page about someone may be used. */
export interface Rights {
    own: boolean
    canEdit: boolean
    /** Whether their mileage is shared. */
    shared: boolean
}
export interface Edits {
    day: (day: string) => void
    days: (week: string) => void
    week: (week: string) => void
}

/** The most telling thing about a day in as few characters as a phone has room for, and `all` its activities, the main sport first. */
export function brief(
    { plan, done, state }: Day,
    main: PlanSport,
    unit: Unit,
): { text?: string; sport?: Session['sport']; all: Session['sport'][] } {
    const sports = plan?.sessions.map(session => session.sport) ?? []
    const first = [main, ...sports, ...done.map(item => item.sport)].find(
        sport => sports.includes(sport) || (state === 'extra' && done.some(item => item.sport === sport)),
    )
    const each = sports.length ? sports : state === 'extra' ? done.map(item => (item.strength ? 'gym' : item.sport)) : [],
        all = [...each.filter(sport => sport === main), ...each.filter(sport => sport !== main)]
    if (!first) return { all }
    const ran = done.find(item => item.sport === first)
    if (!isPlanSport(first)) return { sport: first, all }
    if (ran?.distanceM && (state === 'done' || state === 'short' || state === 'extra'))
        return { sport: first, text: doneText(ran.distanceM, first, unit), all }
    const range = planned(plan?.sessions ?? [], first)
    return { sport: first, text: range && rangeAmount(range, first, unit), all }
}

/** What a day holds, for a screen reader. */
export const daySaid = (day: Day, unit: Unit, today: string, { shared, own }: Rights) =>
    [
        day.plan && (day.plan.sessions.length ? 'planned ' + day.plan.sessions.map(item => sessionWords(item, unit)).join(' and ') : ''),
        day.done.length > 0 && day.done.map(item => doneWords(item, unit)[0]).join(' and ') + ' done',
        shared && stateWords(day, unit, today, own),
    ]
        .filter(Boolean)
        .join(', ') || 'nothing planned'

/** Training outside the plan only means something in a week whose days were planned. */
export const stateShown = (day: Day, week: Week, { shared }: Rights) =>
    shared && (day.state !== 'extra' || week.detailed) ? day.state : undefined

function Cell({ day, main, unit, today, rights }: { day: Day; main: PlanSport; unit: Unit; today: string; rights: Rights }) {
    const { text, sport, all } = brief(day, main, unit)
    const Mark = day.state && states[day.state][1],
        Icon = all.length < 2 && sport && (sport !== main || !text) ? sportNames[sport][1] : undefined
    return (
        <li
            className="cell-day"
            data-state={day.state}
            data-plan={!!day.plan?.sessions.length || undefined}
            data-today={day.day === today || undefined}
        >
            <span className="sr-only">
                {spoken(day.day)}: {daySaid(day, unit, today, rights)}
            </span>
            <span className="cell-letter" aria-hidden="true">
                {formatDay(day.day, { weekday: 'narrow' })}
            </span>
            <span className="cell-body" data-tight={(Icon && text && text.length > 3) || undefined} aria-hidden="true">
                {Icon && <Icon size={14} />}
                {text && <b data-long={text.length > 4 || undefined}>{text}</b>}
                {all.length > 1 && <TileIcons sports={all} />}
                {day.plan?.sessions.length === 0 && !text && <Moon size={16} />}
            </span>
            <span className="cell-mark" aria-hidden="true">
                {Mark && day.state !== 'rest' && day.state !== 'ahead' && <Mark size={14} />}
            </span>
        </li>
    )
}
/** "32.4 of 45 mi". Before the week begins only the goal is there. */
export function Total({ item, week, unit }: { item: Sport; week: Week; unit: Unit }) {
    const { sport, goal, doneM } = item,
        before = week.plan?.was?.[sport],
        was = before && !(goal && same(before, goal)) ? before : undefined,
        started = week.when !== 'ahead' && doneM !== null
    return (
        <span className="total">
            {started && <b>{doneText(doneM, sport, unit)}</b>}
            {started && goal && ' of '}
            {was && (
                <>
                    <Struck>{rangeAmount(was, sport, unit)}</Struck>{' '}
                </>
            )}
            {goal ? started ? rangeText(goal, sport, unit) : <b>{rangeText(goal, sport, unit)}</b> : started && ' ' + unitOf(sport, unit)}
        </span>
    )
}

export function Bar({ item, top }: { item: Pick<Sport, 'sport' | 'goal' | 'doneM'>; top: number }) {
    const wide = (meters: number) => Math.min(100, (100 * meters) / top) + '%'
    return (
        <span
            className="bar"
            aria-hidden="true"
            style={
                {
                    '--goal': wide(item.goal?.max ?? 0),
                    '--least': wide(item.goal?.min ?? 0),
                    '--done': wide(item.doneM ?? 0),
                } as CSSProperties
            }
        >
            <i className="bar-goal" />
            <i className="bar-least" />
            {!!item.doneM && <i className="bar-done" />}
        </span>
    )
}

export function Planned({ day, unit }: { day: Day; unit: Unit }) {
    const { plan } = day
    return (
        <div className="day-plan">
            {plan?.was && (
                <p className="day-was">
                    <Struck>{plan.was.map(item => sessionWords(item, unit)).join(', ') || 'Rest day'}</Struck>
                </p>
            )}
            {plan?.sessions.map((session, i) => {
                const { sport, distanceM, durationSec, type, detail, strides } = session
                const [name, Icon] = sportNames[sport]
                const size =
                    distanceM && isPlanSport(sport) ? rangeText(distanceM, sport, unit) : durationSec ? minutesText(durationSec) : name
                return (
                    <div key={i} className="session">
                        <Icon size={17} aria-label={size === name ? undefined : name} role={size === name ? 'presentation' : 'img'} />
                        <p>
                            <b>{size}</b> {type}
                            {distanceM && durationSec && <span className="quiet"> in {minutesText(durationSec)}</span>}
                            {strides && <span className="session-strides">{'+ ' + stridesText(strides)}</span>}
                            {detail && <span className="session-detail">{detail}</span>}
                        </p>
                    </div>
                )
            })}
            {plan && !plan.sessions.length && (
                <p className="session">
                    <Moon size={17} aria-hidden="true" />
                    <span>Rest day</span>
                </p>
            )}
            {!plan && <p className="day-none">{day.outside ? 'Outside the plan' : 'Nothing planned'}</p>}
        </div>
    )
}

function Done({ day, unit }: { day: Day; unit: Unit }) {
    return (
        <div className="day-done">
            {day.done.map(item => {
                const [name, Icon] = item.strength ? sportNames.gym : sportNames[item.sport]
                const [far, rest] = doneWords(item, unit)
                return (
                    <div key={item.sport} className="session">
                        <Icon size={17} role="img" aria-label={name + ' done'} />
                        <p>
                            <b>{far}</b> <span className="quiet">{rest.join(' · ')}</span>
                            {item.logged && <span className="quiet"> · typed in</span>}
                        </p>
                    </div>
                )
            })}
            {day.log?.gym && (
                <div className="session">
                    <Dumbbell size={17} role="img" aria-label="Gym, noted" />
                    <p>
                        <b>{day.log.gym}</b> <span className="quiet">noted</span>
                    </p>
                </div>
            )}
        </div>
    )
}

export function DayRow({
    day,
    week,
    unit,
    today,
    rights,
    edit,
}: {
    day: Day
    week: Week
    unit: Unit
    today: string
    rights: Rights
    edit?: (day: string) => void
}) {
    const shown = stateShown(day, week, rights)
    const Mark = shown && shown !== 'rest' && states[shown][1]
    const { log } = day
    const name = (
        <>
            <b>{formatDay(day.day, { weekday: 'short' })}</b> <span>{formatDay(day.day)}</span>
        </>
    )
    return (
        <li className="day" data-state={shown} data-today={day.day === today || undefined}>
            <h4>
                {edit ? (
                    <button
                        type="button"
                        onClick={() => edit(day.day)}
                        aria-label={`Edit ${formatDay(day.day, { weekday: 'short' })} ${formatDay(day.day)}`}
                    >
                        {name}
                    </button>
                ) : (
                    name
                )}
            </h4>
            <Planned day={day} unit={unit} />
            <Done day={day} unit={unit} />
            <p className="day-state">
                {Mark && (
                    <>
                        <Mark size={17} aria-hidden="true" /> {stateWords(day, unit, today, rights.own)}
                    </>
                )}
            </p>
            {edit && <Pencil className="day-edit" size={15} aria-hidden="true" />}
            {log && (log.note || log.restingHr || log.chestStrap) && (
                <div className="day-note">
                    <NotebookPen size={15} role="img" aria-label="Note" />
                    <p>
                        {log.note}
                        {(log.restingHr || log.chestStrap) && (
                            <span className="quiet">
                                {[log.restingHr && `Resting heart rate ${log.restingHr}`, log.chestStrap && 'Chest strap']
                                    .filter(Boolean)
                                    .join(' · ')}
                            </span>
                        )}
                    </p>
                </div>
            )}
        </li>
    )
}

function OpenWeek({ week, unit, today, rights, edits }: { week: Week; unit: Unit; today: string; rights: Rights; edits: Edits }) {
    const { plan, days } = week
    const written = week.detailed || days.some(day => day.done.length || day.log)
    return (
        <div className="week-body">
            <div className="week-top">
                {week.sports.length > 0 && (
                    <ul className="week-sports">
                        {week.sports.map(item => {
                            const [name, Icon] = sportNames[item.sport]
                            return (
                                <li key={item.sport}>
                                    <Icon size={17} aria-hidden="true" />
                                    <span className="week-sport">{name}</span>
                                    <Total item={item} week={week} unit={unit} />
                                    {week.when !== 'ahead' && <Bar item={item} top={Math.max(item.goal?.max ?? 0, item.doneM ?? 0, 1)} />}
                                    <span className="week-share">
                                        {week.when !== 'ahead' && item.percent !== null && item.percent + '%'}
                                    </span>
                                </li>
                            )
                        })}
                    </ul>
                )}
                {(week.gym.planned > 0 || !!week.gym.done) && (
                    <p className="week-gym">
                        <Dumbbell size={17} aria-hidden="true" />
                        <span className="week-sport">Gym</span>
                        <span>
                            {week.gym.planned
                                ? week.when === 'ahead' || week.gym.done === null
                                    ? `${week.gym.planned} planned`
                                    : rights.own
                                      ? `${week.gym.done} of ${week.gym.planned}`
                                      : // The rest may be in their notes, so it is not said to be missing.
                                        `${week.gym.planned} planned, ${week.gym.done} recorded`
                                : `${week.gym.done} done`}
                        </span>
                    </p>
                )}
                {plan?.note && <p className="week-note">{plan.note}</p>}
                {rights.canEdit && (
                    <div className="week-actions">
                        <button type="button" className="soft-button" onClick={() => edits.days(week.week)}>
                            {week.detailed ? 'Edit days' : 'Plan the days'}
                        </button>
                        <button type="button" className="soft-button" onClick={() => edits.week(week.week)}>
                            {plan ? 'Edit goal' : 'Set a goal'}
                        </button>
                    </div>
                )}
            </div>
            {written && (
                <p className="days-head" aria-hidden="true">
                    <i />
                    <span>Planned</span>
                    <span>{rights.shared && week.when !== 'ahead' && 'Done'}</span>
                </p>
            )}
            {written ? (
                <ol className="days" aria-label={`Days, ${span(week.week, week.end)}`}>
                    {days.map(day => (
                        <DayRow
                            key={day.day}
                            {...{ day, week, unit, today, rights }}
                            edit={(rights.canEdit && !day.outside) || rights.own ? edits.day : undefined}
                        />
                    ))}
                </ol>
            ) : (
                <p className="week-empty">{week.when !== 'past' ? 'The days are still open.' : 'No days were planned.'}</p>
            )}
        </div>
    )
}

function WeekRow({
    week,
    main,
    unit,
    today,
    rights,
    edits,
    open,
    toggle,
    top,
    style,
}: {
    week: Week
    main: PlanSport
    unit: Unit
    today: string
    rights: Rights
    edits: Edits
    open: boolean
    toggle: () => void
    top: (sport: PlanSport) => number
    style: CSSProperties
}) {
    const item = week.sports.find(({ sport }) => sport === main),
        others = week.sports.filter(({ sport, goal }) => sport !== main && goal)
    const dayByDay = week.detailed || week.days.some(day => day.done.length)
    return (
        <li className="week" id={'week-' + week.week} data-open={open || undefined} data-when={week.when} style={style}>
            <div className="week-head">
                <div className="week-name">
                    <h3>
                        <button type="button" aria-expanded={open} onClick={toggle}>
                            {span(week.week, week.end)}
                        </button>
                    </h3>
                    <p>
                        {week.when === 'now' ? 'This week' : 'Week ' + week.number}
                        {week.plan?.down && (
                            <span className="week-down">
                                <ArrowDownRight size={14} aria-hidden="true" /> Down week
                            </span>
                        )}
                    </p>
                </div>
                {open ? null : dayByDay ? (
                    <ul className="week-days" aria-label="Days">
                        {week.days.map(day => (
                            <Cell
                                key={day.day}
                                day={week.detailed ? day : { ...day, state: day.done.length ? 'done' : undefined }}
                                {...{ main, unit, today, rights }}
                            />
                        ))}
                    </ul>
                ) : (
                    <div className="week-ahead">{item && <Bar item={item} top={top(main)} />}</div>
                )}
                {/* An open week says all of this at more length below. */}
                <div className="week-total" hidden={open}>
                    {item && <Total item={item} week={week} unit={unit} />}
                    {week.when !== 'ahead' && item && item.percent !== null && <span className="week-share">{item.percent}%</span>}
                    {others.length > 0 && (
                        <span className="week-others">
                            {others.map(({ sport, goal, percent }) => {
                                const [name, Icon] = sportNames[sport]
                                return (
                                    <span key={sport}>
                                        <Icon size={14} role="img" aria-label={name} />{' '}
                                        {week.when !== 'ahead' && percent !== null ? percent + '%' : goal && rangeText(goal, sport, unit)}
                                    </span>
                                )
                            })}
                        </span>
                    )}
                </div>
                <ChevronDown className="week-turn" size={18} aria-hidden="true" />
            </div>
            {open && <OpenWeek {...{ week, unit, today, rights, edits }} />}
        </li>
    )
}

export function WeekLog({
    phases,
    from,
    main,
    unit,
    today,
    rights,
    edits,
    open,
    toggle,
}: {
    phases: Phase[]
    /** Weeks before this one are left out. */
    from: string
    main: PlanSport
    unit: Unit
    today: string
    rights: Rights
    edits: Edits
    open: string[]
    toggle: (week: string) => void
}) {
    const weeks = phases.flatMap(phase => phase.weeks)
    const top = (sport: PlanSport) =>
        Math.max(
            1,
            ...weeks.flatMap(week => week.sports.flatMap(item => (item.sport === sport ? [item.goal?.max ?? 0, item.doneM ?? 0] : []))),
        )
    const named = phases.length > 1 || !!phases[0]?.name
    return (
        <div className="log">
            {phases.map(phase => {
                const shown = phase.weeks.filter(({ week }) => week >= from),
                    first = phase.weeks[0]!,
                    last = phase.weeks.at(-1)!
                return (
                    shown.length > 0 && (
                        <section
                            key={first.week}
                            className="phase"
                            style={weekTone(phases, phase, first)}
                            aria-label={phase.name ?? 'Weeks without a phase'}
                        >
                            {named && (
                                <header className="phase-name">
                                    <h2>{phase.name ?? 'No phase'}</h2>
                                    <p>{first === last ? 'Week ' + first.number : `Weeks ${first.number} – ${last.number}`}</p>
                                </header>
                            )}
                            <ul className="phase-weeks">
                                {shown.map(week => (
                                    <WeekRow
                                        key={week.week}
                                        {...{ week, main, unit, today, rights, edits, top }}
                                        open={open.includes(week.week)}
                                        toggle={() => toggle(week.week)}
                                        style={weekTone(phases, phase, week)}
                                    />
                                ))}
                            </ul>
                        </section>
                    )
                )
            })}
        </div>
    )
}
