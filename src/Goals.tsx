import { useCallback, useEffect, useRef, useState, type SubmitEvent } from 'react'
import { Check, Plus } from 'lucide-react'
import { z } from 'zod'
import { amountText, firstWeek, targetTitle, type TargetStatus } from './analysis/targets'
import { loadTargets, SettingsConflict, update, type Targets } from './client'
import { targetLimit, type Measure } from './data'
import { duration, type Unit } from './metrics'
import { GoalForm } from './GoalForm'
import { formatDay } from './ui'
import './goals.css'
import { formText } from './formText'

export const dayText = (day: string, today: string) =>
    day === today
        ? 'today'
        : formatDay(day, { month: 'short', day: 'numeric', ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }) })

/** Such as "12 of 20 mi". */
export function portion(measure: Measure, value: number, amount: number, unit: Unit) {
    // One more decimal tells a near miss from the real thing.
    const texts = (decimals: number) =>
        [amountText(measure, value, unit, false, decimals), amountText(measure, amount, unit, true, decimals)] as const
    const coarse = texts(1)
    const [now, goal] = coarse[0] !== coarse[1] || value >= amount ? coarse : texts(2)
    return `${measure === 'time' ? now : now.replace(/ .*/, '')} of ${goal}`
}

/** How a goal that is not reached stands, in words, with the part of it that is done. */
export function progressOf(
    { target, current, week, streak, checking }: Pick<TargetStatus, 'target' | 'current' | 'week' | 'streak' | 'checking'>,
    unit: Unit,
    today: string,
) {
    const begins = target.kind === 'habit' ? firstWeek(target.start) : target.start
    const end = target.kind === 'habit' ? undefined : target.end
    const dates =
        begins > today
            ? `Starts ${dayText(begins, today)}`
            : !end
              ? target.kind === 'habit'
                  ? ''
                  : `Since ${dayText(target.start, today)}`
              : end < today
                ? `Ended ${dayText(end, today)}`
                : `By ${dayText(end, today)}`
    const notes = [dates, checking && 'Older runs are still being checked.']
    if (target.kind === 'speed')
        // Rounded up, so that a near miss does not read as the time itself.
        return { main: current === null ? 'No time yet' : `Best ${duration(Math.ceil(current))}`, notes, share: null }
    const done = current ?? 0
    if (target.kind === 'single' && !done) return { main: 'No runs yet', notes, share: 0 }
    if (target.kind !== 'habit')
        return {
            main:
                (target.kind === 'single' ? { distance: 'Longest ', time: 'Longest ', climb: 'Most ' }[target.measure] : '') +
                portion(target.measure, done, target.amount, unit),
            notes,
            share: done / target.amount,
        }
    return {
        main: `${done} of ${target.weeks} weeks`,
        share: done / target.weeks,
        notes: [
            week !== null && `This week ${portion(target.measure, week, target.amount, unit)}`,
            (streak ?? 0) > done && `Best ${streak} in a row`,
            ...notes,
        ],
    }
}

/** Such as "Reached Mar 4 with 5:57". */
export function winText({ target, reached }: TargetStatus, unit: Unit, today: string) {
    const { day, value } = reached!
    const shown =
        value === null
            ? ''
            : target.kind === 'speed'
              ? duration(value)
              : target.kind === 'single'
                ? amountText(target.measure, value, unit, true)
                : ''
    return `Reached ${dayText(day, today)}${shown && ' with ' + shown}`
}

export function Bar({ target, current, share, label }: Pick<TargetStatus, 'target' | 'current'> & { share: number; label: string }) {
    if (target.kind === 'habit' && target.weeks <= 12)
        return (
            <span className="goal-weeks" role="img" aria-label={label}>
                {Array.from({ length: target.weeks }, (_, i) => (
                    <i key={i} data-met={i < (current ?? 0)} />
                ))}
            </span>
        )
    return <progress aria-label={label} max={1} value={Math.min(1, share)} />
}

function Open({
    status,
    unit,
    today,
    standing = true,
    children,
}: {
    status: TargetStatus
    unit: Unit
    today: string
    standing?: boolean
    children?: React.ReactNode
}) {
    const title = targetTitle(status.target, unit)
    if (!standing)
        return (
            <li>
                <b>{title}</b>
            </li>
        )
    const { main, notes, share } = progressOf(status, unit, today)
    return (
        <li>
            <b>{title}</b>
            <span className="goal-main">{main}</span>
            {share !== null && <Bar target={status.target} current={status.current} share={share} label={`${title}: ${main}`} />}
            <small>{notes.filter(Boolean).join(' · ')}</small>
            {children}
        </li>
    )
}

type Act = (id: string, action: 'mark' | 'undo' | 'seen' | 'delete', body?: object) => void

