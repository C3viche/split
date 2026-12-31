/** The training schedule: what is planned, and what was done against it. */
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ChevronDown, ChevronUp, Plus, Route } from 'lucide-react'
import { loadPlan, loadPlanners } from './client'
import type { Goal } from './data'
import { useFresh } from './Goals'
import { monday, shift, type Unit } from './metrics'
import { planSpan, planSports, type Plan, type Planners, type PlanSport } from './plan'
import { PlanFiles } from './PlanFiles'
import { PlanFriends } from './PlanFriends'
import { besideNote, BesidePicker, useBeside } from './scheduleBeside'
import { DayForm, DaysForm, WeeksForm } from './scheduleForms'
import { WeekLog } from './scheduleLog'
import { MonthBar, MonthView } from './scheduleMonth'
import { progressWords, dated, sportNames } from './scheduleParts'
import { EditPlan, NewPlan } from './schedulePlans'
import { Season } from './scheduleSeason'
import { currentBlock, phasesOf, planWeeks, sportsOf, weeksOfMonth, type Block, type Week } from './scheduleWeeks'
import { Shoes } from './Shoes'
import { Segments, useRemembered } from './ui'
import './schedule.css'

/** The route maker brings its own map code, which only a member who opens it needs. */
const RoutesPage = lazy(() => import('./routes/RoutesPage').then(chunk => ({ default: chunk.RoutesPage })))

/** Loads as much as one answer may hold, with today somewhat past the middle. */
const around = (today: string) => {
    const from = shift(monday(today), -371)
    return { from, to: shift(from, planSpan - 1) }
}
/** The stretch that holds all of a plan. */
const holding = (block: Block) => {
    const from = shift(monday(block.start), -7)
    return { from, to: shift(from, planSpan - 1) }
}

/** What a dialog was opened on. It keeps that, so that nothing the page reads meanwhile can take away what is typed. */
type Dialog =
    | { kind: 'day'; plan: Plan; block: Block; weeks: Week[]; day: string }
    | { kind: 'days' | 'week'; plan: Plan; block: Block; weeks: Week[]; week: Week }
    | { kind: 'weeks' | 'edit'; plan: Plan; block: Block; weeks: Week[] }
    | { kind: 'new'; plan: Plan }

function Loading() {
    return (
        <div role="status" className="schedule-ghost">
            <span className="sr-only">Loading the schedule…</span>
            <i />
            <i />
            <i />
            <i />
        </div>
    )
}

/** The name of the plan, which opens another one. The browser's own list lies over it and works with keys and fingers. */
function PlanTitle({ blocks, today, open, choose }: { blocks: Block[]; today: string; open: Block; choose: (id: string) => void }) {
    const sorted = [...blocks].sort((a, b) => b.start.localeCompare(a.start))
    const groups = [
        ['Coming up', sorted.filter(block => block.start > today)],
        ['Now', sorted.filter(block => block.start <= today && block.end >= today)],
        ['Finished', sorted.filter(block => block.end < today)],
    ] as const
    return (
        <div className="plan-name">
            <h1>{open.name}</h1>
            <ChevronDown size={22} aria-hidden="true" />
            <select aria-label="Open another plan" value={open.id} onChange={event => choose(event.target.value)}>
                {groups.map(
                    ([name, items]) =>
                        items.length > 0 && (
                            <optgroup key={name} label={name}>
                                {items.map(block => (
                                    <option key={block.id} value={block.id}>
                                        {block.name}, {dated(block.end)}
                                    </option>
                                ))}
                            </optgroup>
                        ),
                )}
            </select>
        </div>
    )
}

