import { useContext, useEffect, useId, useMemo, useState, type CSSProperties, type PointerEvent, type KeyboardEvent } from 'react'
import { align, axisAt, domain, nearest, paceScale, positions, ticks, timeAt, type Alignment, type TracePoint } from './analysis/align'
import { formChange, type FormChange } from './analysis/form'
import { layRoute } from './analysis/routeView'
import { disciplineOf, profiles } from './analysis/sports'
import { metric } from './chartTheme'
import type { Recording } from './client'
import type { Athlete, NormalizedActivity } from './data'
import { MethodLink } from './MethodLink'
import { distance, duration, isRun, localDay, metersPerUnit, type Unit } from './metrics'
import { kindOf, OwnRaces } from './ownRaces'
import type { Race } from './races'
import { RouteMap } from './RouteMap'
import { ShoeLine } from './ShoeLine'
import { color, formatDay, lengthText, Segments } from './ui'
import './workout.css'

export type StreamLoader = (id: string) => Promise<Recording>
export interface Candidate {
    item: NormalizedActivity
    person: Athlete
}
/** The athlete's other workouts over the same route as the one given. */
export type SameRouteLoader = (id: string) => Promise<NormalizedActivity[]>

/** The recording of one workout. It is undefined while loading. */
function useStreams(id: string | undefined, load: StreamLoader | null) {
    const [result, setResult] = useState<{ id: string; recording?: Recording }>()
    const [attempt, setAttempt] = useState(0)
    useEffect(() => {
        if (!id || !load) return
        let active = true
        load(id)
            .then(recording => {
                if (active) setResult({ id, recording })
            })
            .catch(() => {
                if (active) setResult({ id })
            })
        return () => {
            active = false
        }
    }, [id, load, attempt])
    const current = result && result.id === id ? result : undefined
    return {
        streams: current?.recording?.streams,
        segments: current?.recording?.segments,
        ends: current?.recording?.ends,
        failed: !!current && !current.recording,
        retry: () => {
            setResult(undefined)
            setAttempt(attempt + 1)
        },
    }
}

/** Empty until found. The group is an extra, so a failure only leaves it out. */
function useSameRoute(id: string, load: SameRouteLoader | undefined) {
    const [result, setResult] = useState<{ id: string; items: NormalizedActivity[] }>()
    useEffect(() => {
        if (!load) return
        let active = true
        load(id)
            .then(items => {
                if (active) setResult({ id, items })
            })
            .catch(() => {})
        return () => {
            active = false
        }
    }, [id, load])
    return load && result?.id === id ? result.items : []
}

interface Series {
    name: string
    color?: string
    dashed: boolean
    points: TracePoint[]
    item: NormalizedActivity
}

export interface Quantity {
    key: 'pace' | 'hr' | 'altitude'
    label: string
    unit: string
    color: string
    read: (point: TracePoint) => number | null
    format: (value: number) => string
    /** A lower number is drawn higher, so that faster is higher. */
    inverted?: boolean
    area?: boolean
    trim?: number
    span: number
    steps: number[]
    empty: string
    /** The whole workout in one number, shown while nothing is inspected. */
    summary: (item: NormalizedActivity) => string | null
}

/** The traces of a workout, and what each says when there is nothing to draw. */
export function quantities(item: NormalizedActivity, unit: Unit, person?: Athlete): Quantity[] {
    const scale = paceScale(profiles[disciplineOf[item.sport]].paceUnit, unit)
    const metersPerHeight = unit === 'mi' ? 0.3048 : 1
    const height = unit === 'mi' ? 'ft' : 'm'
    return [
        {
            key: 'pace',
            label: scale.name,
            unit: scale.suffix,
            color: metric.pace,
            read: point => (point.paceSecPerKm === null ? null : scale.value(point.paceSecPerKm)),
            format: scale.format,
            inverted: scale.fasterIsLower,
            trim: 0.02,
            span: scale.minSpan,
            steps: scale.steps,
            empty: `No ${scale.name.toLowerCase()} recorded. A GPS watch or foot pod fills this.`,
            summary: workout => {
                const seconds = workout.avgPaceSecPerKm ?? (workout.distanceM ? (workout.durationSec * 1000) / workout.distanceM : null)
                return seconds === null ? null : 'avg ' + scale.format(scale.value(seconds))
            },
        },
        {
            key: 'hr',
            label: 'Heart rate',
            unit: 'bpm',
            color: metric.hr,
            read: point => point.hr,
            format: value => String(Math.round(value)),
            span: 30,
            steps: [5, 10, 20, 40],
            empty: person?.hidden?.includes('heartRate')
                ? `${person.name} does not share heart rate.`
                : 'No heart rate recorded. A chest strap or optical sensor fills this.',
            summary: workout => (workout.avgHr === undefined ? null : 'avg ' + Math.round(workout.avgHr)),
        },
        {
            key: 'altitude',
            label: 'Elevation',
            unit: height,
            color: metric.elevation,
            read: point => (point.altitudeM === null ? null : point.altitudeM / metersPerHeight),
            format: value => String(Math.round(value)),
            area: true,
            span: 40 / metersPerHeight,
            steps: [10, 20, 50, 100, 200, 500, 1000, 2000],
            empty: 'No elevation recorded. A watch with GPS or a barometer fills this.',
            summary: workout => (workout.elevationGainM === undefined ? null : '+' + Math.round(workout.elevationGainM / metersPerHeight)),
        },
    ]
}