function Remove({ status, unit, act }: { status: TargetStatus; unit: Unit; act: Act }) {
    const title = targetTitle(status.target, unit)
    return (
        <button
            type="button"
            className="text-btn"
            aria-label={'Delete ' + title}
            onClick={() => {
                if (confirm(`Delete the goal “${title}”? Your workouts stay.`)) act(status.id, 'delete')
            }}
        >
            Delete
        </button>
    )
}

function TakeBack({ status, unit, act }: { status: TargetStatus; unit: Unit; act: Act }) {
    const { id, target, reached } = status
    const question = reached!.marked
        ? 'Remove your mark and count this goal from your workouts again?'
        : target.kind === 'speed' || target.kind === 'single'
          ? 'Leave that run out and open the goal again? The workout itself stays.'
          : 'Count this goal again? It opens if your workouts no longer add up to it.'
    return (
        <button
            type="button"
            className="text-btn"
            aria-label={`This is not right: ${targetTitle(target, unit)}`}
            onClick={() => {
                if (confirm(question)) act(id, 'undo', { day: reached!.day, value: reached!.value })
            }}
        >
            This is not right
        </button>
    )
}

function MarkForm({ status, today, act }: { status: TargetStatus; today: string; act: Act }) {
    const { id, target } = status
    if (target.kind !== 'speed' || target.start > today) return null
    const last = target.end && target.end < today ? target.end : today
    function submit(event: SubmitEvent<HTMLFormElement>) {
        event.preventDefault()
        act(id, 'mark', { day: formText(new FormData(event.currentTarget).get('day')) })
    }
    return (
        <form className="goal-mark" onSubmit={submit}>
            <p>If the watch measured the course short, mark the goal yourself.</p>
            <label>
                Day
                <input name="day" type="date" required min={target.start} max={last} defaultValue={last} />
            </label>
            <button>I ran this</button>
        </form>
    )
}

/** The viewer's own goals. Everything it shows comes in, so that it can be checked without a server. */
export function GoalList({
    targets,
    unit,
    today,
    act,
    add,
    title = 'Goals',
}: {
    targets: TargetStatus[]
    unit: Unit
    today: string
    act: Act
    add: () => void
    title?: string
}) {
    const open = targets.filter(status => !status.reached)
    const fresh = targets.filter(status => status.reached && !status.seen)
    const past = targets.filter(status => status.reached && status.seen).sort((a, b) => b.reached!.day.localeCompare(a.reached!.day))
    return (
        <section className="goals" aria-label={title}>
            <div className="between">
                <h2>{title}</h2>
                {open.length < targetLimit && (
                    <button type="button" className="text-btn" onClick={add}>
                        <Plus size={15} aria-hidden="true" />
                        Add a goal
                    </button>
                )}
            </div>
            {!targets.length && (
                <p className="goal-empty">Chase something besides a race: miles a week, a yearly total, a faster mile or one big run.</p>
            )}
            {fresh.map(status => (
                <div key={status.id} className="goal-won" role="status">
                    <Check size={20} aria-hidden="true" />
                    <p>
                        <b>{targetTitle(status.target, unit)}.</b> {winText(status, unit, today)}.
                    </p>
                    <button type="button" className="text-btn" onClick={() => act(status.id, 'seen')}>
                        Done
                    </button>
                    <TakeBack status={status} unit={unit} act={act} />
                </div>
            ))}
            {open.length > 0 && (
                <ul>
                    {open.map(status => (
                        <Open key={status.id} status={status} unit={unit} today={today}>
                            <details>
                                <summary aria-label={'Options for ' + targetTitle(status.target, unit)}>Options</summary>
                                <MarkForm status={status} today={today} act={act} />
                                <Remove status={status} unit={unit} act={act} />
                            </details>
                        </Open>
                    ))}
                </ul>
            )}
            {open.length >= targetLimit && (
                <p className="subnote">You have {targetLimit} unfinished goals, the most Split keeps. Delete one to add another.</p>
            )}
            {past.length > 0 && (
                <details className="goal-past">
                    <summary>Reached goals ({past.length})</summary>
                    <ul>
                        {past.map(status => (
                            <li key={status.id}>
                                <b>{targetTitle(status.target, unit)}</b>
                                <small>
                                    {winText(status, unit, today)}
                                    {status.reached!.marked && ' · Marked by you'}
                                </small>
                                <div className="goal-actions">
                                    <TakeBack status={status} unit={unit} act={act} />
                                    <Remove status={status} unit={unit} act={act} />
                                </div>
                            </li>
                        ))}
                    </ul>
                </details>
            )}
        </section>
    )
}