/** One plan: its shape, then its weeks. */
function OpenPlan({
    plan,
    block,
    unit,
    show,
    files,
    title,
    viewer,
    planners,
}: {
    viewer: string
    planners: Planners
    plan: Plan
    block: Block
    unit: Unit
    show: (dialog: Dialog) => void
    files: ReactNode
    title: ReactNode
}) {
    const weeks = planWeeks(plan, block),
        phases = phasesOf(weeks),
        sports = sportsOf(weeks, block)
    const { today, own, canEdit } = plan
    const now = weeks.find(week => week.when === 'now'),
        start = now ?? (today < block.start ? weeks[0] : undefined)
    const [open, setOpen] = useState<string[]>(start ? [start.week] : [])
    const [earlier, setEarlier] = useState(!now)
    const [chosen, setSport] = useState<PlanSport>()
    const [target, setTarget] = useState<{ week: string }>()
    const [asWeeks, switchView] = useRemembered('split-schedule-weeks')
    const [month, setMonth] = useState((start ?? weeks.at(-1)!).week.slice(0, 7))
    const { from, to } = holding(block)
    const friend = useBeside(viewer, planners, own && !asWeeks, { from, to })
    const main = chosen && sports.includes(chosen) ? chosen : sports[0]
    useEffect(() => {
        if (!target) return
        const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
        document.getElementById('week-' + target.week)?.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' })
    }, [target])
    function pick(week: string) {
        if (now && week < now.week) setEarlier(true)
        setOpen([week])
        setMonth(week.slice(0, 7) < block.start.slice(0, 7) ? block.start.slice(0, 7) : week.slice(0, 7))
        setTarget({ week })
    }
    const before = now ? weeks.filter(week => week.week < now.week) : []
    const base = { plan, block, weeks }
    const find = (week: string) => weeks.find(item => item.week === week)!
    const rights = { own, canEdit, shared: !!plan.actual }
    const edits = {
        day: (day: string) => show({ kind: 'day', ...base, day }),
        days: (week: string) => show({ kind: 'days', ...base, week: find(week) }),
        week: (week: string) => show({ kind: 'week', ...base, week: find(week) }),
    }
    return (
        <>
            <div className="plan-head">
                <div className="plan-title">
                    {title}
                    <p>
                        {own ? '' : plan.athlete.name.split(' ')[0] + '’s plan. '}
                        {progressWords(block, weeks, today)}
                    </p>
                </div>
                <div className="plan-actions">
                    {canEdit && (
                        <>
                            <button type="button" className="soft-button" onClick={() => show({ kind: 'weeks', ...base })}>
                                Goals by week
                            </button>
                            <button type="button" className="soft-button" onClick={() => show({ kind: 'edit', ...base })}>
                                Edit plan
                            </button>
                        </>
                    )}
                    {files}
                </div>
            </div>
            <section className="season-box" aria-label="The whole plan">
                {sports.length > 1 && (
                    <Segments
                        label="Sport"
                        options={planSports.filter(s => sports.includes(s)).map(s => [s, sportNames[s][0]] as const)}
                        selected={main}
                        select={setSport}
                    />
                )}
                <Season {...{ phases, unit, pick }} sport={main} open={open.at(-1)} />
            </section>
            {!plan.actual && (
                <p className="schedule-note">
                    {plan.athlete.name.split(' ')[0]} does not share their mileage with you, so this is the plan without what was done.
                </p>
            )}
            <div className="log-bar">
                <Segments
                    label="Show the plan as"
                    options={[
                        ['weeks', 'Weeks'],
                        ['calendar', 'Calendar'],
                    ]}
                    selected={asWeeks ? 'weeks' : 'calendar'}
                    select={view => (view === 'weeks') !== asWeeks && switchView()}
                />
                {!asWeeks ? (
                    <>
                        {own && <BesidePicker {...{ viewer, planners }} chosen={friend.chosen} choose={friend.choose} />}
                        <MonthBar {...{ month, block, today }} move={setMonth} />
                    </>
                ) : (
                    before.length > 0 && (
                        <button type="button" className="soft-button" aria-expanded={earlier} onClick={() => setEarlier(!earlier)}>
                            {earlier ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronUp size={16} aria-hidden="true" />}
                            {earlier ? 'Hide' : 'Show'} {before.length === 1 ? 'the week before' : `${before.length} earlier weeks`}
                        </button>
                    )
                )}
            </div>
            {asWeeks ? (
                <WeekLog
                    {...{ phases, main, unit, today, open, rights, edits }}
                    from={earlier || !now ? '' : now.week}
                    toggle={week => setOpen(open.includes(week) ? open.filter(item => item !== week) : [...open, week])}
                />
            ) : (
                <>
                    <p role="status" className="beside-note">
                        {besideNote({
                            ...friend,
                            month,
                            days: weeksOfMonth(weeks, month).flatMap(week => week.days.map(({ day }) => day)),
                        })}
                    </p>
                    <MonthView {...{ phases, month, main, unit, today, rights, edits }} beside={friend.beside} />
                </>
            )}
        </>
    )
}

