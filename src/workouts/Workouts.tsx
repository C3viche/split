/** Finds any workout by what it was. The search is a sentence, and the map and the days show what it finds. */
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Globe, Minus, Pause, Plus, RotateCw } from 'lucide-react'
import { Workout } from '../Activities'
import type { Position } from '../analysis/route'
import { disciplineOf } from '../analysis/sports'
import type { Athlete, NormalizedActivity } from '../data'
import type { Unit } from '../metrics'
import { OwnRaces } from '../ownRaces'
import type { Theme } from '../world/paint'
import { axisOf, fullYear, numberOf, yearEnd, yearIn, yearStart } from './days'
import type { Dates } from './DatesWindow'
import { Days, Months, type Span } from './DayStrip'
import { indexOf, isStart, searchOf, startOf, withoutPlace, type At, type Kept } from './kept'
import { unpackLine } from './line'
import type { Route } from './network'
import { FilterWindow, further, type Opens } from './FilterWindow'
import { Picture, type Steering, type View } from './Picture'
import type { WorkoutList, WorkoutRow } from './rows'
import { find, loosen, sorted, withKind, type Filter, type Kind, type Measure, type Order, type Search } from './search'
import { sentence } from './sentence'
import { demoSource, serverSource, type Source } from './source'
import { useKept, useList, useMedia, useRoom, useRoutes, useSimilar, useStretches } from './useLog'
import { countText, loose, orders, spokenSums, sums, withoutText } from './words'
import { Waiting } from './Waiting'
import { WorkoutItems } from './WorkoutList'
import './workouts.css'

const pageSize = 40
const pickOf = (id: string) => `[data-pick="${CSS.escape(id)}"]`
/** Towns this near are on the same map. */
const sameMapM = 60_000
const metersBetween = (a: Position, b: Position) =>
    111_320 * Math.hypot(a.lat - b.lat, (((a.lng - b.lng + 540) % 360) - 180) * Math.cos((a.lat * Math.PI) / 180))
const sameRouteMost = 12

/** Says what was found, a moment after the last change, and not at every step of a handle. */
function Spoken({ text }: { text: string }) {
    const [said, setSaid] = useState('')
    useEffect(() => {
        const timer = window.setTimeout(() => setSaid(text), 700)
        return () => window.clearTimeout(timer)
    }, [text])
    return (
        <p role="status" className="sr-only">
            {said}
        </p>
    )
}

export function Workouts({
    viewer,
    unit,
    theme,
    demo = false,
    today,
    back,
}: {
    viewer: Athlete
    unit: Unit
    theme: Theme
    demo?: boolean
    today: string
    back: ReactNode
}) {
    const source = useMemo(() => (demo ? demoSource(today) : serverSource(viewer.id)), [demo, today, viewer.id])
    const { list, failed, retry } = useList(source)
    return (
        <Log
            list={list}
            failed={failed}
            retry={retry}
            source={source}
            viewer={viewer}
            unit={unit}
            theme={theme}
            demo={demo}
            day={today}
            back={back}
        />
    )
}

const noRows: WorkoutRow[] = []

