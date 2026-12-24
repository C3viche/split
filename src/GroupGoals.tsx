import { useCallback, useEffect, useRef, useState, type SubmitEvent, type ReactNode } from 'react'
import { Check, Plus } from 'lucide-react'
import { z } from 'zod'
import { fewest, type GroupTargetStatus } from './analysis/group-targets'
import { amountText, targetTitle } from './analysis/targets'
import { loadGroupTargets, SettingsConflict, update } from './client'
import { targetLimit } from './data'
import { duration, monday, todayIn, type Unit } from './metrics'
import { Consent, GoalForm } from './GoalForm'
import { Bar, dayText, portion, progressOf, useFresh } from './Goals'
import { Avatar, Modal } from './ui'
import './goals.css'
import { formText } from './formText'

type Member = GroupTargetStatus['members'][number]

/** What the goal asks for and of whom, such as "Everyone: 20 mi a week, 8 weeks". */
const asks = ({ mode, target }: GroupTargetStatus, unit: Unit) =>
    (mode === 'everyone' ? 'Everyone: ' : 'Together: ') + targetTitle({ ...target, name: undefined }, unit)
const titleOf = (status: GroupTargetStatus, unit: Unit) => status.target.name ?? asks(status, unit)

/** How far one member is, in words. A habit is about this week, which the list says once above them all. */
function memberText({ mode, target }: GroupTargetStatus, { amount, done, day, starts }: Member, unit: Unit, today: string) {
    if (starts) return `Starts ${dayText(starts, today)}`
    if (target.kind === 'habit')
        return amount === null
            ? ''
            : mode === 'together' || done
              ? amountText(target.measure, amount, unit, done)
              : portion(target.measure, amount, target.amount, unit)
    if (mode === 'together' && target.kind === 'milestone') return amountText(target.measure, amount ?? 0, unit, false)
    if (!done || amount === null)
        return progressOf({ target, current: amount, week: null, streak: null, checking: false }, unit, today).main
    // The amount may be from a later run than the one that did it.
    return (
        `Done ${day ? dayText(day, today) : ''}, ` +
        (target.kind === 'speed'
            ? `best ${duration(amount)}`
            : (target.kind === 'single' ? (target.measure === 'climb' ? 'most ' : 'longest ') : '') +
              amountText(target.measure, amount, unit, true))
    )
}

function Members({ status, unit, today }: { status: GroupTargetStatus; unit: Unit; today: string }) {
    const weekly = status.target.kind === 'habit' && status.members.some(({ amount }) => amount !== null)
    return (
        <div className="goal-members">
            {weekly && <small>This week</small>}
            <ul>
                {status.members.map(member => (
                    <li key={member.id}>
                        <Avatar
                            person={{ id: member.id, name: member.name, colorIndex: 6, ...(member.photo ? { photo: member.photo } : {}) }}
                        />
                        <span className="goal-who">
                            {member.name}
                            {member.you && <span className="you">You</span>}
                        </span>
                        <span className="goal-amount">
                            {member.done && <Check size={16} aria-hidden="true" />}
                            {member.done && status.target.kind === 'habit' && <span className="sr-only">Met: </span>}
                            {memberText(status, member, unit, today)}
                        </span>
                    </li>
                ))}
            </ul>
        </div>
    )
}

/** How the group stands on a goal that is not reached. */
function groupProgress(status: GroupTargetStatus, unit: Unit, today: string) {
    const { mode, target, current, members, lost } = status,
        stands = progressOf(status, unit, today)
    if (mode === 'together') return stands
    const done = current ?? 0,
        whole = target.kind === 'habit' ? target.weeks : members.length
    const over = target.kind !== 'habit' && !!target.end && target.end < today
    const waits =
        !over && (members.length < fewest ? 'Needs at least two people.' : done >= whole && 'The next run that counts completes it.')
    const missed = lost && 'This week counts as missed, because someone left partway. The streak starts again on Monday.'
    return target.kind === 'habit'
        ? { ...stands, notes: [...stands.notes, missed, waits] }
        : { main: `${done} of ${whole} done`, share: whole ? done / whole : 0, notes: [...stands.notes, waits] }
}

