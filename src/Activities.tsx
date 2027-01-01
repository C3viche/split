import { loadSimilar, loadRecording, workout } from './client'
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { CardRoom } from './cardRoom'
import { pixels } from './layout'
import { ChevronRight } from 'lucide-react'
import { SportSchema, type Athlete, type Lap, type NormalizedActivity, type Sport } from './data'
import { averageSecPerKm, coversGround, distance, duration, isRun, localDay, type Unit } from './metrics'
import { Avatar, formatDay, lengthText, Modal, sportInfo, SportLabel } from './ui'
import { paceScale } from './analysis/align'
import { disciplineOf, profiles } from './analysis/sports'
import { kindOf, OwnRaces } from './ownRaces'
import { ClimbFix } from './ClimbFix'
import { climbText } from './climb'
import { RaceMark } from './RaceMark'
import { WorkoutTraces, type Candidate, type SameRouteLoader, type StreamLoader } from './WorkoutDetail'

const pageSize = 10
const sameRouteMost = 12
const sources = {
    garmin: 'Garmin',
    coros: 'COROS',
    apple_health: 'Apple Health',
    gpx_upload: 'GPX upload',
    fit_upload: 'FIT upload',
    mock: 'Sample data',
}

const scaleFor = (sport: Sport, unit: Unit) => paceScale(profiles[disciplineOf[sport]].paceUnit, unit)

const cadenceUnit = (sport: Sport) => (isRun(sport) ? ' spm' : sport === 'cycling' ? ' rpm' : null)

/** Pace or speed, as the sport is usually read. */
function averagePace(item: NormalizedActivity, unit: Unit) {
    const seconds = averageSecPerKm(item)
    const scale = scaleFor(item.sport, unit)
    return seconds == null ? null : scale.format(scale.value(seconds)) + ' ' + scale.suffix
}

function Splits({ laps, sport, unit }: { laps: Lap[]; sport: Sport; unit: Unit }) {
    const showHr = laps.some(lap => lap.avgHr != null)
    const scale = scaleFor(sport, unit)
    return (
        <table className="w-full text-right text-sm tabular-nums">
            <caption className="pb-3 text-left font-semibold">Lap splits</caption>
            <thead className="text-[var(--muted)]">
                <tr>
                    <th className="text-left">Lap</th>
                    <th>Distance</th>
                    <th>Time</th>
                    <th>
                        {scale.name} {scale.suffix}
                    </th>
                    {showHr && <th>Avg HR</th>}
                </tr>
            </thead>
            <tbody>
                {laps.map((lap, index) => (
                    <tr key={index} className="border-b border-[var(--line)]">
                        <td className="py-2 text-left">{index + 1}</td>
                        <td>{unit === 'km' ? lap.distanceM + ' m' : distance(lap.distanceM, unit).toFixed(2) + ' mi'}</td>
                        <td>{duration(lap.durationSec)}</td>
                        <td>{lap.distanceM ? scale.format(scale.value((lap.durationSec * 1000) / lap.distanceM)) : '—'}</td>
                        {showHr && <td>{lap.avgHr ?? '—'}</td>}
                    </tr>
                ))}
            </tbody>
        </table>
    )
}

