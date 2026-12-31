/** A race with obstacles on a course: what it comes to in time, what the member would do at each one, and the course to watch it on. */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type SyntheticEvent, type ReactNode } from 'react'
import { distance, pace, type Unit } from '../../metrics'
import { formatDay, gain } from '../../ui'
import { heightAt } from '../Hills'
import type { CourseFile } from '../model'
import type { Figure, Showing, Stage } from '../stage'
import { useFrames } from '../useCourse'
import { spotText } from '../words'
import type { Arena } from './arena'
import { loopLengths } from './data'
import { markPaths, outcomeOf, outcomeText, type Outcome } from './marks'
import { isObstacle, obstacleFacts, inSentence, type ObstacleId } from './obstacles'
import { obstacleFactor, racePace, raceFactor, roadPace } from './pace'
import { planOf, rebuilt } from './plan'
import { simulate, type Answer, type Answers, type Input } from './sim'
import { useObstacles, withAnswer } from './useObstacles'
import { flatPaceOf, nearText, speedFrom, targetText, timeText } from './words'
import './spartan.css'

/** What a flat kilometer takes when nothing is known of the member. It is said to be a guess. */
/** How far into an obstacle the runner stands when it is opened, from 0 to 1. Half of the way, unless something tells more elsewhere. */
const tellingMoment: Partial<Record<ObstacleId, number>> = { slipwall: 0.3 }

const guessSecPerKm = 330

const speeds = [1, 2, 4] as const
const none: Answers = {}
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const smooth = (t: number) => clamp(t, 0, 1) ** 2 * (3 - 2 * clamp(t, 0, 1))
const small = () => matchMedia('(max-width: 760px)').matches

export interface Props {
    viewer: string
    /** The demo has no account, so its answers are made up and kept only until the page is left. */
    demo: boolean
    file: CourseFile
    /** The day of the race, and what the member wants to finish in, in seconds, when they said. */
    day?: string
    targetSec: number | null
    me: Figure
    unit: Unit
    /** Seconds that Split expects the member to take to run the length of this course on flat ground, if it can tell, and nothing while it is still working it out. */
    expectedSec: number | null | undefined
    still: () => boolean
    open?: 'courses' | 'runners' | 'fuel'
    /** The way back, the name of the race with its menu of courses. */
    heading: ReactNode
    /** The list of courses, which takes the place of everything below the name while it is open. */
    picker: ReactNode
    /** Who the runner is. */
    team: ReactNode
}

export function Mark({ outcome }: { outcome: Outcome }) {
    return (
        <svg className={`mk ${outcome}`} viewBox="0 0 20 20" aria-hidden="true">
            <circle cx="10" cy="10" r="8.6" />
            {markPaths[outcome] && <path d={markPaths[outcome]} />}
        </svg>
    )
}

const ruleText = (id: ObstacleId, loop: string) => {
    const { rule } = obstacleFacts[id]
    return rule === 'must'
        ? 'Everyone has to finish it. There is no penalty loop here: failing means being disqualified.'
        : rule === 'one try'
          ? `One try. Miss it and you run a penalty loop, about ${loop}.`
          : `As many tries as you like. Give up and you run a penalty loop, about ${loop}.`
}

/** The three things one can say of an obstacle that has a penalty. */
function Answers({
    id,
    name,
    now,
    pick,
}: {
    id: ObstacleId
    name: string
    now: Answer | undefined
    pick: (id: ObstacleId, answer: Answer | null) => void
}) {
    const group = useId()
    const options: [Answer | null, string][] = [
        ['clears', 'Clears it'],
        ['misses', 'Misses it'],
        [null, 'Not sure'],
    ]
    return (
        <fieldset className="spartan-seg">
            <legend className="sr-only">{name}</legend>
            {options.map(([value, text]) => (
                <label key={text}>
                    <input type="radio" name={group} checked={(now ?? null) === value} onChange={() => pick(id, value)} />
                    <Mark outcome={value ?? 'unknown'} />
                    {text}
                </label>
            ))}
        </fieldset>
    )
}