/** Another athlete's goals, as far as they are shared. */
export function MemberList({ data, name, unit, today }: { data: Targets; name: string; unit: Unit; today: string }) {
    const { targets, standing } = data
    if (!targets.length) return null
    return (
        <section className="goals" aria-label={name + '’s goals'}>
            <h2>Goals</h2>
            <ul>
                {targets.map(status =>
                    status.reached ? (
                        <li key={status.id}>
                            <b>{targetTitle(status.target, unit)}</b>
                            <small>{winText(status, unit, today)}</small>
                        </li>
                    ) : (
                        <Open key={status.id} status={status} unit={unit} today={today} standing={standing} />
                    ),
                )}
            </ul>
            {!standing && <p className="subnote">{name} does not share the workouts that show how far along these are.</p>}
        </section>
    )
}

/** Loads goals and keeps them fresh. Nothing is kept once a refresh fails, because access may have been withdrawn. */
export function useFresh<T>(load: () => Promise<T>) {
    const [result, setResult] = useState<{ load: () => Promise<T>; data?: T }>()
    const again = useRef<() => Promise<void>>(undefined)
    useEffect(() => {
        let latest = 0
        let active = true
        const refresh = () => {
            const request = ++latest
            const settle = (data?: T) => {
                if (active && request === latest) setResult({ load, data })
            }
            return load().then(settle, () => settle())
        }
        const focused = () => void refresh()
        again.current = refresh
        void refresh()
        window.addEventListener('focus', focused)
        window.addEventListener('split-refresh', focused)
        return () => {
            active = false
            window.removeEventListener('focus', focused)
            window.removeEventListener('split-refresh', focused)
        }
    }, [load])
    /** Settles once the answer is in. */
    const reload = useCallback(async () => {
        await again.current?.()
    }, [])
    // What was loaded for someone else is not shown for this one.
    const current = result?.load === load ? result : undefined
    return { data: current?.data, failed: !!current && !current.data, reload }
}
const useTargets = (viewer: string, athlete?: string, group?: string) =>
    useFresh(useCallback(() => loadTargets(viewer, athlete, group), [viewer, athlete, group]))

export function Goals({
    viewer,
    unit,
    today,
    title,
    raceSaved,
}: {
    viewer: string
    unit: Unit
    today: string
    title?: string
    /** Races are shown elsewhere, so by default everything on the page is told to read again. */
    raceSaved?: () => void
}) {
    const { data, failed, reload } = useTargets(viewer)
    const [adding, setAdding] = useState(false)
    const [message, setMessage] = useState('')
    const act: Act = (id, action, body = {}) => {
        setMessage('')
        update(viewer, `targets/${encodeURIComponent(id)}/${action}`, body)
            .then(result => {
                if (action === 'undo' && z.object({ reached: z.boolean() }).parse(result).reached)
                    setMessage('Counted again. Your workouts still reach this goal.')
            })
            .catch((error: unknown) =>
                setMessage(
                    error instanceof SettingsConflict
                        ? 'Newer workouts have changed this goal. Look again before you change it.'
                        : 'Could not save that. Try again.',
                ),
            )
            .finally(reload)
    }
    if (!data)
        return (
            <section className="goals" aria-label={title ?? 'Goals'} aria-busy={!failed}>
                <div className="between">
                    <h2>{title ?? 'Goals'}</h2>
                </div>
                {failed ? (
                    <p role="alert" className="goal-empty">
                        Couldn’t load your goals.
                        <button type="button" className="text-btn" onClick={() => void reload()}>
                            Try again
                        </button>
                    </p>
                ) : (
                    <div role="status">
                        <span className="sr-only">Loading goals…</span>
                        <div className="goal-ghost" aria-hidden="true">
                            <span />
                            <span />
                            <span />
                        </div>
                    </div>
                )}
            </section>
        )
    return (
        <>
            <GoalList title={title} targets={data.targets} unit={unit} today={today} act={act} add={() => setAdding(true)} />
            <p className="goal-message" role="status">
                {message}
            </p>
            {adding && (
                <GoalForm
                    viewer={viewer}
                    unit={unit}
                    today={today}
                    close={() => setAdding(false)}
                    added={() => {
                        setAdding(false)
                        void reload()
                    }}
                    raceSaved={() => {
                        setAdding(false)
                        ;(raceSaved ?? (() => window.dispatchEvent(new Event('split-refresh'))))()
                    }}
                />
            )}
        </>
    )
}

export function MemberGoals({
    viewer,
    athlete,
    name,
    group,
    unit,
    today,
}: {
    viewer: string
    athlete: string
    name: string
    group?: string
    unit: Unit
    today: string
}) {
    const { data } = useTargets(viewer, athlete, group)
    return data ? <MemberList data={data} name={name} unit={unit} today={today} /> : null
}
