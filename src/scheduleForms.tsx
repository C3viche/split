/** The dialogs that change a plan. What is typed stays through every refusal, also when someone else was faster. */
import { useId, useState, type ReactNode, type SubmitEvent } from 'react'
import { Plus, X } from 'lucide-react'
import { loadPlan, RequestFailed, SettingsConflict, update } from './client'
import { shift, type Unit } from './metrics'
import { planSports, type Plan, type PlannedDay, type PlannedWeek, type PlanSport, type Session } from './plan'
import {
    dayBefore,
    dayDraft,
    isPlanSport,
    logDraft,
    namePhase,
    newLogged,
    newSession,
    newStrides,
    readDay,
    readGoals,
    readLog,
    readSessions,
    readWeek,
    weekBefore,
    weekDraft,
    type DayDraft,
    type LogDraft,
    type SessionDraft,
    type StridesDraft,
    type WeekDraft,
} from './scheduleDraft'
import { dayWords, goalWords, span, spoken, sportNames } from './scheduleParts'
import { rangeText, unitOf } from './scheduleUnits'
import {
    planned,
    reread,
    same,
    sportsOf,
    type Block,
    type Log,
    type Row,
    type StoredDay,
    type StoredWeek,
    type Week,
} from './scheduleWeeks'
import { RouteUsesFields, useRouteUses } from './routes/RouteUses'
import { formatDay, Modal, Segments } from './ui'

/** What a form needs to know about where it writes. It keeps this while it is open, whatever the page does behind it. */
export interface Place {
    viewer: string
    unit: Unit
    plan: Plan
    block: Block
    weeks: Week[]
    /** After something was stored. */
    saved: (message: string) => void
    close: () => void
}
type DayRow = Row<StoredDay, DayDraft>
type WeekRow = Row<StoredWeek, WeekDraft>

const failed = 'Could not save. Check your connection, then try again. What you typed is still here.'
/** Why a request was refused, in words. */
export function refusal(error: unknown): string {
    if (error instanceof RequestFailed && error.status === 404)
        return 'This plan is no longer open to you, so nothing was saved. Copy what you typed if you need it.'
    if (error instanceof RequestFailed && error.status === 400) return 'Could not save that. Check what you typed, then try again.'
    return failed
}

const bare = <T extends { revision: number; editor: string | null }>(stored: T | undefined, key: 'day' | 'week') =>
    stored ? Object.fromEntries(Object.entries(stored).filter(([name]) => name !== key && name !== 'revision' && name !== 'editor')) : null
type Saving<Draft, Stored> = { rows: Row<Stored, Draft>[]; changed: boolean }

/** Saves the days that changed. When any of them changed elsewhere too, answers the rows over what is stored now. */
async function saveDays(
    { viewer, plan }: Place,
    rows: DayRow[],
    read: (PlannedDay | null)[],
    unit: Unit,
): Promise<Saving<DayDraft, StoredDay> | undefined> {
    const days = rows.flatMap(({ key, base }, i) =>
        same(read[i], bare(base, 'day')) ? [] : [{ day: key, plan: read[i], revision: base?.revision ?? null }],
    )
    if (!days.length) return undefined
    try {
        await update(viewer, 'plan/days', { athlete: plan.athlete.id, days })
        return undefined
    } catch (error) {
        if (!(error instanceof SettingsConflict)) throw error
        const keys = rows.map(row => row.key).sort()
        const now = await loadPlan(viewer, plan.athlete.id, keys[0]!, keys.at(-1)!)
        return { rows: reread(rows, new Map(now.days.map(item => [item.day, item])), dayDraft(unit)), changed: true }
    }
}
async function saveWeeks(
    { viewer, plan }: Place,
    rows: WeekRow[],
    read: (PlannedWeek | null)[],
    unit: Unit,
): Promise<Saving<WeekDraft, StoredWeek> | undefined> {
    const weeks = rows.flatMap(({ key, base }, i) =>
        same(read[i], bare(base, 'week')) ? [] : [{ week: key, plan: read[i], revision: base?.revision ?? null }],
    )
    if (!weeks.length) return undefined
    try {
        await update(viewer, 'plan/weeks', { athlete: plan.athlete.id, weeks })
        return undefined
    } catch (error) {
        if (!(error instanceof SettingsConflict)) throw error
        const keys = rows.map(row => row.key).sort()
        const now = await loadPlan(viewer, plan.athlete.id, keys[0]!, shift(keys.at(-1)!, 6))
        return { rows: reread(rows, new Map(now.weeks.map(item => [item.week, item])), weekDraft(unit)), changed: true }
    }
}
const raced =
    'Someone else changed this while you were typing, and nothing was overwritten. Look at what is there now. Save again to put yours in its place.'