/** The page once its log is known, or while it is not. */
export function Log({
    list,
    failed,
    retry,
    source,
    viewer,
    unit,
    theme,
    demo,
    day,
    back,
}: {
    list?: WorkoutList
    failed: boolean
    retry: () => void
    source: Source
    viewer: Athlete
    unit: Unit
    theme: Theme
    demo: boolean
    /** Stands in for today until the log is here. */
    day: string
    back: ReactNode
}) {
    const narrow = useMedia('(max-width: 760px)')
    const { words, dock, room } = useRoom(narrow)
    const page = useRef<HTMLDivElement>(null),
        steering = useRef<Steering>(null)
    const own = useContext(OwnRaces)
    const races = useMemo(() => new Map(own.flatMap(({ activity, event }) => (activity ? [[activity, event] as const] : []))), [own])

    const [changed, keep] = useKept(viewer.id)
    const [picked, setPicked] = useState<string | null>(null)
    const [opened, setOpened] = useState<{ what: Opens; anchor: HTMLElement }>()
    const [most, setMost] = useState(pageSize)
    const [listed, setListed] = useState(false)
    const [view, setView] = useState<View>({ open: false, turning: false })
    const [ground, setGround] = useState(true)
    /** Counts up whenever the map is sent somewhere, also to where it already is. `route` is what it goes there for. */
    const [trip, setTrip] = useState<{ count: number; route: string | null }>({ count: 0, route: null })

    const rows = list?.rows ?? noRows,
        places = useMemo(() => list?.places ?? [], [list]),
        today = list?.today ?? day
    const start = useMemo(() => startOf({ rows, today }, unit), [rows, today, unit])
    const kept = changed ?? start
    const search = useMemo(() => searchOf(kept, places, unit), [kept, places, unit])
    const { found, without } = useMemo(() => find(rows, search, unit), [rows, search, unit])
    const inOrder = useMemo(() => sorted(found, kept.order), [found, kept.order])
    const axis = useMemo(() => axisOf(search, kept.whole, rows, today), [search, kept.whole, rows, today])
    const years = useMemo(() => {
        const inDates = rows.filter(row => row.route && (!search.from || row.day >= search.from) && (!search.to || row.day <= search.to))
        return [...new Set(inDates.map(row => yearIn(row.day)))]
    }, [rows, search.from, search.to])
    const routes = useRoutes(source, list, years)
    const { lineOf } = routes
    const row = picked === null ? undefined : found.find(({ id }) => id === picked)
    const similar = useSimilar(source, row?.route ? row.id : null)
    const others = useMemo(() => {
        const known = new Set(rows.map(({ id }) => id))
        return (similar ?? []).filter(id => known.has(id) && id !== picked)
    }, [similar, rows, picked])

    // ---- Changing what is searched for
    function change(next: Partial<Kept['search']>, more: Partial<Omit<Kept, 'search'>> = {}) {
        // In the unit that is read now, so that a handle moves by round steps.
        keep({ ...kept, unit, ...more, search: { ...withoutPlace(search), ...next } })
        setMost(pageSize)
        setPicked(null)
    }
    /** For a button that is gone once it was pressed. */
    const focusOn = (...selectors: string[]) =>
        requestAnimationFrame(() => {
            const found = selectors.map(selector => page.current?.querySelector<HTMLElement>(selector)).find(Boolean)
            found?.focus({ preventScroll: true })
        })
    const travel = (route: string | null) => setTrip({ count: trip.count + 1, route })
    function look(at: At | null) {
        setPicked(null)
        travel(null)
        keep({ ...kept, at })
    }
    function choosePlace(place: Kept['place']) {
        const at = place === 'none' ? kept.at : place
        if (place !== 'none') travel(null)
        change({ ids: null }, { place, at })
    }
    const choose = {
        kind: (kind: Kind) => change(withoutPlace(withKind(search, kind))),
        range: (measure: Measure, range: Search['ranges'][Measure] | null) =>
            change({ ranges: { ...search.ranges, [measure]: range ?? undefined } }),
        dates: (dates: Dates, whole = kept.whole) => change(dates, { whole }),
        place: choosePlace,
        anyRoute: () => change({ ids: null }),
        order: (order: Order) => {
            keep({ ...kept, order })
            setMost(pageSize)
        },
    }
    function drop(filter: Filter) {
        if (filter === 'kind') choose.kind('all')
        else if (filter === 'place') choosePlace(null)
        else if (filter === 'dates') choose.dates({ from: null, to: null }, true)
        else if (filter === 'ids') choose.anyRoute()
        else choose.range(filter, null)
        focusOn(`[data-opens=${filter}]`, '[data-opens=more]')
    }
    function startOver() {
        travel(null)
        change(start.search, { place: null, whole: false, at: null })
        focusOn('[data-opens=more]')
    }
    const pick = useCallback(
        (id: string, scroll = false) => {
            const next = id === picked ? undefined : found.find(row => row.id === id)
            setPicked(next?.id ?? null)
            if (!next) return
            const index = inOrder.indexOf(next)
            if (index >= most) setMost(index + 10)
            const place = next.place === undefined ? undefined : places[next.place],
                line = lineOf(id),
                first = line === undefined ? undefined : unpackLine(line)[0]?.[0]
            const at = place ?? (first && { name: '', ...first })
            if (next.route && at) {
                setTrip(({ count }) => ({ count: count + 1, route: id }))
                keep({ ...kept, at })
            }
            if (scroll) requestAnimationFrame(() => page.current?.querySelector(pickOf(id))?.scrollIntoView({ block: 'nearest' }))
        },
        [picked, found, inOrder, most, places, lineOf, kept, keep],
    )

    // ---- Windows
    function shut(back: boolean) {
        const was = opened
        setOpened(undefined)
        if (!was || !back) return
        // A filter that was just added has a word of its own by now, and one that was given up has none any more.
        focusOn(`[data-opens=${was.what}]`, '[data-opens=more]')
    }
    const opener = (what: Opens) => ({
        'data-opens': what,
        'aria-haspopup': 'dialog' as const,
        'aria-expanded': opened?.what === what,
        onClick: ({ currentTarget: anchor }: { currentTarget: HTMLElement }) =>
            opened?.what === what ? shut(true) : setOpened({ what, anchor }),
    })
    // Escape gives the picked workout back, unless something that lies over the page takes it.
    useEffect(() => {
        if (picked === null) return
        const key = (event: KeyboardEvent) => {
            if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open], .wk-pop')) setPicked(null)
        }
        document.addEventListener('keydown', key)
        return () => document.removeEventListener('keydown', key)
    }, [picked])

    // ---- The picture
    const towns = useMemo(() => {
        const counts = new Map<number, number>()
        for (const { place } of found) if (place !== undefined) counts.set(place, (counts.get(place) ?? 0) + 1)
        return [...counts].sort(([, a], [, b]) => b - a).map(([index, count]) => ({ index, count, ...places[index]! }))
    }, [found, places])
    const at = kept.at
    const near = useMemo<Route[]>(() => {
        if (!at) return []
        const here = new Set(places.flatMap((place, i) => (metersBetween(place, at) < sameMapM ? [i] : [])))
        return found.flatMap(({ id, sport, route, place }) => {
            // One without a town yet may be here. The map leaves out what is far away.
            const line = route && (place === undefined || here.has(place)) ? lineOf(id) : undefined
            return line ? [{ id, discipline: disciplineOf[sport], line }] : []
        })
    }, [found, at, places, lineOf])
    const stretches = useStretches(near)
    const pickedLine = row && lineOf(row.id)
    const pickedRoute = useMemo(() => (pickedLine ? unpackLine(pickedLine) : null), [pickedLine])
    const aimed = trip.route === null ? near.length > 0 : lineOf(trip.route) !== undefined
    function fit(): Position[] {
        const line = trip.route === null ? undefined : lineOf(trip.route)
        if (line) return unpackLine(line).flat()
        // Runs say more about a town than one long ride out of it.
        const runs = near.filter(route => route.discipline === 'run'),
            shown = runs.length ? runs : near,
            every = Math.max(1, Math.floor(shown.length / 60))
        return shown
            .filter((_, i) => i % every === 0)
            .flatMap(route => {
                const points = unpackLine(route.line).flat(),
                    step = Math.max(1, Math.floor(points.length / 24))
                return points.filter((_, i) => i % step === 0)
            })
    }
    /** The names over the picture go away with the globe, so the focus moves on to the button that stands for the place. */
    function arrive(index: number) {
        const town = towns[index]
        if (!town) return
        look({ name: town.name, lat: town.lat, lng: town.lng })
        requestAnimationFrame(() => {
            const buttons = page.current?.querySelectorAll<HTMLElement>('.wk-places [aria-pressed=true], .wk-globe') ?? []
            ;[...buttons].find(button => button.offsetParent)?.focus({ preventScroll: true })
        })
    }
    const isHere = (town: At) => at?.name === town.name && metersBetween(town, at) < 5000
    const few = towns.slice(0, 4)
    // The town that is open keeps its button, also when nothing there fits.
    if (at?.name && !few.some(isHere)) {
        const index = indexOf(at, places)
        few.splice(few.length > 3 ? 3 : few.length, 1, { count: 0, index: index ?? -1, ...at })
    }

    // ---- Opening a workout
    const [workout, setWorkout] = useState<{ id: string; item?: NormalizedActivity; failed?: boolean }>()
    const asked = useRef<string>(undefined)
    async function open(id: string) {
        asked.current = id
        setWorkout({ id })
        const item = await source.workout(id).catch(() => undefined)
        // Another may have been asked for since.
        if (asked.current === id) setWorkout(item ? { id, item } : { id, failed: true })
    }
    function close() {
        const id = asked.current
        asked.current = undefined
        setWorkout(undefined)
        if (id) focusOn('.wk-do [data-open]', pickOf(id))
    }
    const sameRoute = useCallback(
        async (id: string) => {
            const ids = await source.similar(id)
            const items = await Promise.allSettled(ids.slice(0, sameRouteMost).map(source.workout))
            return items.flatMap(item => (item.status === 'fulfilled' ? [item.value] : []))
        },
        [source],
    )

    // ---- What is written
    const { length, hours } = sums(found, unit),
        [count, noun] = countText(found.length, search.kind),
        leftOut = withoutText(without),
        withoutRoute = found.filter(row => !row.route).length,
        // Dates that are not simply a year stand out on the strip, with a handle at each end.
        chosen: Span | null =
            search.from && search.to && (fullYear(search) === null || kept.whole) ? { from: search.from, to: search.to } : null
    const pickSpan = ({ from, to }: Span) => choose.dates({ from, to })
    /** Back to all the days that the strip shows. */
    const allShown = () => choose.dates(kept.whole ? { from: null, to: null } : { from: axis.from, to: axis.to })
    function pressBar({ from, to }: Span) {
        const wide = numberOf(to) - numberOf(from) ? 0 : 2,
            middle = numberOf(from)
        // A thin bar is easily missed by a day or two.
        const hit = inOrder
            .filter(({ day }) => numberOf(day) >= middle - wide && numberOf(day) <= numberOf(to) + wide)
            .sort((a, b) => Math.abs(numberOf(a.day) - middle) - Math.abs(numberOf(b.day) - middle))[0]
        if (hit && hit.id !== picked) pick(hit.id, true)
        else if (!hit && chosen) allShown()
    }

    const actions = row && (
        <p className="wk-do">
            <button
                type="button"
                data-open=""
                disabled={workout?.id === row.id && !workout.item && !workout.failed}
                onClick={() => void open(row.id)}
            >
                {workout?.id === row.id && !workout.item && !workout.failed ? 'Opening…' : 'Open workout'}
            </button>
            {others.length > 0 && search.ids === null && (
                <button
                    type="button"
                    onClick={() => {
                        const discipline = disciplineOf[row.sport]
                        change(
                            {
                                kind: discipline === 'other' ? 'all' : discipline,
                                ranges: {},
                                from: null,
                                to: null,
                                ids: [row.id, ...others],
                            },
                            { place: null, whole: true },
                        )
                        setPicked(row.id)
                        focusOn(pickOf(row.id))
                    }}
                >
                    {others.length} more on this route
                </button>
            )}
            {workout?.id === row.id && workout.failed && <span role="alert">The workout did not open. Try again.</span>}
        </p>
    )
    const loosest = list && !found.length && rows.length ? loosen(rows, search, unit) : null
    const items = (rows: WorkoutRow[]) => (
        <WorkoutItems
            rows={rows}
            unit={unit}
            places={places}
            withYear={yearIn(axis.from) !== yearIn(axis.to)}
            picked={picked}
            races={races}
            lineOf={lineOf}
            pick={pick}
            actions={actions}
        />
    )
    const ready = !!list && rows.length > 0,
        phoneList = narrow && listed && ready

    return (
        <div ref={page} className="workouts" data-listed={phoneList || undefined}>
            <Picture
                label="Map of the workouts"
                theme={theme}
                steering={steering}
                goal={at && { at, trip: `${trip.count} ${Number(aimed)}` }}
                fit={fit}
                spots={towns}
                stretches={stretches}
                picked={pickedRoute}
                room={room}
                onSpot={arrive}
                onView={setView}
                onGround={setGround}
            />
            {ready && (
                <div className="wk-places" role="group" aria-label="Where to look">
                    <button type="button" aria-pressed={!at} onClick={() => look(null)}>
                        World
                    </button>
                    {few.map(town => (
                        <button
                            key={`${town.name} ${town.lat} ${town.lng}`}
                            type="button"
                            aria-pressed={isHere(town)}
                            onClick={() => look({ name: town.name, lat: town.lat, lng: town.lng })}
                        >
                            {town.name}
                        </button>
                    ))}
                </div>
            )}
            <div className="wk-dock" ref={dock}>
                <div className="wk-row">
                    <Days
                        off={!ready}
                        rows={rows}
                        found={found}
                        axis={axis}
                        today={today}
                        unit={unit}
                        picked={picked}
                        chosen={chosen}
                        choose={pickSpan}
                        press={pressBar}
                    />
                    <div className="wk-end">
                        <button
                            type="button"
                            className="wk-globe"
                            data-open={view.open || undefined}
                            aria-label={view.open ? 'Back to the world' : view.turning ? 'Stop turning' : 'Turn the globe'}
                            onClick={() => (view.open ? look(null) : steering.current?.turn(!view.turning))}
                        >
                            {view.open ? (
                                <Globe aria-hidden="true" />
                            ) : view.turning ? (
                                <Pause aria-hidden="true" />
                            ) : (
                                <RotateCw aria-hidden="true" />
                            )}
                        </button>
                        <button type="button" aria-label="Zoom out" onClick={() => steering.current?.zoom(-1)}>
                            <Minus aria-hidden="true" />
                        </button>
                        <button type="button" aria-label="Zoom in" onClick={() => steering.current?.zoom(1)}>
                            <Plus aria-hidden="true" />
                        </button>
                    </div>
                </div>
                <Months
                    off={!ready}
                    axis={axis}
                    found={found}
                    chosen={chosen}
                    choose={({ from, to, year }, again) =>
                        again
                            ? allShown()
                            : year
                              ? choose.dates({ from: yearStart(year), to: yearEnd(year) }, false)
                              : choose.dates({ from, to })
                    }
                />
                <div className="wk-foot">
                    <p>
                        {at && !ground
                            ? 'No street map for this place. Routes are drawn on plain ground.'
                            : ready &&
                              `Drag across the days to pick dates.${
                                  withoutRoute && !at
                                      ? ` ${withoutRoute.toLocaleString('en-US')} had no route and ${withoutRoute === 1 ? 'is' : 'are'} not on the map.`
                                      : ''
                              }`}
                    </p>
                    <p>
                        Map © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, heights from Terrain Tiles.
                    </p>
                </div>
            </div>
            <div className="wk-words" ref={words}>
                <div className="wk-back">{back}</div>
                {ready ? (
                    <>
                        <h1 className="wk-say">
                            <span className="sr-only">Search: </span>
                            {sentence(search, places, unit, today).map((part, i, all) => {
                                if (!part.opens) {
                                    // A comma is written with the word before it, so that no line begins with one.
                                    const text = i && part.text.startsWith(',') ? part.text.slice(1) : part.text
                                    return <span key={'words' + i}>{text}</span>
                                }
                                return (
                                    <span key={part.opens} className="wk-word">
                                        <button type="button" data-set={part.set || undefined} {...opener(part.opens)}>
                                            {part.text}
                                        </button>
                                        {all[i + 1]?.text.startsWith(',') && ','}
                                    </span>
                                )
                            })}
                        </h1>
                        <p className="wk-more">
                            {further.some(measure => !search.ranges[measure]) && (
                                <button type="button" {...opener('more')}>
                                    Add a filter
                                </button>
                            )}
                            {!isStart(kept, start) && (
                                <button type="button" onClick={startOver}>
                                    Start over
                                </button>
                            )}
                        </p>
                        <div className="wk-sum">
                            <span>
                                <b>{count}</b> {noun}
                            </span>
                            {length && <span>{length}</span>}
                            {found.length > 0 && <span>{hours}</span>}
                            {(!narrow || listed) && (
                                <button type="button" className="wk-sort" {...opener('order')}>
                                    <span className="sr-only">Sort: </span>
                                    {orders.find(([order]) => order === kept.order)![1]}
                                </button>
                            )}
                            <button type="button" className="wk-switch" onClick={() => setListed(!listed)}>
                                {listed ? 'Show map' : 'See list'}
                            </button>
                        </div>
                        <Spoken text={spokenSums(found, search.kind, unit)} />
                        {(leftOut || list.waiting > 0 || routes.failed) && (
                            <div className="wk-notes">
                                {leftOut && <p>{leftOut}</p>}
                                {list.waiting > 0 && <p>Adding routes: {list.waiting.toLocaleString('en-US')} to go</p>}
                                {routes.failed && (
                                    <p>
                                        Some routes did not load.{' '}
                                        <button type="button" onClick={routes.retry}>
                                            Try again
                                        </button>
                                    </p>
                                )}
                            </div>
                        )}
                        <div className="wk-list">
                            {found.length ? (
                                narrow && !listed ? (
                                    row && items([row])
                                ) : (
                                    <>
                                        {items(inOrder.slice(0, most))}
                                        {inOrder.length > most && (
                                            <p className="wk-do">
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setMost(most + pageSize)
                                                        focusOn(pickOf(inOrder[most]!.id))
                                                    }}
                                                >
                                                    Show more, {(inOrder.length - most).toLocaleString('en-US')} left
                                                </button>
                                            </p>
                                        )}
                                    </>
                                )
                            ) : (
                                <div className="wk-none">
                                    <p>
                                        {loosest
                                            ? 'Nothing matches all of this. It would with:'
                                            : 'Nothing matches this, and no single change would help.'}
                                    </p>
                                    {loosest ? (
                                        <button type="button" onClick={() => drop(loosest.drop)}>
                                            {loose[loosest.drop]}, {loosest.count.toLocaleString('en-US')} found
                                        </button>
                                    ) : (
                                        <button type="button" onClick={startOver}>
                                            Start over
                                        </button>
                                    )}
                                </div>
                            )}
                        </div>
                    </>
                ) : (
                    <Waiting failed={failed} empty={!!list} retry={retry} />
                )}
            </div>
            {opened && ready && (
                <FilterWindow
                    key={opened.what}
                    {...opened}
                    {...{ rows, search, places, unit, today }}
                    routes={found.length}
                    order={kept.order}
                    choose={choose}
                    close={shut}
                    next={what => setOpened({ what, anchor: opened.anchor })}
                />
            )}
            {workout?.item && (
                <Workout
                    item={workout.item}
                    person={viewer}
                    unit={unit}
                    close={close}
                    load={source.streams}
                    sameRoute={sameRoute}
                    own={!demo}
                />
            )}
        </div>
    )
}
