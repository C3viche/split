/** The track: a workout put together on it, what Split thinks of it, and someone who runs it. */
import { memo, useEffect, useEffectEvent, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { ChevronDown, Minus, Plus, Trash2 } from 'lucide-react'
import { loadAccount } from '../account'
import { runnerOf } from '../course/catalog'
import { distance, type Unit } from '../metrics'
import { useSeries, type Loader } from '../series'
import { examples, firstPlan, fitnessOf, kindInfo, trackLimits, vo2FromRace, workoutOf } from './model'
import { momentOf } from './moment'
import { pointerOf } from './pointers'
import { Typed } from './Typed'
import { kinds, lapM, mileM, type SavedWorkout, type TrackPlan, type Workout } from './types'
import { marks, rates, useBoard, type Rate } from './useBoard'
import { useKept, useWorkouts, type Kept } from './useWorkouts'
import {
    clockText,
    distanceText,
    halfMarathonM,
    lengthText,
    paceText,
    paceUnits,
    raceText,
    readLength,
    readRace,
    readRest,
    readTime,
    spanText,
    type PaceUnit,
} from './words'
import './track.css'

const paceNames = Object.keys(paceUnits) as PaceUnit[]
const races = [mileM, 3000, 5000, 10_000, halfMarathonM]
/** What a time over one distance says of another, by Riegel. */
const sameEffort = (seconds: number, from: number, to: number) => Math.round(seconds * (to / from) ** 1.06)

const clamp = (value: number, { low, high }: { low: number; high: number }) => Math.min(high, Math.max(low, value))
const inside = (value: number | undefined, { low, high }: { low: number; high: number }): value is number =>
    value !== undefined && value >= low && value <= high
const wholeOf = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : undefined)
/** The next whole step from a number that may lie between two. */
const stepped = (value: number, by: 1 | -1, size: number) =>
    (by > 0 ? Math.floor(value / size + 1.001) : Math.ceil(value / size - 1.001)) * size

/** Two plans that are the same workout, wherever on the track it starts. */
const sameWorkout = (a: TrackPlan, b: TrackPlan) =>
    (Object.keys(a) as (keyof TrackPlan)[]).every(key => key === 'startM' || a[key] === b[key])
const titleOf = (plan: TrackPlan, unit: Unit) => (plan.reps > 1 ? `${plan.reps} × ` : '') + lengthText(plan.repM, unit)

/** The whole workout, as wide as each part takes and as tall as it is fast. */
const Bars = memo(function Bars({ workout }: { workout: Workout }) {
    const fast = Math.min(100, Math.max(45, 35 + (workout.speed / workout.jog - 1) * 72))
    return workout.parts.map((part, i) => (
        <i
            key={i}
            data-fast={part.fast || undefined}
            style={{ flexGrow: part.seconds, height: `${part.fast ? fast : part.stand ? 14 : 30}%` }}
        />
    ))
})

interface Props {
    viewer: string
    group?: string
    unit: Unit
    loader: Loader
    demo: boolean
    back: ReactNode
}