/** A dialog that asks before it throws away what was typed. */
export function FormModal({
    title,
    typed,
    busy,
    problem,
    action,
    wide,
    submit,
    close,
    children,
}: {
    title: string
    /** Whether closing would lose something. */
    typed: boolean
    busy: boolean
    problem: string
    action: string
    wide?: boolean
    submit: () => void
    close: () => void
    children: ReactNode
}) {
    const [form, setForm] = useState<HTMLFormElement | null>(null)
    function leave() {
        if (!typed || confirm('Close without saving what you typed?')) return close()
        // The Escape key has closed the dialog by the time this is answered.
        const dialog = form?.closest('dialog')
        setTimeout(() => {
            if (dialog?.isConnected && !dialog.open) dialog.showModal()
        })
    }
    return (
        <Modal title={title} close={leave}>
            <form
                ref={setForm}
                className="settings-form plan-form"
                data-wide={wide || undefined}
                noValidate
                onSubmit={(event: SubmitEvent<HTMLFormElement>) => {
                    event.preventDefault()
                    if (!busy) submit()
                }}
            >
                {children}
                <div className="form-end">
                    <p role="alert">{problem}</p>
                    <button className="primary" disabled={busy}>
                        {busy ? 'Saving…' : action}
                    </button>
                </div>
            </form>
        </Modal>
    )
}

function Keep({ before, checked, set }: { before: string; checked: boolean; set: (on: boolean) => void }) {
    return (
        <label className="row keep">
            <input type="checkbox" checked={checked} onChange={event => set(event.target.checked)} />
            <span>
                Keep <s>{before}</s> beside it, struck through
            </span>
        </label>
    )
}

const kinds: Record<Session['sport'], string[]> = {
    run: ['Recovery', 'General aerobic', 'Endurance', 'Long run', 'Marathon pace', 'Lactate threshold', 'VO2max', 'Speed', 'Race'],
    ride: ['Recovery', 'Endurance', 'Tempo', 'Sweet spot', 'Threshold', 'Long ride', 'Race'],
    swim: ['Drills', 'Endurance', 'Threshold', 'Speed', 'Open water', 'Race'],
    gym: ['Push', 'Pull', 'Legs', 'Upper body', 'Lower body', 'Full body', 'Core'],
    other: ['Hike', 'Yoga', 'Mobility', 'Walk'],
}
/** The usual names, and those this plan already uses. */
function Names({ id, sport, plan }: { id: string; sport: Session['sport']; plan: Plan }) {
    const used = plan.days.flatMap(day => day.sessions.flatMap(s => (s.sport === sport && s.type ? [s.type] : [])))
    return (
        <datalist id={id}>
            {[...new Set([...kinds[sport], ...used])].map(name => (
                <option key={name} value={name} />
            ))}
        </datalist>
    )
}

/** The usual length of a stride, by what it is measured in. */
const usual = { m: '100', s: '20' }
/** Strides before or after a run: a button to add them, then how many, how long and when. */
export function StridesFields({
    strides,
    number,
    change,
}: {
    strides: StridesDraft | undefined
    /** Of the session they belong to. */
    number: number
    change: (next: StridesDraft | undefined) => void
}) {
    if (!strides)
        return (
            <button type="button" className="add" onClick={() => change(newStrides)}>
                <Plus size={16} aria-hidden="true" /> Add strides
            </button>
        )
    const set = (part: Partial<StridesDraft>) => change({ ...strides, ...part })
    return (
        <div className="strides" role="group" aria-label={`Strides of session ${number}`}>
            <div className="strides-size">
                <label>
                    Strides
                    <input
                        value={strides.count}
                        onChange={event => set({ count: event.target.value })}
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={2}
                    />
                </label>
                <label>
                    Length
                    <input
                        value={strides.length}
                        onChange={event => set({ length: event.target.value })}
                        inputMode="decimal"
                        autoComplete="off"
                        maxLength={6}
                        placeholder="Any"
                    />
                </label>
                <Segments
                    label="Length in meters or seconds"
                    options={[
                        ['m', 'm'],
                        ['s', 's'],
                    ]}
                    selected={strides.by}
                    // 100 is no length in seconds, so the usual one of each goes along until another is typed.
                    select={by => set({ by, ...(strides.length === usual[strides.by] && { length: usual[by] }) })}
                />
            </div>
            <div className="session-pick">
                <Segments
                    label="When"
                    options={[
                        ['before', 'Before the run'],
                        ['after', 'After the run'],
                    ]}
                    selected={strides.when}
                    select={when => set({ when })}
                />
                <button type="button" className="icon" aria-label="Remove strides" onClick={() => change(undefined)}>
                    <X size={18} aria-hidden="true" />
                </button>
            </div>
        </div>
    )
}

