/** The member's race as a course they move along, week by week, with their friends and their fuel on it. */
import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import type { Block } from '../analysis/progress'
import type { Athlete, CourseId, Goal, RaceSport } from '../data'
import { targetSeconds } from '../analysis/estimates'
import { profiles, raceDistance } from '../analysis/sports'
import { distance, type Unit } from '../metrics'
import { usePeers } from '../peers'
import { sportNames } from '../RaceForm'
import type { Race } from '../races'
import { useSeries, type Loader } from '../series'
import { color, formatDay, gain } from '../ui'
import { coursesFor, figureLike, figureNames, fileOf, heightsFrom, outlineOf, runnerNames, runnerOf, type Outline } from './catalog'
import { FuelShelf, FuelSums, PickedFuel, useFuel } from './FuelPlan'
import { heightAt, Hills } from './Hills'
import {
    blockFor,
    courseNamed,
    friendOn,
    fuelSums,
    isStretch,
    lengthOf,
    marathonM,
    overDistance,
    pacing,
    placeOf,
    playback,
    predictionAtStart,
    predictionBy,
    stretchOf,
    weekNumber,
    weeksIn,
    dayAt,
    type TrainingBlock,
} from './model'
import type { Figure, Showing, Stage } from './stage'
import { useCourseFile, useFrames, useMine, useSaver, type Mine } from './useCourse'
import { blockWords, clockText, isShort, lengthText, raceWords, spotText, sportWords, stretchText } from './words'
import './course.css'

/** A race with obstacles has a view of its own, which comes when one is opened. */
const ObstacleRace = lazy(() => import('./spartan/ObstacleRace'))
const goalsLink = '#settings/goals'
const firstCourse = { run: 'boston', ride: 'alpedhuez', swim: 'alcatraz' } as const satisfies Record<RaceSport, CourseId>
const stillQuery = '(prefers-reduced-motion: reduce)'
let motion: MediaQueryList | undefined
const isStill = () => (motion ??= matchMedia(stillQuery)).matches

interface Entrant extends Figure {
    /** The weeks up to their race, how many are over, and their finish over the member's distance. Null when not known. */
    block: TrainingBlock | null
    weeks: number | null
    finishSec: number | null
}

function OutlineLine({ shape }: { shape: Outline['shape'] }) {
    const low = Math.min(...shape),
        tall = Math.max(60, Math.max(...shape) - low)
    const path = shape
        .map((ele, i) => `${((i / (shape.length - 1)) * 74).toFixed(1)} ${(25 - ((ele - low) / tall) * 24).toFixed(1)}`)
        .join('L')
    return (
        <svg viewBox="0 0 74 26" aria-hidden="true">
            <path d={'M' + path} />
        </svg>
    )
}

/** Lets the ends of a list fade only where there is more of it, and starts it with the chosen one in sight. */
function watchList(list: HTMLDivElement | null) {
    if (!list) return
    const measure = () => {
        const above = list.scrollTop
        list.toggleAttribute('data-above', above > 1)
        list.toggleAttribute('data-below', list.scrollHeight - list.clientHeight - above > 1)
    }
    const chosen = list.querySelector('.course-choices [aria-pressed=true]')
    if (chosen) {
        const below = chosen.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom
        // Only as far as it takes, and clear of the fade. scrollIntoView would move the page too.
        if (below > 0) list.scrollTop = below + parseFloat(getComputedStyle(list).scrollPaddingBottom)
    }
    const sizes = new ResizeObserver(measure)
    sizes.observe(list)
    for (const part of list.children) sizes.observe(part)
    list.addEventListener('scroll', measure, { passive: true })
    measure()
    return () => {
        sizes.disconnect()
        list.removeEventListener('scroll', measure)
    }
}