function Sheet({ open, close, title, children }: { open: boolean; close: () => void; title: string; children: ReactNode }) {
    const box = useRef<HTMLDialogElement>(null),
        id = useId()
    useEffect(() => {
        const dialog = box.current
        if (!dialog) return
        if (open && !dialog.open) dialog.showModal()
        else if (!open && dialog.open) dialog.close()
    }, [open])
    return (
        <dialog
            ref={box}
            className="spartan-sheet"
            aria-labelledby={id}
            onClose={close}
            onClick={event => {
                if (event.target === box.current) close()
            }}
        >
            {open && (
                <div className="modal-body">
                    <h2 id={id}>{title}</h2>
                    {children}
                    <div className="spartan-ends">
                        <button type="button" className="spartan-main" onClick={close}>
                            Done
                        </button>
                    </div>
                </div>
            )}
        </dialog>
    )
}

export default function ObstacleRace({
    viewer,
    demo,
    file,
    day,
    targetSec,
    me,
    unit,
    expectedSec,
    still,
    open,
    heading,
    picker,
    team,
}: Props) {
    const { saved, answer, pace: setPace, retry, unsaved, again } = useObstacles(viewer, demo)
    const mine = typeof saved === 'object' ? saved : undefined,
        loaded = !!mine && expectedSec !== undefined
    const L = file.lengthM,
        lineL = file.lineLengthM ?? L
    const stops = useMemo(
        () => (file.obstacles ?? []).flatMap(o => (isObstacle(o.id) ? [{ id: o.id, m: (o.m * L) / lineL }] : [])).sort((a, b) => a.m - b.m),
        [file, L, lineL],
    )
    const unitWord = unit === 'mi' ? 'mile' : 'km'

    // ---- The race, from what the member says
    const answers = mine?.answers ?? none
    const typed = mine?.speedMps ?? null
    const source = typed ? 'typed' : expectedSec ? 'split' : 'guess'
    // What a member types is their pace on this course, and is used as it is. What Split works out is a road pace, turned into one for the course.
    const secPerKm = typed ? flatPaceOf(typed) : racePace(expectedSec ? expectedSec / (L / 1000) : guessSecPerKm)
    const loopM = mine?.loopM ?? 200
    const make = useCallback(
        (next: Answers, flat: number, loop: number) => {
            const input: Input = {
                lengthM: L,
                slopeAt: m => {
                    const ele = file.ele,
                        at = (x: number) => {
                            const p = (clamp(x, 0, L) / L) * (ele.length - 1),
                                i = Math.min(ele.length - 2, Math.floor(p))
                            return ele[i]! + (ele[i + 1]! - ele[i]!) * (p - i)
                        },
                        a = Math.max(0, m - 50),
                        b = Math.min(L, m + 50)
                    return (at(b) - at(a)) / (b - a)
                },
                stops,
                flatPace: flat,
                answers: next,
                factor: obstacleFactor(flat),
                loopSeconds: (loop * flat) / 1000,
            }
            const made = simulate(input)
            return { race: made, plan: planOf(made, L) }
        },
        [file, L, stops],
    )
    const { race, plan } = useMemo(() => make(answers, secPerKm, loopM), [make, answers, secPerKm, loopM])
    const total = race.total

    // ---- Time
    const [clock, setClock] = useState(0),
        [playing, setPlaying] = useState(false),
        [speed, setSpeed] = useState<(typeof speeds)[number]>(1)
    const [wide, setWide] = useState(true)
    const [sheet, setSheet] = useState<'list' | 'pace' | 'about'>()
    const [said, setSaid] = useState('')
    const piece = plan.at(clock)
    const next = piece.kind === 'run' ? Math.min(piece.next, stops.length - 1) : piece.i
    const finished = clock >= total
    const now = finished
        ? 'Finished'
        : piece.kind === 'run'
          ? piece.next < stops.length
              ? `Next: ${obstacleFacts[stops[piece.next]!.id].name}`
              : 'Next: the finish'
          : piece.kind === 'stop'
            ? obstacleFacts[stops[piece.i]!.id].name
            : 'Penalty loop'
    const place = plan.meters(clock) / L

    // ---- The picture. three.js is large, so it comes after the page and only here.
    const scene = useRef<HTMLDivElement>(null),
        corner = useRef<HTMLDivElement>(null),
        dock = useRef<HTMLElement>(null)
    const [stage, setStage] = useState<Stage>()
    const [arena, setArena] = useState<Arena>()
    const [flat, setFlat] = useState(false),
        [ready, setReady] = useState(false)
    const woken = useRef<() => void>(undefined)
    useEffect(() => {
        let started: Stage | undefined,
            gone = false
        Promise.all([import('../stage'), import('./arena').then(({ makeArena }) => makeArena())])
            .then(([{ openStage }, made]) => {
                if (gone || !scene.current || !corner.current || !dock.current) return
                started = openStage(
                    scene.current,
                    corner.current,
                    dock.current,
                    'run',
                    still,
                    { tap: () => undefined, wake: () => woken.current?.() },
                    made,
                )
                setArena(made)
                setStage(started)
            })
            // Without WebGL, or without a connection, the list and the hills below still say everything.
            .catch(() => {
                if (!gone) setFlat(true)
            })
        return () => {
            gone = true
            started?.dispose()
            setStage(undefined)
            setArena(undefined)
        }
    }, [still])
    const figures = useMemo(() => [me], [me])
    const showing: Showing = { figures, fuel: [], picked: null, wide, racing: true, playing }
    useEffect(() => stage?.show(showing))
    useEffect(() => {
        if (!stage) return
        let current = true
        stage.course(file.id, file).then(
            () => {
                if (current) setReady(true)
            },
            () => {
                if (current) setFlat(true)
            },
        )
        return () => {
            current = false
            setReady(false)
        }
    }, [stage, file])
    useEffect(() => {
        arena?.set(race, plan, loopM)
        woken.current?.()
    }, [arena, race, plan, loopM])

    const places = useRef(new Map<string, number>()),
        quick = useRef(3),
        beat = useRef(0)
    const wake = useFrames((seconds, ms) => {
        if (playing && loaded) {
            const here = plan.at(clock),
                goal =
                    here.kind === 'run'
                        ? lerp(3, 26, smooth(Math.min(clock - here.t0, here.t1 - clock) / 40))
                        : here.kind === 'loop'
                          ? 7
                          : 3.4
            quick.current = still() ? goal : lerp(quick.current, goal, 1 - Math.exp(-seconds * 5))
            if (here.kind !== 'run') quick.current = Math.min(quick.current, goal)
            const to = Math.min(total, clock + seconds * quick.current * speed)
            setClock(to)
            if (to >= total) setPlaying(false)
            beat.current += seconds
        }
        places.current.set(me.id, place)
        arena?.at(clock, { wall: beat.current, rate: quick.current * speed, moving: playing, speed: 1000 / secPerKm })
        return stage?.draw(places.current, seconds, 1, ms) || playing
    })
    useEffect(() => {
        woken.current = wake
    })

    // ---- Controls
    /** Where the race was set to the middle of an obstacle, the start of it, which play goes back to. */
    const held = useRef<number>(undefined)
    function goTo(i: number) {
        const leg = race.legs[i]
        if (!leg) return
        // At the moment that tells most: on the wall, at the hold, with the spear in the air. Play begins at the start of it.
        setClock(Math.max(0, leg.at + leg.seconds * (tellingMoment[leg.id] ?? 0.5)))
        held.current = leg.at
        setWide(false)
        setPlaying(false)
    }
    function nextObstacle() {
        const i = wide && clock === 0 ? 0 : piece.kind === 'run' ? piece.next : piece.i + 1
        goTo(i >= stops.length ? 0 : i)
    }
    function play() {
        if (!playing && held.current !== undefined) setClock(held.current)
        held.current = undefined
        if (!playing && finished) setClock(0)
        if (!playing) setWide(false)
        setPlaying(!playing)
    }
    function choose(id: ObstacleId, value: Answer | null) {
        const changed = withAnswer(answers, id, value)
        const after = make(changed, secPerKm, loopM)
        setClock(rebuilt(plan, clock, after.plan))
        answer(id, value)
        const diff = Math.round(after.race.total - total)
        setSaid(
            `${obstacleFacts[id].name}: ${outcomeText[value ?? 'unknown']}. Finish time ${timeText(after.race.total)}` +
                (diff ? `, ${nearText(Math.abs(diff))} ${diff > 0 ? 'slower' : 'faster'}.` : ', no change.'),
        )
    }
    const [paceText, setPaceText] = useState(''),
        [paceError, setPaceError] = useState('')
    function openPace() {
        setPaceText(pace(secPerKm, unit))
        setPaceError('')
        setSheet('pace')
    }
    function submitPace(event: SyntheticEvent) {
        event.preventDefault()
        const speedMps = speedFrom(paceText, unit)
        if (speedMps === undefined) {
            setPaceError(`Type a pace like 9:30 per ${unitWord}, between 4:00 and 20:00 per mile.`)
            return
        }
        setPaceError('')
        setPace({ speedMps })
        setSheet(undefined)
    }
    const spot = (m: number) => spotText(m / L, L, unit)

    // ---- Words
    const unsure = race.unsure
    const loopWords = nearText(race.loopSeconds)
    const card = !wide && next >= 0 ? stops[next] : undefined
    const range = !loaded
        ? ''
        : unsure
          ? `Best case, if you clear the ${unsure === 1 ? 'one' : unsure} you are not sure of. Up to ${timeText(race.worst)} if you miss ${unsure === 1 ? 'it' : 'them'}.`
          : 'Estimated finish time'
    const paceLine =
        source === 'typed'
            ? `Pace: ${pace(secPerKm, unit)} a ${unitWord} on flat ground, as you typed it.`
            : `Pace: ${pace(secPerKm, unit)} a ${unitWord} on flat ground here, from ${source === 'split' ? 'your road pace' : 'a road pace we guessed'} of ${pace(roadPace(secPerKm), unit)}, slower on dirt with obstacles.`
    const missed = race.legs.filter(leg => leg.outcome === 'misses').length

    // ---- The strip of hills along the time of the race
    const strip = useMemo(() => {
        const step = 400,
            points = Array.from({ length: step + 1 }, (_, k) => {
                const t = (k / step) * total
                return `${k ? 'L' : 'M'}${((k / step) * 1000).toFixed(1)} ${heightAt(file, plan.meters(t) / L).toFixed(1)}`
            })
        return points.join('')
    }, [file, plan, total, L])

    const best = useMemo(() => {
        const slower = unit === 'mi' ? 10 / 1.609344 : 10,
            faster = make(answers, secPerKm - slower, loopM).race.runSeconds
        return { faster: race.runSeconds - faster }
    }, [make, answers, secPerKm, loopM, race, unit])
    const mustWords = stops.filter(stop => obstacleFacts[stop.id].rule === 'must').map(stop => inSentence(stop.id))
    const may = stops.filter(stop => obstacleFacts[stop.id].rule !== 'must')

    return (
        <section
            className="course spartan"
            aria-label="Race course"
            data-open={open}
            data-wide={wide || undefined}
            data-sport="run"
            data-card={card ? '' : undefined}
            style={{ '--you': me.color } as CSSProperties}
        >
            {/* The picture is for looking. Everything in it is also said in words, and every choice in it is a button. */}
            <div ref={scene} className="course-scene" aria-hidden="true" data-away={!ready || undefined} />
            <div className="course-fade" aria-hidden="true" />
            <div ref={corner} className="course-info">
                {heading}
                {picker ?? (
                    <>
                        {!loaded ? (
                            <p className="course-line" role="status">
                                {saved === 'failed' ? (
                                    <>
                                        Your answers did not load.{' '}
                                        <button type="button" className="spartan-link" onClick={retry}>
                                            Try again
                                        </button>
                                    </>
                                ) : (
                                    'Loading your answers…'
                                )}
                            </p>
                        ) : (
                            <>
                                <p className="course-big" aria-label={`Estimated finish time ${timeText(total)}`}>
                                    {timeText(total)}
                                </p>
                                <p className="course-line">{range}</p>
                                {(day || targetSec) && (
                                    <p className="course-line">
                                        {day && formatDay(day, { month: 'short', day: 'numeric', year: 'numeric' })}
                                        {day && targetSec ? '. ' : ''}
                                        {targetSec && `Your target is ${timeText(targetSec)}. ${targetText(total, race.worst, targetSec)}`}
                                    </p>
                                )}
                                <dl className="spartan-parts">
                                    <div>
                                        <dt>Running</dt>
                                        <dd>{timeText(race.runSeconds)}</dd>
                                    </div>
                                    <div>
                                        <dt>{stops.length} obstacles</dt>
                                        <dd>{timeText(race.obstacleSeconds)}</dd>
                                    </div>
                                    <div>
                                        <dt>
                                            {race.loops} penalty loop{race.loops === 1 ? '' : 's'}
                                        </dt>
                                        <dd>{timeText(race.loops * race.loopSeconds)}</dd>
                                    </div>
                                </dl>
                                <p className="course-line spartan-how">{paceLine}</p>
                                {source === 'guess' && (
                                    <p className="course-line">
                                        Split has no runs to work out your pace from, so this uses a guess.{' '}
                                        <button type="button" className="spartan-link" onClick={openPace}>
                                            Type your pace
                                        </button>
                                    </p>
                                )}
                                <div className="spartan-actions">
                                    <button type="button" onClick={() => setSheet('list')}>
                                        What could you clear?
                                    </button>
                                    <button type="button" onClick={openPace}>
                                        Pace and penalty loop
                                    </button>
                                </div>
                            </>
                        )}
                        {team}
                    </>
                )}
            </div>
            <p className="sr-only" role="status">
                {said}
            </p>
            <div className="course-top">
                {!flat && (
                    <button type="button" className="course-far" onClick={() => setWide(!wide)}>
                        {wide ? 'Follow the runner' : 'Whole course'}
                    </button>
                )}
            </div>
            {(flat || !ready) && (
                <p className="course-wait" role="status">
                    {flat
                        ? 'This browser cannot show the course in 3D. The list and the hills below work the same.'
                        : 'Building your course…'}
                </p>
            )}
            <section ref={dock} className="course-dock" aria-label="Time">
                {card && loaded && (
                    <aside className="spartan-card" data-cover aria-label={`Obstacle ${next + 1} of ${stops.length}`}>
                        <p className="spartan-n">
                            Obstacle {next + 1} of {stops.length}, at {spot(card.m)}
                        </p>
                        <h2>{obstacleFacts[card.id].name}</h2>
                        <details open={!small()}>
                            <summary>What it is, the rule and how to train</summary>
                            <p>{obstacleFacts[card.id].does}</p>
                            <p>
                                <b>{ruleText(card.id, loopWords)}</b>
                            </p>
                            <p>Train for it: {obstacleFacts[card.id].train.replace(/^./, c => c.toLowerCase())}</p>
                        </details>
                        {obstacleFacts[card.id].rule !== 'must' && (
                            <>
                                <p className="spartan-ask">What would happen on race day?</p>
                                <Answers id={card.id} name={obstacleFacts[card.id].name} now={answers[card.id]} pick={choose} />
                                <p className="spartan-private">Only you see your answers.</p>
                            </>
                        )}
                    </aside>
                )}
                <div className="course-controls">
                    <div className="course-play">
                        <button type="button" aria-label={playing ? 'Pause' : 'Play the race'} onClick={play} disabled={!loaded}>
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
                        <div className="course-speeds" role="group" aria-label="Playback speed">
                            {speeds.map(option => (
                                <button
                                    key={option}
                                    type="button"
                                    className="course-pick"
                                    aria-pressed={option === speed}
                                    onClick={() => setSpeed(option)}
                                >
                                    {option}×
                                </button>
                            ))}
                        </div>
                        <b>{timeText(clock)}</b>
                    </div>
                    <p className="spartan-now">{now}</p>
                    <button type="button" className="course-pick spartan-next" onClick={nextObstacle} disabled={!loaded}>
                        Next obstacle
                    </button>
                </div>
                <div className="course-strip spartan-strip" style={{ '--done': (clock / total) * 100 + '%' } as CSSProperties}>
                    <div className="course-hills">
                        <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
                            <defs>
                                <linearGradient id="spartan-soil" x1="0" y1="0" x2="0" y2="1">
                                    <stop stopColor="var(--hill)" />
                                    <stop offset="1" stopColor="var(--hill)" stopOpacity="0" />
                                </linearGradient>
                            </defs>
                            <path d={strip + 'V100H0Z'} fill="url(#spartan-soil)" />
                            <path d={strip} className="course-ridge" />
                        </svg>
                        <svg className="course-done" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
                            <path d={strip} />
                        </svg>
                        <input
                            type="range"
                            min="0"
                            max="1"
                            step="0.0005"
                            value={clamp(clock / total, 0, 1)}
                            aria-label="Time in the race"
                            aria-valuetext={`${timeText(clock)}. ${now}`}
                            disabled={!loaded}
                            onChange={event => {
                                setPlaying(false)
                                setClock(event.currentTarget.valueAsNumber * total)
                            }}
                            onKeyDown={event => {
                                const way = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -10, PageUp: 10 }[
                                    event.key
                                ]
                                if (!way) return
                                event.preventDefault()
                                setPlaying(false)
                                setClock(clamp(clock + (way * total) / 100, 0, total))
                            }}
                        />
                        {loaded &&
                            race.legs.map((leg, i) => {
                                const outcome = outcomeOf(leg.id, leg.outcome)
                                return (
                                    <button
                                        key={leg.id}
                                        type="button"
                                        className="spartan-dot"
                                        style={{ left: (leg.at / total) * 100 + '%', top: heightAt(file, leg.m / L) + '%' }}
                                        aria-label={`Go to ${obstacleFacts[leg.id].name}, obstacle ${i + 1}: ${outcomeText[outcome]}`}
                                        title={`${obstacleFacts[leg.id].name}: ${outcomeText[outcome]}`}
                                        onClick={() => goTo(i)}
                                    >
                                        <Mark outcome={outcome} />
                                    </button>
                                )
                            })}
                        <span
                            className="course-dot"
                            data-you
                            style={{ left: (clock / total) * 100 + '%', top: heightAt(file, place) + '%', background: me.color }}
                        />
                    </div>
                </div>
                <div className="course-foot">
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
                        <button type="button" className="spartan-link" onClick={() => setSheet('about')}>
                            About these times
                        </button>{' '}
                        Map ©{' '}
                        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
                            OpenStreetMap
                        </a>
                        , heights from Terrain Tiles. Runner made with Meshy.
                    </p>
                </div>
            </section>

            <Sheet open={sheet === 'list'} close={() => setSheet(undefined)} title="What could you clear?">
                <p>The race is run with these answers. They are yours, and nobody else sees them.</p>
                <p className="spartan-best" role="status">
                    {missed + unsure ? (
                        <>
                            <b>Each obstacle you turn into a clear saves {loopWords}.</b>{' '}
                            {missed ? `You now miss ${missed}.` : `You are not sure of ${unsure}.`}
                        </>
                    ) : (
                        <b>No penalty loops.</b>
                    )}{' '}
                    For comparison, running 10 seconds a {unitWord} faster saves {nearText(best.faster)} over the whole race.
                </p>
                <ul className="spartan-rows">
                    {may.map(stop => (
                        <li key={stop.id}>
                            <span>
                                <b>{obstacleFacts[stop.id].name}</b>
                                <small>{obstacleFacts[stop.id].rule === 'one try' ? 'One try' : 'Repeat tries allowed'}</small>
                            </span>
                            <Answers id={stop.id} name={obstacleFacts[stop.id].name} now={answers[stop.id]} pick={choose} />
                        </li>
                    ))}
                </ul>
                <p className="spartan-legend">
                    {(['clears', 'misses', 'unknown', 'must'] as const).map(kind => (
                        <span key={kind}>
                            <Mark outcome={kind} />
                            {outcomeText[kind]}
                        </span>
                    ))}
                </p>
                <p className="spartan-hint">
                    The other {stops.length - may.length} have no penalty loop, because everyone has to finish them: {mustWords.join(', ')}.
                </p>
            </Sheet>
            <Sheet open={sheet === 'pace'} close={() => setSheet(undefined)} title="Pace and penalty loop">
                <div className="spartan-summary">
                    {(day || targetSec) && (
                        <p className="course-line">
                            {day && formatDay(day, { month: 'short', day: 'numeric', year: 'numeric' })}
                            {day && targetSec ? '. ' : ''}
                            {targetSec && `Your target is ${timeText(targetSec)}. ${targetText(total, race.worst, targetSec)}`}
                        </p>
                    )}
                    <dl className="spartan-parts">
                        <div>
                            <dt>Running</dt>
                            <dd>{timeText(race.runSeconds)}</dd>
                        </div>
                        <div>
                            <dt>{stops.length} obstacles</dt>
                            <dd>{timeText(race.obstacleSeconds)}</dd>
                        </div>
                        <div>
                            <dt>
                                {race.loops} penalty loop{race.loops === 1 ? '' : 's'}
                            </dt>
                            <dd>{timeText(race.loops * race.loopSeconds)}</dd>
                        </div>
                    </dl>
                    <p className="course-line spartan-how">{paceLine}</p>
                </div>
                <form onSubmit={submitPace}>
                    <div className="spartan-pacing">
                        <label className="spartan-field">
                            Your pace on flat ground, per {unitWord}
                            <input
                                value={paceText}
                                onChange={event => setPaceText(event.currentTarget.value)}
                                inputMode="text"
                                autoComplete="off"
                                aria-describedby="spartan-pace-help"
                            />
                        </label>
                        <button type="submit" className="spartan-main">
                            Use this pace
                        </button>
                    </div>
                    <p id="spartan-pace-help" className="spartan-hint">
                        {source === 'typed'
                            ? 'You typed this. It is taken as your pace on this course, and nothing is added for dirt or tired arms.'
                            : source === 'split'
                              ? `Split works this out from your recent runs, as the pace you could hold on the road for ${distance(L, unit).toFixed(1)} ${unit === 'mi' ? 'miles' : 'km'}, then ${Math.round((raceFactor - 1) * 100)} percent slower for dirt, stopping at obstacles and tired arms. The box shows the result.`
                              : 'A guess, because Split has no recent runs to work it out from.'}{' '}
                        Hills are added from the course. Our map’s heights are smooth and give about{' '}
                        {gain(file.lineClimbM ?? file.climbM, unit)} of climbing, and the organizer says {gain(file.climbM, unit)}.
                    </p>
                    <p className="spartan-error" role="alert">
                        {paceError}
                    </p>
                    {typed && (
                        <div className="spartan-ends">
                            <button type="button" onClick={() => setPace({ speedMps: null })}>
                                Use what Split works out
                            </button>
                        </div>
                    )}
                </form>
                <fieldset className="spartan-loops">
                    <legend>Length of a penalty loop</legend>
                    <div className="spartan-seg">
                        {loopLengths.map(length => (
                            <label key={length}>
                                <input
                                    type="radio"
                                    name="spartan-loop"
                                    checked={loopM === length}
                                    onChange={() => setPace({ loopM: length })}
                                />
                                {length} m
                            </label>
                        ))}
                    </div>
                    <p className="spartan-hint">
                        Spartan does not publish it for each race. Its 2023 rules said 200 m on flat ground, and 100 m with a climb or a
                        carry.
                    </p>
                </fieldset>
            </Sheet>
            <Sheet open={sheet === 'about'} close={() => setSheet(undefined)} title="About these times">
                <ul className="spartan-notes">
                    <li>The course and its obstacles come from the organizer’s map of 2026. The race in 2027 may be different.</li>
                    <li>How long each obstacle takes is our estimate. Nobody publishes it.</li>
                    <li>
                        A missed obstacle counts a penalty loop, as in the elite heat. Your heat may ask for 30 burpees instead, which is
                        about as long.
                    </li>
                    <li>
                        Dirt, tired arms and stopping at each obstacle are in the pace, {Math.round((raceFactor - 1) * 100)} percent slower
                        than on the road. That figure is Split’s own estimate, fitted to published finish times. Not counted: heat, deep mud
                        and a long wait at an obstacle.
                    </li>
                    <li>
                        Our map gives about {gain(file.lineClimbM ?? file.climbM, unit)} of climbing, and the organizer says{' '}
                        {gain(file.climbM, unit)}.
                    </li>
                    <li>The answers you give are kept for you alone.</li>
                </ul>
            </Sheet>
        </section>
    )
}