function SessionFields({
    session,
    number,
    unit,
    plan,
    change,
    remove,
}: {
    session: SessionDraft
    number: number
    unit: Unit
    plan: Plan
    change: (next: SessionDraft) => void
    remove: () => void
}) {
    const names = useId(),
        { sport } = session
    const set = (part: Partial<SessionDraft>) => change({ ...session, ...part })
    return (
        <fieldset className="session-fields">
            <legend className="sr-only">Session {number}</legend>
            <div className="session-pick">
                <Segments
                    label="Sport"
                    options={(Object.keys(sportNames) as Session['sport'][]).map(value => [value, sportNames[value][0]] as const)}
                    selected={sport}
                    select={next => set({ sport: next })}
                />
                <button type="button" className="icon" aria-label={`Remove session ${number}`} onClick={remove}>
                    <X size={18} />
                </button>
            </div>
            <div className="form-pair">
                {isPlanSport(sport) && (
                    <label>
                        Distance ({unitOf(sport, unit)})
                        <input
                            value={session.distance}
                            onChange={event => set({ distance: event.target.value })}
                            inputMode="text"
                            autoComplete="off"
                            maxLength={24}
                            placeholder={sport === 'swim' ? '2,000' : '9 or 9–13'}
                        />
                    </label>
                )}
                <label>
                    Time
                    <input
                        value={session.time}
                        onChange={event => set({ time: event.target.value })}
                        autoComplete="off"
                        maxLength={9}
                        placeholder="Optional"
                    />
                </label>
            </div>
            <label>
                {sport === 'gym' ? 'What for' : 'Type'}
                <input
                    value={session.type}
                    onChange={event => set({ type: event.target.value })}
                    list={names}
                    autoComplete="off"
                    maxLength={80}
                    placeholder={kinds[sport][0]}
                />
            </label>
            <Names id={names} sport={sport} plan={plan} />
            <label>
                Workout
                <textarea
                    value={session.detail}
                    onChange={event => set({ detail: event.target.value })}
                    rows={2}
                    maxLength={400}
                    placeholder="Optional"
                />
            </label>
            {sport === 'run' && <StridesFields strides={session.strides} number={number} change={strides => set({ strides })} />}
        </fieldset>
    )
}

function DayFields({
    row,
    unit,
    plan,
    main,
    change,
}: {
    row: DayRow
    unit: Unit
    plan: Plan
    /** What the plan is for, which a new session starts as. */
    main: PlanSport
    change: (draft: DayDraft) => void
}) {
    const { draft, base } = row
    const set = (part: Partial<DayDraft>) => change({ ...draft, ...part })
    const sessions = readSessions(draft, unit, base),
        before = 'value' in sessions ? dayBefore(sessions.value, base) : undefined
    return (
        <>
            {row.theirs !== undefined && (
                <p className="theirs">
                    Now stored: <b>{dayWords(row.theirs?.sessions, unit)}</b>
                </p>
            )}
            <Segments
                label="Kind of day"
                options={[
                    ['on', 'Training'],
                    ['off', 'Rest day'],
                ]}
                selected={draft.rest ? 'off' : 'on'}
                select={value => set({ rest: value === 'off' })}
            />
            {!draft.rest && (
                <>
                    {draft.sessions.map((session, i) => (
                        <SessionFields
                            key={i}
                            {...{ session, unit, plan }}
                            number={i + 1}
                            change={next => set({ sessions: draft.sessions.map((item, at) => (at === i ? next : item)) })}
                            remove={() => set({ sessions: draft.sessions.filter((_, at) => at !== i) })}
                        />
                    ))}
                    {!draft.sessions.length && <p className="quiet">Nothing planned.</p>}
                    {draft.sessions.length < 6 && (
                        <button type="button" className="add" onClick={() => set({ sessions: [...draft.sessions, newSession(main)] })}>
                            <Plus size={16} aria-hidden="true" /> {draft.sessions.length ? 'Add another session' : 'Add a session'}
                        </button>
                    )}
                </>
            )}
            {before && <Keep before={dayWords(before, unit)} checked={draft.keep} set={keep => set({ keep })} />}
        </>
    )
}