/** `today` is the viewer's day. A week is owed once it has begun in UTC too, as `weeksToKeep` has it. */
export function leaveQuestion({ mode, target, members, lost }: GroupTargetStatus, today: string, utc = todayIn(undefined)) {
    const plain = 'Leave this goal? Your name and numbers disappear from it.'
    if (members.length === 1) return plain + ' Nobody else has joined it, so it is deleted.'
    if (target.kind !== 'habit') return plain
    const owed = mode === 'everyone' && !lost && monday(today) <= utc && members.some(({ you, done, starts }) => you && !done && !starts)
    return (
        plain +
        (owed ? ' You have not reached this week’s amount, so this week will count as missed for everyone.' : '') +
        ' Finished weeks stay as they were.'
    )
}

const settled = 'Weeks settled when someone left do not change.'
export function takeBackQuestion({ target: { kind } }: GroupTargetStatus) {
    return (
        (kind === 'habit'
            ? 'Count this goal again? It opens if its weeks no longer add up. ' + settled
            : kind === 'milestone'
              ? 'Count this goal again? It opens if the workouts no longer add up to it.'
              : 'Leave out the run of whoever did it last and open the goal again? The workout itself stays.') +
        ' If nobody is in it any more, it is deleted.'
    )
}

const TakenBackSchema = z.object({ reached: z.boolean(), deleted: z.boolean().optional() })
/** What came of taking a win back. */
export function takenBack({ target }: GroupTargetStatus, title: string, { reached, deleted }: z.infer<typeof TakenBackSchema>) {
    if (deleted) return `Taken back. Nobody is in “${title}” any more, so it is deleted.`
    if (!reached) return `Opened again: “${title}”.`
    return 'Counted again, and the goal is still reached.' + (target.kind === 'habit' ? ' ' + settled : '')
}

type Action = 'leave' | 'rename' | 'undo' | 'seen' | 'delete'
type Act = (status: GroupTargetStatus, action: Action, body?: object) => void
interface Shown {
    status: GroupTargetStatus
    group: string
    unit: Unit
    act: Act
    /** While a change to this goal is on its way. */
    busy: boolean
}

/** Stays in place and keeps the focus while it is busy, which a disabled button would lose. */
function Button({
    busy,
    label,
    className = 'text-btn',
    run,
    children,
}: {
    busy: boolean
    label: string
    className?: string
    run?: () => void
    children: ReactNode
}) {
    return (
        <button
            type={run ? 'button' : 'submit'}
            className={className}
            aria-label={label}
            aria-disabled={busy || undefined}
            onClick={
                run &&
                (() => {
                    if (!busy) run()
                })
            }
        >
            {children}
        </button>
    )
}

function Remove({ status, group, unit, act, busy }: Shown) {
    const title = titleOf(status, unit)
    return (
        <Button
            busy={busy}
            label={'Delete ' + title}
            className="text-btn goal-delete"
            run={() => {
                if (confirm(`Delete the goal “${title}” for everyone in ${group}? No workout is deleted.`)) act(status, 'delete')
            }}
        >
            Delete
        </Button>
    )
}

function TakeBack({ status, unit, act, busy }: Shown) {
    return (
        <Button
            busy={busy}
            label={'This is not right: ' + titleOf(status, unit)}
            run={() => {
                if (confirm(takeBackQuestion(status))) act(status, 'undo', { day: status.reached!.day, value: status.reached!.value })
            }}
        >
            This is not right
        </Button>
    )
}

function Rename({ status, unit, act, busy }: Shown) {
    function submit(event: SubmitEvent<HTMLFormElement>) {
        event.preventDefault()
        const name = formText(new FormData(event.currentTarget).get('name')).trim()
        if (!busy) act(status, 'rename', { name: name || null })
    }
    return (
        <form className="goal-rename" onSubmit={submit}>
            <label>
                Name (optional)
                <input key={status.target.name} name="name" maxLength={40} autoComplete="off" defaultValue={status.target.name} />
            </label>
            <Button busy={busy} label={'Rename ' + titleOf(status, unit)} className="goal-button">
                Rename
            </Button>
        </form>
    )
}