export function Workout({
    item,
    person,
    unit,
    close,
    others,
    load,
    sameRoute,
    own,
}: {
    item: NormalizedActivity
    person: Athlete
    unit: Unit
    close: () => void
    others?: Candidate[]
    /** Left out, the viewer's own recording is fetched. Null shows no traces. */
    load?: StreamLoader | null
    sameRoute?: SameRouteLoader
    /** Whether it is a stored workout of the viewer's own. Left out for sample data. */
    own?: boolean
}) {
    const ownStreams = useCallback((id: string) => loadRecording(person.id, id), [person.id])
    const races = useContext(OwnRaces),
        kind = kindOf(item, races),
        sport = sportInfo[item.sport][0]
    const day = formatDay(localDay(item), { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
    const time = new Date(Date.parse(item.startTimeUtc) + item.tzOffsetMinutes * 60_000).toISOString().slice(11, 16)
    const fields: [string, ReactNode | null][] = [
        ['Duration', duration(item.durationSec)],
        ['Distance', item.distanceM == null || !coversGround(item) ? null : lengthText(item.distanceM, unit)],
        [`Average ${scaleFor(item.sport, unit).name.toLowerCase()}`, averagePace(item, unit)],
        [
            'Elevation gain',
            item.elevationGainM == null ? null : (
                <>
                    {climbText(item.elevationGainM, unit)}
                    {item.climbAdjusted && <span className="climb-tag">Adjusted</span>}
                    {item.climbFixed && <span className="climb-tag">Corrected by Split</span>}
                </>
            ),
        ],
        ['Elevation loss', item.elevationLossM == null ? null : climbText(item.elevationLossM, unit)],
        ['Average heart rate', item.avgHr == null ? null : item.avgHr + ' bpm'],
        ['Max heart rate', item.maxHr == null ? null : item.maxHr + ' bpm'],
        ['Cadence', item.avgCadence == null || !cadenceUnit(item.sport) ? null : Math.round(item.avgCadence) + cadenceUnit(item.sport)!],
    ]
    return (
        <Modal title={kind} close={close}>
            <div className="my-5 flex items-center gap-3">
                <Avatar person={person} />
                <div>
                    <p className="font-medium">
                        {person.name} · {sources[item.source]}
                    </p>
                    <p className="text-sm text-[var(--muted)]">
                        {kind !== sport && sport + ' · '}
                        {day} · {time} local
                    </p>
                </div>
            </div>
            <dl className="wd-facts border-y border-[var(--line)] py-5">
                {fields.map(
                    ([label, value]) =>
                        value != null && (
                            <div key={label}>
                                <dt className="text-sm text-[var(--muted)]">{label}</dt>
                                <dd className="font-semibold tabular-nums">{value}</dd>
                            </div>
                        ),
                )}
            </dl>
            {own && <ClimbFix key={item.id} viewer={person.id} item={item} unit={unit} />}
            {own && <RaceMark viewer={person.id} item={item} unit={unit} />}
            <WorkoutTraces
                key={item.id}
                item={item}
                person={person}
                unit={unit}
                others={others}
                load={load === undefined ? ownStreams : load}
                sameRoute={sameRoute}
                own={own}
            />
            {item.laps && item.laps.length > 0 && <Splits laps={item.laps} sport={item.sport} unit={unit} />}
        </Modal>
    )
}

/** How many rows fit the height the member gave the card, or undefined when they gave it none. */
function useRowsThatFit(body: RefObject<HTMLTableSectionElement | null>, count: number) {
    const { tall, h } = useContext(CardRoom) ?? {}
    const [rows, setRows] = useState<number>()
    const some = count > 0
    useLayoutEffect(() => {
        const list = body.current,
            section = list?.closest('section'),
            card = section?.closest('.tile')
        if (!list || !section || !card) return
        let row = 0,
            width = 0
        const fit = () => {
            const wanted = (section.closest('.overview')?.clientWidth ?? 0) < 680 ? tall : h
            if (!wanted || !list.rows.length) return setRows(undefined)
            if (section.offsetWidth !== width) [row, width] = [0, section.offsetWidth]
            // The tallest seen so far. With an average, a long name coming into view would send it out again.
            row = Math.max(row, ...[...list.rows].map(row => row.offsetHeight))
            const style = getComputedStyle(card)
            const above = list.closest('table')!.getBoundingClientRect().bottom - section.getBoundingClientRect().top - list.offsetHeight
            const room = pixels(wanted) - above - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) - 2
            // The button below the list needs its place, unless every row fits.
            setRows(room >= count * row ? count : Math.max(2, Math.floor((room - 64) / row)))
        }
        fit()
        const watch = new ResizeObserver(fit)
        watch.observe(section)
        return () => watch.disconnect()
    }, [body, tall, h, some, count])
    return tall || h ? rows : undefined
}

export function Activities({
    viewer,
    athletes,
    items,
    unit,
    group,
    demo,
    streamLoader,
    similarLoader,
}: {
    viewer: string
    group?: string
    demo?: boolean
    /** Where recordings come from instead of the server, such as sample data in demo mode. */
    streamLoader?: StreamLoader
    /** Finds the viewer's other workouts over a workout's route. Sample data passes its own. */
    similarLoader?: (id: string) => Promise<string[]>
    athletes: Athlete[]
    items: NormalizedActivity[]
    unit: Unit
}) {
    const races = useContext(OwnRaces)
    const [athlete, setAthlete] = useState('')
    const [sport, setSport] = useState('')
    const [selectedId, setSelected] = useState<string | null>(null)
    const selected = items.find(item => item.id === selectedId)
    const [detail, setDetail] = useState<NormalizedActivity>()
    useEffect(() => {
        if (!selectedId || demo) return
        let active = true
        workout(viewer, selectedId, group)
            .then(x => {
                if (active) setDetail(x)
            })
            .catch(() => {
                if (active) setSelected(null)
            })
        return () => {
            active = false
        }
    }, [viewer, selectedId, group, demo, items])
    const fetchStreams = useCallback((id: string) => loadRecording(viewer, id, group), [viewer, group])
    // Read when a search finishes, so a dashboard refresh does not start it again.
    const listed = useRef(items)
    useEffect(() => {
        listed.current = items
    }, [items])
    const findSameRoute = useCallback(
        async (id: string) => {
            const ids = await (similarLoader ? similarLoader(id) : loadSimilar(viewer, id))
            // A route repeats over months, so matches older than the list are fetched one by one.
            const found = await Promise.allSettled(
                ids
                    .slice(0, sameRouteMost)
                    .map(async other => listed.current.find(item => item.id === other) ?? (demo ? undefined : workout(viewer, other))),
            )
            return found.flatMap(result => (result.status === 'fulfilled' && result.value ? [result.value] : []))
        },
        [viewer, demo, similarLoader],
    )
    const opener = useRef<HTMLButtonElement>(null)
    const body = useRef<HTMLTableSectionElement>(null)
    const [more, setMore] = useState(0)
    const roster = new Map(athletes.map(person => [person.id, person]))
    // Only what is there to find, and the current choice even when a new range has none of it.
    const sports = SportSchema.options.filter(key => key === sport || items.some(item => item.sport === key))
    const matches = items.filter(item => (!athlete || athlete === item.athleteId) && (!sport || sport === item.sport))

    const limit = (useRowsThatFit(body, matches.length) ?? pageSize) + more

    function filters(nextAthlete: string, nextSport: string) {
        setAthlete(nextAthlete)
        setSport(nextSport)
        setMore(0)
    }

    function showMore() {
        setMore(more + pageSize)
        requestAnimationFrame(() => body.current?.rows[limit]?.querySelector('button')?.focus())
    }

    function close() {
        setDetail(undefined)
        setSelected(null)
        requestAnimationFrame(() => opener.current?.focus({ preventScroll: true }))
    }

    return (
        <section aria-labelledby="activities-title" data-more={more || undefined}>
            <div className="between mb-4 flex-wrap gap-3">
                <div>
                    <h2 id="activities-title">Recent activities</h2>
                    <p className="flex flex-wrap items-center gap-x-4">
                        <small>Last 28 days</small>
                        <a className="card-link" href="#workouts">
                            Search all workouts
                        </a>
                    </p>
                </div>
                <div className="flex w-full gap-2 @[460px]:w-auto">
                    {athletes.length > 1 && (
                        <select
                            aria-label="Filter by athlete"
                            className="min-w-0 flex-1 @[460px]:flex-none"
                            value={athlete}
                            onChange={e => filters(e.target.value, sport)}
                        >
                            <option value="">All athletes</option>
                            {athletes.map(person => (
                                <option key={person.id} value={person.id}>
                                    {person.name}
                                </option>
                            ))}
                        </select>
                    )}
                    <select
                        aria-label="Filter by sport"
                        className="min-w-0 flex-1 @[460px]:flex-none"
                        value={sport}
                        onChange={e => filters(athlete, e.target.value)}
                    >
                        <option value="">All sports</option>
                        {sports.map(key => (
                            <option key={key} value={key}>
                                {sportInfo[key][0]}
                            </option>
                        ))}
                    </select>
                </div>
            </div>
            {matches.length === 0 ? (
                <div className="empty">
                    {athlete || sport ? (
                        <>
                            No activities match your filters.
                            <button className="text-btn" onClick={() => filters('', '')}>
                                Clear filters
                            </button>
                        </>
                    ) : (
                        'No activities in this period.'
                    )}
                </div>
            ) : (
                <table className="block w-full text-left text-sm tabular-nums @[640px]:table">
                    <thead className="hidden text-[var(--muted)] @[640px]:table-header-group">
                        <tr className="[&>th]:pb-2 [&>th]:font-medium">
                            <th>Activity</th>
                            <th>Athlete</th>
                            <th>Date</th>
                            <th className="text-right">Distance</th>
                            <th className="text-right">Duration</th>
                            <th className="text-right">Avg. pace</th>
                            <th aria-label="Open activity" />
                        </tr>
                    </thead>
                    <tbody ref={body} className="block @[640px]:table-row-group">
                        {matches.slice(0, limit).map(item => {
                            const person = roster.get(item.athleteId)!
                            const day = formatDay(localDay(item))
                            return (
                                <tr
                                    key={item.id}
                                    className="relative grid grid-cols-6 items-center gap-y-2 border-t border-[var(--line)] py-3 hover:bg-[var(--soft)] @[640px]:table-row"
                                >
                                    <td className="col-span-3 font-medium @[640px]:py-4">
                                        <button
                                            aria-haspopup="dialog"
                                            aria-label={`${kindOf(item, races)} · ${person.name} · ${day}`}
                                            className="after:absolute after:inset-0"
                                            onClick={event => {
                                                opener.current = event.currentTarget
                                                setSelected(item.id)
                                            }}
                                        >
                                            <SportLabel sport={item.sport} name={kindOf(item, races)} />
                                        </button>
                                        <span className="block pl-[26px] text-[var(--muted)] @[640px]:hidden">{day}</span>
                                    </td>
                                    <td className="col-span-3">
                                        <span className="flex items-center justify-end gap-2 @[640px]:justify-start">
                                            <Avatar person={person} />
                                            {person.name}
                                        </span>
                                    </td>
                                    <td className="hidden text-[var(--muted)] @[640px]:table-cell">{day}</td>
                                    <td className="col-span-2 @[640px]:text-right">
                                        {coversGround(item) ? lengthText(item.distanceM, unit) : '—'}
                                    </td>
                                    <td className="col-span-2 text-center @[640px]:text-right">{duration(item.durationSec)}</td>
                                    <td className="col-span-2 text-right">{averagePace(item, unit) ?? '—'}</td>
                                    <td className="hidden w-9 text-[var(--muted)] @[640px]:table-cell">
                                        <ChevronRight size={16} className="ml-auto" />
                                    </td>
                                </tr>
                            )
                        })}
                    </tbody>
                </table>
            )}
            {matches.length > limit && (
                <div className="mt-4 text-center">
                    <button className="text-btn" onClick={showMore}>
                        Show more activities
                    </button>
                </div>
            )}
            {selected && (
                <Workout
                    item={detail?.id === selected.id ? detail : selected}
                    person={roster.get(selected.athleteId)!}
                    unit={unit}
                    close={close}
                    load={streamLoader ?? (demo ? null : fetchStreams)}
                    sameRoute={selected.athleteId === viewer && (similarLoader || !demo) ? findSameRoute : undefined}
                    own={selected.athleteId === viewer && !demo}
                    others={items.flatMap(item => {
                        const person = roster.get(item.athleteId)
                        return person ? [{ item, person }] : []
                    })}
                />
            )}
        </section>
    )
}