function LogFields({ draft, unit, main, change }: { draft: LogDraft; unit: Unit; main: PlanSport; change: (draft: LogDraft) => void }) {
    const set = (part: Partial<LogDraft>) => change({ ...draft, ...part })
    return (
        <>
            <label>
                Notes
                <textarea value={draft.note} onChange={event => set({ note: event.target.value })} rows={4} maxLength={2000} />
            </label>
            <div className="form-pair">
                <label>
                    Gym
                    <input
                        value={draft.gym}
                        onChange={event => set({ gym: event.target.value })}
                        autoComplete="off"
                        maxLength={40}
                        placeholder="Push"
                    />
                </label>
                <label>
                    Resting heart rate
                    <input
                        value={draft.restingHr}
                        onChange={event => set({ restingHr: event.target.value })}
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={3}
                    />
                </label>
            </div>
            <label className="row">
                <input type="checkbox" checked={draft.chestStrap} onChange={event => set({ chestStrap: event.target.checked })} />
                Wore a chest strap
            </label>
            {draft.logged.map((item, i) => {
                const put = (part: Partial<typeof item>) =>
                    set({ logged: draft.logged.map((other, at) => (at === i ? { ...other, ...part } : other)) })
                return (
                    <fieldset key={i} className="session-fields">
                        <legend className="sr-only">Typed workout {i + 1}</legend>
                        <div className="session-pick">
                            <Segments
                                label="Sport"
                                options={planSports.map(sport => [sport, sportNames[sport][0]] as const)}
                                selected={item.sport}
                                select={sport => put({ sport })}
                            />
                            <button
                                type="button"
                                className="icon"
                                aria-label={`Remove typed workout ${i + 1}`}
                                onClick={() => set({ logged: draft.logged.filter((_, at) => at !== i) })}
                            >
                                <X size={18} />
                            </button>
                        </div>
                        <div className="form-three">
                            <label>
                                Distance ({unitOf(item.sport, unit)})
                                <input
                                    value={item.distance}
                                    onChange={event => put({ distance: event.target.value })}
                                    autoComplete="off"
                                    maxLength={12}
                                />
                            </label>
                            <label>
                                Time
                                <input
                                    value={item.time}
                                    onChange={event => put({ time: event.target.value })}
                                    autoComplete="off"
                                    maxLength={9}
                                    placeholder="48:30"
                                />
                            </label>
                            <label>
                                Average HR
                                <input
                                    value={item.avgHr}
                                    onChange={event => put({ avgHr: event.target.value })}
                                    inputMode="numeric"
                                    autoComplete="off"
                                    maxLength={3}
                                />
                            </label>
                        </div>
                    </fieldset>
                )
            })}
            {draft.logged.length < 6 && (
                <button type="button" className="add" onClick={() => set({ logged: [...draft.logged, newLogged(main)] })}>
                    <Plus size={16} aria-hidden="true" /> Type in a workout
                </button>
            )}
            <small>
                A typed workout counts here only when nothing was recorded in that sport that day, and never toward mileage on other pages.
                Only you see this page of the day.
            </small>
        </>
    )
}