const rowId = (id: string) => 'group-goal-' + id

function Open({ join, today, ...shown }: Shown & { today: string; join: (status: GroupTargetStatus) => void }) {
    const { status, unit, act, busy } = shown,
        title = titleOf(status, unit),
        name = rowId(status.id)
    const { main, notes, share } = groupProgress(status, unit, today)
    // The keys keep Join from turning into Leave under the finger or the focus.
    return (
        <li id={name} tabIndex={-1} aria-labelledby={name + '-title'} aria-busy={busy || undefined} className="group-goal">
            <b id={name + '-title'}>{title}</b>
            <span className="goal-main">{main}</span>
            {share !== null && <Bar target={status.target} current={status.current} share={share} label={`${title}: ${main}`} />}
            <small>{[status.target.name && asks(status, unit), ...notes].filter(Boolean).join(' · ')}</small>
            <Members status={status} unit={unit} today={today} />
            <div className="goal-foot">
                {status.joined ? (
                    <Button
                        key="leave"
                        busy={busy}
                        label={'Leave ' + title}
                        className="text-btn goal-leave"
                        run={() => {
                            if (confirm(leaveQuestion(status, today))) act(status, 'leave')
                        }}
                    >
                        Leave
                    </Button>
                ) : (
                    <Button key="join" busy={busy} label={'Join ' + title} className="goal-button goal-join" run={() => join(status)}>
                        Join
                    </Button>
                )}
                {status.manage && (
                    <details>
                        <summary aria-label={'Options for ' + title}>Options</summary>
                        <Rename {...shown} />
                        <Remove {...shown} />
                    </details>
                )}
            </div>
        </li>
    )
}

const headingId = 'group-goals-title'
function Head({ group, children }: { group: string; children?: ReactNode }) {
    return (
        <div className="goal-head">
            <h2 id={headingId} tabIndex={-1}>
                Group goals <span>{group}</span>
            </h2>
            {children}
        </div>
    )
}

/** The goals of a group. Everything it shows comes in, so that it can be checked without a server. */
export function GroupGoalList({
    targets,
    group,
    unit,
    today,
    busy,
    act,
    add,
    join,
}: {
    targets: GroupTargetStatus[]
    group: string
    unit: Unit
    today: string
    act: Act
    add: () => void
    join: (status: GroupTargetStatus) => void
    /** The goal a change is on its way for. */
    busy?: string
}) {
    const open = targets.filter(status => !status.reached)
    const isFresh = (status: GroupTargetStatus) => !!status.reached && status.joined && !status.seen
    const past = targets.filter(status => status.reached && !isFresh(status)).sort((a, b) => b.reached!.day.localeCompare(a.reached!.day))
    const won = (status: GroupTargetStatus) => `Reached ${dayText(status.reached!.day, today)}`
    const shown = (status: GroupTargetStatus) => ({ status, group, unit, act, busy: busy === status.id })
    return (
        <section className="group-goals" aria-labelledby={headingId}>
            <Head group={group}>
                {open.length < targetLimit && (
                    <button type="button" className="text-btn goal-add" onClick={add}>
                        <Plus size={15} aria-hidden="true" />
                        Add a group goal
                    </button>
                )}
            </Head>
            {!targets.length && <p className="goal-empty">Add up everyone’s runs, or have each person do it on their own.</p>}
            {targets.filter(isFresh).map(status => (
                <div key={status.id} className="goal-won" role="status">
                    <Check size={20} aria-hidden="true" />
                    <p>
                        <b>{titleOf(status, unit)}.</b> {won(status)}.
                    </p>
                    <Button busy={busy === status.id} label={'Done with ' + titleOf(status, unit)} run={() => act(status, 'seen')}>
                        Done
                    </Button>
                    {status.manage && <TakeBack {...shown(status)} />}
                </div>
            ))}
            {open.length > 0 && (
                <ul>
                    {open.map(status => (
                        <Open key={status.id} {...shown(status)} today={today} join={join} />
                    ))}
                </ul>
            )}
            {open.length >= targetLimit && (
                <p className="subnote">
                    {group} has {targetLimit} unfinished goals, the most Split keeps. Delete one to add another.
                </p>
            )}
            {past.length > 0 && (
                <details className="goal-past">
                    <summary>Reached group goals ({past.length})</summary>
                    <ul>
                        {past.map(status => (
                            <li key={status.id}>
                                <b>{titleOf(status, unit)}</b>
                                <small>{[status.target.name && asks(status, unit), won(status)].filter(Boolean).join(' · ')}</small>
                                {status.manage && (
                                    <div className="goal-foot">
                                        <TakeBack {...shown(status)} />
                                        <Remove {...shown(status)} />
                                    </div>
                                )}
                            </li>
                        ))}
                    </ul>
                </details>
            )}
        </section>
    )
}

