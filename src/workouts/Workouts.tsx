/** Finds any workout by what it was. The search is a sentence, and the map and the days show what it finds. */
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { looksTooHigh } from '../climb'
import { distance } from '../metrics'
import { OwnRaces } from '../ownRaces'
import { axisOf, fullYear, nearestTo, yearEnd, yearIn, yearStart } from './days'
import type { Dates } from './DatesWindow'
import { Days, Months, type Span } from './DayStrip'
import { FilterWindow, further, type Opens } from './FilterWindow'
import { focusOn, pickOf } from './focus'
import { checkSearch, indexOf, isStart, joinPlaces, routeSearch, searchOf, startOf, withoutPlace, type At, type Kept } from './kept'
import { Notes } from './Notes'
import { PeopleRow, SharingWindow, type Shown } from './People'
import { stretchesOfHeat } from './heatPaths'
import { OpenedWorkout, useOpened, WorkoutActions } from './Opened'
import type { Steering } from './Picture'
import type { WorkoutRow } from './rows'
import { find, loosen, sorted, withKind, type Filter, type Kind, type Measure, type Order, type Search } from './search'
import { sentence } from './sentence'
import type { LogProps } from './source'
import { Spoken } from './Spoken'
import { offMap, Stage } from './Stage'
import { useEscape, useKept, useMedia, useOthers, useRoutes } from './useLog'
import { useFriends } from './useFriends'
import { rowsAround, useMap, whereOf, type Company } from './useMap'
import { countText, loose, orders, spokenSums, sums, withoutText } from './words'
import { Waiting } from './Waiting'
import { WorkoutItems, type By } from './WorkoutList'

/** Pills and sentences use the first name, as the rest of Split does. */
const firstName = (name: string) => name.split(' ')[0] ?? name
const pageSize = 40
const noRows: WorkoutRow[] = []