/** One day: what is planned, and on one's own plan what there is to say about it. */
export function DayForm({ day, ...place }: Place & { day: string }) {
    const { viewer, unit, plan, block, weeks, saved, close } = place
    const [main] = sportsOf(weeks, block)
    const outside = day < block.start || day > block.end,
        editable = plan.canEdit && !outside
    const [row, setRow] = useState<DayRow>(() => {
        const base = plan.days.find(item => item.day === day),
            draft = dayDraft(unit)(base)
        // Someone who opens an empty day is here to fill it.
        return { key: day, base, draft: base ? draft : { ...draft, sessions: [newSession(main)] } }
    })
    const [log, setLog] = useState(() => {
        const base: Log | undefined = plan.logs?.find(item => item.day === day)
        return { base, draft: logDraft(base, unit) }
    })
    const uses = useRouteUses(viewer, day, plan.own)
    const [tab, setTab] = useState<'plan' | 'log' | 'routes'>(editable && (day >= plan.today || !plan.own) ? 'plan' : 'log')
    const [problem, setProblem] = useState('')
    const [busy, setBusy] = useState(false)

    // The first session that is offered counts once something is typed in it.
    const blank = !row.base && same(row.draft, { ...dayDraft(unit)(undefined), sessions: [newSession(main)] })
    const typed = (!blank && !same(row.draft, dayDraft(unit)(row.base))) || !same(log.draft, logDraft(log.base, unit)) || uses.dirty
    const planned = readSessions(row.draft, unit, row.base)

    async function submit() {
        const read = blank ? { value: null } : readDay(row.draft, unit, row.base),
            written = readLog(log.draft, unit)
        if ('problem' in read) return [setTab('plan'), setProblem(read.problem)]
        if ('problem' in written) return [setTab('log'), setProblem(written.problem)]
        setBusy(true)
        setProblem('')
        try {
            // Notes are the viewer's alone, so nobody can have changed them, and they are safe before the plan is tried.
            const stored = log.base && Object.fromEntries(Object.entries(log.base).filter(([name]) => name !== 'day'))
            if (plan.own && !same(written.value, stored ?? null)) {
                await update(viewer, 'plan/log', { day, log: written.value })
                setLog({ base: written.value ? { ...written.value, day } : undefined, draft: log.draft })
            }
            const clash = editable && (await saveDays(place, [row], [read.value], unit))
            if (!clash && plan.own && uses.dirty) {
                // Routes are kept apart from the plan, so that nobody who reads the plan can see them.
                await uses.save(blank ? 0 : row.draft.sessions.length).catch(() => {
                    throw new RequestFailed(0)
                })
            }
            if (!clash) return saved(formatDay(day) + ' saved.')
            setRow(clash.rows[0]!)
            setTab('plan')
            setProblem(raced)
        } catch (error) {
            setProblem(refusal(error))
        }
        setBusy(false)
    }
    return (
        <FormModal title={spoken(day)} {...{ typed, busy, problem, close }} action="Save day" submit={() => void submit()}>
            {editable && plan.own && (
                <Segments
                    label="What to edit"
                    options={[
                        ['plan', 'Plan'],
                        ['log', 'My notes'],
                        ['routes', 'Routes'],
                    ]}
                    selected={tab}
                    select={setTab}
                />
            )}
            {tab === 'plan' ? (
                <DayFields
                    {...{ row, unit, plan, main }}
                    change={draft => {
                        const before = row.draft.sessions
                        if (draft.sessions.length < before.length) {
                            const gone = before.findIndex((item, i) => item !== draft.sessions[i])
                            uses.dropped(gone < 0 ? before.length - 1 : gone)
                        }
                        setRow({ ...row, draft })
                    }}
                />
            ) : tab === 'routes' ? (
                <RouteUsesFields
                    {...{ uses, unit }}
                    sessions={'value' in planned ? (planned.value ?? undefined) : undefined}
                    setDistance={(slot, text) =>
                        setRow({
                            ...row,
                            draft: {
                                ...row.draft,
                                sessions: row.draft.sessions.map((item, i) => (i === slot ? { ...item, distance: text } : item)),
                            },
                        })
                    }
                />
            ) : (
                <LogFields draft={log.draft} {...{ unit, main }} change={draft => setLog({ ...log, draft })} />
            )}
        </FormModal>
    )
}

