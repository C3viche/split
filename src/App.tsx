import { lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import {
    ArrowLeft,
    CalendarDays,
    Check,
    ChevronDown,
    LayoutDashboard,
    Mountain,
    PersonRunning,
    Search,
    Settings as Gear,
    TrendingUp,
    Users,
} from 'lucide-react'
import type { Athlete, Category, DashboardData, Goal, Group, NormalizedActivity, Preferences } from './data'
import { Schedule } from './Schedule'
import { groupOf, parseTab, Settings, type Tab } from './Settings'
import {
    deviceZone,
    distance,
    duration,
    localDay,
    monday,
    pace,
    series,
    shift,
    summarize,
    totalDays,
    volumeSeries,
    type DayTotal,
    type Unit,
} from './metrics'
import { Avatar, color, formatDay, gain, lengthText, Modal, unnamed } from './ui'
import { Connections } from './Connections'
import { Activities } from './Activities'
import { Comparison, type ChartSettings } from './Chart'
import { Goals, useFresh } from './Goals'
import { GroupGoals } from './GroupGoals'
import { loadPlan, loadProgress, update } from './client'
import { Arranging, demoLayout, useArranged } from './arrangement'
import { CardGrid } from './CardGrid'
import { TrainingLab } from './Lab'
import { cardNames, overviewBoards, progressBoard, type CardId, type Layout } from './layout'
import { needsSeries, TrendCard, Trends } from './OverviewTrends'
import { useSeries } from './series'
import { todayCard } from './Today'
import { roomForFitness, todayReadings } from './todayReadings'
import { kindOf, OwnRaces } from './ownRaces'
import type { Race as OwnRace } from './races'
import { NavMenu } from './NavMenu'
import { Progress } from './Progress'
import { SharingPrompt } from './Sharing'
import './overview.css'

const Course = lazy(() => import('./course/Course').then(({ Course }) => ({ default: Course })))
const Track = lazy(() => import('./track/Track').then(({ Track }) => ({ default: Track })))
const Pages = lazy(() => import('./workouts/Pages').then(({ Pages }) => ({ default: Pages })))

function GroupPicker({ groups, current, choose }: { groups: Group[]; current?: Group; choose: (id: string) => void }) {
    const [open, setOpen] = useState(false)
    const [query, setQuery] = useState('')
    const results = groups.filter(group => group.name.toLowerCase().includes(query.trim().toLowerCase()))
    function close() {
        setOpen(false)
        setQuery('')
    }
    return (
        <>
            <button className="picker" aria-label="Switch training group" aria-haspopup="dialog" onClick={() => setOpen(true)}>
                <Users size={18} />
                <span>{current?.name ?? 'Groups'}</span>
                <ChevronDown size={16} />
            </button>
            {open && (
                <Modal title="Training groups" close={close}>
                    <label className="search">
                        <Search size={17} />
                        <input
                            autoFocus
                            value={query}
                            onChange={event => setQuery(event.target.value)}
                            placeholder="Search groups"
                            aria-label="Search groups"
                        />
                    </label>
                    {results.map(group => (
                        <button
                            className="group-option"
                            key={group.id}
                            onClick={() => {
                                choose(group.id)
                                close()
                            }}
                        >
                            {group.name}
                            {current?.id === group.id && <Check size={16} />}
                            <small>
                                {group.athleteIds.length} {group.athleteIds.length === 1 ? 'athlete' : 'athletes'}
                            </small>
                        </button>
                    ))}
                    {!results.length && <p className="empty">No matching groups</p>}
                </Modal>
            )}
        </>
    )
}

/** The device's time zone in words, such as "Eastern Time", or its identifier where there are none. */
function zoneName() {
    const zone = deviceZone()
    return (
        new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longGeneric' })
            .formatToParts(new Date())
            .find(part => part.type === 'timeZoneName')?.value ?? zone
    )
}

const hides = (person: Athlete, category: Category) => person.hidden?.includes(category) ?? false

/** One athlete's week. What they do not share is null, which is drawn as blank and never as zero. */
function weekly(
    person: Athlete,
    sessions: NormalizedActivity[],
    today: string,
    goal?: Goal,
    totals?: NonNullable<DashboardData['summaries']>[number],
    volume: DayTotal[] = [],
) {
    const items = sessions.filter(item => item.athleteId === person.id)
    const logged = !hides(person, 'workouts'),
        measured = !hides(person, 'mileage')
    const days = volume.filter(day => day.athleteId === person.id && day.date <= today)
    // Without the workouts, their daily totals stand in for them.
    const between = (from: string, to: string) =>
        logged
            ? summarize(items.filter(item => localDay(item) >= from && localDay(item) <= to))
            : totalDays(days.filter(day => day.date >= from && day.date <= to))
    const start = monday(today)
    const sum = totals ?? between(start, today)
    const previous = between(shift(start, -7), shift(today, -7))
    const now = {
        count: logged || totals ? sum.count : null,
        distanceM: measured ? sum.distanceM : null,
        durationSec: measured ? sum.durationSec : null,
        paceSecPerKm: logged ? sum.paceSecPerKm : null,
        elevationM: measured ? sum.elevationM : null,
        partialElevation: measured && sum.partialElevation,
    }
    const change = totals || now.distanceM == null || previous.distanceM == null ? null : now.distanceM - previous.distanceM
    const trend =
        totals || !measured
            ? undefined
            : (logged ? series(items, today, 14, false) : volumeSeries(days, today, 14, false)).map(point => point.daily.distanceM)
    return { person, goal, now, change, trend, summaryOnly: !!totals, latest: totals || !logged ? undefined : items[0] }
}

type Week = ReturnType<typeof weekly>

const daysTo = (date: string, today: string) => {
    const days = (Date.parse(date) - Date.parse(today)) / 86400000
    return days === 0 ? 'today' : days + (days === 1 ? ' day' : ' days')
}
/** The races around the main one, soonest first. Two are enough here, and Settings has them all. */
function OtherRaces({ goal, today }: { goal?: Goal; today: string }) {
    const others = goal?.others ?? []
    return (
        others.length > 0 && (
            <>
                {others.slice(0, 2).map((race, i) => (
                    <small key={i}>
                        {i === 0 && race.date && goal?.date && race.date < goal.date ? 'Next' : 'Also'}: {race.event}
                        {race.date && (
                            <>
                                {' '}
                                · <span className="countdown">{daysTo(race.date, today)}</span>
                            </>
                        )}
                    </small>
                ))}
                {others.length > 2 && <small>{others.length - 2} more</small>}
            </>
        )
    )
}

function Race({ row, today, unit, own }: { row: Week; today: string; unit: Unit; own: boolean }) {
    const { person, goal, now } = row
    const progress = goal?.weeklyDistanceM && now.distanceM != null ? Math.round((100 * now.distanceM) / goal.weeklyDistanceM) : null
    const days = goal?.date ? (Date.parse(goal.date) - Date.parse(today)) / 86400000 : null
    const countdown = days == null ? '' : days === 0 ? 'Today' : days < 0 ? 'Completed' : days + (days === 1 ? ' day' : ' days')
    return (
        <div className="race">
            <div className="race-title">
                <Avatar person={person} />
                <div>
                    <b>{person.name}</b>
                    <small className={goal?.event ? 'main-race' : undefined}>
                        {goal?.event ? (
                            <>
                                {goal.event}
                                {countdown && (
                                    <>
                                        {' '}
                                        · <span className="countdown">{countdown}</span>
                                    </>
                                )}
                            </>
                        ) : hides(person, 'goal') ? (
                            'Goal not shared'
                        ) : (
                            'No upcoming race'
                        )}
                    </small>
                    <OtherRaces goal={goal} today={today} />
                    {own && goal?.event && (
                        <a className="race-course" href="#course">
                            See the course
                        </a>
                    )}
                </div>
            </div>
            {goal && (goal.weeklyDistanceM || goal.target) && (
                <div className="target">
                    {!!goal.weeklyDistanceM && (
                        <div
                            className="goal-progress"
                            style={{ color: color(person) }}
                            title={'Weekly running distance · ' + lengthText(now.distanceM, unit)}
                        >
                            <svg viewBox="0 0 40 40" aria-hidden="true">
                                <circle cx="20" cy="20" r="17" stroke="var(--line)" />
                                <circle
                                    cx="20"
                                    cy="20"
                                    r="17"
                                    stroke="currentColor"
                                    pathLength="100"
                                    strokeDasharray={Math.min(100, progress ?? 0) + ' 100'}
                                />
                            </svg>
                            <span aria-label="Weekly progress">{progress == null ? '—' : progress + '%'}</span>
                        </div>
                    )}
                    <div>
                        {goal.target && (
                            <small>
                                Target <b>{goal.target}</b>
                            </small>
                        )}
                        {!!goal.weeklyDistanceM && (
                            <small>
                                Weekly{' '}
                                <b>
                                    {distance(goal.weeklyDistanceM, unit).toLocaleString('en-US', { maximumFractionDigits: 1 })} {unit}
                                </b>
                            </small>
                        )}
                    </div>
                </div>
            )}
        </div>
    )
}

function Trend({ person, values }: { person: Athlete; values: (number | null)[] }) {
    const max = Math.max(1, ...values.map(value => value ?? 0))
    const path = values
        .map((value, i) => {
            if (value == null) return ''
            const command = i === 0 || values[i - 1] == null ? 'M' : 'L'
            return command + i * 6 + ' ' + (25 - (22 * value) / max)
        })
        .join(' ')
    return (
        <svg viewBox="0 0 78 28" className="trend" aria-label="Running distance, last 14 days" role="img">
            <path d={path} fill="none" stroke={color(person)} strokeWidth="1.9" strokeLinejoin="round" />
        </svg>
    )
}

function SummaryTable({ rows, today, unit }: { rows: Week[]; today: string; unit: Unit }) {
    const races = useContext(OwnRaces)
    return (
        <section className="weekly" aria-labelledby="week-title">
            <div className="tile-head">
                <h2 id="week-title">This week</h2>
                <span className="date">
                    {formatDay(monday(today))} – {formatDay(shift(monday(today), 6))}
                </span>
            </div>
            <table>
                <thead>
                    <tr>
                        <th>Athlete</th>
                        <th>Run distance</th>
                        <th>vs. last week</th>
                        <th>Training time</th>
                        <th>Run pace</th>
                        <th>Run gain</th>
                        <th>Workouts</th>
                        <th>Last activity</th>
                        <th>14 days</th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map(row => {
                        const { person, now, change, latest } = row
                        const delta = change == null ? null : distance(change, unit)
                        return (
                            <tr key={person.id}>
                                <th scope="row">
                                    <span className="flex items-center gap-2.5">
                                        <Avatar person={person} />
                                        {person.name}
                                        {row.summaryOnly && <small>Summary only</small>}
                                    </span>
                                </th>
                                <td data-title="Run distance">
                                    <b>{lengthText(now.distanceM, unit)}</b>
                                </td>
                                <td data-title="vs. last week">
                                    {delta == null ? '—' : (delta > 0 ? '+' : '') + delta.toFixed(2) + ' ' + unit}
                                </td>
                                <td data-title="Training time">{now.durationSec == null ? '—' : duration(now.durationSec)}</td>
                                <td data-title="Run pace">{now.paceSecPerKm == null ? '—' : pace(now.paceSecPerKm, unit) + ' /' + unit}</td>
                                <td data-title="Run gain">
                                    {now.elevationM == null ? '—' : gain(now.elevationM, unit)}
                                    {now.partialElevation && <small> partial</small>}
                                </td>
                                <td data-title="Workouts">{now.count ?? '—'}</td>
                                <td data-title="Last activity">
                                    {latest ? kindOf(latest, races) : '—'}
                                    {latest && <small>{formatDay(localDay(latest))}</small>}
                                </td>
                                <td>{row.trend ? <Trend person={person} values={row.trend} /> : '—'}</td>
                            </tr>
                        )
                    })}
                </tbody>
            </table>
            <p className="subnote">Distance change compares the same days last week. Training time includes all sports.</p>
        </section>
    )
}