export function Schedule({
    viewer,
    unit,
    today,
    demo,
    goals = [],
    back,
}: {
    viewer: string
    unit: Unit
    today: string
    demo: boolean
    /** For the races a new plan can lead up to. */
    goals?: Goal[]
    back: ReactNode
}) {
    const [athlete, setAthlete] = useState(viewer)
    const [{ from, to }, setSpan] = useState(() => around(today))
    const [chosen, setChosen] = useState<string>()
    const [dialog, setDialog] = useState<Dialog>()
    const [inRoutes, setInRoutes] = useState(false)
    /** What a dialog was opened from. A dialog that is taken off the page does not give the focus back by itself. */
    const opener = useRef<Element>(null)
    const show = (next: Dialog) => {
        opener.current = document.activeElement
        say('')
        setDialog(next)
    }
    useEffect(() => {
        if (!dialog && opener.current instanceof HTMLElement) opener.current.focus()
    }, [dialog])
    /** What was just saved. Counted, so that the same words show again. */
    const [message, setMessage] = useState({ text: '', at: 0 })
    const say = (text: string) => setMessage(last => ({ text, at: last.at + 1 }))
    const load = useCallback(async () => (demo ? undefined : loadPlan(viewer, athlete, from, to)), [demo, viewer, athlete, from, to])
    const { data, failed, reload } = useFresh(load)
    const { data: planners } = useFresh(useCallback(async (): Promise<Planners> => (demo ? [] : loadPlanners(viewer)), [demo, viewer]))
    const wanted = data && (data.blocks.find(item => item.id === chosen) ?? currentBlock(data.blocks, data.today))
    // Every plan is in the list, but the days of one from another time are read when it is opened.
    const elsewhere = wanted && (wanted.start < from || wanted.end > to) ? holding(wanted) : undefined
    const moving = !!elsewhere && elsewhere.from !== from
    if (moving) setSpan(elsewhere)
    // The plan before stays, dimmed, until the next one is in. Nothing stays once a plan can no longer be read.
    const [last, setLast] = useState<{ plan: Plan; block?: Block }>()
    if (data && !moving && (data !== last?.plan || wanted !== last.block)) setLast({ plan: data, block: wanted })
    if (failed && last) setLast(undefined)
    const { plan, block } = data && !moving ? { plan: data, block: wanted } : ((failed ? undefined : last) ?? {})

    function openAthlete(id: string) {
        setAthlete(id)
        setChosen(undefined)
        setSpan(around(today))
        say('')
    }
    const close = () => {
        setDialog(undefined)
        void reload()
    }
    const saved = (text: string) => {
        say(text)
        close()
    }
    async function made(id: string, block: Block, blank: boolean) {
        close()
        if (id !== athlete) openAthlete(id)
        setChosen(block.id)
        say(block.name + ' is ready.')
        if (!blank) return
        // The goals come next. When they cannot be read just now, the page is still there with a button for them.
        const { from, to } = holding(block)
        const fresh = await loadPlan(viewer, id, from, to).catch(() => undefined)
        if (fresh) setDialog({ kind: 'weeks', plan: fresh, block, weeks: planWeeks(fresh, block) })
    }

    const name = plan?.athlete.name.split(' ')[0]
    const place = dialog &&
        dialog.kind !== 'new' && { viewer, unit, saved, close, plan: dialog.plan, block: dialog.block, weeks: dialog.weeks }
    const files = plan && planners && (
        <PlanFiles viewer={viewer} unit={unit} plan={plan} planners={planners} changed={() => void reload()} />
    )
    return (
        <div className="schedule-page">
            <div className="wrap">
                <div className="schedule-bar">
                    {back}
                    {!inRoutes && (
                        <button type="button" className="soft-button routes-link" onClick={() => setInRoutes(true)}>
                            <Route size={16} aria-hidden="true" /> Routes
                        </button>
                    )}
                    {!inRoutes && plan?.canEdit && planners && block && (
                        <button type="button" className="soft-button strong" onClick={() => show({ kind: 'new', plan })}>
                            <Plus size={16} aria-hidden="true" /> New plan
                        </button>
                    )}
                </div>
                {inRoutes ? (
                    <Suspense fallback={<Loading />}>
                        <RoutesPage
                            {...{ viewer, unit, demo, say }}
                            back={
                                <button type="button" className="soft-button" onClick={() => setInRoutes(false)}>
                                    <ArrowLeft size={16} aria-hidden="true" /> Schedule
                                </button>
                            }
                        />
                    </Suspense>
                ) : demo ? (
                    <div className="schedule-empty">
                        <h1>Schedule</h1>
                        <p>Plan your weeks, and Split sets every run, ride and swim beside them. Sign in to start a plan.</p>
                    </div>
                ) : failed ? (
                    <div className="schedule-empty" role="alert">
                        <h1>Schedule</h1>
                        <p>
                            {athlete === viewer
                                ? 'Couldn’t load your schedule.'
                                : 'This schedule can’t be opened right now. It may no longer be shared with you.'}
                        </p>
                        <button type="button" className="soft-button" onClick={() => void reload()}>
                            Try again
                        </button>
                        {athlete !== viewer && (
                            <button type="button" className="soft-button" onClick={() => openAthlete(viewer)}>
                                Open my plan
                            </button>
                        )}
                    </div>
                ) : plan ? (
                    <div className="schedule-open" aria-busy={!data} data-stale={!data || undefined}>
                        {planners && (
                            <PlanFriends
                                viewer={viewer}
                                unit={unit}
                                plan={plan}
                                planners={planners}
                                open={openAthlete}
                                changed={() => void reload()}
                            />
                        )}
                        {block ? (
                            <OpenPlan
                                key={plan.athlete.id + block.id}
                                {...{ plan, block, unit, viewer }}
                                planners={planners ?? []}
                                show={show}
                                files={files}
                                title={<PlanTitle blocks={plan.blocks} today={plan.today} open={block} choose={setChosen} />}
                            />
                        ) : (
                            <div className="schedule-empty">
                                <h1>{plan.own ? 'No plan yet' : `${name} has no plan here`}</h1>
                                <p>
                                    {plan.own
                                        ? 'Start with a goal for each week, then fill in the days as they come closer. Your workouts appear beside them on their own.'
                                        : plan.canEdit
                                          ? `You can make one for ${name}. It is set against ${name}’s own training.`
                                          : 'It will show here once there is one.'}
                                </p>
                                <div className="plan-actions">
                                    {plan.canEdit && planners && (
                                        <button type="button" className="soft-button strong" onClick={() => show({ kind: 'new', plan })}>
                                            <Plus size={16} aria-hidden="true" /> Make a plan
                                        </button>
                                    )}
                                    {files}
                                </div>
                            </div>
                        )}
                        {plan.own && <Shoes viewer={viewer} unit={unit} today={today} changed={() => void reload()} />}
                    </div>
                ) : (
                    <Loading />
                )}
            </div>
            <div role="status" className="schedule-message">
                {message.text && <p key={message.at}>{message.text}</p>}
            </div>
            {place && dialog.kind === 'day' && <DayForm {...place} day={dialog.day} />}
            {place && dialog.kind === 'days' && <DaysForm {...place} week={dialog.week} />}
            {place && dialog.kind === 'week' && <WeeksForm {...place} only={dialog.week} />}
            {place && dialog.kind === 'weeks' && <WeeksForm {...place} />}
            {place && dialog.kind === 'edit' && (
                <EditPlan
                    {...{ viewer, plan: place.plan, block: place.block, close }}
                    main={sportsOf(place.weeks, place.block)[0]}
                    saved={next => {
                        setChosen(next?.id)
                        saved(next ? 'Plan saved.' : place.block.name + ' was removed.')
                    }}
                />
            )}
            {dialog?.kind === 'new' && planners && (
                <NewPlan
                    {...{ viewer, planners, goals, close }}
                    plan={dialog.plan}
                    main={block ? sportsOf(planWeeks(dialog.plan, block), block)[0] : 'run'}
                    made={(id, next, blank) => void made(id, next, blank)}
                />
            )}
        </div>
    )
}