function CoursePicker({
    id,
    sport,
    unit,
    current,
    pick,
    races,
    race,
    open,
}: {
    id: string
    sport: RaceSport
    unit: Unit
    current: CourseId
    pick: (id: CourseId) => void
    races: Race[]
    race?: Race
    /** Shows another of the member's races. */
    open: (race: Race) => void
}) {
    const about = ({ kind, lengthM, climbM, obstacles }: Outline) => {
        const climb = `${gain(climbM, unit)} of climbing`,
            long = `${+distance(lengthM, unit).toFixed(1)} ${unit === 'mi' ? 'miles' : 'km'}`
        const detail = sport === 'run' ? (obstacles ? [long, climb] : [climb]) : sport === 'ride' ? [long, climb] : [long]
        return [kind, ...detail].join(', ')
    }
    return (
        <div ref={watchList} id={id} className="course-list">
            {races.length > 1 && (
                <div role="group" aria-label="Your races">
                    <h2>Your races</h2>
                    {races.map(other => (
                        <button key={other.id} type="button" aria-pressed={other.id === race?.id} onClick={() => open(other)}>
                            <span>
                                {other.event}
                                <small>
                                    {sportNames[other.sport ?? 'run']}
                                    {other.date && ', ' + formatDay(other.date, { month: 'short', day: 'numeric' })}
                                </small>
                            </span>
                        </button>
                    ))}
                </div>
            )}
            <div className="course-choices" role="group" aria-label="Pick a course">
                {races.length > 1 && <h2>Course</h2>}
                {coursesFor(sport).map(course => (
                    <button key={course.id} type="button" aria-pressed={course.id === current} onClick={() => pick(course.id)}>
                        <span>
                            {course.name}
                            <small>{about(course)}</small>
                        </span>
                        {sport !== 'swim' && <OutlineLine shape={course.shape} />}
                    </button>
                ))}
            </div>
        </div>
    )
}

/** Small round pictures: the eight runners, or the two who ride or swim. */
function AthletePicker({ id, sport, current, pick }: { id: string; sport: RaceSport; current: number; pick: (athlete: number) => void }) {
    const names = sport === 'run' ? runnerNames : figureNames
    return (
        <div
            id={id}
            className="course-faces"
            data-sport={sport}
            role="group"
            aria-label={`Pick your ${sportWords[sport].athlete}`}
            style={{ '--faces': `url(${fileOf(sport === 'run' ? 'faces.jpg' : 'athletes/faces.jpg')})` } as CSSProperties}
        >
            {names.map((name, i) => (
                <button
                    key={name}
                    type="button"
                    aria-label={name}
                    aria-pressed={i + 1 === current}
                    // The swimmers come after the cyclists.
                    style={{ backgroundPosition: `${sport === 'run' ? (i / 7) * 100 : ((i + (sport === 'swim' ? 2 : 0)) / 3) * 100}% 0` }}
                    onClick={() => pick(i + 1)}
                />
            ))}
        </div>
    )
}

interface Props {
    viewer: string
    group?: string
    today: string
    /** The viewer first, then the friends whose training may be seen. */
    athletes: Athlete[]
    unit: Unit
    loader: Loader
    /** The demo's race, which has no account to come from. */
    sample?: Goal
    /** Training plans to go with it. */
    sampleBlocks?: Block[]
    back: ReactNode
}

export function Course(props: Props) {
    const { mine, retry } = useMine(props.viewer, props.today, props.sample, props.sampleBlocks)
    const [shown, setShown] = useState<string>()
    // It stays the same when another race is opened.
    const [speed, setSpeed] = useState(1)
    if (!mine || mine === 'failed')
        return (
            <div className="course">
                <div className="course-back">{props.back}</div>
                <p className="course-wait" role="status">
                    {mine ? (
                        <>
                            Your race did not load.{' '}
                            <button type="button" onClick={retry}>
                                Try again
                            </button>
                        </>
                    ) : (
                        'Building your course…'
                    )}
                </p>
            </div>
        )
    const race = mine.races.find(race => race.id === shown) ?? mine.races[0]
    return (
        <Track
            key={race?.id ?? 'none'}
            {...props}
            mine={mine}
            race={race}
            open={race => setShown(race.id)}
            speed={speed}
            setSpeed={setSpeed}
        />
    )
}