const darkQuery = '(prefers-color-scheme: dark)'
function watchScheme(changed: () => void) {
    const media = matchMedia(darkQuery)
    media.addEventListener('change', changed)
    return () => media.removeEventListener('change', changed)
}

const places = ['progress', 'lab', 'schedule', 'course', 'track', 'workouts', 'year'] as const
type Place = (typeof places)[number]
/** Pages that lead to each other at the top. */
const pairs: { name: string; pages: [Place, string][] }[] = [
    {
        name: 'Course and track',
        pages: [
            ['course', 'Course'],
            ['track', 'Track'],
        ],
    },
    {
        name: 'Workouts and year',
        pages: [
            ['workouts', 'Workouts'],
            ['year', 'Year'],
        ],
    },
    {
        name: 'Progress and Lab',
        pages: [
            ['progress', 'Progress'],
            ['lab', 'Lab'],
        ],
    },
]

/** The year in an address like "#year/2025". */
const yearOf = (hash: string) => Number(/^#year\/(\d{4})$/.exec(hash)?.[1]) || null
const placeOf = (hash: string) => (yearOf(hash) ? 'year' : (places.find(place => hash === '#' + place) ?? null))

/** The open page lives in the address, so reload and Back keep their meaning. */
function useRoute() {
    const read = () => (typeof location === 'undefined' ? '' : location.hash)
    const [hash, setHash] = useState(read)
    useEffect(() => {
        let followed = false
        const changed = () => {
            setHash(location.hash)
            if (followed) window.scrollTo(0, 0)
            followed = false
        }
        // A page opened by a link starts at its top. Back returns to where one was, which the browser does.
        const clicked = ({ target }: MouseEvent) => {
            const link = target instanceof Element ? target.closest<HTMLAnchorElement>('a[href^="#"]') : null
            followed = !!link && link.hash !== location.hash && !!(placeOf(link.hash) ?? parseTab(link.hash))
        }
        document.addEventListener('click', clicked)
        window.addEventListener('popstate', changed)
        window.addEventListener('hashchange', changed)
        return () => {
            document.removeEventListener('click', clicked)
            window.removeEventListener('popstate', changed)
            window.removeEventListener('hashchange', changed)
        }
    }, [])
    function open(next: Tab | Place | null, inside?: string) {
        const target = !next
            ? ''
            : places.some(place => place === next)
              ? '#' + next
              : '#settings/' + next + (inside ? '/' + encodeURIComponent(inside) : '')
        history.pushState(null, '', target || location.pathname)
        setHash(target)
        window.scrollTo(0, 0)
    }
    return [parseTab(hash), placeOf(hash), open, yearOf(hash), groupOf(hash)] as const
}

/** Demo mode has no server to ask. The sample data is fetched only when something needs it. */
export function demoLoaders(today: string) {
    async function sample() {
        const mock = await import('./mock')
        // Recordings are made to match the workouts of this date.
        await new mock.MockAdapter().load(today)
        return mock
    }
    return {
        progress: async (viewer: string, athlete?: string) => (await sample()).mockProgress(today, athlete ?? viewer),
        plan: async (viewer: string) => (await import('./mock')).mockPlan(today, viewer),
        lab: async (viewer: string) => (await sample()).mockLab(today, viewer),
        streams: async (id: string) => {
            const mock = await sample()
            return { streams: mock.mockStreams(id), segments: mock.mockRoute(id) }
        },
        similar: async (id: string) => (await sample()).mockSimilar(id),
    }
}

/** Starts editing the page this is on, and takes the focus back when it ends. */
function EditLayout() {
    const arrangement = useArranged()
    const button = useRef<HTMLButtonElement>(null),
        was = useRef(false)
    const editing = !!arrangement.editing
    useEffect(() => {
        if (was.current && !editing) button.current?.focus({ preventScroll: true })
        was.current = editing
    }, [editing])
    return (
        <button type="button" ref={button} className="edit-layout" data-editing={editing || undefined} onClick={arrangement.start}>
            <LayoutDashboard size={16} aria-hidden="true" />
            <span>Edit layout</span>
        </button>
    )
}

type Page = {
    chooseGroup?: (id: string) => void
    demo: boolean
    name: string
    data: DashboardData
    today: string
    preferences?: Preferences
}

const none: OwnRace[] = []
const overviewCards = { names: cardNames }
/** The pages, inside what keeps their layouts. */
export function Dashboard({
    layout = null,
    progressLayout = null,
    watchEditing,
    races = none,
    ...page
}: Page & {
    /** The viewer's own races, past ones included. */
    races?: OwnRace[]
    /** How the viewer arranged the overview. Null is the standard. */
    layout?: Layout | null
    /** The same for Progress. */
    progressLayout?: Layout | null
    /** Told when the viewer starts and stops editing one of them. */
    watchEditing?: (editing: boolean) => void
}) {
    const {
        demo,
        data: { viewerId },
    } = page
    const [stores] = useState(() => {
        const overview = demoLayout('split-layout'),
            progress = demoLayout('split-progress-layout'),
            kept = demo && typeof localStorage !== 'undefined'
        return { overview, progress, saved: { overview: kept ? overview.read() : null, progress: kept ? progress.read() : null } }
    })
    const [open] = useState(() => new Set<string>())
    const watch = useCallback(
        (page: string, editing: boolean) => {
            if (editing) open.add(page)
            else open.delete(page)
            watchEditing?.(open.size > 0)
        },
        [open, watchEditing],
    )
    return (
        <Arranging
            page="overview"
            board={overviewCards}
            sent={demo ? stores.saved.overview : layout}
            watch={watch}
            save={demo ? stores.overview.save : next => update(viewerId, 'layout', { layout: next })}
        >
            <Arranging
                page="progress"
                board={progressBoard}
                sent={demo ? stores.saved.progress : progressLayout}
                watch={watch}
                save={demo ? stores.progress.save : next => update(viewerId, 'layout', { page: 'progress', layout: next })}
            >
                <OwnRaces value={races}>
                    <DashboardPage {...page} />
                </OwnRaces>
            </Arranging>
        </Arranging>
    )
}

function DashboardPage({ name, data, today, demo, chooseGroup, preferences }: Page) {
    const groups = data.groups.filter(group => group.athleteIds.includes(data.viewerId))
    const [groupId, setGroupId] = useState(groups[0]?.id)
    const [personal, setPersonal] = useState(!groups.length)
    const [chosen, setChosen] = useState<Preferences>()
    const { unit, theme } = chosen ?? preferences ?? { unit: 'mi' as const, theme: 'system' as const }
    const systemDark = useSyncExternalStore(
        watchScheme,
        () => matchMedia(darkQuery).matches,
        () => false,
    )
    const dark = theme === 'dark' || (theme === 'system' && systemDark)
    const [tab, page, open, year, openGroup] = useRoute()
    /** The year that was looked at last, to which the way back from the workouts leads. */
    const [lastYear, setLastYear] = useState(year)
    if (page === 'year' && year !== lastYear) setLastYear(year)
    const loaders = useMemo(() => (demo ? demoLoaders(today) : undefined), [demo, today])
    const [chart, setChart] = useState<ChartSettings>({ days: 14, metric: 'distance', mode: 'weekly' })
    // A group can be deleted or left while the page is open.
    const group = groups.find(group => group.id === groupId) ?? groups[0]
    const currentId = personal ? undefined : group?.id
    useEffect(() => {
        if (currentId) chooseGroup?.(currentId)
    }, [currentId, chooseGroup])
    const ids = personal ? [data.viewerId] : (group?.athleteIds ?? [])
    const athletes = data.athletes.filter(person => ids.includes(person.id))
    const items = data.activities
        .filter(item => ids.includes(item.athleteId) && localDay(item) <= today)
        .sort((a, b) => Date.parse(b.startTimeUtc) - Date.parse(a.startTimeUtc))
    const weeks = athletes.map(person =>
        weekly(
            person,
            items,
            today,
            data.goals.find(goal => goal.athleteId === person.id),
            data.summaries?.find(s => s.athleteId === person.id),
            data.volume,
        ),
    )
    const detailed = weeks.filter(w => !w.summaryOnly).map(w => w.person)
    const viewer = data.athletes.find(person => person.id === data.viewerId)!
    const overview = !tab && !page
    const { cards } = useArranged()
    const showToday = overview && !cards.some(card => card.id === 'today' && card.off)
    const trends = useSeries(
        overview && needsSeries(cards) ? (loaders?.progress ?? loadProgress) : undefined,
        viewer.id,
        viewer.id,
        undefined,
        'run',
    )
    const progress = trends.progress?.athleteId === viewer.id ? trends.progress : undefined
    const plan = useFresh(
        useCallback(async () => {
            if (!showToday) return
            const result = await (loaders ? loaders.plan(viewer.id) : loadPlan(viewer.id, viewer.id, today, today))
            if (result.own && result.athlete.id === viewer.id) return result
        }, [showToday, loaders, viewer.id, today]),
    )
    const daily = showToday
        ? todayCard({
              today,
              unit,
              name: personal || !group ? undefined : viewer.name.split(' ')[0],
              tone: color(viewer),
              readings: todayReadings(data.dailyMetrics ?? [], viewer.id, today, progress),
              room: roomForFitness(data.activities, viewer.id, today, { progress, failed: trends.failed }),
              plan: plan.data,
              failed: plan.failed,
              retry: plan.reload,
              open,
          })
        : undefined
    // Trends are drawn from whole workouts, so summary-only members are not offered.
    const trendAthletes = [
        viewer,
        ...data.athletes.filter(
            person =>
                person.id !== viewer.id && group?.athleteIds.includes(person.id) && !data.summaries?.some(s => s.athleteId === person.id),
        ),
    ]
    const charted = detailed.filter(person => !hides(person, 'mileage'))
    const uncharted = detailed.filter(person => hides(person, 'mileage')).map(person => person.name.split(' ')[0] ?? person.name)
    const logged = detailed.filter(person => !hides(person, 'workouts'))
    // Drop open details and chart filters when a peer withdraws access.
    const scope = JSON.stringify([personal, group?.id, detailed.map(person => [person.id, person.hidden])])
    const pair = pairs.find(({ pages }) => pages.some(([name]) => name === page))
    /** Pages that lead to each other have one name in the menu, which stays marked on each of them. */
    const place = (name: NonNullable<typeof page>) => {
        const beside = page !== name && !!pair?.pages.some(([other]) => other === name)
        return { open: page === name || beside, beside, go: () => open(page === name ? null : name) }
    }
    const back = (
        <>
            <button type="button" className="progress-back" onClick={() => open(null)}>
                <ArrowLeft size={15} aria-hidden="true" />
                Overview
            </button>
            {pair && (
                <nav className="page-pair" aria-label={pair.name}>
                    {pair.pages.map(([name, text]) => (
                        <a
                            key={name}
                            href={'#' + name + (name === 'year' && lastYear ? '/' + lastYear : '')}
                            aria-current={page === name ? 'page' : undefined}
                        >
                            {text}
                        </a>
                    ))}
                </nav>
            )}
            {demo && <span className="demo-badge">Demo data</span>}
        </>
    )
    return (
        <div className="dashboard" data-theme={dark ? 'dark' : 'light'}>
            <header>
                <nav className="between wrap" aria-label="Training views">
                    <div className="flex items-center min-w-0">
                        <div className="brand">
                            <svg viewBox="0 0 36 32" width="34" height="32" aria-hidden="true" fill="currentColor">
                                <path d="M12 2h24l-5 8H16l-4 6H3zM6 22h15l4-6h9l-9 14H1z" />
                            </svg>
                            {name}
                        </div>
                        <GroupPicker
                            groups={groups}
                            current={personal ? undefined : group}
                            choose={id => {
                                setGroupId(id)
                                setPersonal(false)
                                if (tab) open(null)
                            }}
                        />
                    </div>
                    <NavMenu
                        items={[
                            {
                                ...{ name: 'Overview', icon: <LayoutDashboard size={18} />, wide: 'none' },
                                open: !personal && !tab && !page,
                                go: () => {
                                    setPersonal(!group)
                                    if (tab || page) open(null)
                                },
                            },
                            { name: 'Schedule', icon: <CalendarDays size={18} aria-hidden="true" />, ...place('schedule') },
                            { name: 'Workouts', icon: <PersonRunning size={18} aria-hidden="true" />, ...place('workouts') },
                            { name: 'Progress', icon: <TrendingUp size={18} aria-hidden="true" />, ...place('progress') },
                            { name: 'Course', icon: <Mountain size={18} aria-hidden="true" />, ...place('course') },
                            {
                                ...{ name: 'Settings', icon: <Gear size={19} aria-hidden="true" />, wide: 'icon', open: !!tab },
                                go: () => open(tab ? null : 'profile'),
                            },
                            {
                                ...{ name: 'My training', icon: <Avatar person={viewer} />, open: personal && !tab && !page },
                                go: () => {
                                    setPersonal(!!tab || !!page || !personal || !group)
                                    if (tab || page) open(null)
                                },
                            },
                        ]}
                    />
                </nav>
            </header>
            {!demo && !tab && <SharingPrompt viewer={viewer.id} choose={id => open('groups', id)} />}
            {tab ? (
                <Settings
                    viewer={viewer}
                    tab={tab}
                    group={openGroup}
                    select={open}
                    close={() => open(null)}
                    unit={unit}
                    saved={setChosen}
                />
            ) : page === 'schedule' ? (
                <main>
                    <Schedule viewer={viewer.id} unit={unit} today={today} demo={demo} goals={data.goals} back={back} />
                </main>
            ) : page === 'lab' ? (
                <main>
                    <TrainingLab viewer={viewer.id} unit={unit} demo={demo} loader={loaders?.lab} back={back} />
                </main>
            ) : page === 'course' ? (
                <main>
                    <Suspense>
                        <Course
                            viewer={viewer.id}
                            group={group?.id}
                            today={today}
                            athletes={trendAthletes}
                            unit={unit}
                            loader={loaders?.progress ?? loadProgress}
                            sample={demo ? (data.goals.find(goal => goal.athleteId === viewer.id) ?? { athleteId: viewer.id }) : undefined}
                            back={back}
                        />
                    </Suspense>
                </main>
            ) : page === 'track' ? (
                <main>
                    <Suspense>
                        <Track
                            key={viewer.id}
                            viewer={viewer.id}
                            group={group?.id}
                            unit={unit}
                            loader={loaders?.progress ?? loadProgress}
                            demo={demo}
                            back={back}
                        />
                    </Suspense>
                </main>
            ) : page === 'workouts' || page === 'year' ? (
                <main>
                    <Suspense>
                        <Pages
                            key={viewer.id}
                            viewer={viewer}
                            unit={unit}
                            theme={dark ? 'dark' : 'light'}
                            demo={demo}
                            today={today}
                            back={back}
                            year={page === 'year' ? year : undefined}
                            group={personal || !group ? undefined : { id: group.id, name: group.name }}
                        />
                    </Suspense>
                </main>
            ) : page === 'progress' ? (
                <main>
                    <Progress
                        viewer={viewer.id}
                        group={group?.id}
                        athletes={trendAthletes}
                        unit={unit}
                        demo={demo}
                        loader={loaders?.progress}
                        labLoader={loaders?.lab}
                        edit={<EditLayout />}
                        back={back}
                    />
                </main>
            ) : (
                <main className="wrap">
                    <div className="overview-title">
                        <h1>{personal || !group ? 'My training' : group.name}</h1>
                        {demo && <span className="demo-badge">Demo data</span>}
                        <span className="date">
                            {formatDay(today, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
                        </span>
                        {athletes.length > 0 && <EditLayout />}
                    </div>
                    <div className="between privacy-link">
                        <small>
                            {viewer.name} · {zoneName()}
                        </small>
                        <button onClick={() => open('groups')}>Sharing settings</button>
                    </div>
                    {!personal && group?.sharing === false && (
                        <p className="profile-prompt">
                            You are not sharing with {group.name}, so its members cannot see your training.{' '}
                            <button onClick={() => open('groups', group.id)}>Share my training</button>
                        </p>
                    )}
                    {!demo && viewer.name === unnamed && (
                        <p className="profile-prompt">
                            Your friends see you as “Athlete”. <button onClick={() => open('profile')}>Set up your profile</button>
                        </p>
                    )}
                    {!demo && <Connections viewer={viewer} unit={unit} first={!data.activities.some(a => a.athleteId === viewer.id)} />}
                    {athletes.length ? (
                        <>
                            <section aria-label="Race and weekly goals" className="races">
                                {weeks.map(row => (
                                    <Race key={row.person.id} row={row} today={today} unit={unit} own={row.person.id === viewer.id} />
                                ))}
                            </section>
                            {!personal && !!group?.quiet && (
                                <p className="subnote quiet-note">
                                    {group.quiet === 1 ? '1 member is' : group.quiet + ' members are'} not sharing with {group.name} yet.
                                    <button className="text-btn" onClick={() => open('groups')}>
                                        See members
                                    </button>
                                </p>
                            )}
                            <Trends series={trends}>
                                <CardGrid
                                    waiting={['today']}
                                    board={overviewBoards[demo ? 'demo' : personal || !group ? 'own' : 'group']}
                                    contents={
                                        {
                                            today: daily,
                                            training: (
                                                <Comparison
                                                    key={scope}
                                                    athletes={charted}
                                                    items={items}
                                                    volume={data.volume}
                                                    today={today}
                                                    unit={unit}
                                                    settings={chart}
                                                    update={setChart}
                                                    note={
                                                        uncharted.length
                                                            ? `Not charted: ${new Intl.ListFormat('en-US').format(
                                                                  uncharted,
                                                              )} ${uncharted.length === 1 ? 'does' : 'do'} not share mileage.`
                                                            : undefined
                                                    }
                                                />
                                            ),
                                            ...(!demo && { goals: <Goals viewer={viewer.id} unit={unit} today={today} /> }),
                                            ...(!demo &&
                                                !personal &&
                                                group && {
                                                    group: (
                                                        <GroupGoals
                                                            key={group.id}
                                                            viewer={viewer.id}
                                                            group={group}
                                                            unit={unit}
                                                            today={today}
                                                        />
                                                    ),
                                                }),
                                            mileage: <TrendCard card="mileage" viewer={viewer} unit={unit} open={() => open('progress')} />,
                                            fitness: <TrendCard card="fitness" viewer={viewer} unit={unit} open={() => open('progress')} />,
                                            activities: (
                                                <Activities
                                                    viewer={viewer.id}
                                                    group={group?.id}
                                                    demo={demo}
                                                    key={'activities-' + scope}
                                                    athletes={logged}
                                                    streamLoader={loaders?.streams}
                                                    similarLoader={loaders?.similar}
                                                    items={items.filter(item => localDay(item) >= shift(today, -27))}
                                                    unit={unit}
                                                />
                                            ),
                                            week: <SummaryTable rows={weeks} today={today} unit={unit} />,
                                        } satisfies Partial<Record<CardId, ReactNode>>
                                    }
                                />
                            </Trends>
                        </>
                    ) : (
                        <div className="empty">No athletes in this view.</div>
                    )}
                </main>
            )}
        </div>
    )
}
