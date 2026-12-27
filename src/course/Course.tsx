/** The member's race as a course they move along, week by week, with their friends and their fuel on it. */
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import type { Athlete, CourseId, Goal } from '../data'
import { raceDistance } from '../analysis/sports'
import type { Unit } from '../metrics'
import { usePeers } from '../peers'
import { useSeries, type Loader } from '../series'
import { color, gain } from '../ui'
import { courseList, fileOf, heightsFrom, outlineOf, runnerNames, type Outline } from './catalog'
import { FuelShelf, FuelSums, PickedFuel, useFuel } from './FuelPlan'
import { heightAt, Hills } from './Hills'
import {
    blockWeeks,
    courseNamed,
    friendOn,
    fuelSums,
    isStretch,
    marathonM,
    pacing,
    placeOf,
    predictionAtStart,
    predictionBy,
    stretchOf,
    weekNumber,
    weeksIn,
    weekStart,
} from './model'
import type { Figure, Showing, Stage } from './stage'
import { useCourseFile, useFrames, useMine, useSaver, type Mine } from './useCourse'
import { blockWords, clockText, isShort, raceWords, spotText, stretchText } from './words'
import './course.css'

const goalsLink = '#settings/goals'
/** How fast the race and the block go by: race seconds, and weeks, in one second. */
const speed = { race: 300, block: 1.1 }
const stillQuery = '(prefers-reduced-motion: reduce)'
const isStill = () => matchMedia(stillQuery).matches

/** Someone who has not picked a runner has one that stays the same. */
const runnerOf = (id: string, picked?: number) =>
    picked ?? ([...id].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % runnerNames.length) + 1

