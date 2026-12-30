import type { CSSProperties } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { MethodLink } from './MethodLink'
import type { Unit } from './metrics'
import { planSports, type Plan, type Session } from './plan'
import { doneWords, sessionWords, sportNames, states, stateWords } from './scheduleParts'
import { dayState, planned, type Day, type StoredDay } from './scheduleWeeks'
import { minutesText, stridesText } from './scheduleUnits'
import type { Room, TodayReading } from './todayReadings'

function dayOf(plan: Plan, day: string): Day {
    const inside = plan.blocks.some(block => block.start <= day && day <= block.end)
    const entry = inside ? plan.days.find(item => item.day === day) : undefined
    const done = plan.actual?.filter(item => item.day === day) ?? []
    const log = plan.logs?.find(item => item.day === day)
    return { day, plan: entry, done, log, outside: !inside, state: dayState(entry, done, log, { today: day, day, own: true }) }
}

/** How one of several sessions went, or nothing where two of a sport cannot be told apart. */
function sessionState(day: Day, plan: StoredDay, session: Session): Day | undefined {
    const { sport } = session
    if (sport === 'other' || plan.sessions.filter(item => item.sport === sport).length > 1) return undefined
    const only = { ...plan, sessions: [session] },
        gym = sport === 'gym',
        done = day.done.filter(item => (gym ? item.strength : item.sport === sport)),
        log = gym ? day.log : undefined
    return { ...day, plan: only, done, log, state: dayState(only, done, log, { today: day.day, day: day.day, own: true }) }
}

function SessionLine({ session, state, unit }: { session: Session; state?: Day; unit: Unit }) {
    const { strides, ...rest } = session
    const text = sessionWords(rest, unit)
    const [, Icon] = states[state?.state ?? 'ahead']
    return (
        <li>
            <div className="today-session" data-long={text.length > 30 || undefined}>
                {text}
            </div>
            {state && (
                <span className="today-state" data-state={state.state}>
                    <Icon size={18} aria-hidden="true" />
                    {stateWords(state, unit, state.day, true)}
                </span>
            )}
            {strides && <div className="today-strides">+ {stridesText(strides)}</div>}
        </li>
    )
}

function Sessions({ day, unit, tone }: { day: Day; unit: Unit; tone: string }) {
    const { plan } = day,
        sessions = plan?.sessions ?? []
    const parts = sessions.map(session => (plan && sessions.length > 1 ? sessionState(day, plan, session) : undefined))
    const told = parts.length > 0 && parts.every(part => part)
    const status = told ? '' : stateWords(day, unit, day.day, true)
    const logged = day.done.map(item => {
        const [amount] = doneWords(item, unit)
        if (item.sport === 'other') return amount.toLowerCase()
        const size = item.distanceM ? amount : item.durationSec ? minutesText(item.durationSec) : ''
        const sport = sportNames[item.sport][0]
        return [size, sport.toLowerCase()].filter(Boolean).join(' ')
    })
    if (day.log?.gym && !day.done.some(item => item.strength)) logged.push('gym')
    const distances = planSports.flatMap(sport => {
        const range = planned(sessions, sport)
        return range?.min ? [{ goal: range.min, done: day.done.find(item => item.sport === sport)?.distanceM ?? 0 }] : []
    })
    const target = !told && distances.length === 1 ? distances[0] : undefined
    return (
        <>
            {sessions.length ? (
                <ul className="today-sessions" data-multiple={sessions.length > 1 || undefined}>
                    {sessions.map((session, i) => (
                        <SessionLine key={i} session={session} state={parts[i]} unit={unit} />
                    ))}
                </ul>
            ) : (
                <div className="today-session">{plan ? 'Rest day' : 'Nothing planned'}</div>
            )}
            {(logged.length > 0 || status) && (
                <div className="today-status">
                    <span>
                        {logged.length
                            ? logged.join(', ') + ' logged'
                            : day.state === 'rest'
                              ? 'No sessions scheduled'
                              : 'Nothing logged yet'}
                    </span>
                    {status && day.state !== 'rest' && <b>{status}</b>}
                </div>
            )}
            {target && (
                <div className="today-track" aria-hidden="true" style={{ '--tone': tone } as CSSProperties}>
                    <div style={{ width: Math.min(100, (100 * target.done) / target.goal) + '%' }} />
                </div>
            )}
        </>
    )
}