/** Path data in a 1000 by 100 box. A null value lifts the pen. */
function paths(points: TracePoint[], quantity: Quantity, xOf: (x: number) => number, yOf: (value: number) => number) {
    const runs: [number, number][][] = [[]]
    for (const point of points) {
        const value = quantity.read(point)
        if (value === null) runs.push([])
        else runs.at(-1)!.push([+(xOf(point.x) * 10).toFixed(2), +yOf(value).toFixed(2)])
    }
    const drawn = runs.flatMap(run => {
        const [first] = run,
            last = run.at(-1)
        return first && last ? [{ run, first, last }] : []
    })
    const through = (run: [number, number][]) => run.map(([x, y]) => `L${x} ${y}`).join('')
    return {
        // The zero-length step keeps a lone point visible.
        line: drawn.map(({ run, first }) => `M${first.join(' ')}h0${through(run.slice(1))}`).join(''),
        area: drawn.map(({ run, first, last }) => `M${first[0]} 100${through(run)}L${last[0]} 100Z`).join(''),
    }
}

function chart(quantity: Quantity, series: Series[], max: number) {
    const values = series.flatMap(line => line.points.flatMap(point => quantity.read(point) ?? []))
    if (!values.length) return null
    const [low, high] = domain(values, { trim: quantity.trim, span: quantity.span })
    const xOf = (x: number) => (max ? (x / max) * 100 : 0)
    const yOf = (value: number) => ((quantity.inverted ? value - low : high - value) / (high - low)) * 100
    // Ticks near an edge would have their labels cut in half.
    const margin = (high - low) * 0.08
    return {
        xOf,
        yOf,
        ticks: ticks(low + margin, high - margin, quantity.steps, 3),
        lines: series.map(line => paths(line.points, quantity, xOf, yOf)),
    }
}

const tone = (value: string, style: CSSProperties = {}) => ({ ...style, '--tone': value }) as CSSProperties
const within = (percent: number) => Math.max(0, Math.min(100, percent))
/** Keeps a label placed at `percent` inside its row. */
const placed = (percent: number): CSSProperties => ({ left: percent + '%', transform: `translateX(-${percent}%)` })

function Swatch({ color, dashed }: { color: string; dashed: boolean }) {
    return <i aria-hidden="true" className={dashed ? 'wd-swatch dashed' : 'wd-swatch'} style={tone(color)} />
}