interface Entrant extends Figure {
    /** Weeks of their block that are over, and their finish over the member's distance. Null when not known. */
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

function CoursePicker({ id, unit, current, pick }: { id: string; unit: Unit; current: CourseId; pick: (id: CourseId) => void }) {
    return (
        <div id={id} className="course-list" role="group" aria-label="Pick a course">
            {courseList.map(course => (
                <button key={course.id} type="button" aria-pressed={course.id === current} onClick={() => pick(course.id)}>
                    <span>
                        {course.name}
                        <small>
                            {course.kind}, {gain(course.climbM, unit)} of climbing
                        </small>
                    </span>
                    <OutlineLine shape={course.shape} />
                </button>
            ))}
        </div>
    )
}

function RunnerPicker({ id, current, pick }: { id: string; current: number; pick: (runner: number) => void }) {
    return (
        <div id={id} className="course-faces" role="group" aria-label="Pick your runner">
            {runnerNames.map((name, i) => (
                <button
                    key={name}
                    type="button"
                    aria-label={name}
                    aria-pressed={i + 1 === current}
                    style={{
                        backgroundImage: `url(${fileOf('faces.jpg')})`,
                        backgroundPosition: `${(i / (runnerNames.length - 1)) * 100}% 0`,
                    }}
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
    back: ReactNode
}

export function Course(props: Props) {
    const { mine, retry } = useMine(props.viewer, props.today, props.sample)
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
    return <Track key={mine.race?.id ?? 'none'} {...props} mine={mine} />
}

function Track({ viewer, group, today, athletes, unit, loader, sample, back, mine }: Props & { mine: Mine }) {
    const { race } = mine,
        me = athletes[0]!
    const { save, failed: unsaved, again } = useSaver(viewer, !!sample)
    const [picked, setPicked] = useState(race?.course)
    const [runner, setRunner] = useState(mine.runner)
    const own = race && courseNamed(race),
        courseId = picked ?? own ?? 'boston'
    const { file: whole, failed, retry } = useCourseFile(courseId)

    // ---- What is known about everyone
    const friends = useMemo(() => athletes.slice(1), [athletes])
    const { progress } = useSeries(loader, viewer, me.id, group, 'run')
    const { entries } = usePeers(
        loader,
        viewer,
        group,
        'run',
        friends.map(friend => friend.id),
    )
    const raceM = race ? (race.raceDistanceM ?? raceDistance(race.event) ?? marathonM) : marathonM
    const file = useMemo(() => whole && stretchOf(whole, raceM), [whole, raceM])
    const raceDay = race?.date
    const weeksDone = raceDay ? weeksIn(raceDay, today) : 0
    const predicted = progress && race ? predictionBy(progress.weeks, today) : null
    const target = predicted === null
    const finishSec = predicted ?? (race && progress?.goal?.targetSec) ?? null
    const startSec = progress && raceDay ? predictionAtStart(progress.weeks, raceDay) : null

    const [mode, setMode] = useState<'block' | 'race'>('block')
    const [weeks, setWeeks] = useState(() => Math.max(0, weeksDone))
    const [clock, setClock] = useState(0)
    const [playing, setPlaying] = useState(false)
    const racing = mode === 'race' && finishSec !== null

    const entrants = useMemo(() => {
        const list: Entrant[] = [
            { id: me.id, name: 'You', runner: runnerOf(me.id, runner), color: color(me), lane: 0, weeks: weeksDone, finishSec },
        ]
        friends.forEach((friend, i) => {
            const entry = entries.get(friend.id)
            if (typeof entry !== 'object') return
            const known = friendOn(entry, raceM)
            // Beside the member, each a little further out, on alternating sides.
            const lane = (i % 2 ? 1 : -1) * (0.3 - 0.07 * (Math.floor(i / 2) % 3))
            list.push({ ...known, id: friend.id, name: friend.name, runner: runnerOf(friend.id, known.runner), color: color(friend), lane })
        })
        // Who the member was when the block began, to race against.
        if (startSec !== null && !target && Math.abs(startSec - predicted) >= 30)
            list.push({
                id: 'start',
                name: 'You at the start',
                runner: runnerOf(me.id, runner),
                color: 'var(--m-elev)',
                lane: 0.16,
                weeks: null,
                finishSec: startSec,
            })
        return list
    }, [me, friends, entries, raceM, weeksDone, finishSec, startSec, target, predicted, runner])
    const shown = useMemo(
        () => entrants.filter((entrant, i) => i === 0 || (racing ? entrant.finishSec : entrant.weeks) !== null),
        [entrants, racing],
    )
    const lastSec = Math.max(...shown.map(entrant => entrant.finishSec ?? 0))

    // ---- Where everyone is
    const pace = useMemo(() => (file ? pacing(file) : undefined), [file])
    const goalOf = (entrant: Entrant) =>
        racing
            ? (pace?.placeAt(clock / entrant.finishSec!) ?? 0)
            : placeOf(entrant === entrants[0] ? weeks : (entrant.weeks ?? 0) + weeks - Math.max(0, weeksDone))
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
    const tapped = useRef<(place: number) => void>(undefined)
    useEffect(() => {
        let started: Stage | undefined,
            gone = false
        import('./stage')
            .then(({ openStage }) => {
                if (gone || !scene.current || !corner.current || !dock.current) return
                started = openStage(scene.current, corner.current, dock.current, isStill, place => tapped.current?.(place))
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
    }, [])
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
    const places = useRef(new Map<string, number>())
    useFrames(seconds => {
        if (playing) {
            if (racing) {
                const next = Math.min(lastSec, clock + seconds * speed.race)
                setClock(next)
                if (next >= lastSec) setPlaying(false)
            } else {
                const end = Math.max(0, weeksDone),
                    next = Math.min(end, weeks + seconds * speed.block)
                setWeeks(next)
                if (next >= end) setPlaying(false)
            }
        }
        for (const id of places.current.keys()) if (!goals.has(id)) places.current.delete(id)
        for (const [id, goal] of goals) {
            const now = places.current.get(id) ?? goal,
                way = goal - now
            places.current.set(id, Math.abs(way) < 1e-5 || isStill() ? goal : now + way * (1 - Math.exp(-(racing ? 14 : 4) * seconds)))
        }
        for (const dot of hills.current?.querySelectorAll<HTMLElement>('[data-dot]') ?? []) {
            const at = places.current.get(dot.dataset.dot!)
            if (at === undefined || !file) continue
            dot.style.left = (at * 100).toFixed(3) + '%'
            dot.style.top = heightAt(file, at).toFixed(2) + '%'
        }
        hills.current?.style.setProperty('--done', ((places.current.get(me.id) ?? 0) * 100).toFixed(3) + '%')
        stage?.draw(places.current, seconds)
    })

    // ---- Controls
    const [open, setOpen] = useState<'courses' | 'runners' | 'fuel'>()
    const ids = { courses: useId(), runners: useId(), fuel: useId() }
    const toggle = (part: typeof open) => setOpen(open === part ? undefined : part)
    useEffect(() => {
        if (open !== 'courses' && open !== 'runners') return
        const close = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setOpen(undefined)
        }
        window.addEventListener('keydown', close)
        return () => window.removeEventListener('keydown', close)
    }, [open])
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
        else setWeeks(to * blockWeeks)
    }
    function pickCourse(id: CourseId) {
        setPicked(id)
        setOpen(undefined)
        setClock(0)
        // The course the race's name leads to needs no choice of its own.
        if (race) save(`races/${race.id}/course`, { course: id === own ? null : id })
    }
    function pickRunner(next: number) {
        setRunner(next)
        save('runner', { runner: next })
    }

    const then = progress && raceDay && weeks < weeksDone - 0.05 ? predictionBy(progress.weeks, weekStart(raceDay, weeks)) : finishSec
    const words = racing
        ? raceWords({ clock, place, raceM, unit, finishSec, target })
        : blockWords({
              raceDay,
              today: weeksDone,
              shown: weeks,
              place,
              raceM,
              unit,
              finishSec: then,
              startSec,
              target: target && then !== null,
              climbM: file?.id === courseId ? file.climbM : outlineOf(courseId).climbM,
          })
    const canPlay = racing || weeksDone > 0
    const rows = shown
        .map(entrant => {
            const at = goals.get(entrant.id) ?? 0
            return racing
                ? {
                      entrant,
                      order: entrant.finishSec!,
                      text: clock >= entrant.finishSec! ? clockText(entrant.finishSec!, isShort(finishSec)) : spotText(at, raceM, unit),
                  }
                : { entrant, order: -at, text: at > 0 ? 'week ' + weekNumber(at * blockWeeks) : 'at the start' }
        })
        .sort((a, b) => a.order - b.order)
    const title = race?.event ?? outlineOf(courseId).name
    const standing = race && courseId !== own

    return (
        <section
            className="course"
            aria-label="Race course"
            data-open={open}
            data-wide={wide || undefined}
            style={{ '--you': color(me) } as CSSProperties}
        >
            {/* Everything the picture shows is also in the words and the hills around it. */}
            <div ref={scene} className="course-scene" aria-hidden="true" data-away={ready !== courseId || undefined} />
            <div className="course-fade" aria-hidden="true" />
            <div ref={corner} className="course-info">
                <div className="course-back">{back}</div>
                <h1>
                    <button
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
                {open === 'courses' ? (
                    <CoursePicker id={ids.courses} unit={unit} current={courseId} pick={pickCourse} />
                ) : (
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
                        <div className="course-team">
                            <button
                                type="button"
                                className="course-menu"
                                aria-expanded={open === 'runners'}
                                aria-controls={ids.runners}
                                onClick={() => toggle('runners')}
                            >
                                Your runner
                                <ChevronDown size={14} aria-hidden="true" />
                            </button>
                            {open === 'runners' && <RunnerPicker id={ids.runners} current={runnerOf(me.id, runner)} pick={pickRunner} />}
                        </div>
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
                        {race && <b>{words.when}</b>}
                    </div>
                    {race && sums && (
                        <>
                            <div id={ids.fuel} className="course-fuel">
                                <FuelShelf plan={plan} finishSec={finishSec} pace={pace} />
                                <FuelSums sums={sums} />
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
                        text={`${words.when}, ${spotText(place, raceM, unit)}`}
                        move={move}
                        dots={shown}
                        plan={plan}
                        spot={at => spotText(at, raceM, unit)}
                    />
                )}
                <div className="course-foot">
                    <PickedFuel plan={plan} racing={racing} finishSec={finishSec} pace={pace} spot={at => spotText(at, raceM, unit)} />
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
                        Hills are drawn taller, and most buildings are decoration. Map ©{' '}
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