type Quick = Session['sport'] | 'rest' | ''
/** One day of the week form, a line for each activity. What only the day's own form shows stays as it is. */
export function QuickDay({
    row,
    unit,
    main,
    names,
    change,
}: {
    row: DayRow
    unit: Unit
    /** What the plan is for. */
    main: PlanSport
    /** The start of the ids of the lists with names. */
    names: string
    change: (draft: DayDraft) => void
}) {
    const { key, draft, theirs } = row,
        { rest, sessions } = draft
    const day = formatDay(key, { weekday: 'long' }),
        many = !rest && sessions.length > 1
    const put = (at: number, session: SessionDraft) =>
        change({ ...draft, rest: false, sessions: sessions.length ? sessions.map((item, i) => (i === at ? session : item)) : [session] })
    function choose(at: number, next: Quick) {
        if (next === 'rest') change({ ...draft, rest: true })
        else if (next) put(at, { ...(sessions[at] ?? newSession()), sport: next })
        else change({ ...draft, rest: false, sessions: [] })
    }
    const next = sessions.every(({ sport }) => sport === main) ? 'gym' : main
    // A day with nothing in it, and a rest day, have the list to choose from.
    const lines = rest || !sessions.length ? [undefined] : sessions
    return (
        <li>
            <div className="quick-day">
                <b>
                    {formatDay(key, { weekday: 'short' })} <span className="quiet">{formatDay(key)}</span>
                </b>
                {!rest && sessions.length > 0 && sessions.length < 6 && (
                    <button
                        type="button"
                        className="icon"
                        aria-label={'Add an activity on ' + day}
                        onClick={() => change({ ...draft, sessions: [...sessions, newSession(next)] })}
                    >
                        <Plus size={18} aria-hidden="true" />
                    </button>
                )}
            </div>
            {lines.map((session, i) => {
                const name = many ? `${day}, activity ${i + 1}` : day,
                    sport = session?.sport
                return (
                    <div key={i} className="quick-line">
                        <select
                            aria-label={name}
                            value={rest ? 'rest' : (sport ?? '')}
                            onChange={event => choose(i, event.target.value as Quick)}
                        >
                            {!many && <option value="">Nothing yet</option>}
                            {(Object.keys(sportNames) as Session['sport'][]).map(value => (
                                <option key={value} value={value}>
                                    {sportNames[value][0]}
                                </option>
                            ))}
                            {!many && <option value="rest">Rest day</option>}
                        </select>
                        {session && sport && isPlanSport(sport) && (
                            <span className="with-unit">
                                <input
                                    aria-label={`${name}, distance in ${unitOf(sport, unit)}`}
                                    value={session.distance}
                                    onChange={event => put(i, { ...session, distance: event.target.value })}
                                    autoComplete="off"
                                    maxLength={24}
                                />
                                <span aria-hidden="true">{unitOf(sport, unit)}</span>
                            </span>
                        )}
                        {session && sport && (
                            <input
                                className="quick-type"
                                aria-label={name + ', type'}
                                value={session.type}
                                onChange={event => put(i, { ...session, type: event.target.value })}
                                list={names + sport}
                                autoComplete="off"
                                maxLength={80}
                                placeholder={kinds[sport][1]}
                            />
                        )}
                        {session && sport === 'run' && (
                            <button
                                type="button"
                                className="quick-strides"
                                aria-label={name + ', strides'}
                                aria-pressed={!!session.strides}
                                onClick={() => put(i, { ...session, strides: session.strides ? undefined : newStrides })}
                            >
                                Strides
                            </button>
                        )}
                        {many && (
                            <button
                                type="button"
                                className="icon"
                                aria-label={'Remove ' + name}
                                onClick={() => change({ ...draft, sessions: sessions.filter((_, at) => at !== i) })}
                            >
                                <X size={18} aria-hidden="true" />
                            </button>
                        )}
                    </div>
                )
            })}
            {theirs !== undefined && (
                <p className="theirs">
                    Now stored: <b>{dayWords(theirs?.sessions, unit)}</b>
                </p>
            )}
        </li>
    )
}

/** Seven days at once. */
export function DaysForm({ week, ...place }: Place & { week: Week }) {
    const { unit, plan, block, weeks, saved, close } = place
    const [main] = sportsOf(weeks, block)
    const names = useId()
    const [rows, setRows] = useState<DayRow[]>(() =>
        week.days.filter(day => !day.outside).map(({ day, plan: base }) => ({ key: day, base, draft: dayDraft(unit)(base) })),
    )
    const [problem, setProblem] = useState('')
    const [busy, setBusy] = useState(false)
    const typed = rows.some(row => !same(row.draft, dayDraft(unit)(row.base)))
    const put = (key: string, draft: DayDraft) => setRows(rows.map(row => (row.key === key ? { ...row, draft } : row)))
    const read = rows.map(row => readDay(row.draft, unit, row.base))
    const all = read.flatMap(item => ('value' in item && item.value ? item.value.sessions : []))
    const sums = planSports.flatMap(sport => {
        const sum = planned(all, sport),
            goal = week.plan?.goals[sport]
        return sum ? [rangeText(sum, sport, unit) + (goal ? ` of ${rangeText(goal, sport, unit)}` : '') + ' ' + sport] : []
    })
    const cuts = rows.some(row => {
        const sessions = readSessions(row.draft, unit, row.base)
        return 'value' in sessions && dayBefore(sessions.value, row.base)
    })
    async function submit() {
        const bad = read.findIndex(item => 'problem' in item),
            why = read[bad]
        if (why && 'problem' in why) return setProblem(`${formatDay(rows[bad]!.key, { weekday: 'long' })}: ${why.problem}`)
        setBusy(true)
        setProblem('')
        try {
            const clash = await saveDays(
                place,
                rows,
                read.map(item => ('value' in item ? item.value : null)),
                unit,
            )
            if (!clash) return saved(`Days of ${span(week.week, week.end)} saved.`)
            setRows(clash.rows)
            setProblem(raced)
        } catch (error) {
            setProblem(refusal(error))
        }
        setBusy(false)
    }
    return (
        <FormModal
            title={'Days, ' + span(week.week, week.end)}
            {...{ typed, busy, problem, close }}
            action="Save days"
            submit={() => void submit()}
            wide
        >
            <ul className="quick">
                {rows.map(row => (
                    <QuickDay key={row.key} {...{ row, unit, main, names }} change={draft => put(row.key, draft)} />
                ))}
            </ul>
            {(Object.keys(sportNames) as Session['sport'][]).map(sport => (
                <Names key={sport} id={names + sport} sport={sport} plan={plan} />
            ))}
            <p className="quick-sum" aria-live="polite">
                {sums.length ? 'Adds up to ' + sums.join(', ') + '.' : 'Type a distance such as 9, or 9–13 for a range.'}
            </p>
            {cuts && (
                <Keep
                    before="what was cut"
                    checked={rows.every(row => row.draft.keep)}
                    set={keep => setRows(rows.map(row => ({ ...row, draft: { ...row.draft, keep } })))}
                />
            )}
        </FormModal>
    )
}