type Destination = 'schedule' | 'progress'
/** Covers the whole section it is in, so that a press anywhere but on another button opens the page. */
const PageLink = ({ to, open }: { to: Destination; open: (page: Destination) => void }) => (
    <a
        className="today-link"
        href={'#' + to}
        onClick={event => {
            // A new tab or window is left to the browser.
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
            event.preventDefault()
            open(to)
        }}
    >
        {to === 'schedule' ? 'Schedule' : 'Progress'} <ArrowUpRight size={16} aria-hidden="true" />
    </a>
)

/** The button is gone once the plan is in, so the focus goes to the link beside it rather than nowhere. */
const passFocus = (button: HTMLButtonElement | null) => () => {
    if (button && document.activeElement === button)
        button.closest('.today-plan')?.querySelector<HTMLElement>('.today-link')?.focus({ preventScroll: true })
}
const Retry = ({ retry }: { retry: () => Promise<void> }) => (
    <button type="button" ref={passFocus} className="text-btn" onClick={() => void retry()}>
        Try again
    </button>
)

/** Digits lead and their units are quieter. */
const Figure = ({ text }: { text: string }) => text.split(/(\d+)/).map((part, i) => (i % 2 ? part : part && <small key={i}>{part}</small>))

interface TodayProps {
    today: string
    unit: Unit
    /** Identify whose day is shown when the page is shared with other athletes. */
    name?: string
    /** The viewer's color. */
    tone: string
    readings: TodayReading[]
    /** Where a fourth reading, fitness, may come and is not there. */
    room?: Room
    plan?: Plan
    failed: boolean
    retry: () => Promise<void>
    open: (page: Destination) => void
}

/** Omit empty days before CardGrid places the cells, preserving their saved positions. */
export function todayCard({ today, unit, name, tone, readings, room, plan, failed, retry, open }: TodayProps) {
    const day = plan && dayOf(plan, today)
    const loading = room === 'loading',
        count = readings.length + (loading ? 1 : 0)
    if (day && !day.plan && !count) return undefined
    // An empty place makes no gap where all are in one row, and holds the second row open on a phone.
    const four = count === 4 ? 'now' : count === 3 && room === 'empty' ? 'room' : undefined
    const few = readings.find(reading => reading.recorded)?.recorded
    return (
        <section className="today-card" aria-label="Today" data-four={four}>
            <div className="today-plan">
                <div className="today-head">
                    <h2>{name ? 'Today for ' + name : 'Today'}</h2>
                    <PageLink to="schedule" open={open} />
                </div>
                {day ? (
                    <Sessions day={day} unit={unit} tone={tone} />
                ) : failed ? (
                    <p className="today-failed" role="alert">
                        Couldn’t load your plan. <Retry retry={retry} />
                    </p>
                ) : (
                    <div className="today-ghost" role="status">
                        <span className="sr-only">Loading today’s plan…</span>
                        <i />
                        <i />
                    </div>
                )}
            </div>
            {count > 0 && (
                <div className="today-health">
                    <div className="today-head">
                        <h3>Your readings</h3>
                        <MethodLink id="today" about="your readings" />
                        <PageLink to="progress" open={open} />
                    </div>
                    <dl className="today-readings">
                        {readings.map(({ label, value, comparison }) => (
                            <div key={label}>
                                <dt>{label}</dt>
                                <dd className="today-value">
                                    <Figure text={value} />
                                </dd>
                                {comparison && <dd className="today-usual">{comparison}</dd>}
                            </div>
                        ))}
                        {loading && (
                            <div>
                                <dt>Fitness</dt>
                                <dd className="today-value">
                                    <span className="sr-only">Loading…</span>
                                    <i aria-hidden="true" />
                                </dd>
                                <dd className="today-usual" aria-hidden="true">
                                    &nbsp;
                                </dd>
                            </div>
                        )}
                    </dl>
                    {few && <p className="today-few">{few}. More readings needed to compare.</p>}
                </div>
            )}
        </section>
    )
}