function Panel({
    quantity,
    series,
    drawing,
    cursor,
}: {
    quantity: Quantity
    series: Series[]
    drawing: ReturnType<typeof chart>
    cursor: number | null
}) {
    const compared = series.length > 1
    const stroke = (line: Series, i: number) => line.color ?? (i ? 'var(--muted)' : quantity.color)
    const at =
        cursor === null
            ? []
            : series.map(line => {
                  const point = nearest(line.points, cursor)
                  return point ? quantity.read(point) : null
              })
    return (
        <div className="wd-panel">
            <div className="wd-head">
                <h4 className="micro">{quantity.label}</h4>
                {drawing && (
                    <span className="wd-unit">
                        {quantity.unit}
                        {quantity.inverted && ' · faster is higher'}
                    </span>
                )}
                {drawing && (
                    <span className="wd-values">
                        {series.map((line, i) => {
                            const value = at[i]
                            const text =
                                cursor === null
                                    ? quantity.summary(line.item)
                                    : value === undefined || value === null
                                      ? null
                                      : quantity.format(value)
                            return (
                                <span key={i}>
                                    {compared && (
                                        <>
                                            <Swatch color={stroke(line, i)} dashed={line.dashed} />
                                            <span className="sr-only">{line.name}: </span>
                                        </>
                                    )}
                                    <span className={cursor === null ? 'wd-summary' : undefined}>{text ?? '—'}</span>
                                </span>
                            )
                        })}
                    </span>
                )}
            </div>
            {!drawing ? (
                <p className="wd-empty">{quantity.empty}</p>
            ) : (
                <div className="wd-plot">
                    {drawing.ticks.map(tick => (
                        <span key={tick} className="wd-tick" style={{ top: drawing.yOf(tick) + '%' }}>
                            <span>{quantity.format(tick)}</span>
                        </span>
                    ))}
                    <div className="wd-area">
                        <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
                            {drawing.lines.map((path, i) => {
                                const line = series[i]
                                return (
                                    line && (
                                        <g key={i} style={tone(stroke(line, i))}>
                                            {quantity.area && i === 0 && <path className="wd-fill" d={path.area} />}
                                            <path className={line.dashed ? 'wd-line dashed' : 'wd-line'} d={path.line} />
                                        </g>
                                    )
                                )
                            })}
                        </svg>
                        {cursor !== null && (
                            <>
                                <span className="wd-cross" style={{ left: drawing.xOf(cursor) + '%' }} />
                                {at.map(
                                    (value, i) =>
                                        value !== null &&
                                        series[i] && (
                                            <span
                                                key={i}
                                                className="wd-dot"
                                                style={tone(stroke(series[i], i), {
                                                    left: drawing.xOf(cursor) + '%',
                                                    top: within(drawing.yOf(value)) + '%',
                                                })}
                                            />
                                        ),
                                )}
                            </>
                        )}
                    </div>
                </div>
            )}
        </div>
    )
}

/** How positions along the shared axis read. */
function axisText(by: Alignment, meters: boolean, unit: Unit) {
    const per = by === 'percent' ? 1 : meters ? 1 : unit === 'mi' ? 1609.344 : 1000
    const suffix = by === 'percent' ? '%' : meters ? ' m' : ' ' + unit
    return {
        labels(max: number) {
            if (by === 'percent') return [0, 25, 50, 75, 100].map(value => ({ at: value, text: value + '%' }))
            const steps = meters ? [25, 50, 100, 200, 500, 1000, 2000, 5000] : [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100]
            return ticks(0, max / per, steps, 5).map(value => ({
                at: max ? ((value * per) / max) * 100 : 0,
                text: +value.toFixed(1) + suffix,
            }))
        },
        position: (x: number) =>
            by === 'percent' ? Math.round(x) + '%' : meters ? Math.round(x) + ' m' : distance(x, unit).toFixed(2) + suffix,
    }
}

function optionText({ item }: Candidate, unit: Unit, races: Race[]) {
    return [
        formatDay(localDay(item)),
        kindOf(item, races),
        item.distanceM === undefined ? null : lengthText(item.distanceM, unit),
        duration(item.durationSec),
    ]
        .filter(Boolean)
        .join(' · ')
}

const formRows = [
    { key: 'cadence', label: 'Cadence', unit: 'spm', scale: 1, digits: 0 },
    { key: 'contactMs', label: 'Ground contact', unit: 'ms', scale: 1, digits: 0 },
    { key: 'verticalOscillationMm', label: 'Vertical oscillation', unit: 'cm', scale: 0.1, digits: 1 },
] as const

const signed = (value: number, digits: number) => {
    const text = Math.abs(value).toFixed(digits)
    return Number(text) === 0 ? 'Same' : (value > 0 ? '+' : '−') + text
}