/** The page once its log is known, or while it is not. */
export function Log({ list, failed, retry, source, viewer, unit, theme, demo, day, back, group }: LogProps) {
    const narrow = useMedia('(max-width: 760px)')
    const page = useRef<HTMLDivElement>(null),
        steering = useRef<Steering>(null)
    const own = useContext(OwnRaces)
    const races = useMemo(() => new Map(own.flatMap(({ activity, event }) => (activity ? [[activity, event] as const] : []))), [own])

    const [changed, keep] = useKept(viewer.id)
    const [picked, setPicked] = useState<string | null>(null)
    const [opened, setOpened] = useState<{ what: Opens; anchor: HTMLElement }>()
    const [most, setMost] = useState(pageSize)
    const [listed, setListed] = useState(false)
    const [sharing, setSharing] = useState<HTMLElement>()

    const ownRows = list?.rows ?? noRows,
        ownPlaces = useMemo(() => list?.places ?? [], [list]),
        today = list?.today ?? day
    const start = useMemo(() => startOf({ rows: ownRows, today }, unit), [ownRows, today, unit])
    const kept = changed ?? start

    // ---- The other people on the map. They are asked for once the viewer's own map is there.
    const friends = useFriends(source.friends, group?.id, !!list && ownRows.length > 0)
    const [off, setOff] = useState<ReadonlySet<string>>(new Set())
    const [onlyShared, setOnlyShared] = useState(false)
    const others = useMemo(() => friends.people.filter(person => friends.layers.get(person.id)?.state !== 'gone'), [friends])
    const isOn = (id: string) => !off.has(id)
    const everyone = useMemo(() => [viewer.id, ...others.map(person => person.id)], [viewer.id, others])
    function toggle(id: string) {
        const next = new Set(off)
        if (next.has(id)) next.delete(id)
        // Somebody is always on the map.
        else if (everyone.some(other => other !== id && !off.has(other))) next.add(id)
        else return
        setOff(next)
        setPicked(null)
        setMost(pageSize)
    }
    const peers = useMemo(() => {
        const rows: WorkoutRow[] = []
        let places = ownPlaces
        for (const person of others) {
            const layer = friends.layers.get(person.id)
            if (off.has(person.id) || person.maps !== 'routes' || layer?.state !== 'ready' || !('list' in layer)) continue
            // A town that two of them were in is one town, with one button and one filter.
            const joined = joinPlaces(places, layer.list.places)
            places = joined.places
            for (const row of layer.list.rows)
                rows.push({ ...row, who: person.id, ...(row.place !== undefined && { place: joined.index[row.place] }) })
        }
        return { rows, places }
    }, [others, friends.layers, off, ownPlaces])
    const meOn = isOn(viewer.id)
    const rows = useMemo(() => (meOn ? [...ownRows, ...peers.rows] : peers.rows), [meOn, ownRows, peers.rows])
    const { places } = peers
    /** Whether single workouts are listed, which they are not when only heatmaps are on. */
    const listing = meOn || peers.rows.length > 0 || !others.some(person => isOn(person.id) && person.maps === 'heat')
    const search = useMemo(() => searchOf(kept, places, unit), [kept, places, unit])
    const axis = useMemo(() => axisOf(search, kept.whole, rows, today), [search, kept.whole, rows, today])
    const yearsOf = useCallback(
        (who?: string) => {
            const inDates = rows.filter(
                row => row.who === who && row.route && (!search.from || row.day >= search.from) && (!search.to || row.day <= search.to),
            )
            return [...new Set(inDates.map(row => yearIn(row.day)))]
        },
        [rows, search.from, search.to],
    )
    const years = useMemo(() => (meOn ? yearsOf() : []), [meOn, yearsOf])
    const routes = useRoutes(source, list, years)
    const { want } = friends
    const peerYears = others.map(person => yearsOf(person.id).join(' ')).join('|')
    useEffect(() => {
        others.forEach((person, i) => {
            const wanted = peerYears.split('|')[i]
            if (wanted) want(person.id, wanted.split(' ').map(Number))
        })
    }, [others, peerYears, want])
    const lineOf = useCallback((id: string) => routes.lineOf(id) ?? friends.lineOf(id), [routes, friends])
    // A place that was chosen on the map keeps the list to what is on the map there. The map itself goes on showing everywhere.
    const around = kept.around && kept.place === null && !search.ids ? kept.at : null
    const nearby = useMemo(() => (around ? rowsAround(rows, around, places, lineOf) : rows), [rows, around, places, lineOf])
    const everywhere = useMemo(() => find(rows, search, unit).found, [rows, search, unit])
    const { found, without } = useMemo(() => find(nearby, search, unit), [nearby, search, unit])
    const inOrder = useMemo(() => sorted(found, kept.order), [found, kept.order])
    const row = picked === null ? undefined : found.find(({ id }) => id === picked)
    // The routes over the same one are the viewer's own, so another's workout has none.
    const same = useOthers(source, row?.who ? undefined : row, rows)
    const slots = useMemo(
        () => new Map([[viewer.id, friends.mine % 6], ...others.map(person => [person.id, person.colorIndex % 6] as const)]),
        [viewer.id, friends.mine, others],
    )
    const shown = useMemo(() => everyone.filter(id => !off.has(id)).sort(), [everyone, off])
    const company = useMemo<Company | undefined>(() => {
        // Alone, the viewer's own paths keep the colors of their sport. Anyone else has the color of their name, alone or not.
        if (!shown.length || (shown.length === 1 && shown[0] === viewer.id)) return undefined
        const heat = new Map(
            others.flatMap(person => {
                const layer = friends.layers.get(person.id)
                return !shown.includes(person.id) || person.maps !== 'heat' || layer?.state !== 'ready' || !('heat' in layer)
                    ? []
                    : [[person.id, stretchesOfHeat(layer.heat, slots.get(person.id) ?? 0)] as const]
            }),
        )
        const names = new Map(others.map(person => [person.id, firstName(person.name)]))
        return { lanes: shown, viewer: viewer.id, colors: slots, heat, names, onlyShared }
    }, [shown, others, friends.layers, slots, onlyShared, viewer.id])
    const map = useMap({ found: everywhere, places, at: kept.at, picked: row?.id ?? null, lineOf, company }),
        { travel } = map

    // ---- Changing what is searched for
    function change(next: Partial<Kept['search']>, more: Partial<Omit<Kept, 'search'>> = {}) {
        // In the unit that is read now, so that a handle moves by round steps.
        keep({ ...kept, unit, ...more, search: { ...withoutPlace(search), ...next } })
        setMost(pageSize)
        setPicked(null)
    }
    function look(at: At | null) {
        setPicked(null)
        travel(null)
        keep({ ...kept, at, around: at ? true : undefined })
        setMost(pageSize)
    }
    function choosePlace(place: Kept['place']) {
        const at = place === 'none' ? kept.at : place
        if (place !== 'none') travel(null)
        change({ ids: null }, { place, at, around: undefined })
    }
    const choose = {
        kind: (kind: Kind) => change(withoutPlace(withKind(search, kind))),
        range: (measure: Measure, range: Search['ranges'][Measure] | null) =>
            change({ ranges: { ...search.ranges, [measure]: range ?? undefined } }),
        dates: (dates: Dates, whole = kept.whole) => change(dates, { whole }),
        place: choosePlace,
        anyRoute: () => change({ ids: null }),
        anyClimb: () => change({ check: undefined }),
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
        else if (filter === 'check') choose.anyClimb()
        else choose.range(filter, null)
        focusOn(page, `[data-opens=${filter}]`, '[data-opens=more]')
    }
    function startOver() {
        travel(null)
        change(start.search, { place: null, whole: false, at: null, around: undefined })
        focusOn(page, '[data-opens=more]')
    }
    const pick = useCallback(
        (id: string, scroll = false) => {
            const next = id === picked ? undefined : found.find(row => row.id === id)
            setPicked(next?.id ?? null)
            if (!next) return
            const index = inOrder.indexOf(next)
            if (index >= most) setMost(index + 10)
            const at = whereOf(next, places, lineOf)
            if (at) {
                travel(id)
                // Around a place the list stays as it is, also when the workout was in the next town.
                if (!around) keep({ ...kept, at })
            }
            if (scroll) requestAnimationFrame(() => page.current?.querySelector(pickOf(id))?.scrollIntoView({ block: 'nearest' }))
        },
        [picked, found, inOrder, most, places, lineOf, travel, around, kept, keep],
    )

    /** Shows a route on the map while the pointer is on its workout. */
    const point = (id: string | null) => steering.current?.point(id === null ? undefined : lineOf(id))

    // ---- Windows
    function shut(back: boolean) {
        const was = opened
        setOpened(undefined)
        if (!was || !back) return
        // A filter that was just added has a word of its own by now, and one that was given up has none any more.
        focusOn(page, `[data-opens=${was.what}]`, '[data-opens=more]')
    }
    const opener = (what: Opens) => ({
        'data-opens': what,
        'aria-haspopup': 'dialog' as const,
        'aria-expanded': opened?.what === what,
        onClick: ({ currentTarget: anchor }: { currentTarget: HTMLElement }) =>
            opened?.what === what ? shut(true) : setOpened({ what, anchor }),
    })
    useEscape(picked !== null, () => setPicked(null))

    const workout = useOpened(source, id => focusOn(page, '.wk-do [data-open]', pickOf(id)))

    // ---- What is written
    const { length, hours } = sums(found, unit),
        [count, noun] = countText(found.length, search.kind),
        leftOut = withoutText(without),
        // Dates that are not simply a year stand out on the strip, with a handle at each end.
        chosen: Span | null =
            search.from && search.to && (fullYear(search) === null || kept.whole) ? { from: search.from, to: search.to } : null
    const pickSpan = ({ from, to }: Span) => choose.dates({ from, to })
    /** Back to all the days that the strip shows. */
    const allShown = () => choose.dates(kept.whole ? { from: null, to: null } : { from: axis.from, to: axis.to })
    function pressBar({ from, to }: Span) {
        const hit = nearestTo(inOrder, { from, to })
        if (hit && hit.id !== picked) pick(hit.id, true)
        else if (!hit && chosen) allShown()
    }

    const actions = row && (
        <WorkoutActions
            id={row.id}
            opened={workout}
            others={search.ids === null ? same.length : 0}
            follow={() => {
                keep(routeSearch(kept, row, same))
                setMost(pageSize)
                focusOn(page, pickOf(row.id))
            }}
        />
    )
    // Only the viewer's own runs are listed here, and only where the climb can be fixed.
    const wrong = useMemo(() => (demo ? 0 : ownRows.filter(looksTooHigh).length), [demo, ownRows])
    // Around a place, another change of the search comes first, then looking everywhere.
    const loosest =
        !list || found.length || !rows.length
            ? null
            : ((around && loosen(nearby, search, unit)) ??
              (around && everywhere.length ? { drop: 'place' as const, count: everywhere.length } : loosen(rows, search, unit)))
    const ready = !!list && ownRows.length > 0,
        phoneList = narrow && listed && ready

    // ---- Words about the other people
    const names = new Intl.ListFormat('en-US')
    const shownOthers = others.filter(person => isOn(person.id))
    const heatOnly = shownOthers.filter(person => person.maps === 'heat').map(person => firstName(person.name))
    const shownNow: Shown[] = [
        { id: viewer.id, name: 'Me', color: friends.mine, on: meOn, maps: 'own', layer: 'ready' },
        ...others.map(person => {
            const state = friends.layers.get(person.id)?.state
            return {
                id: person.id,
                name: firstName(person.name),
                color: person.colorIndex,
                on: isOn(person.id),
                maps: person.maps,
                layer: state === 'failed' ? 'failed' : state === 'ready' ? 'ready' : 'loading',
            } satisfies Shown
        }),
    ]
    const common = company && kept.at ? map.commonM : 0
    const speech =
        group && others.length
            ? `Showing ${names.format(shownNow.filter(person => person.on).map(person => person.name))}. ` +
              (heatOnly.length
                  ? `${names.format(heatOnly)} ${heatOnly.length > 1 ? 'share' : 'shares'} only a heatmap of the last 12 months. `
                  : '') +
              (company && kept.at
                  ? common > 300
                      ? `${distance(common, unit).toFixed(1)} ${unit === 'mi' ? 'miles' : 'kilometers'} of streets in common.`
                      : 'No streets in common here.'
                  : '')
            : ''
    const nobody = group && friends.status === 'ready' && !others.length
    const peopleRow = group && ready && (
        <div className="wk-people">
            <Spoken text={speech} />
            <PeopleRow
                people={shownNow}
                toggle={toggle}
                retry={friends.retry}
                sharing={
                    <button
                        type="button"
                        className="wk-sharing"
                        data-opens="sharing"
                        aria-haspopup="dialog"
                        aria-expanded={!!sharing}
                        onClick={({ currentTarget }) => setSharing(sharing ? undefined : currentTarget)}
                    >
                        Sharing
                    </button>
                }
            />
            {friends.status === 'failed' && (
                <p className="wk-note" role="status">
                    The maps of the group did not load.{' '}
                    <button type="button" onClick={friends.retry}>
                        Try again
                    </button>
                </p>
            )}
            {(friends.status === 'loading' || friends.status === 'waiting') && (
                <p className="wk-note" role="status">
                    Loading the maps of the group
                </p>
            )}
            {nobody && (
                <p className="wk-note">
                    Nobody shares a map with this group yet.{' '}
                    <a href={`#settings/groups/${encodeURIComponent(group.id)}`}>Choose what you share</a>
                </p>
            )}
        </div>
    )
    const alone = (
        <>
            <h1 className="wk-say wk-alone">
                {names.format(heatOnly.map(name => name + '’s'))} heatmap{heatOnly.length > 1 ? 's' : ''}
            </h1>
            <p className="wk-note">
                The last 12 months. {names.format(heatOnly)} {heatOnly.length > 1 ? 'share' : 'shares'} only{' '}
                {heatOnly.length > 1 ? 'heatmaps' : 'the heatmap'}, so there are no single runs, dates or paces to show.
            </p>
        </>
    )
    const together = company && (
        <>
            {kept.at && (
                <p className="wk-common">
                    {common > 300 ? (
                        <>
                            <b>
                                {distance(common, unit).toFixed(1)} {unit}
                            </b>{' '}
                            {shown.length > 2 ? 'run by two or more' : 'of streets in common'}
                            <button type="button" aria-pressed={onlyShared} onClick={() => setOnlyShared(!onlyShared)}>
                                {onlyShared ? 'Show all' : 'Show only these'}
                            </button>
                        </>
                    ) : (
                        'No streets in common here.'
                    )}
                </p>
            )}
            {listing && heatOnly.length > 0 && (
                <p className="wk-note">
                    {names.format(heatOnly)} {heatOnly.length > 1 ? 'share' : 'shares'} only a heatmap. It shows the last 12 months,
                    whatever you search for.
                </p>
            )}
        </>
    )
    /** Who each workout is by, named in the list only while more than one person is on. */
    const peopleById = useMemo(
        () =>
            new Map<string, By>([
                ['', { name: 'Me', color: friends.mine }],
                ...others.map(person => [person.id, { name: firstName(person.name), color: person.colorIndex }] as const),
            ]),
        [others, friends.mine],
    )
    const byName = shownNow.filter(person => person.on).length > 1 ? peopleById : undefined
    const items = (rows: WorkoutRow[]) => (
        <WorkoutItems
            people={byName}
            rows={rows}
            unit={unit}
            places={places}
            withYear={yearIn(axis.from) !== yearIn(axis.to)}
            picked={picked}
            races={races}
            lineOf={lineOf}
            pick={pick}
            point={point}
            actions={actions}
        />
    )

    return (
        <Stage
            page={page}
            steering={steering}
            label="Map of the workouts"
            theme={theme}
            map={map}
            look={look}
            ready={ready}
            narrow={narrow}
            covered={phoneList}
            back={back}
            days={
                <Days
                    off={!ready}
                    rows={nearby}
                    found={found}
                    axis={axis}
                    today={today}
                    unit={unit}
                    picked={picked}
                    chosen={chosen}
                    choose={pickSpan}
                    press={pressBar}
                />
            }
            months={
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
            }
            hint={ready && `Drag across the days to pick dates.${kept.at ? '' : offMap(found)}`}
            over={
                <>
                    {opened && ready && (
                        <FilterWindow
                            key={opened.what}
                            {...opened}
                            {...{ search, places, unit, today }}
                            rows={opened.what === 'place' ? rows : nearby}
                            around={!!around}
                            routes={found.length}
                            order={kept.order}
                            choose={choose}
                            close={shut}
                            next={what => setOpened({ what, anchor: opened.anchor })}
                        />
                    )}
                    <OpenedWorkout opened={workout} source={source} viewer={viewer} people={others} unit={unit} demo={demo} />
                    {sharing && group && (
                        <SharingWindow
                            anchor={sharing}
                            close={back => {
                                setSharing(undefined)
                                if (back) focusOn(page, '[data-opens=sharing]')
                            }}
                            viewer={viewer.id}
                            group={group}
                            demo={demo}
                        />
                    )}
                </>
            }
        >
            {ready ? (
                <>
                    {peopleRow}
                    {listing ? (
                        <>
                            <h1 className="wk-say">
                                <span className="sr-only">Search: </span>
                                {sentence(
                                    search,
                                    places,
                                    unit,
                                    today,
                                    around ? { name: around.name, town: indexOf(around, places) !== null } : undefined,
                                ).map((part, i, all) => {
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
                                {wrong > 0 && !search.check && (
                                    <button
                                        type="button"
                                        data-check=""
                                        onClick={() => {
                                            keep(checkSearch(kept))
                                            setMost(pageSize)
                                            setPicked(null)
                                            focusOn(page, '[data-opens=check]', '[data-opens=more]')
                                        }}
                                    >
                                        {wrong.toLocaleString('en-US')} {wrong === 1 ? 'run has' : 'runs have'} a climb that looks wrong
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
                            {together}
                            <Notes
                                waiting={list.waiting}
                                routes={{
                                    failed: routes.failed || friends.failedLines,
                                    retry: () => {
                                        routes.retry()
                                        friends.retry()
                                    },
                                }}
                            >
                                {leftOut}
                            </Notes>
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
                                                            focusOn(page, pickOf(inOrder[most]!.id))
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
                        alone
                    )}
                </>
            ) : (
                <Waiting failed={failed} empty={!!list} retry={retry} then="every workout can be found here." />
            )}
        </Stage>
    )
}
