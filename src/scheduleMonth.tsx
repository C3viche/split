/** The same plan as a calendar: one month at a time, a row for each week and its sum at the end. */
import { useState, useSyncExternalStore } from 'react'
import { ArrowDownRight, ChevronLeft, ChevronRight, Moon, NotebookPen } from 'lucide-react'
import type { Unit } from './metrics'
import { planSports, type PlanSport, type Session } from './plan'
import { isPlanSport } from './scheduleDraft'
import { BesideDay, BesideOpen, besideSaid, BesideTile, type Beside } from './scheduleBeside'
import { Bar, brief, DayRow, daySaid, stateShown, Total, type Edits, type Rights } from './scheduleLog'
import { dated, doneText, span, spoken, sportNames, stateName, states, TileIcons, weekTone } from './scheduleParts'
import { minutesText, rangeText, stridesText, unitOf } from './scheduleUnits'
import { monthBy, planned, weeksOfMonth, type Block, type Day, type Phase, type Week } from './scheduleWeeks'
import { formatDay } from './ui'

const roomy = '(min-width: 760px)'
/** Whether a day has room for words. On a phone it opens below the month instead. */
const useRoomy = () =>
    useSyncExternalStore(
        change => {
            const media = matchMedia(roomy)
            media.addEventListener('change', change)
            return () => media.removeEventListener('change', change)
        },
        () => matchMedia(roomy).matches,
        () => true,
    )

export function MonthBar({ month, move, block, today }: { month: string; move: (month: string) => void; block: Block; today: string }) {
    const inPlan = today >= block.start && today <= block.end
    return (
        <div className="month-bar">
            {inPlan && month !== today.slice(0, 7) && (
                <button type="button" className="soft-button" onClick={() => move(today.slice(0, 7))}>
                    Today
                </button>
            )}
            <button
                type="button"
                className="icon"
                aria-label="Month before"
                disabled={month <= block.start.slice(0, 7)}
                onClick={() => move(monthBy(month, -1))}
            >
                <ChevronLeft size={19} aria-hidden="true" />
            </button>
            <h2 aria-live="polite">{formatDay(month + '-01', { month: 'long', year: 'numeric' })}</h2>
            <button
                type="button"
                className="icon"
                aria-label="Month after"
                disabled={month >= block.end.slice(0, 7)}
                onClick={() => move(monthBy(month, 1))}
            >
                <ChevronRight size={19} aria-hidden="true" />
            </button>
        </div>
    )
}

/** One sport of a day: "6.9 of 9–11 mi", what kind it was meant to be, and how much of it was done. */
function Entry({ day, sport, unit }: { day: Day; sport: Session['sport']; unit: Unit }) {
    const [name, Icon] = sportNames[sport]
    const sessions = day.plan?.sessions.filter(session => session.sport === sport) ?? [],
        did = day.done.find(item => item.sport === sport)
    const range = isPlanSport(sport) ? planned(sessions, sport) : undefined,
        minutes = sessions.reduce((sum, { durationSec = 0 }) => sum + durationSec, 0)
    const goal = range && isPlanSport(sport) ? rangeText(range, sport, unit) : minutes ? minutesText(minutes) : ''
    const far = did && isPlanSport(sport) && did.distanceM > 0 ? doneText(did.distanceM, sport, unit) : ''
    const type = sessions.flatMap(session => session.type ?? []).join(', ')
    return (
        <li>
            <p className="month-far">
                <Icon size={15} role="img" aria-label={name} />
                <span>
                    {far ? (
                        <>
                            <b>{far}</b> <span>{range ? 'of ' + goal : isPlanSport(sport) && unitOf(sport, unit)}</span>
                        </>
                    ) : (
                        <b>{goal || (did?.strength ? 'Strength' : name)}</b>
                    )}
                </span>
            </p>
            {type && <p className="month-type">{type}</p>}
            {sessions.map(
                ({ strides }, i) =>
                    strides && (
                        <p key={i} className="month-type">
                            {'+ ' + stridesText(strides)}
                        </p>
                    ),
            )}
            {far && range && isPlanSport(sport) && (
                <Bar item={{ sport, goal: range, doneM: did!.distanceM }} top={Math.max(range.max, did!.distanceM)} />
            )}
        </li>
    )
}

function Marks({ day, week, rights, small }: { day: Day; week: Week; rights: Rights; small?: boolean }) {
    const shown = day.outside ? undefined : stateShown(day, week, rights),
        Mark = shown && shown !== 'rest' && shown !== 'ahead' && states[shown][1]
    return (
        <span className="month-marks">
            {!small && day.log?.note && <NotebookPen size={14} role="img" aria-label="Has a note" />}
            {Mark && <Mark size={small ? 13 : 16} role="img" aria-label={stateName(shown, rights.own)} />}
        </span>
    )
}

function Words({ day, unit }: { day: Day; unit: Unit }) {
    const wanted = new Set([...(day.plan?.sessions ?? []), ...day.done].map(({ sport }) => sport))
    const sports = [...planSports, 'gym' as const, 'other' as const].filter(sport => wanted.has(sport))
    if (day.plan && !wanted.size)
        return (
            <p className="month-rest">
                <Moon size={15} aria-hidden="true" /> Rest
            </p>
        )
    return (
        <ul className="month-entries">
            {sports.map(sport => (
                <Entry key={sport} {...{ day, sport, unit }} />
            ))}
        </ul>
    )
}