/** Before the goals are there, and when they cannot be. */
export function GroupGoalsWaiting({ group, retry, room }: { group: string; retry?: () => void; room?: number }) {
    return (
        <section
            className="group-goals"
            aria-labelledby={headingId}
            aria-busy={!retry}
            style={room && !retry ? { minHeight: room } : undefined}
        >
            <Head group={group} />
            {retry ? (
                <p role="alert" className="goal-empty">
                    Couldn’t load the goals of {group}.{' '}
                    <button type="button" className="text-btn" onClick={retry}>
                        Try again
                    </button>
                </p>
            ) : (
                <div role="status">
                    <span className="sr-only">Loading group goals…</span>
                    <div className="goal-ghost" aria-hidden="true">
                        <span />
                        <span />
                        <span />
                    </div>
                </div>
            )}
        </section>
    )
}

/** Joining shows a member's name and progress to the group, so it says so first. */
export function JoinDialog({
    title,
    group,
    busy,
    problem,
    join,
    close,
}: {
    title: string
    group: string
    busy?: boolean
    problem?: string
    join: () => void
    close: () => void
}) {
    return (
        <Modal title="Join this goal" close={close}>
            <div className="settings-form goal-form">
                <p className="goal-joining">{title}</p>
                <Consent group={group} />
                {problem && <p role="alert">{problem}</p>}
                <button
                    type="button"
                    className="primary"
                    aria-disabled={busy || undefined}
                    onClick={() => {
                        if (!busy) join()
                    }}
                >
                    {busy ? 'Joining…' : 'Join'}
                </button>
                <button type="button" onClick={close}>
                    Cancel
                </button>
            </div>
        </Modal>
    )
}

/** How high the section was last time in a window this wide, so that the page does not move when it loads. */
function useRoom(group: string, data: unknown) {
    const key = 'split-group-goals:' + group
    const box = useRef<HTMLDivElement>(null)
    const [room] = useState(() => {
        try {
            const [width, height] = (localStorage.getItem(key) ?? '').split(' ').map(Number)
            return width === window.innerWidth && height !== undefined && height > 0 ? height : undefined
        } catch {
            return undefined
        }
    })
    useEffect(() => {
        const height = data ? box.current?.firstElementChild?.getBoundingClientRect().height : undefined
        if (height)
            try {
                localStorage.setItem(key, `${window.innerWidth} ${height}`)
            } catch {
                /* Private browsing: it moves once. */
            }
    }, [key, data])
    return [box, room] as const
}

const conflicts = {
    join: 'This goal has just been reached, so nobody can join it any more.',
    other: 'Newer workouts have changed this goal. Look again before you change it.',
}
const saved: Record<Exclude<Action, 'undo'> | 'join', string> = {
    join: 'You joined',
    leave: 'You left',
    rename: 'Renamed',
    seen: 'Moved to the reached goals:',
    delete: 'Deleted',
}