const phaseNames = ['Base', 'Endurance', 'Lactate threshold', 'Race preparation', 'Taper', 'Recovery']
function PhaseNames({ id, weeks }: { id: string; weeks: Week[] }) {
    return (
        <datalist id={id}>
            {[...new Set([...weeks.flatMap(week => week.plan?.phase ?? []), ...phaseNames])].map(name => (
                <option key={name} value={name} />
            ))}
        </datalist>
    )
}

/** Goals for one week, or for all weeks of the plan in one sheet. */
export function WeeksForm({ only, ...place }: Place & { only?: Week }) {
    const { unit, block, weeks, saved, close } = place
    const names = useId()
    const [rows, setRows] = useState<WeekRow[]>(() =>
        (only ? [only] : weeks).map(({ week, plan: base }) => ({ key: week, base, draft: weekDraft(unit)(base) })),
    )
    const [sports, setSports] = useState<PlanSport[]>(() => planSports.filter(sport => sportsOf(weeks, block).includes(sport)))
    const [problem, setProblem] = useState('')
    const [busy, setBusy] = useState(false)
    const typed = rows.some(row => !same(row.draft, weekDraft(unit)(row.base)))
    const put = (key: string, part: Partial<WeekDraft>) =>
        setRows(rows.map(row => (row.key === key ? { ...row, draft: { ...row.draft, ...part } } : row)))
    const cuts = rows.flatMap(row => {
        const goals = readGoals(row.draft, unit, row.base),
            before = 'value' in goals && weekBefore(goals.value, row.base)
        return before ? [before] : []
    })
    async function submit() {
        const read = rows.map(row => readWeek(row.draft, unit, row.base))
        const bad = read.findIndex(item => 'problem' in item),
            why = read[bad]
        if (why && 'problem' in why) return setProblem((only ? '' : `Week of ${formatDay(rows[bad]!.key)}: `) + why.problem)
        setBusy(true)
        setProblem('')
        try {
            const clash = await saveWeeks(
                place,
                rows,
                read.map(item => ('value' in item ? item.value : null)),
                unit,
            )
            if (!clash) return saved(only ? `Week of ${formatDay(only.week)} saved.` : 'Goals saved.')
            setRows(clash.rows)
            setProblem(raced)
        } catch (error) {
            setProblem(refusal(error))
        }
        setBusy(false)
    }
    const theirs = (row: WeekRow) =>
        row.theirs !== undefined && (
            <p className="theirs">
                Now stored: <b>{[row.theirs?.phase, goalWords(row.theirs?.goals ?? {}, unit)].filter(Boolean).join(', ')}</b>
            </p>
        )
    const more = planSports.filter(sport => !sports.includes(sport))
    const adding = more.length > 0 && (
        <div className="add-sports">
            {more.map(sport => (
                <button
                    key={sport}
                    type="button"
                    className="add"
                    onClick={() => setSports(planSports.filter(s => s === sport || sports.includes(s)))}
                >
                    <Plus size={16} aria-hidden="true" /> {{ run: 'Running goals', ride: 'Riding goals', swim: 'Swimming goals' }[sport]}
                </button>
            ))}
        </div>
    )
    const keep = cuts.length > 0 && (
        <Keep
            before={only ? goalWords(cuts[0]!, unit) : 'the goals that were cut'}
            checked={rows.every(row => row.draft.keep)}
            set={keep => setRows(rows.map(row => ({ ...row, draft: { ...row.draft, keep } })))}
        />
    )
    const goal = (row: WeekRow, sport: PlanSport) => ({
        value: row.draft.goals[sport],
        onChange: (event: { target: { value: string } }) => put(row.key, { goals: { ...row.draft.goals, [sport]: event.target.value } }),
        ...{ autoComplete: 'off', maxLength: 24 },
    })
    const first = rows[0]!
    if (only)
        return (
            <FormModal
                title={'Week of ' + formatDay(only.week)}
                {...{ typed, busy, problem, close }}
                action="Save week"
                submit={() => void submit()}
            >
                {theirs(first)}
                <div className="form-three">
                    {sports.map(sport => (
                        <label key={sport}>
                            {sportNames[sport][0]} ({unitOf(sport, unit)})
                            <input {...goal(first, sport)} placeholder={sport === 'swim' ? '2,000' : '45 or 40–45'} />
                        </label>
                    ))}
                </div>
                {adding}
                {keep}
                <label>
                    Phase
                    <input
                        value={first.draft.phase}
                        onChange={event => put(only.week, { phase: event.target.value })}
                        list={names}
                        autoComplete="off"
                        maxLength={60}
                        placeholder="Endurance"
                    />
                </label>
                <PhaseNames id={names} weeks={weeks} />
                <label className="row">
                    <input type="checkbox" checked={first.draft.down} onChange={event => put(only.week, { down: event.target.checked })} />
                    Down week, easier on purpose
                </label>
                <label>
                    Note
                    <input
                        value={first.draft.note}
                        onChange={event => put(only.week, { note: event.target.value })}
                        autoComplete="off"
                        maxLength={200}
                    />
                </label>
                <small>The note is part of the plan, so everyone who sees the plan sees it.</small>
            </FormModal>
        )
    return (
        <FormModal title="Goals by week" {...{ typed, busy, problem, close }} action="Save goals" submit={() => void submit()} wide>
            <p className="quiet">A phase you name runs on until the next one. Goals can be a range, such as 40–45.</p>
            {adding}
            <PhaseNames id={names} weeks={weeks} />
            <ul className="sheet" style={{ '--sports': sports.length } as React.CSSProperties}>
                <li className="sheet-head" aria-hidden="true">
                    <span>Week</span>
                    <span>Phase</span>
                    {sports.map(sport => (
                        <span key={sport}>
                            {sportNames[sport][0]} ({unitOf(sport, unit)})
                        </span>
                    ))}
                    <span>Down</span>
                </li>
                {rows.map((row, i) => {
                    const name = 'Week of ' + formatDay(row.key)
                    return (
                        <li key={row.key} data-now={weeks[i]?.when === 'now' || undefined}>
                            <b>
                                {formatDay(row.key)} <span className="quiet">{i + 1}</span>
                            </b>
                            <input
                                className="sheet-phase"
                                aria-label={name + ', phase'}
                                value={row.draft.phase}
                                onChange={event => setRows(namePhase(rows, i, event.target.value))}
                                list={names}
                                autoComplete="off"
                                maxLength={60}
                                placeholder="Phase"
                            />
                            <div className="sheet-goals">
                                {sports.map(sport => (
                                    <label key={sport}>
                                        <span aria-hidden="true">
                                            {sportNames[sport][0]} ({unitOf(sport, unit)})
                                        </span>
                                        <input aria-label={`${name}, ${sport} goal in ${unitOf(sport, unit)}`} {...goal(row, sport)} />
                                    </label>
                                ))}
                            </div>
                            <label className="sheet-down">
                                <input
                                    type="checkbox"
                                    checked={row.draft.down}
                                    onChange={event => put(row.key, { down: event.target.checked })}
                                />
                                <span>Down</span>
                                <span className="sr-only"> week of {formatDay(row.key)}</span>
                            </label>
                            {theirs(row)}
                        </li>
                    )
                })}
            </ul>
            {keep}
        </FormModal>
    )
}
