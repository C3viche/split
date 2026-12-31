/** Looks back on one year of the person's own training: its hours, sports, moments and days, on the same picture as the search. */
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Pause, Play } from 'lucide-react'
import { OwnRaces } from '../ownRaces'
import { formatDay } from '../ui'
import { dayAt, nearestTo, numberOf, yearEnd, yearIn, yearStart } from './days'
import { barText, Days, type Span } from './DayStrip'
import { focusOn, pickOf } from './focus'
import { routeSearch, startOf, writeKept, type At, type Kept } from './kept'
import { Notes } from './Notes'
import { OpenedWorkout, useOpened, WorkoutActions } from './Opened'
import type { Steering } from './Picture'
import { usePlay } from './play'
import type { WorkoutRow } from './rows'
import type { LogProps } from './source'
import { Spoken } from './Spoken'
import { offMap, Stage } from './Stage'
import { useEscape, useMedia, useOthers, useRoutes } from './useLog'
import { isTown, useMap, whereOf } from './useMap'
import { Waiting } from './Waiting'
import { WorkoutItems } from './WorkoutList'
import { yearOf, yearsWith, yearToOpen, type Moment } from './year'
import { useYearMenu } from './YearMenu'
import { YearMonths } from './YearMonths'
import { Moments } from './YearMoments'
import { YearRows, YearTotals } from './YearTotals'
import { rangeOfDays, yearSpoken } from './yearWords'
import './year.css'

const noRows: WorkoutRow[] = []
/** What was picked in a year. Another year starts without any of it. */
interface Chosen {
    year: number
    /** The workout on the map, and the line of the page that it was picked in. */
    picked: { id: string; line: string } | null
    /** The day, or the days of one bar, whose workouts are listed. */
    span: Span | null
}
const inDays = 'days'