function Track({
    viewer,
    group,
    today,
    athletes,
    unit,
    loader,
    sample,
    back,
    mine,
    race,
    open: openRace,
    speed,
    setSpeed,
}: Props & {
    mine: Mine
    race?: Race
    open: (race: Race) => void
    /** How fast it plays, as a share of the usual speed. */
    speed: number
    setSpeed: (speed: number) => void
}) {
    const me = athletes[0]!,
        sport = race?.sport ?? 'run'
    const { save, failed: unsaved, again } = useSaver(viewer, !!sample)
    const [picked, setPicked] = useState(race?.course)
    const [runner, setRunner] = useState(mine.runner),
        [figure, setFigure] = useState(mine.figure)
    /** Who someone is here. The runners are not the ones who ride and swim. */
    const athleteOf = useCallback(
        (id: string, runner?: number, figure?: number) =>
            sport === 'run' ? runnerOf(id, runner) : (figure ?? figureLike(runnerOf(id, runner))),
        [sport],
    )
    const own = race && courseNamed(race),
        // One that was picked before the race became another sport no longer fits.
        courseId = (picked && outlineOf(picked).sport === sport ? picked : own) ?? firstCourse[sport]
    const { file: whole, failed, retry } = useCourseFile(courseId)

    // ---- What is known about everyone
    const friends = useMemo(() => athletes.slice(1), [athletes])
    const { progress } = useSeries(loader, viewer, me.id, group, sport)
    const { entries } = usePeers(
        loader,
        viewer,
        group,
        sport,
        friends.map(friend => friend.id),
    )
    const raceM =
        race?.raceDistanceM ??
        raceDistance(race?.event ?? '', sport) ??
        (sport === 'run' && !outlineOf(courseId).obstacles ? marathonM : outlineOf(own ?? courseId).lengthM)
    const spot = (at: number) => spotText(at, raceM, unit, sport)
    const obstacleRace = !!outlineOf(courseId).obstacles
    const file = useMemo(() => whole && (obstacleRace ? whole : stretchOf(whole, raceM)), [whole, raceM, obstacleRace])
    const raceDay = race?.date
    const block = useMemo(() => (raceDay ? blockFor(raceDay, sport, mine.blocks) : undefined), [raceDay, sport, mine.blocks]),
        weeksDone = block ? weeksIn(block, today) : 0
    // What is known is about the main race, and holds for another of the sport by the same rule.
    const mainM = progress?.goal?.raceDistanceM,
        rated = useMemo(
            () =>
                progress && mainM && race
                    ? progress.weeks.map(week => ({
                          ...week,
                          predictionSec: week.predictionSec === null ? null : overDistance(week.predictionSec, mainM, raceM, sport),
                      }))
                    : [],
            [progress, mainM, race, raceM, sport],
        )
    const predicted = predictionBy(rated, today)
    const target = predicted === null
    const finishSec = predicted ?? (race && progress ? targetSeconds(race.target, raceM, profiles[sport]) : null) ?? null
    const startSec = block ? predictionAtStart(rated, block) : null

    const [mode, setMode] = useState<'block' | 'race'>('block')
    const [weeks, setWeeks] = useState(() => Math.max(0, weeksDone))
    const [clock, setClock] = useState(0)
    const [playing, setPlaying] = useState(false)
    const racing = mode === 'race' && finishSec !== null

    const entrants = useMemo(() => {
        const list: Entrant[] = [
            {
                id: me.id,
                name: 'You',
                athlete: athleteOf(me.id, runner, figure),
                color: color(me),
                lane: 0,
                block: block ?? null,
                weeks: weeksDone,
                finishSec,
            },
        ]
        friends.forEach((friend, i) => {
            const entry = entries.get(friend.id)
            if (typeof entry !== 'object') return
            const known = friendOn(entry, raceM, sport)
            // Beside the member, each a little further out, on alternating sides.
            const lane = (i % 2 ? 1 : -1) * (0.3 - 0.07 * (Math.floor(i / 2) % 3))
            list.push({
                ...known,
                id: friend.id,
                name: friend.name,
                athlete: athleteOf(friend.id, known.runner, known.figure),
                color: color(friend),
                lane,
            })
        })
        // Who the member was when the block began, to race against.
        if (startSec !== null && !target && Math.abs(startSec - predicted) >= 30)
            list.push({
                id: 'start',
                name: 'You at the start',
                athlete: athleteOf(me.id, runner, figure),
                color: 'var(--m-elev)',
                lane: 0.16,
                block: null,
                weeks: null,
                finishSec: startSec,
            })
        return list
    }, [me, friends, entries, raceM, block, weeksDone, finishSec, startSec, target, predicted, runner, figure, athleteOf, sport])
    const shown = useMemo(
        () => entrants.filter((entrant, i) => i === 0 || (racing ? entrant.finishSec : entrant.weeks) !== null),
        [entrants, racing],
    )
    const lastSec = Math.max(...shown.map(entrant => entrant.finishSec ?? 0))

    // ---- Where everyone is
    const pace = useMemo(() => (file ? pacing(file) : undefined), [file])
    /** Weeks of someone's own block at the moment looked at. */
    const weeksOf = (entrant: Entrant) => (entrant === entrants[0] ? weeks : (entrant.weeks ?? 0) + weeks - Math.max(0, weeksDone))
    const goalOf = (entrant: Entrant) =>
        racing ? (pace?.placeAt(clock / entrant.finishSec!) ?? 0) : entrant.block ? placeOf(entrant.block, weeksOf(entrant)) : 0
    const goals = new Map(shown.map(entrant => [entrant.id, goalOf(entrant)]))
    const place = goals.get(me.id) ?? 0

    const plan = useFuel(race?.fuel ?? [], fuel => {
        if (race) save(`races/${race.id}/fuel`, { fuel })
    })
    const sums = pace && fuelSums(plan.items, finishSec, pace)

    // ---- The picture. three.js is large, so it comes after the page and only here.
    const scene = useRef<HTMLDivElement>(null),
        corner = useRef<HTMLDivElement>(null),
        dock = useRef<HTMLElement>(null)
    const [stage, setStage] = useState<Stage>()
    const [flat, setFlat] = useState(false),
        [ready, setReady] = useState<CourseId>()
    const [wide, setWide] = useState(false)
    const tapped = useRef<(place: number) => void>(undefined),
        woken = useRef<() => void>(undefined)
    useEffect(() => {
        // A race with obstacles opens its own picture.
        if (obstacleRace) return
        let started: Stage | undefined,
            gone = false
        import('./stage')
            .then(({ openStage }) => {
                if (gone || !scene.current || !corner.current || !dock.current) return
                started = openStage(scene.current, corner.current, dock.current, sport, isStill, {
                    tap: place => tapped.current?.(place),
                    wake: () => woken.current?.(),
                })
                setStage(started)
            })
            // Without WebGL, or without a connection, the hills below still show everything.
            .catch(() => {
                if (!gone) setFlat(true)
            })
        return () => {
            gone = true
            started?.dispose()
            setStage(undefined)
        }
    }, [sport, obstacleRace])
    const showing: Showing = {
        figures: shown,
        fuel: plan.items,
        picked: plan.picked,
        wide,
        racing,
        playing,
    }
    useEffect(() => stage?.show(showing))
    useEffect(() => {
        if (!stage || !file) return
        let current = true
        stage.course(file.id, file).then(
            () => {
                if (current) setReady(file.id)
            },
            () => {
                if (current) setFlat(true)
            },
        )
        return () => {
            current = false
        }
    }, [stage, file])

    // ---- Time goes by here, and everyone glides to where they should be.
    const hills = useRef<HTMLDivElement>(null)
    const places = useRef(new Map<string, number>()),
        /** The speed right now, which eases into the chosen one. */
        pull = useRef(speed)
    const wake = useFrames((seconds, ms) => {
        let moving = playing
        pull.current = isStill() ? speed : pull.current + (speed - pull.current) * (1 - Math.exp(-7 * seconds))
        if (playing) {
            if (racing) {
                const next = Math.min(lastSec, clock + seconds * pull.current * playback.raceRate(lastSec))
                setClock(next)
                if (next >= lastSec) setPlaying(false)
            } else {
                const end = Math.max(0, weeksDone),
                    next = Math.min(end, weeks + seconds * pull.current * playback.weeks)
                setWeeks(next)
                if (next >= end) setPlaying(false)
            }
        }
        for (const id of places.current.keys()) if (!goals.has(id)) places.current.delete(id)
        for (const [id, goal] of goals) {
            const now = places.current.get(id) ?? goal,
                way = goal - now
            if (way) moving = true
            places.current.set(id, Math.abs(way) < 1e-5 || isStill() ? goal : now + way * (1 - Math.exp(-(racing ? 14 : 4) * seconds)))
        }
        for (const dot of hills.current?.querySelectorAll<HTMLElement>('[data-dot]') ?? []) {
            const at = places.current.get(dot.dataset.dot!)
            if (at === undefined || !file) continue
            dot.style.left = (at * 100).toFixed(3) + '%'
            dot.style.top = heightAt(file, at).toFixed(2) + '%'
        }
        hills.current?.style.setProperty('--done', ((places.current.get(me.id) ?? 0) * 100).toFixed(3) + '%')
        // Without anything that moves nothing is drawn, which spares the battery.
        return stage?.draw(places.current, seconds, playing ? playback.tempo(pull.current) : 1, ms) || moving
    })
    useEffect(() => {
        woken.current = wake
    })

    // ---- Controls
    const [open, setOpen] = useState<'courses' | 'runners' | 'fuel'>()
    const ids = { courses: useId(), runners: useId(), fuel: useId() }
    const toggle = (part: typeof open) => setOpen(open === part ? undefined : part)
    const menu = useRef<HTMLButtonElement>(null)
    /** Closes a list. The focus in the courses goes back to what opened them, or it would be lost with them. */
    const shut = useCallback(() => {
        if (document.activeElement?.closest('.course-list')) menu.current?.focus({ preventScroll: true })
        setOpen(undefined)
    }, [])
    useEffect(() => {
        if (open !== 'courses' && open !== 'runners') return
        const close = (event: KeyboardEvent) => {
            if (event.key === 'Escape') shut()
        }
        window.addEventListener('keydown', close)
        return () => window.removeEventListener('keydown', close)
    }, [open, shut])
    useEffect(() => {
        tapped.current = place => plan.place(place)
    })
    function look(next: 'block' | 'race') {
        setMode(next)
        setClock(0)
        // The race starts itself. With reduced motion it waits to be started.
        setPlaying(next === 'race' && !isStill())
        if (next === 'race') for (const id of entrants.map(entrant => entrant.id)) places.current.set(id, 0)
    }
    function play() {
        if (!playing && racing && clock >= lastSec) setClock(0)
        if (!playing && !racing && weeks >= Math.max(0, weeksDone) - 0.01) setWeeks(0)
        setPlaying(!playing)
    }
    function move(to: number) {
        setPlaying(false)
        if (racing && pace) setClock(pace.timeAt(to) * finishSec)
        else if (block) setWeeks(to * lengthOf(block))
    }
    function pickCourse(id: CourseId) {
        setPicked(id)
        shut()
        setClock(0)
        // The course the race's name leads to needs no choice of its own.
        if (race) save(`races/${race.id}/course`, { course: id === own ? null : id })
    }
    function pickAthlete(next: number) {
        if (sport === 'run') {
            setRunner(next)
            save('runner', { runner: next })
        } else {
            setFigure(next)
            save('figure', { figure: next })
        }
    }

    const then = !target && block && weeks < weeksDone - 0.05 ? predictionBy(rated, dayAt(block, weeks)) : finishSec
    const words = racing
        ? raceWords({ clock, place, raceM, unit, sport, finishSec, target })
        : blockWords({
              block,
              today: weeksDone,
              shown: weeks,
              place,
              raceM,
              unit,
              sport,
              finishSec: then,
              startSec,
              target: target && then !== null,
              climbM: file?.id === courseId ? file.climbM : outlineOf(courseId).climbM,
          })
    const canPlay = racing || weeksDone > 0,
        /** All of what plays, in seconds at the usual speed. */
        playSec = racing ? lastSec / playback.raceRate(lastSec) : weeksDone / playback.weeks
    const rows = shown
        .map(entrant => {
            const at = goals.get(entrant.id) ?? 0
            return racing
                ? {
                      entrant,
                      order: entrant.finishSec!,
                      text: clock >= entrant.finishSec! ? clockText(entrant.finishSec!, isShort(finishSec)) : spot(at),
                  }
                : {
                      entrant,
                      order: -at,
                      text: at > 0 && entrant.block ? 'week ' + weekNumber(entrant.block, weeksOf(entrant)) : 'at the start',
                  }
        })
        .sort((a, b) => a.order - b.order)
    const title = race?.event ?? outlineOf(courseId).name
    const standing = race && courseId !== own

    const heading = (
        <>
            <div className="course-back">{back}</div>
            <h1>
                <button
                    ref={menu}
                    type="button"
                    className="course-menu"
                    aria-expanded={open === 'courses'}
                    aria-controls={ids.courses}
                    onClick={() => toggle('courses')}
                >
                    {title}
                    <ChevronDown size={16} aria-hidden="true" />
                </button>
            </h1>
        </>
    )
    const picker =
        open === 'courses' ? (
            <CoursePicker
                id={ids.courses}
                sport={sport}
                unit={unit}
                current={courseId}
                pick={pickCourse}
                races={mine.races}
                race={race}
                open={other => (other.id === race?.id ? shut() : openRace(other))}
            />
        ) : null
    const team = (
        <div className="course-team">
            <button
                type="button"
                className="course-menu"
                aria-expanded={open === 'runners'}
                aria-controls={ids.runners}
                onClick={() => toggle('runners')}
            >
                Your {sportWords[sport].athlete}
                <ChevronDown size={14} aria-hidden="true" />
            </button>
            {open === 'runners' && (
                <AthletePicker id={ids.runners} sport={sport} current={athleteOf(me.id, runner, figure)} pick={pickAthlete} />
            )}
        </div>
    )

    if (obstacleRace) {
        if (!whole)
            return (
                <section className="course" aria-label="Race course">
                    <div className="course-back">{back}</div>
                    <p className="course-wait" role="status">
                        {failed ? (
                            <>
                                The course did not load.{' '}
                                <button type="button" onClick={retry}>
                                    Try again
                                </button>
                            </>
                        ) : (
                            'Building your course…'
                        )}
                    </p>
                </section>
            )
        return (
            <Suspense
                fallback={
                    <section className="course" aria-label="Race course">
                        <div className="course-back">{back}</div>
                        <p className="course-wait" role="status">
                            Building your course…
                        </p>
                    </section>
                }
            >
                <ObstacleRace
                    viewer={viewer}
                    demo={!!sample}
                    file={whole}
                    me={{ id: me.id, name: 'You', athlete: athleteOf(me.id, runner, figure), color: color(me), lane: 0 }}
                    unit={unit}
                    day={raceDay}
                    targetSec={race?.target ? targetSeconds(race.target, raceM, profiles.run) : null}
                    expectedSec={progress ? predicted : undefined}
                    still={isStill}
                    open={open}
                    heading={heading}
                    picker={picker}
                    team={team}
                />
            </Suspense>
        )
    }

    return (
        <section
            className="course"
            aria-label="Race course"
            data-open={open}
            data-wide={wide || undefined}
            data-sport={sport}
            style={{ '--you': color(me) } as CSSProperties}
        >
            {/* Everything the picture shows is also in the words and the hills around it. */}
            <div ref={scene} className="course-scene" aria-hidden="true" data-away={ready !== courseId || undefined} />
            <div className="course-fade" aria-hidden="true" />
            <div ref={corner} className="course-info">
                {heading}
                {picker ?? (
                    <>
                        {standing && (
                            <p className="course-on">
                                On {isStretch(outlineOf(courseId).lengthM, raceM) ? stretchText(raceM, unit) : 'the course'} of the{' '}
                                {outlineOf(courseId).name}
                            </p>
                        )}
                        <p className="course-big">{race ? words.big : 'No race yet'}</p>
                        <p className="course-line">
                            {!race ? (
                                <>
                                    This is where you will run. <a href={goalsLink}>Add a race</a> to move along its course as you train.
                                </>
                            ) : (
                                <>
                                    {words.line} {!raceDay && <a href={goalsLink}>Add its date</a>}
                                </>
                            )}
                        </p>
                        {rows.length > 1 && (
                            <ul className="course-rows">
                                {rows.map(({ entrant, text }) => (
                                    <li key={entrant.id} data-you={entrant.id === me.id || undefined}>
                                        <i style={{ background: entrant.color }} />
                                        <span>{entrant.name}</span>
                                        <b>{text}</b>
                                    </li>
                                ))}
                            </ul>
                        )}
                        {team}
                    </>
                )}
            </div>
            <div className="course-top">
                {finishSec !== null && (
                    <div role="group" aria-label="View">
                        <button type="button" className="course-pick" aria-pressed={!racing} onClick={() => look('block')}>
                            Training block
                        </button>
                        <button type="button" className="course-pick" aria-pressed={racing} onClick={() => look('race')}>
                            Race day
                        </button>
                    </div>
                )}
                {!flat && (
                    <button type="button" className="course-far" onClick={() => setWide(!wide)}>
                        {wide ? 'Follow me' : 'Whole course'}
                    </button>
                )}
            </div>
            {(failed || flat || (!ready && !stage)) && (
                <p className="course-wait" role="status">
                    {failed ? (
                        <>
                            The course did not load.{' '}
                            <button type="button" onClick={retry}>
                                Try again
                            </button>
                        </>
                    ) : flat ? (
                        'This browser cannot show the course in 3D. The hills below work the same.'
                    ) : (
                        'Building your course…'
                    )}
                </p>
            )}
            <section ref={dock} className="course-dock" aria-label="Time and fuel">
                <div className="course-controls">
                    <div className="course-play">
                        {canPlay && (
                            <button type="button" aria-label={playing ? 'Pause' : 'Play'} onClick={play}>
                                <svg viewBox="0 0 24 24" aria-hidden="true">
                                    <path
                                        d={
                                            playing
                                                ? 'M6 3h3.5v18H6zM14.5 3H18v18h-3.5z'
                                                : 'M6 3.6v16.8a1 1 0 0 0 1.5.86l14-8.4a1 1 0 0 0 0-1.72l-14-8.4A1 1 0 0 0 6 3.6Z'
                                        }
                                    />
                                </svg>
                            </button>
                        )}
                        {canPlay && (
                            <div className="course-speeds" role="group" aria-label="Playback speed">
                                {playback.speeds.map(option => (
                                    <button
                                        key={option}
                                        type="button"
                                        className="course-pick"
                                        aria-pressed={option === speed}
                                        title={`${racing ? 'The race' : 'Your training so far'} in about ${lengthText(playSec / option)}`}
                                        onClick={() => setSpeed(option)}
                                    >
                                        {option}×
                                    </button>
                                ))}
                            </div>
                        )}
                        {race && <b>{words.when}</b>}
                    </div>
                    {race && sums && sport !== 'swim' && (
                        <>
                            <div id={ids.fuel} className="course-fuel">
                                <FuelShelf plan={plan} finishSec={finishSec} pace={pace} />
                                <FuelSums sums={sums} sport={sport} />
                            </div>
                            <button
                                type="button"
                                className="course-plan"
                                aria-expanded={open === 'fuel'}
                                aria-controls={ids.fuel}
                                onClick={() => toggle('fuel')}
                            >
                                {open === 'fuel' ? 'Done' : 'Plan fuel'}
                            </button>
                        </>
                    )}
                </div>
                {file && (
                    <Hills
                        ref={hills}
                        file={file}
                        place={place}
                        label={racing ? 'Your place in the race' : 'Week of the block'}
                        text={`${words.when}, ${spot(place)}`}
                        move={move}
                        dots={shown}
                        plan={plan}
                        spot={spot}
                    />
                )}
                <div className="course-foot">
                    <PickedFuel flat={sport === 'swim'} plan={plan} racing={racing} finishSec={finishSec} pace={pace} spot={spot} />
                    <p role="status">
                        {unsaved && (
                            <>
                                Your last change is not saved.{' '}
                                <button type="button" onClick={again}>
                                    Try again
                                </button>
                            </>
                        )}
                    </p>
                    <p>
                        {sport === 'swim' ? 'Currents are not shown' : 'Hills are drawn taller'}, and most buildings are decoration. Map ©{' '}
                        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
                            OpenStreetMap
                        </a>
                        , heights from {heightsFrom[courseId] ?? 'Terrain Tiles'}.
                    </p>
                </div>
            </section>
        </section>
    )
}