export function Track({ viewer, group, unit, loader, demo, back }: Props) {
    const [kept, setKept] = useKept(viewer)
    const { plan, race, paceBy } = kept
    const { progress, failed } = useSeries(loader, viewer, viewer, group, 'run')
    const own = useMemo(() => fitnessOf(progress ?? null), [progress]),
        fitness = useMemo(
            () => fitnessOf(progress ?? null, race?.seconds ? { meters: race.meters, seconds: race.seconds } : null),
            [progress, race],
        ),
        /** Whether it is known by now what their runs say. */
        settled = !!progress || failed
    const workout = useMemo(() => workoutOf(plan, fitness), [plan, fitness]),
        pointer = useMemo(() => pointerOf(workout, unit), [workout, unit])
    const saved = useWorkouts(viewer, demo),
        open = saved.list.find(one => one.id === kept.open),
        dirty = !open || !sameWorkout(open.plan, plan)

    const [runner, setRunner] = useState(demo ? runnerOf(viewer) : undefined)
    useEffect(() => {
        if (demo) return
        let active = true
        const pick = (picked?: number) => active && setRunner(runnerOf(viewer, picked))
        // Any runner will do when the account does not load.
        loadAccount(viewer).then(
            ({ goal }) => pick(goal.runner),
            () => pick(),
        )
        return () => {
            active = false
        }
    }, [viewer, demo])

    const [view, setView] = useState<'plan' | 'run'>('plan')
    const [playing, setPlaying] = useState(false)
    const [rate, setRate] = useState<Rate>(8)
    const [list, setList] = useState<'menu' | 'kinds' | 'name'>()
    const [wrong, setWrong] = useState<string>()
    const [seconds, setSeconds] = useState(0)
    const ids = { menu: useId(), kinds: useId() }

    const page = useRef<HTMLElement>(null),
        scene = useRef<HTMLDivElement>(null),
        over = useRef<HTMLDivElement>(null),
        words = useRef<HTMLDivElement>(null),
        dock = useRef<HTMLElement>(null)
    const board = useMemo(() => ({ page, scene, over, words, dock }), [])
    const [covered, setCovered] = useState(false)
    useEffect(() => {
        // On a phone an open list lies over the track.
        const narrow = matchMedia('(max-width: 760px)'),
            look = () => setCovered(narrow.matches && (list === 'menu' || list === 'kinds'))
        look()
        narrow.addEventListener('change', look)
        return () => narrow.removeEventListener('change', look)
    }, [list])

    const shown = useRef(-2),
        strip = useRef<HTMLDivElement>(null)
    const { state, stage, seek, steady, time } = useBoard({
        ...{ board, runner, workout, view, playing, rate, covered, change },
        tick: seconds => {
            strip.current?.style.setProperty('--done', `${((seconds / workout.seconds) * 100).toFixed(3)}%`)
            const { key } = momentOf(workout, seconds, unit)
            if (key === shown.current) return
            shown.current = key
            setSeconds(seconds)
        },
        end: () => setPlaying(false),
    })
    const moment = momentOf(workout, Math.min(seconds, workout.seconds), unit)

    /** One change to the plan, from anywhere on the page. */
    function change(next: Partial<TrackPlan>) {
        setWrong(undefined)
        if (!playing && time.current > 0) seek(0)
        setKept(kept => ({ ...kept, plan: { ...kept.plan, ...next } }))
    }
    const keep = (next: Partial<Kept>) => setKept(kept => ({ ...kept, ...next }))
    function look(next: 'plan' | 'run') {
        setView(next)
        setList(undefined)
        if (next === 'plan') setPlaying(false)
    }
    function play() {
        if (!playing && seconds >= workout.seconds - 0.01) seek(0)
        if (!playing) look('run')
        setPlaying(!playing)
    }

    // ---- Lists that open in place
    const menuButton = useRef<HTMLButtonElement>(null),
        kindButton = useRef<HTMLButtonElement>(null)
    function shut() {
        const button = list === 'kinds' ? kindButton : menuButton
        setList(undefined)
        requestAnimationFrame(() => button.current?.focus({ preventScroll: true }))
    }
    // Safari gives no focus to a button that is clicked, so the key is heard on the whole page.
    const escape = useEffectEvent((event: KeyboardEvent) => {
        if (event.key === 'Escape' && !event.defaultPrevented) shut()
    })
    useEffect(() => {
        if (!list) return
        window.addEventListener('keydown', escape)
        return () => window.removeEventListener('keydown', escape)
    }, [list])
    function start(plan: TrackPlan, id: string | null) {
        seek(0)
        setKept(kept => ({ ...kept, plan, open: id }))
        shut()
    }

    // ---- The sentence
    const { reps, stand, restBy } = workout,
        perPace = paceUnits[paceBy].meters,
        paceNow = Math.round(perPace / workout.speed),
        paceOwn = Math.round(perPace / workout.own)
    const typed = { change, complain: setWrong }
    const restText = stand || restBy === 'time' ? clockText(plan.restSec) : lengthText(plan.restM, unit)
    const stepRest = (by: 1 | -1): Partial<TrackPlan> =>
        plan.stand || restBy === 'time'
            ? { restSec: clamp(stepped(plan.restSec, by, 15), trackLimits.restSec) }
            : { restM: clamp(stepped(plan.restM, by, 100), { low: 0, high: 1600 }) }
    const stepReps = (by: 1 | -1) => ({ reps: clamp(plan.reps + by, trackLimits.reps) })
    const stepRep = (by: 1 | -1) => ({ repM: clamp(stepped(plan.repM, by, 100), trackLimits.dragM) })
    /** The same rest the other way, to the nearest step. */
    const byTime = { restSec: Math.max(15, Math.round(workout.restSec / 15) * 15) },
        byDistance = { restM: Math.max(100, Math.round(workout.restM / 100) * 100) }

    const handle = (kind: 'rep' | 'rest', step: (by: 1 | -1) => Partial<TrackPlan>) => (event: React.KeyboardEvent) => {
        const by = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key] as 1 | -1 | undefined
        if (!by) return
        event.preventDefault()
        // From a stopped rest one step out is a jog again, as it is when it is dragged.
        change(kind === 'rest' && plan.stand && by > 0 ? { stand: false, ...(restBy === 'time' ? byTime : { restM: 100 }) } : step(by))
    }
    const restNow = stand ? `Rest ${restText}` : restBy === 'time' ? clockText(workout.restSec) : lengthText(workout.restM, unit)

    return (
        <section
            ref={page}
            className="track-page"
            aria-label="Track workout"
            data-view={view}
            data-covered={covered || undefined}
            data-flat={state === 'flat' || undefined}
        >
            {/* Everything that can be dragged here can also be typed, or set with the two sliders on it. */}
            <div ref={scene} className="track-scene" aria-hidden="true" data-away={state !== 'ready' || undefined} />
            <div className="track-fade" aria-hidden="true" />
            <div ref={over} className="track-over" hidden={state !== 'ready'}>
                {marks.map(({ name }) => (
                    <span key={name} className="track-mark" data-mark aria-hidden="true">
                        {name}
                    </span>
                ))}
                <i className="track-stem" data-stem="rep" />
                <span className="track-much" data-much="rep" aria-hidden="true">
                    {lengthText(workout.repM, unit)}
                </span>
                <button
                    type="button"
                    className="track-hold"
                    data-hold="rep"
                    role="slider"
                    aria-label="Length of a rep"
                    aria-valuemin={trackLimits.dragM.low}
                    aria-valuemax={trackLimits.dragM.high}
                    aria-valuenow={Math.round(workout.repM)}
                    aria-valuetext={lengthText(workout.repM, unit)}
                    onKeyDown={handle('rep', stepRep)}
                />
                <i className="track-stem" data-stem="rest" hidden={reps < 2} />
                <span className="track-much" data-much="rest" aria-hidden="true" hidden={reps < 2}>
                    {restNow}
                </span>
                <button
                    type="button"
                    className="track-hold"
                    data-hold="rest"
                    role="slider"
                    hidden={reps < 2}
                    aria-label="Rest between reps"
                    aria-valuemin={0}
                    aria-valuemax={1600}
                    aria-valuenow={Math.round(workout.restM)}
                    aria-valuetext={stand ? restNow : 'Jog ' + restNow}
                    onKeyDown={handle('rest', stepRest)}
                />
            </div>
            {state !== 'ready' && (
                <p className="track-wait" role="status">
                    {state === 'flat'
                        ? 'This browser cannot show the track in 3D. The numbers and the strip below work the same.'
                        : 'Drawing the track…'}
                </p>
            )}

            <div ref={words} className="track-words">
                <div className="track-back">{back}</div>
                <div className="track-title">
                    <h1>
                        <button
                            ref={menuButton}
                            type="button"
                            className="track-menu"
                            aria-expanded={list === 'menu'}
                            aria-controls={ids.menu}
                            onClick={() => {
                                if (view === 'run') look('plan')
                                setList(list === 'menu' ? undefined : 'menu')
                            }}
                        >
                            <span>{open?.name ?? 'Track workout'}</span>
                            <ChevronDown size={16} aria-hidden="true" />
                        </button>
                    </h1>
                    {!demo && view === 'plan' && !list && dirty && (
                        <button
                            type="button"
                            onClick={() => {
                                if (open) void saved.save(open.name, plan, open)
                                else setList('name')
                            }}
                        >
                            {open ? 'Save changes' : 'Save'}
                        </button>
                    )}
                    {!demo && view === 'plan' && !list && dirty && open && (
                        <button type="button" onClick={() => setList('name')}>
                            Save as new
                        </button>
                    )}
                </div>
                {view === 'run' ? (
                    <div className="track-now" data-easy={moment.easy || undefined}>
                        <b>{moment.title}</b>
                        <p className="track-clock">{moment.clock}</p>
                        <p>{moment.line}</p>
                    </div>
                ) : list === 'menu' ? (
                    <Menu
                        {...{ id: ids.menu, unit, saved, kept, keep, own: !!own, settled, change, start }}
                        current={open?.id}
                        wrong={wrong}
                        complain={setWrong}
                    />
                ) : (
                    <>
                        {list === 'name' && (
                            <SaveAs
                                first={open ? open.name + ' 2' : titleOf(plan, unit)}
                                save={async name => {
                                    const made = await saved.save(name, plan)
                                    if (!made) return
                                    keep({ open: made.id })
                                    setList(undefined)
                                }}
                                close={shut}
                            />
                        )}
                        <p className="track-say">
                            <Typed
                                {...typed}
                                label="Reps"
                                keys="numeric"
                                value={String(plan.reps)}
                                read={text => {
                                    const reps = wholeOf(text)
                                    return inside(reps, trackLimits.reps) ? { reps } : undefined
                                }}
                                step={stepReps}
                                wrong={`Type a number of reps from 1 to ${trackLimits.reps.high}.`}
                            />{' '}
                            <span>×</span>{' '}
                            <Typed
                                {...typed}
                                label="Length of a rep"
                                tone="fast"
                                value={lengthText(plan.repM, unit)}
                                read={text => {
                                    const repM = readLength(text, unit)
                                    return inside(repM, trackLimits.repM) ? { repM } : undefined
                                }}
                                step={stepRep}
                                wrong="Type a distance, such as 800 m or 1 mile."
                            />
                            <br className="track-wide" /> <span>at</span>{' '}
                            <Typed
                                {...typed}
                                label={`Pace, for ${paceUnits[paceBy].label}`}
                                value={clockText(paceNow)}
                                read={text => {
                                    const typed = readTime(text),
                                        lapSec = typed && (typed * lapM) / perPace
                                    return inside(lapSec, trackLimits.lapSec) ? { lapSec } : undefined
                                }}
                                // Up is faster.
                                step={by => ({ lapSec: clamp(((paceNow - by) * lapM) / perPace, trackLimits.lapSec) })}
                                wrong="Type a time, such as 1:35."
                            />{' '}
                            <button
                                type="button"
                                title="Switch between a lap, a mile and a km"
                                onClick={() => keep({ paceBy: paceNames[(paceNames.indexOf(paceBy) + 1) % paceNames.length] })}
                            >
                                {paceUnits[paceBy].label}
                            </button>
                            <br />
                            {reps > 1 && (
                                <>
                                    <span>then</span>{' '}
                                    <button
                                        type="button"
                                        title="Switch between a light jog and a stopped rest"
                                        onClick={() => change(plan.stand ? { stand: false } : { stand: true, ...byTime })}
                                    >
                                        {plan.stand ? 'rest' : 'jog'}
                                    </button>{' '}
                                    <Typed
                                        {...typed}
                                        label="Rest between reps, as a time or a distance to jog"
                                        tone="rest"
                                        value={restText}
                                        read={text => readRest(text, plan, unit)}
                                        step={stepRest}
                                        wrong="Type a distance or a time, such as 400 m or 1:30."
                                    />
                                    {!plan.stand && (
                                        <button
                                            type="button"
                                            className="track-by"
                                            onClick={() =>
                                                change(
                                                    restBy === 'time'
                                                        ? { restBy: 'distance', ...byDistance }
                                                        : { restBy: 'time', ...byTime },
                                                )
                                            }
                                        >
                                            {restBy === 'time' ? 'by distance' : 'by time'}
                                        </button>
                                    )}
                                </>
                            )}
                        </p>
                        <p role="alert" className="track-wrong">
                            {wrong}
                        </p>
                        <p className="track-sum">
                            <Typed
                                {...typed}
                                label={`Length of the whole workout in ${unit === 'mi' ? 'miles' : 'kilometers'}`}
                                keys="decimal"
                                value={distance(workout.lengthM, unit).toFixed(1)}
                                read={text => {
                                    const all = Number(text.replace(',', '.')) * (unit === 'mi' ? mileM : 1000)
                                    return all > 0 && all < 80_000
                                        ? {
                                              reps: clamp(
                                                  Math.round((all + workout.restM) / (workout.repM + workout.restM)),
                                                  trackLimits.reps,
                                              ),
                                          }
                                        : undefined
                                }}
                                step={stepReps}
                                wrong={`Type a number of ${unit === 'mi' ? 'miles, such as 5' : 'kilometers, such as 8'}.`}
                            />{' '}
                            {unit} in all, <b>{spanText(workout.seconds)}</b>, <b>{distanceText(workout.hardM, unit)}</b> of it fast
                        </p>
                        <div className="track-kind">
                            <button
                                ref={kindButton}
                                type="button"
                                className="track-menu"
                                aria-expanded={list === 'kinds'}
                                aria-controls={ids.kinds}
                                onClick={() => setList(list === 'kinds' ? undefined : 'kinds')}
                            >
                                {kindInfo[workout.kindNow].name}
                                <ChevronDown size={14} aria-hidden="true" />
                            </button>
                            {workout.known && (
                                <span>
                                    {paceNow !== paceOwn ? (
                                        <>
                                            your pace is {clockText(paceOwn)}{' '}
                                            <button type="button" onClick={() => change({ lapSec: null, kind: workout.kindNow })}>
                                                Use it
                                            </button>
                                        </>
                                    ) : (
                                        <button type="button" title="Change where your paces come from" onClick={() => setList('menu')}>
                                            {race?.seconds
                                                ? `from your ${raceText(race.meters, unit)} in ${clockText(race.seconds)}`
                                                : 'from your hard runs'}
                                        </button>
                                    )}
                                </span>
                            )}
                        </div>
                        {list === 'kinds' ? (
                            <div id={ids.kinds} className="track-list" role="group" aria-label="Kind of workout">
                                {kinds.map(kind => (
                                    <button
                                        key={kind}
                                        type="button"
                                        aria-pressed={plan.kind === kind}
                                        onClick={() => {
                                            change({ kind })
                                            shut()
                                        }}
                                    >
                                        {kindInfo[kind].name}
                                        {workout.known && (
                                            <small>
                                                {paceText(kindInfo[kind].speed(workout.vo2), paceBy)} {paceUnits[paceBy].label}
                                            </small>
                                        )}
                                    </button>
                                ))}
                                <button
                                    type="button"
                                    aria-pressed={!plan.kind}
                                    onClick={() => {
                                        change({ kind: null })
                                        shut()
                                    }}
                                >
                                    Let Split tell
                                    <small>{kindInfo[workout.guess].name}</small>
                                </button>
                            </div>
                        ) : (
                            <div className="track-tip" aria-live="polite">
                                {pointer ? (
                                    <>
                                        <p>{pointer.text}</p> <p className="track-source">{pointer.source}</p>
                                        {pointer.fix && (
                                            <button type="button" onClick={() => change(pointer.fix!.change)}>
                                                {pointer.fix.label}
                                            </button>
                                        )}
                                    </>
                                ) : (
                                    settled && (
                                        <>
                                            <p>Split needs a hard run of the last 90 days, or a race, to know your paces.</p>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    if (!race) keep({ race: { meters: 5000, seconds: null } })
                                                    setList('menu')
                                                }}
                                            >
                                                Type a race
                                            </button>
                                        </>
                                    )
                                )}
                            </div>
                        )}
                    </>
                )}
            </div>
            <div className="track-top" role="group" aria-label="View">
                {(['plan', 'run'] as const).map(name => (
                    <button key={name} type="button" className="track-pick" aria-pressed={view === name} onClick={() => look(name)}>
                        {name === 'plan' ? 'Plan' : 'Run'}
                    </button>
                ))}
            </div>

            <section ref={dock} className="track-dock" aria-label="The whole workout">
                <div className="track-row">
                    <button type="button" className="track-play" aria-label={playing ? 'Pause' : 'Play the workout'} onClick={play}>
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
                    <div
                        ref={strip}
                        className="track-strip"
                        style={
                            {
                                '--done': `${((Math.min(time.current, workout.seconds) / workout.seconds) * 100).toFixed(3)}%`,
                            } as CSSProperties
                        }
                    >
                        <div className="track-bars" aria-hidden="true">
                            <Bars workout={workout} />
                        </div>
                        <div className="track-bars" data-done aria-hidden="true">
                            <Bars workout={workout} />
                        </div>
                        <input
                            type="range"
                            min={0}
                            max={1}
                            step="any"
                            aria-label="Place in the workout"
                            aria-valuetext={moment.spoken}
                            value={Math.min(1, seconds / workout.seconds)}
                            onChange={event => seek(Number(event.target.value) * workout.seconds)}
                            onKeyDown={event => {
                                const by = { ArrowRight: 10, ArrowUp: 10, ArrowLeft: -10, ArrowDown: -10 }[event.key]
                                if (!by) return
                                event.preventDefault()
                                seek(Math.min(workout.seconds, Math.max(0, time.current + by)))
                            }}
                        />
                    </div>
                    <div className="track-end">
                        {view === 'plan' ? (
                            <>
                                <button type="button" aria-label="One rep less" disabled={reps <= 1} onClick={() => change(stepReps(-1))}>
                                    <Minus size={20} aria-hidden="true" />
                                </button>
                                <button
                                    type="button"
                                    aria-label="One rep more"
                                    disabled={reps >= trackLimits.reps.high}
                                    onClick={() => change(stepReps(1))}
                                >
                                    <Plus size={20} aria-hidden="true" />
                                </button>
                            </>
                        ) : (
                            <div role="group" aria-label="Playback speed">
                                {rates.map(option => (
                                    <button
                                        key={option}
                                        type="button"
                                        className="track-pick"
                                        aria-pressed={rate === option}
                                        title={`The whole workout in ${spanText(workout.seconds / option)}`}
                                        onClick={() => {
                                            setRate(option)
                                            steady()
                                        }}
                                    >
                                        {option}×
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
                <div className="track-foot">
                    <p role="status" data-problem={saved.problem ? '' : undefined}>
                        {saved.problem ??
                            (view === 'run' || seconds > 0
                                ? `${clockText(seconds)} of ${clockText(workout.seconds)}`
                                : stage
                                  ? 'Drag along the track to mark a rep.'
                                  : '')}
                    </p>
                    <p>Paces are estimates.</p>
                </div>
            </section>
        </section>
    )
}

/** The name for a new saved workout. */
function SaveAs({ first, save, close }: { first: string; save: (name: string) => Promise<void>; close: () => void }) {
    const [name, setName] = useState(first),
        [busy, setBusy] = useState(false)
    return (
        <form
            className="track-save"
            onSubmit={event => {
                event.preventDefault()
                if (!name.trim() || busy) return
                setBusy(true)
                void save(name.trim()).finally(() => setBusy(false))
            }}
        >
            <input
                aria-label="Name of the workout"
                maxLength={60}
                value={name}
                autoComplete="off"
                ref={box => box?.focus({ preventScroll: true })}
                onFocus={event => event.target.select()}
                onChange={event => setName(event.target.value)}
            />
            <button type="submit" disabled={!name.trim() || busy}>
                Save
            </button>
            <button type="button" onClick={close}>
                Cancel
            </button>
        </form>
    )
}

/** What they saved, some to try, where their paces come from, and the field. */
function Menu({
    id,
    unit,
    saved,
    kept,
    keep,
    own,
    settled,
    change,
    start,
    current,
    wrong,
    complain,
}: {
    id: string
    unit: Unit
    saved: ReturnType<typeof useWorkouts>
    kept: Kept
    keep: (next: Partial<Kept>) => void
    /** Whether their runs say something about them. */
    own: boolean
    settled: boolean
    change: (next: Partial<TrackPlan>) => void
    start: (plan: TrackPlan, id: string | null) => void
    current?: string
    wrong?: string
    complain: (wrong: string | undefined) => void
}) {
    const { plan, race } = kept
    const [gone, setGone] = useState<SavedWorkout>()
    /** One the formulas can judge. */
    const judged = (meters: number, seconds: number) =>
        vo2FromRace(meters, seconds) === null ? undefined : { race: { meters, seconds: Math.round(seconds) } }
    const over = (meters: number) =>
        !inside(meters, trackLimits.raceM)
            ? undefined
            : race?.seconds
              ? judged(meters, sameEffort(race.seconds, race.meters, meters))
              : { race: { meters, seconds: null } }
    const typed = { change: keep, complain }
    return (
        <div id={id} className="track-list">
            {saved.list.length > 0 && (
                <div role="group" aria-label="Your workouts">
                    <h2>Your workouts</h2>
                    {saved.list.map(one => (
                        <div key={one.id} className="track-saved">
                            <button type="button" aria-pressed={one.id === current} onClick={() => start(one.plan, one.id)}>
                                {one.name}
                                {one.name !== titleOf(one.plan, unit) && <small>{titleOf(one.plan, unit)}</small>}
                            </button>
                            <button
                                type="button"
                                aria-label={`Delete ${one.name}`}
                                onClick={() => {
                                    void saved.remove(one).then(done => {
                                        if (!done) return
                                        setGone(one)
                                        if (one.id === current) keep({ open: null })
                                    })
                                }}
                            >
                                <Trash2 size={16} aria-hidden="true" />
                            </button>
                        </div>
                    ))}
                </div>
            )}
            {gone && (
                <p role="status">
                    {gone.name} is deleted.{' '}
                    <button
                        type="button"
                        onClick={() => {
                            setGone(undefined)
                            void saved.save(gone.name, gone.plan)
                        }}
                    >
                        Undo
                    </button>
                </p>
            )}
            <div role="group" aria-label="Examples">
                <h2>{saved.list.length ? 'Examples' : 'Try one'}</h2>
                {examples.map(one => (
                    <button key={one.name} type="button" onClick={() => start({ ...firstPlan, ...one.plan, field: plan.field }, null)}>
                        {one.name}
                        <small>{kindInfo[one.kind].name}</small>
                    </button>
                ))}
            </div>
            <h2>Your paces</h2>
            {race ? (
                <p className="track-from">
                    They come from a{' '}
                    <Typed
                        {...typed}
                        label="Distance of a recent race"
                        value={raceText(race.meters, unit)}
                        read={text => {
                            const meters = readRace(text, unit)
                            return meters === undefined ? undefined : over(meters)
                        }}
                        step={by => {
                            const next = by > 0 ? races.find(m => m > race.meters + 1) : races.findLast(m => m < race.meters - 1)
                            return next === undefined ? undefined : over(next)
                        }}
                        wrong="Type a race from a mile to a half marathon, such as 5 km."
                    />{' '}
                    race in{' '}
                    <Typed
                        {...typed}
                        label="Time of that race"
                        value={race.seconds ? clockText(race.seconds) : ''}
                        read={text => {
                            const seconds = readTime(text)
                            return seconds === undefined ? undefined : judged(race.meters, seconds)
                        }}
                        step={by => (race.seconds ? judged(race.meters, race.seconds + 5 * by) : undefined)}
                        wrong="Type the time of the race, such as 19:20 or 1:32:00."
                    />
                    .{' '}
                    <button type="button" onClick={() => keep({ race: null })}>
                        {own ? 'Use your runs' : 'Remove it'}
                    </button>
                </p>
            ) : (
                <p className="track-from">
                    {own
                        ? 'They come from the hardest parts of your runs in the last 90 days. '
                        : settled
                          ? 'Your runs of the last 90 days do not show them yet. '
                          : ''}
                    <button type="button" onClick={() => keep({ race: { meters: 5000, seconds: null } })}>
                        Type a race
                    </button>
                </p>
            )}
            <p role="alert" className="track-wrong">
                {wrong}
            </p>
            <p className="track-from">
                The field is set for{' '}
                <button type="button" onClick={() => change({ field: plan.field === 'soccer' ? 'football' : 'soccer' })}>
                    {plan.field}
                </button>
                .
            </p>
        </div>
    )
}