/** The first quarter of a long effort beside the last. Quiet, since it is detail. */
function Form({ change, item, unit }: { change: FormChange; item: NormalizedActivity; unit: Unit }) {
    const titleId = useId()
    const scale = paceScale(profiles[disciplineOf[item.sport]].paceUnit, unit)
    const rows = formRows.flatMap(row => {
        const first = change.first[row.key]
        const last = change.last[row.key]
        if (first === undefined || last === undefined) return []
        const read = (value: number) => (value * row.scale).toFixed(row.digits)
        const [from, to] = [read(first), read(last)]
        return [{ label: row.label, unit: row.unit, from, to, delta: signed(Number(to) - Number(from), row.digits) }]
    })
    const [from, to] = [scale.value(change.first.paceSecPerKm), scale.value(change.last.paceSecPerKm)]
    const slower = Math.round(Math.abs(to - from))
    const pace = {
        label: scale.name,
        unit: scale.suffix,
        from: scale.format(from),
        to: scale.format(to),
        delta: !scale.fasterIsLower ? signed(to - from, 1) : !slower ? 'Same' : slower + (to > from ? ' s slower' : ' s faster'),
    }
    return (
        <section className="wd-form" aria-labelledby={titleId}>
            <h3 id={titleId} className="micro">
                Form, first and last quarter
            </h3>
            {!rows.length ? (
                <p className="wd-empty">No cadence or running dynamics to compare. A foot pod or chest strap fills this.</p>
            ) : (
                <table>
                    <thead>
                        <tr>
                            <th>
                                <span className="sr-only">Measure</span>
                            </th>
                            <th>First 25%</th>
                            <th>Last 25%</th>
                            <th>Change</th>
                        </tr>
                    </thead>
                    <tbody>
                        {[pace, ...rows].map(row => (
                            <tr key={row.label}>
                                <th scope="row">
                                    {row.label} <span>{row.unit}</span>
                                </th>
                                <td>{row.from}</td>
                                <td>{row.to}</td>
                                <td>{row.delta}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
            <MethodLink id="form" about="form" />
        </section>
    )
}

/** Stacked pace, heart rate and elevation for one workout, or two laid over each other. */
export function WorkoutTraces({
    item,
    person,
    unit,
    others = [],
    load,
    sameRoute,
    own,
}: {
    item: NormalizedActivity
    person: Athlete
    unit: Unit
    /** Workouts that may be compared with this one. */
    others?: Candidate[]
    /** Null when there is nowhere to read recordings from. Keep it the same function between renders. */
    load: StreamLoader | null
    /** Given only for the viewer's own workouts. Keep it the same function between renders. */
    sameRoute?: SameRouteLoader
    /** A stored workout of the viewer's own, which has a pair of shoes to choose. */
    own?: boolean
}) {
    const titleId = useId(),
        races = useContext(OwnRaces)
    const [choice, setChoice] = useState<Alignment>('distance')
    const [compareId, setCompareId] = useState('')
    const [cursor, setCursor] = useState<number | null>(null)

    const discipline = disciplineOf[item.sport]
    const profile = profiles[discipline]
    const routed = useSameRoute(item.id, sameRoute)
    // Only workouts of one discipline share a pace axis.
    const comparable = (workout: NormalizedActivity) => workout.id !== item.id && disciplineOf[workout.sport] === discipline
    const onRoute = routed.filter(comparable).map(workout => ({ item: workout, person }))
    const elsewhere = others.filter(other => comparable(other.item) && !onRoute.some(same => same.item.id === other.item.id))
    const candidates = [...onRoute, ...elsewhere]
    const groups = [
        { key: 'route', label: 'Same route', options: onRoute },
        ...[...new Map(elsewhere.map(candidate => [candidate.person.id, candidate.person])).values()]
            .sort((a, b) => Number(b.id === person.id) - Number(a.id === person.id))
            .map(athlete => ({
                key: athlete.id,
                label: athlete.name,
                options: elsewhere.filter(candidate => candidate.person.id === athlete.id),
            })),
    ].filter(group => group.options.length)
    const other = candidates.find(candidate => candidate.item.id === compareId)
    const first = useStreams(item.id, load)
    const second = useStreams(other?.item.id, load)

    const hasSpeed = !first.streams || first.streams.some(sample => sample.speedMps !== undefined)
    const by: Alignment = hasSpeed ? choice : 'percent'
    const sameAthlete = !other || other.person.id === person.id
    const ownName = !other || !sameAthlete ? person.name : 'This workout'
    const comparedName = !other ? '' : sameAthlete ? formatDay(localDay(other.item)) : other.person.name

    const aligned = useMemo(() => first.streams && align(first.streams, by, profile.maxSpeedMps), [first.streams, by, profile])
    const track = useMemo(() => layRoute(first.segments), [first.segments])
    const axisOf = useMemo(() => positions(first.streams ?? [], by, profile.maxSpeedMps), [first.streams, by, profile])
    const compared = useMemo(() => second.streams && align(second.streams, by, profile.maxSpeedMps), [second.streams, by, profile])

    const series: Series[] = !aligned
        ? []
        : [
              { name: ownName, color: sameAthlete ? undefined : color(person), dashed: false, points: aligned, item },
              ...(other && compared
                  ? [
                        {
                            name: comparedName,
                            color: sameAthlete ? undefined : color(other.person),
                            dashed: true,
                            points: compared,
                            item: other.item,
                        },
                    ]
                  : []),
          ]
    const max = by === 'percent' ? 100 : Math.max(0, ...series.map(line => line.points.at(-1)?.x ?? 0))
    const form = useMemo(() => first.streams && formChange(first.streams, profile), [first.streams, profile])
    const list = useMemo(() => quantities(item, unit, person), [item, unit, person])
    const drawings = list.map(quantity => chart(quantity, series, max))
    const inspectable = drawings.some(Boolean)
    const axis = axisText(by, profile.paceUnit === 'per_100m', unit)
    const at = inspectable && cursor !== null ? Math.min(cursor, max) : null

    const [begun, ended] = [first.streams?.[0], first.streams?.at(-1)]
    const elapsed = begun && ended ? ended.elapsedSec - begun.elapsedSec : 0
    const position =
        at === null ? null : axis.position(at) + (by === 'percent' && !other && elapsed ? ' · ' + duration((at / 100) * elapsed) : '')
    const spoken =
        at === null
            ? 'Not inspecting'
            : [
                  position,
                  ...list.flatMap((quantity, i) =>
                      !drawings[i]
                          ? []
                          : series.map(line => {
                                const point = nearest(line.points, at)
                                const value = point ? quantity.read(point) : null
                                return (
                                    (series.length > 1 ? line.name + ' ' : '') +
                                    quantity.label.toLowerCase() +
                                    ' ' +
                                    (value === null ? 'none' : quantity.format(value) + ' ' + quantity.unit)
                                )
                            }),
                  ),
              ].join(', ')

    // The same reading for this workout alone, as text beside its route.
    const here = at === null || !aligned ? undefined : nearest(aligned, at)
    const readout =
        here &&
        [
            position,
            ...list.flatMap(quantity => {
                const value = quantity.read(here)
                return value === null ? [] : quantity.format(value) + ' ' + quantity.unit
            }),
        ].join(' · ')

    function inspect(event: PointerEvent<HTMLDivElement>) {
        const box = event.currentTarget.getBoundingClientRect()
        setCursor((within(((event.clientX - box.left) / box.width) * 100) / 100) * max)
    }

    function step(event: KeyboardEvent<HTMLDivElement>) {
        // Escape leaves the reading first, and closes the dialog only when there is none.
        if (event.key === 'Escape') {
            if (at === null) return
            event.preventDefault()
            return setCursor(null)
        }
        const now = at ?? 0
        const small = max / (event.shiftKey ? 20 : 200)
        const next: Record<string, number> = {
            ArrowLeft: now - small,
            ArrowDown: now - small,
            ArrowRight: now + small,
            ArrowUp: now + small,
            PageDown: now - max / 10,
            PageUp: now + max / 10,
            Home: 0,
            End: max,
        }
        const target = next[event.key]
        if (target === undefined) return
        event.preventDefault()
        setCursor(Math.max(0, Math.min(max, target)))
    }

    const notes = [
        other &&
            by === 'distance' &&
            compared?.length === 0 &&
            'The second workout has no speed, so it cannot be aligned by distance. Choose % of duration.',
        other && second.streams?.length === 0 && 'The second workout has no recording.',
        (item.treadmill || other?.item.treadmill) && 'Treadmill pace is the watch’s own estimate.',
        (item.climbAdjusted || item.climbFixed) && 'The elevation graph shows the heights as recorded.',
    ].filter(note => typeof note === 'string')

    return (
        <>
            {own && isRun(item.sport) && <ShoeLine viewer={person.id} run={item.id} day={localDay(item)} unit={unit} />}
            {track && (
                <RouteMap
                    track={track}
                    streams={first.streams!}
                    quantities={list}
                    maxSpeedMps={profile.maxSpeedMps}
                    ends={first.ends ?? 'hidden'}
                    laps={item.laps}
                    every={
                        profile.paceUnit === 'per_100m' ? undefined : { meters: metersPerUnit[unit], name: unit === 'mi' ? 'mile' : 'km' }
                    }
                    time={at === null ? null : (timeAt(axisOf, at) ?? null)}
                    readout={readout ?? null}
                    inspect={time => setCursor(time === null ? null : axisAt(axisOf, time))}
                />
            )}
            <section className="wd" aria-labelledby={titleId}>
                <div className="wd-bar">
                    <h3 id={titleId} className="micro">
                        Traces
                    </h3>
                    {aligned && hasSpeed && (
                        <Segments
                            label="Align by"
                            selected={by}
                            options={
                                [
                                    ['distance', 'Distance'],
                                    ['percent', '% of duration'],
                                ] as const
                            }
                            select={next => {
                                setChoice(next)
                                setCursor(null)
                            }}
                        />
                    )}
                    {!!first.streams?.length && candidates.length > 0 && (
                        <select
                            aria-label="Compare with"
                            value={other ? compareId : ''}
                            onChange={event => {
                                setCompareId(event.target.value)
                                setCursor(null)
                            }}
                        >
                            <option value="">{other ? 'No comparison' : 'Compare with…'}</option>
                            {groups.map(group => (
                                <optgroup key={group.key} label={group.label}>
                                    {group.options.map(candidate => (
                                        <option key={candidate.item.id} value={candidate.item.id}>
                                            {optionText(candidate, unit, races)}
                                        </option>
                                    ))}
                                </optgroup>
                            ))}
                        </select>
                    )}
                </div>

                {!load ? (
                    <p className="wd-empty">Traces are not available for sample data.</p>
                ) : first.failed ? (
                    <p className="wd-empty" role="alert">
                        Traces could not be loaded.
                        <button className="text-btn" onClick={first.retry}>
                            Try again
                        </button>
                    </p>
                ) : !aligned ? (
                    <p className="wd-loading" role="status">
                        Loading traces…
                    </p>
                ) : // The watch's summary can still report pace and heart rate, so this is not "none recorded".
                !first.streams?.length ? (
                    <p className="wd-empty">Only a summary is stored for this workout. A synced or uploaded recording fills the traces.</p>
                ) : (
                    <>
                        {other && (
                            <ul className="wd-legend">
                                {[{ person, item }, other].map((entry, i) => (
                                    <li key={entry.item.id}>
                                        <Swatch
                                            dashed={i === 1}
                                            color={sameAthlete ? (i ? 'var(--muted)' : 'var(--ink)') : color(entry.person)}
                                        />
                                        <b>{sameAthlete ? (i ? 'Compared' : 'This workout') : entry.person.name}</b>
                                        <span>{optionText(entry, unit, races)}</span>
                                    </li>
                                ))}
                            </ul>
                        )}
                        <div role="status">
                            {other && !second.streams && !second.failed && <p className="wd-note">Loading second workout…</p>}
                            {notes.map(note => (
                                <p key={note} className="wd-note">
                                    {note}
                                </p>
                            ))}
                        </div>
                        {other && second.failed && (
                            <p className="wd-note" role="alert">
                                The second workout could not be loaded.
                                <button className="text-btn" onClick={second.retry}>
                                    Try again
                                </button>
                            </p>
                        )}
                        {inspectable && (
                            <p className="wd-at" aria-hidden="true">
                                {position === null ? (
                                    <span>Hover or drag across a trace, or use the arrow keys.</span>
                                ) : (
                                    <>
                                        <span>{by === 'percent' ? 'Duration' : 'Distance'}</span> <b>{position}</b>
                                    </>
                                )}
                            </p>
                        )}
                        <div className="wd-stack">
                            {list.map((quantity, i) => (
                                <Panel key={quantity.label} quantity={quantity} series={series} drawing={drawings[i] ?? null} cursor={at} />
                            ))}
                            {inspectable && (
                                <div
                                    role="slider"
                                    tabIndex={0}
                                    className="wd-probe"
                                    aria-label="Inspect traces"
                                    aria-valuemin={0}
                                    aria-valuemax={Math.round(max)}
                                    aria-valuenow={Math.round(at ?? 0)}
                                    aria-valuetext={spoken}
                                    onKeyDown={step}
                                    onPointerDown={inspect}
                                    onPointerMove={inspect}
                                    onPointerLeave={event => {
                                        if (event.pointerType === 'mouse') setCursor(null)
                                    }}
                                    onFocus={event => {
                                        if (event.currentTarget.matches(':focus-visible')) setCursor(at ?? 0)
                                    }}
                                    onBlur={() => setCursor(null)}
                                />
                            )}
                        </div>
                        {inspectable && (
                            <div className="wd-x" aria-hidden="true">
                                {axis.labels(max).map(label => (
                                    <span key={label.text} style={placed(label.at)}>
                                        {label.text}
                                    </span>
                                ))}
                            </div>
                        )}
                        <MethodLink id="alignment" about="traces" />
                        {form && <Form change={form} item={item} unit={unit} />}
                    </>
                )}
            </section>
        </>
    )
}