function Sum({ week, main, unit, edit }: { week: Week; main: PlanSport; unit: Unit; edit?: () => void }) {
    const item = week.sports.find(({ sport }) => sport === main)
    const name = (
        <>
            {week.when === 'now' ? 'This week' : 'Week ' + week.number}
            {week.plan?.down && <ArrowDownRight size={14} role="img" aria-label="Down week" />}
        </>
    )
    return (
        <>
            <p className="month-week">
                {edit ? (
                    <button type="button" onClick={edit} aria-label={`Edit goal, ${span(week.week, week.end)}`}>
                        {name}
                    </button>
                ) : (
                    name
                )}
            </p>
            {item && <Total item={item} week={week} unit={unit} />}
            {week.when !== 'ahead' && item && item.percent !== null && <span className="week-share">{item.percent}%</span>}
            {week.sports.map(({ sport, goal, percent }) => {
                const [label, Icon] = sportNames[sport]
                return (
                    sport !== main &&
                    goal && (
                        <span key={sport} className="month-other">
                            <Icon size={14} role="img" aria-label={label} />{' '}
                            {week.when !== 'ahead' && percent !== null ? percent + '%' : rangeText(goal, sport, unit)}
                        </span>
                    )
                )
            })}
        </>
    )
}

export function MonthView({
    phases,
    month,
    main,
    unit,
    today,
    rights,
    edits,
    beside,
}: {
    phases: Phase[]
    month: string
    main: PlanSport
    unit: Unit
    today: string
    rights: Rights
    edits: Edits
    /** Someone whose plan is shown under this one. */
    beside?: Beside
}) {
    const wide = useRoomy()
    const [picked, setPicked] = useState(today)
    const rows = phases.flatMap(phase => weeksOfMonth(phase.weeks, month).map(week => ({ phase, week })))
    const days = rows.flatMap(({ week }) => week.days.map(day => ({ day, week }))),
        // Another month opens on its first day.
        open = days.find(({ day }) => day.day === picked) ?? days.find(({ day }) => !day.outside && day.day.startsWith(month)) ?? days[0]
    const editing = (day: Day) => ((rights.canEdit && !day.outside) || rights.own ? edits.day : undefined)
    return (
        <>
            <table className="month">
                <caption className="sr-only">
                    The plan in {formatDay(month + '-01', { month: 'long', year: 'numeric' })}
                    {beside && `, with ${beside.name}’s under yours`}
                </caption>
                <thead>
                    <tr>
                        {rows[0]?.week.days.map(({ day }) => (
                            <th key={day} scope="col">
                                <span aria-hidden="true">{formatDay(day, { weekday: wide ? 'short' : 'narrow' })}</span>
                                <span className="sr-only">{formatDay(day, { weekday: 'long' })}</span>
                            </th>
                        ))}
                        {wide && <th scope="col">Week</th>}
                    </tr>
                </thead>
                <tbody>
                    {rows.map(({ phase, week }) => (
                        <tr key={week.week} style={weekTone(phases, phase, week)}>
                            {week.days.map(day => {
                                const edit = editing(day),
                                    { text, sport, all } = brief(day, main, unit),
                                    Icon = all.length < 2 && sport && (sport !== main || !text) ? sportNames[sport][1] : undefined
                                const date = Number(day.day.slice(8))
                                return (
                                    <td
                                        key={day.day}
                                        data-state={stateShown(day, week, rights)}
                                        data-today={day.day === today || undefined}
                                        data-other={!day.day.startsWith(month) || undefined}
                                        data-outside={day.outside || undefined}
                                        data-picked={(!wide && day === open?.day) || undefined}
                                    >
                                        <div className="month-top">
                                            {!wide ? (
                                                <button
                                                    type="button"
                                                    aria-pressed={day === open?.day}
                                                    aria-label={`${spoken(day.day)}: ${daySaid(day, unit, today, rights)}${beside ? besideSaid(beside, day.day, unit) : ''}`}
                                                    onClick={() => setPicked(day.day)}
                                                >
                                                    {date}
                                                </button>
                                            ) : edit ? (
                                                <button type="button" aria-label={'Edit ' + spoken(day.day)} onClick={() => edit(day.day)}>
                                                    {date}
                                                </button>
                                            ) : (
                                                <time dateTime={day.day} title={dated(day.day)}>
                                                    {date}
                                                </time>
                                            )}
                                            {wide && <Marks {...{ day, week, rights }} />}
                                        </div>
                                        {wide ? (
                                            <>
                                                <Words day={day} unit={unit} />
                                                {beside && <BesideDay beside={beside} day={day.day} unit={unit} />}
                                            </>
                                        ) : (
                                            <div aria-hidden="true">
                                                <span className="month-brief">
                                                    {Icon ? (
                                                        <Icon size={16} />
                                                    ) : text ? (
                                                        <b>{text}</b>
                                                    ) : (
                                                        day.plan && all.length < 2 && <Moon size={14} />
                                                    )}
                                                    {all.length > 1 && <TileIcons sports={all} />}
                                                </span>
                                                <Marks {...{ day, week, rights }} small />
                                                {beside && <BesideTile beside={beside} day={day.day} unit={unit} />}
                                            </div>
                                        )}
                                    </td>
                                )
                            })}
                            {wide && (
                                <td className="month-sum">
                                    <Sum {...{ week, main, unit }} edit={rights.canEdit ? () => edits.week(week.week) : undefined} />
                                </td>
                            )}
                        </tr>
                    ))}
                </tbody>
            </table>
            {!wide && open && (
                <>
                    <ol className="month-day" aria-label="The day you picked">
                        <DayRow {...{ ...open, unit, today, rights }} edit={editing(open.day)} />
                    </ol>
                    {beside && <BesideOpen beside={beside} day={open.day.day} unit={unit} />}
                </>
            )}
        </>
    )
}