export function GroupGoals({
    viewer,
    group,
    unit,
    today,
}: {
    viewer: string
    group: { id: string; name: string }
    unit: Unit
    today: string
}) {
    const { data, failed, reload } = useFresh(useCallback(() => loadGroupTargets(viewer, group.id), [viewer, group.id]))
    const [box, room] = useRoom(group.id, data)
    const [adding, setAdding] = useState(false)
    const [joining, setJoining] = useState<GroupTargetStatus>()
    const [busy, setBusy] = useState<string>()
    const [note, setNote] = useState({ text: '', wrong: false })
    /** Where the focus goes when what had it is gone: the goal, what opened a dialog, or the heading. */
    const [landing, setLanding] = useState<{ goal?: string }>()
    const opener = useRef<Element>(null)
    useEffect(() => {
        if (!landing || (document.activeElement && document.activeElement !== document.body)) return
        for (const place of [
            landing.goal && document.getElementById(rowId(landing.goal)),
            opener.current,
            document.getElementById(headingId),
        ])
            if (place instanceof HTMLElement && place.isConnected) {
                place.focus({ preventScroll: true })
                if (document.activeElement === place) return
            }
    }, [landing])

    /** Sends a change and shows the goals as they are after it. Returns what went wrong. */
    async function send(status: GroupTargetStatus, action: Action | 'join', body: object = {}): Promise<string | undefined> {
        const { id } = status,
            title = titleOf(status, unit)
        setNote({ text: '', wrong: false })
        setBusy(id)
        let text: string, problem: string | undefined
        try {
            const result = await update(viewer, `group-targets/${encodeURIComponent(id)}/${action}`, body)
            if (action === 'undo') {
                const outcome = TakenBackSchema.parse(result)
                text = takenBack(status, title, outcome)
                // Shown and not only said: the goal is not open, as was asked, or it is gone.
                if (outcome.reached || outcome.deleted) problem = text
            } else text = `${saved[action]} “${title}”.`
        } catch (error) {
            text = problem = !(error instanceof SettingsConflict)
                ? 'Could not save that. Try again.'
                : action === 'join'
                  ? conflicts.join
                  : conflicts.other
        }
        await reload()
        setBusy(undefined)
        setNote({ text, wrong: !!problem })
        setLanding({ goal: id })
        return problem
    }
    const show = (open: () => void) => {
        // Safari does not focus a button that is clicked.
        opener.current = document.activeElement === document.body ? null : document.activeElement
        open()
    }
    const closeForm = (goal?: string) => {
        setAdding(false)
        setLanding({ goal })
    }

    return (
        <div ref={box}>
            {data ? (
                <GroupGoalList
                    targets={data}
                    group={group.name}
                    unit={unit}
                    today={today}
                    busy={busy}
                    act={(...change) => void send(...change)}
                    add={() => show(() => setAdding(true))}
                    join={status =>
                        show(() => {
                            setNote({ text: '', wrong: false })
                            setJoining(status)
                        })
                    }
                />
            ) : (
                <GroupGoalsWaiting group={group.name} room={room} retry={failed ? () => void reload() : undefined} />
            )}
            <p className={note.wrong ? 'goal-message' : 'sr-only'} role="status">
                {joining ? '' : note.text}
            </p>
            {adding && (
                <GoalForm
                    viewer={viewer}
                    group={group}
                    unit={unit}
                    today={today}
                    close={() => closeForm()}
                    added={id => void reload().then(() => closeForm(id))}
                />
            )}
            {joining && (
                <JoinDialog
                    title={titleOf(joining, unit)}
                    group={group.name}
                    busy={busy === joining.id}
                    problem={note.wrong ? note.text : undefined}
                    close={() => {
                        setJoining(undefined)
                        setLanding({})
                    }}
                    join={() =>
                        void send(joining, 'join').then(problem => {
                            if (!problem) {
                                setJoining(undefined)
                                setLanding({ goal: joining.id })
                            }
                        })
                    }
                />
            )}
        </div>
    )
}