export function Year({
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
    asked,
}: LogProps & {
    /** The year in the address, if it names one. */
    asked: number | null
}) {
    const narrow = useMedia('(max-width: 760px)'),
        still = useMedia('(prefers-reduced-motion: reduce)')
    const page = useRef<HTMLDivElement>(null),
        steering = useRef<Steering>(null)
    const own = useContext(OwnRaces)
    const races = useMemo(() => own.flatMap(({ activity, event }) => (activity ? [{ activity, name: event }] : [])), [own])

    const rows = list?.rows ?? noRows,
        places = useMemo(() => list?.places ?? [], [list]),
        today = list?.today ?? day
    const years = useMemo(() => yearsWith(rows), [rows])
    const year = asked ?? yearToOpen(today, years)
    const mine = useMemo(() => rows.filter(row => yearIn(row.day) === year), [rows, year])
    /** Only these two years are added up, which happens for every day while the year plays. */
    const two = useMemo(() => rows.filter(row => yearIn(row.day) === year || yearIn(row.day) === year - 1), [rows, year])
    const whole = useMemo(() => yearOf(two, year, today, races, places), [two, year, today, races, places])
    const last = dayAt(numberOf(yearStart(year)) + Math.max(0, whole.daysSoFar - 1)),
        over = last === yearEnd(year)

    const { until, running, ...play } = usePlay(year, last, still)
    const sum = useMemo(
        () => (until === null ? whole : yearOf(two, year, today, races, places, until)),
        [whole, two, year, today, races, places, until],
    )
    const found = useMemo(() => (until === null ? mine : mine.filter(row => row.day <= until)), [mine, until])

    const [choice, setChoice] = useState<Chosen>({ year, picked: null, span: null })
    const { picked, span } = choice.year === year ? choice : { picked: null, span: null }
    const choose = (next: Partial<Omit<Chosen, 'year'>>) => setChoice({ picked, span, ...next, year })
    /** The place that is open stays from year to year, as long as something was done there. */
    const [open, setOpen] = useState<{ year: number; at: At } | null>(null)
    const at =
        open && (open.year === year || mine.some(({ place }) => place !== undefined && isTown(places[place]!, open.at))) ? open.at : null
    const [listed, setListed] = useState(false)
    const menu = useYearMenu({ page, rows, years, year, until, today, unit })

    const routes = useRoutes(source, list, mine.some(row => row.route) ? [year] : [])
    const { lineOf } = routes
    const row = picked ? mine.find(row => row.id === picked.id) : undefined
    const others = useOthers(source, row, rows)
    const map = useMap({ found, all: mine, places, at, picked: row?.id ?? null, lineOf })
    const opened = useOpened(source, id => focusOn(page, '.wk-do [data-open]', pickOf(id)))

    // While the year plays, the globe turns to wherever the training is.
    const here = running && !still ? found.find(({ place }) => place !== undefined)?.place : undefined
    useEffect(() => {
        const town = here === undefined ? undefined : places[here]
        if (town) steering.current?.face(town)
    }, [here, places])

    function go(at: At | null, route: string | null) {
        map.travel(route)
        setOpen(at && { year, at })
    }
    function look(at: At | null) {
        play.stop()
        choose({ picked: null })
        go(at, null)
    }
    function pick(id: string, line: string, more: Partial<Chosen> = {}) {
        play.stop()
        const next = picked?.id === id && picked.line === line ? undefined : mine.find(row => row.id === id)
        choose({ ...more, picked: next ? { id, line } : null })
        const at = next && whereOf(next, places, lineOf)
        if (at) go(at, id)
    }
    /** Lists the workouts of a bar, and picks one of them: with a route, if there is one, and then the longest. */
    function pressBar(bar: Span, byKey: boolean) {
        const inBar = mine.filter(({ day }) => day >= bar.from && day <= bar.to),
            [best] = inBar.sort((a, b) => Number(!!b.route) - Number(!!a.route) || b.durationSec - a.durationSec)
        const hit = best ?? nearestTo(mine, bar)
        if (!hit || (picked?.id === hit.id && picked.line === inDays)) {
            choose({ picked: null, span: null })
            return
        }
        pick(hit.id, inDays, { span: best ? bar : { from: hit.day, to: hit.day } })
        requestAnimationFrame(() => page.current?.querySelector('.wk-list')?.scrollTo(0, 0))
        if (byKey) focusOn(page, pickOf(hit.id))
    }
    const giveBack = () => choose({ picked: null, span: null })
    useEscape(!!picked || !!span, giveBack)

    /** The Workouts page opens with what was searched for last, so this comes before the way there. */
    const search = (change: Partial<Kept['search']>) => {
        const start = startOf({ rows, today }, unit)
        writeKept(viewer.id, { ...start, search: { ...start.search, ...change } })
    }
    function follow(row: WorkoutRow) {
        writeKept(viewer.id, { ...routeSearch(startOf({ rows, today }, unit), row, others), at: whereOf(row, places, lineOf) })
        location.hash = '#workouts'
    }
    /** Opens a town that a moment is about. On a phone the list lies over the map and makes way for it. */
    function visit({ ids }: Moment) {
        const place = mine.find(row => row.id === ids[0])?.place,
            town = place === undefined ? undefined : places[place]
        if (!town) return
        setListed(false)
        look(town)
        if (narrow) focusOn(page, '.wk-globe')
    }

    const some = mine.length > 0,
        phoneList = narrow && listed && some
    const actions = row && <WorkoutActions id={row.id} opened={opened} others={others.length} follow={() => follow(row)} />
    const inSpan = span ? mine.filter(({ day }) => day >= span.from && day <= span.to).reverse() : []
    // On a phone there is only room for the picked one over the map.
    const brief = narrow && !phoneList
    const daySection = span && (!brief || picked?.line === inDays) && (
        <section className="yr-days">
            <div className="yr-head">
                <h2>
                    {span.from === span.to
                        ? formatDay(span.from, { weekday: 'long', month: 'long', day: 'numeric' })
                        : rangeOfDays(span.from, span.to)}
                </h2>
                {brief && inSpan.length > 1 && (
                    <button
                        type="button"
                        onClick={() => {
                            setListed(true)
                            focusOn(page, '.yr-days [aria-expanded=true]')
                            requestAnimationFrame(() => page.current?.querySelector('.yr-days')?.scrollIntoView({ block: 'nearest' }))
                        }}
                    >
                        See all {inSpan.length}
                    </button>
                )}
                <button
                    type="button"
                    onClick={() => {
                        giveBack()
                        focusOn(page, '.wk-strip')
                    }}
                >
                    Close
                </button>
            </div>
            <WorkoutItems
                rows={brief ? inSpan.filter(({ id }) => id === picked?.id) : inSpan}
                unit={unit}
                places={places}
                withYear={false}
                picked={picked?.line === inDays ? picked.id : null}
                races={new Map(races.map(({ activity, name }) => [activity, name]))}
                lineOf={lineOf}
                pick={id => pick(id, inDays)}
                point={id => steering.current?.point(id === null ? undefined : lineOf(id))}
                actions={actions}
            />
        </section>
    )
    const moments = !running && (
        <Moments
            sum={sum}
            rows={mine}
            places={places}
            unit={unit}
            at={at}
            picked={picked?.line}
            lineOf={lineOf}
            pick={pick}
            visit={visit}
            week={({ from, to }) => search({ kind: 'run', from, to })}
            actions={actions}
            only={brief}
        />
    )
    const spoken = span
        ? barText(span, inSpan, unit, { weekday: 'long', month: 'long', day: 'numeric' }).join(': ')
        : `${until === null ? year : formatDay(until, { month: 'long', day: 'numeric', year: 'numeric' })}: ${yearSpoken(sum, year, over && until === null)}`

    return (
        <Stage
            page={page}
            steering={steering}
            label="Map of the year"
            theme={theme}
            map={map}
            look={look}
            ready={some}
            narrow={narrow}
            covered={phoneList}
            back={back}
            play={
                <button
                    type="button"
                    className="wk-play"
                    disabled={!some}
                    aria-label={running ? 'Pause' : until === null ? 'Play the year' : 'Go on playing'}
                    onClick={() => {
                        if (running) {
                            play.pause()
                            return
                        }
                        choose({ picked: null, span: null })
                        go(null, null)
                        steering.current?.turn(false)
                        play.start()
                    }}
                >
                    {running ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
                </button>
            }
            days={
                <Days
                    off={!some}
                    rows={mine}
                    found={found}
                    axis={{ from: yearStart(year), to: yearEnd(year) }}
                    today={last}
                    unit={unit}
                    picked={picked?.id ?? null}
                    press={pressBar}
                    keyed={`Days of ${year}`}
                    until={until}
                />
            }
            months={
                <YearMonths
                    axis={{ from: yearStart(year), to: yearEnd(year) }}
                    months={whole.months}
                    plain={until !== null}
                    unit={unit}
                    follow={({ from, to }) => search({ kind: 'all', from, to })}
                />
            }
            hint={some && `Pick a day to see what you did.${at ? '' : offMap(found)}`}
            over={
                <>
                    {list && menu.window}
                    <OpenedWorkout opened={opened} source={source} viewer={viewer} unit={unit} demo={demo} />
                </>
            }
        >
            {!list || !rows.length ? (
                <Waiting failed={failed} empty={!!list} retry={retry} then="your year adds up here." />
            ) : (
                <>
                    {menu.title}
                    <YearTotals sum={some ? sum : null} year={year} over={over && until === null} thisYear={yearIn(today)} years={years} />
                    {some && <Spoken text={spoken} />}
                    {some && (
                        <button type="button" className="yr-switch" onClick={() => setListed(!listed)}>
                            {listed ? 'Show map' : 'See the moments'}
                        </button>
                    )}
                    <div className="wk-list">
                        {some && !brief && <YearRows sum={sum} unit={unit} />}
                        {!brief && <Notes waiting={list.waiting} routes={routes} />}
                        {daySection}
                        {some && moments}
                    </div>
                </>
            )}
        </Stage>
    )
}
