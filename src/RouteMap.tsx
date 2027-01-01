import {
    memo,
    useEffect,
    useId,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    type CSSProperties,
    type KeyboardEvent,
    type PointerEvent,
} from 'react'
import { Maximize2, Minus, Plus } from 'lucide-react'
import {
    fit,
    nearestOn,
    panBy,
    pointAt,
    ramp,
    smoothed,
    steps,
    strokes,
    toLocal,
    zoomBy,
    type Camera,
    type Track,
} from './analysis/routeView'
import { positions } from './analysis/align'
import { legible, marksOf, type Mark, type Marking } from './analysis/marks'
import type { Basemap, View } from './Basemap'
import { metric } from './chartTheme'
import type { Lap, RouteEndsShown, StreamSample } from './data'
import { Segments, useRemembered, useRememberedChoice } from './ui'
import type { Quantity } from './WorkoutDetail'

/** How near the line, in pixels, a pointer has to be to read it. */
const reachPx = 28
const zoomStep = 1.6

/** The names of the color steps in theme.css. */
const ramps: Record<Quantity['key'], string> = { pace: 'pace', hr: 'hr', altitude: 'elev' }
const stepColor = (quantity: Quantity, step: number) => `var(--ramp-${ramps[quantity.key]}-${step})`
const tone = (color: string) => ({ '--tone': color }) as CSSProperties

/** An offset from the middle of the view, and how many pixels a unit of the whole route takes. */
function offsetIn(drawing: SVGSVGElement, { frame }: Track, clientX: number, clientY: number) {
    const box = drawing.getBoundingClientRect()
    const scale = Math.min(box.width / frame.width, box.height / frame.height)
    return { dx: (clientX - box.left - box.width / 2) / scale, dy: (clientY - box.top - box.height / 2) / scale, scale }
}

function colored(track: Track, streams: StreamSample[], quantity: Quantity, maxSpeedMps: number) {
    const at = smoothed(streams, maxSpeedMps)
    const read = (t: number) => {
        const point = at(t)
        return point ? quantity.read(point) : null
    }
    const scale = ramp(
        track.parts.flatMap(part => part.flatMap(point => read(point.t) ?? [])),
        quantity,
    )
    if (!scale) return null
    const paths = strokes(track, t => {
        const value = read(t)
        return value === null ? null : scale.step(value)
    })
    // The most intense goes on top where the route meets itself, and stretches without a reading below.
    const lines = [...paths]
        .sort(([a], [b]) => (a ?? -1) - (b ?? -1))
        .map(([step, d]) => ({ d, color: step === null ? 'var(--line-hover)' : stepColor(quantity, step) }))
    return { ends: scale.ends, lines }
}

/** Kept apart so that panning and reading never build the long paths again. */
const Lines = memo(function Lines({ lines }: { lines: { d: string; color: string }[] }) {
    return lines.map(({ d, color }) => <path key={color} className="rt-line" d={d} style={tone(color)} />)
})

/** Keeps the line clear of whatever is under it. */
const Casing = memo(function Casing({ lines }: { lines: { d: string }[] }) {
    return lines.map(({ d }) => <path key="casing" className="rt-line casing" d={d} />)
})

const noLaps: Lap[] = []
/** How far apart, in pixels, two numbers on the route have to be. */
const markGapPx = 24

/** The numbers of miles or laps. Their size is in pixels, whatever the zoom. */
const Marks = memo(function Marks({ marks, scale }: { marks: Mark[]; scale: number }) {
    return marks.map(({ n, x, y }) => {
        const wide = n < 10 ? 18 : n < 100 ? 22 : 28
        return (
            <g key={n} transform={`translate(${x} ${y})`}>
                <g className="rt-mark" style={{ transform: `scale(${1 / scale})` }}>
                    <rect x={-wide / 2} y={-9} width={wide} height={18} rx={9} />
                    <text>{n}</text>
                </g>
            </g>
        )
    })
})

/** The background is fetched only when it is wanted. Without it the route is drawn as ever. */
function useBasemap(on: boolean) {
    const [Layer, setLayer] = useState<typeof Basemap>()
    useEffect(() => {
        if (on)
            import('./Basemap').then(
                chunk => setLayer(() => chunk.Basemap),
                () => {},
            )
    }, [on])
    return on ? Layer : undefined
}

const endsNotes: Record<RouteEndsShown, string> = {
    shown: '',
    hidden: 'The start and end are hidden.',
    // Only its owner sees this. Split fetches the ones that Garmin and COROS still have.
    lost: 'The start and end are missing, because an older version of Split did not keep them.',
}

/** A workout's route as a line, from nothing but its own positions, over a map where there is one. */
export function RouteMap({
    track,
    streams,
    quantities,
    maxSpeedMps,
    ends,
    laps = noLaps,
    every,
    time,
    readout,
    inspect,
}: {
    track: Track
    streams: StreamSample[]
    quantities: Quantity[]
    maxSpeedMps: number
    /** Whether the line has its start and finish, or why it does not. */
    ends: RouteEndsShown
    laps?: Lap[]
    /** What distance is counted in along the route. Left out where a lap says more, as in a pool. */
    every?: { meters: number; name: 'mile' | 'km' }
    /** The elapsed time that is being read, here or on the traces. */
    time: number | null
    /** What was recorded at that time, as text. */
    readout: string | null
    inspect: (time: number | null) => void
}) {
    const titleId = useId()
    const helpId = useId()
    const [key, setKey] = useState<Quantity['key']>('pace')
    // Only a step taken with a button or key is eased. A drag has to follow the hand.
    const [view, setView] = useState<{ camera: Camera; eased: boolean }>({ camera: fit, eased: false })
    const [dragging, setDragging] = useState(false)
    const [mapOn, toggleMap] = useRemembered('split.map')
    // Not known until the first answer. Someone who turned the map off gets the control before that, and keeps it.
    const [mapped, setMapped] = useState<boolean>()
    const [linesOn, toggleLines] = useRemembered('split.contours')
    // Not known until the map has asked. Without heights for the place there is no control.
    const [heights, setHeights] = useState<boolean>()
    const [wasOff] = useState(!mapOn)
    const [card, setCard] = useState<View>()
    const map = useRef<HTMLDivElement>(null)
    const drawing = useRef<SVGSVGElement>(null)
    const pointers = useRef(new Map<number, { x: number; y: number }>())
    const { camera } = view
    const { width, height } = track.frame

    const colorable = track.timed && streams.length > 0
    const quantity = quantities.find(one => one.key === key)!
    const drawn = useMemo(
        () => (colorable ? colored(track, streams, quantity, maxSpeedMps) : null),
        [colorable, track, streams, quantity, maxSpeedMps],
    )
    const plain = useMemo(() => [...strokes(track).values()].map(d => ({ d, color: metric.pace })), [track])
    const over = mapOn && !!mapped

    // By default the miles, because that is what most runs are read in.
    const [marking, setMarking] = useRememberedChoice<Marking | 'off'>('split.marks', ['distance', 'laps', 'off'])
    const axis = useMemo(() => positions(streams, 'distance', maxSpeedMps), [streams, maxSpeedMps])
    const everyM = every?.meters
    const marks = useMemo(() => {
        const whole = ends === 'shown'
        return {
            distance: everyM ? marksOf(track, axis, whole, { kind: 'distance', everyM }) : [],
            laps: marksOf(track, axis, whole, { kind: 'laps', laps }),
        }
    }, [track, axis, ends, everyM, laps])
    const markings = [
        { kind: 'distance', text: every?.name === 'km' ? 'Km' : 'Miles', title: `${every?.name} markers` },
        { kind: 'laps', text: 'Laps', title: 'lap markers' },
    ] as const
    const markable = markings.filter(({ kind }) => marks[kind].length)
    const markScale = (card?.scale ?? 0) * camera.zoom
    const numbered = useMemo(
        () =>
            marking === 'off' || !markScale
                ? []
                : legible(track, marks[marking], markScale, markGapPx, marking === 'distance' ? everyM : undefined),
        [track, marks, marking, markScale, everyM],
    )
    const dot = time === null ? undefined : pointAt(track, time)

    const offset = (clientX: number, clientY: number) => offsetIn(drawing.current!, track, clientX, clientY)
    const change = (next: (camera: Camera) => Camera, eased = false) => setView(now => ({ camera: next(now.camera), eased }))

    // As laid out, before any transform of a dialog that is still opening. What floats over the map comes and goes.
    useLayoutEffect(() => {
        const element = map.current!
        function measure() {
            const inner = getComputedStyle(drawing.current!)
            const [left, top, across, down] = [
                parseFloat(inner.left),
                parseFloat(inner.top),
                parseFloat(inner.width),
                parseFloat(inner.height),
            ]
            if (across > 0 && down > 0)
                setCard({
                    width: element.clientWidth,
                    height: element.clientHeight,
                    x: left + across / 2,
                    y: top + down / 2,
                    scale: Math.min(across / width, down / height),
                    covers: [...element.parentElement!.querySelectorAll<HTMLElement>('.glass')].map(glass => {
                        // The buttons are placed in a row of their own, and the rest on the map itself.
                        const row = glass.closest<HTMLElement>('.rt-bar')
                        const [left, top] = [glass.offsetLeft + (row?.offsetLeft ?? 0), glass.offsetTop + (row?.offsetTop ?? 0)]
                        return { left, top, right: left + glass.offsetWidth, bottom: top + glass.offsetHeight }
                    }),
                })
        }
        const observer = new ResizeObserver(measure)
        observer.observe(element)
        measure()
        return () => observer.disconnect()
    }, [width, height, over, drawn, heights])

    // React listens for these passively, so it cannot keep a pinch from zooming the page as well.
    useEffect(() => {
        const element = map.current!.parentElement!
        function wheel(event: WheelEvent) {
            // A pinch on a trackpad arrives as a wheel with Ctrl held. A plain wheel scrolls the page.
            if (!event.ctrlKey) return
            event.preventDefault()
            const { dx, dy } = offsetIn(drawing.current!, track, event.clientX, event.clientY)
            const factor = Math.exp(-Math.max(-50, Math.min(50, event.deltaY)) / 100)
            setView(now => ({ camera: zoomBy(now.camera, factor, track, dx, dy), eased: false }))
        }
        function touch(event: TouchEvent) {
            if (event.touches.length > 1 && event.cancelable) event.preventDefault()
        }
        element.addEventListener('wheel', wheel, { passive: false })
        element.addEventListener('touchmove', touch, { passive: false })
        return () => {
            element.removeEventListener('wheel', wheel)
            element.removeEventListener('touchmove', touch)
        }
    }, [track])

    function read(event: PointerEvent) {
        const { dx, dy, scale } = offset(event.clientX, event.clientY)
        const { x, y } = toLocal(camera, dx, dy)
        inspect(nearestOn(track, x, y, reachPx / scale / camera.zoom, time ?? undefined) ?? null)
    }

    function down(event: PointerEvent<HTMLDivElement>) {
        if (event.pointerType === 'mouse' && event.button) return
        pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
        if (event.pointerType !== 'mouse') return
        event.currentTarget.setPointerCapture(event.pointerId)
        setDragging(camera.zoom > 1)
    }

    function move(event: PointerEvent<HTMLDivElement>) {
        const held = pointers.current.get(event.pointerId)
        const now = { x: event.clientX, y: event.clientY }
        const other = held && pointers.current.size > 1 ? [...pointers.current].find(([id]) => id !== event.pointerId)?.[1] : undefined
        if (held && other) {
            // Two fingers hold on to the route: it follows their middle, and grows as they part.
            const spread = (place: { x: number; y: number }) => Math.max(10, Math.hypot(place.x - other.x, place.y - other.y))
            const middle = (place: { x: number; y: number }) => offset((place.x + other.x) / 2, (place.y + other.y) / 2)
            const before = middle(held),
                after = middle(now)
            const factor = spread(now) / spread(held)
            change(camera => panBy(zoomBy(camera, factor, track, before.dx, before.dy), after.dx - before.dx, after.dy - before.dy, track))
        } else if (held && event.pointerType === 'mouse' && camera.zoom > 1) {
            const { scale } = offset(now.x, now.y)
            change(camera => panBy(camera, (now.x - held.x) / scale, (now.y - held.y) / scale, track))
            inspect(null)
        } else read(event)
        if (held) pointers.current.set(event.pointerId, now)
    }

    function up(event: PointerEvent<HTMLDivElement>) {
        const tapped = event.type === 'pointerup' && event.pointerType !== 'mouse' && pointers.current.size === 1
        pointers.current.delete(event.pointerId)
        setDragging(false)
        if (tapped) read(event)
    }

    function press(event: KeyboardEvent) {
        if (event.ctrlKey || event.metaKey || event.altKey) return
        const far = Math.max(width, height) / 6
        const pans: Record<string, [number, number]> = {
            ArrowLeft: [far, 0],
            ArrowRight: [-far, 0],
            ArrowUp: [0, far],
            ArrowDown: [0, -far],
        }
        const pan = pans[event.key]
        if (event.key === '+' || event.key === '=') change(camera => zoomBy(camera, zoomStep, track), true)
        else if (event.key === '-') change(camera => zoomBy(camera, 1 / zoomStep, track), true)
        else if (event.key === '0') change(() => fit, true)
        // With the whole route in view there is nowhere to move to, so the arrows scroll the page.
        else if (pan && camera.zoom > 1) change(camera => panBy(camera, ...pan, track), true)
        else return
        event.preventDefault()
    }

    const whole = camera.zoom === 1
    const closest = zoomBy(camera, zoomStep, track).zoom === camera.zoom
    const buttons = [
        { name: 'Zoom out', Icon: Minus, off: whole, act: (camera: Camera) => zoomBy(camera, 1 / zoomStep, track) },
        { name: 'Zoom in', Icon: Plus, off: closest, act: (camera: Camera) => zoomBy(camera, zoomStep, track) },
        { name: 'Show whole route', Icon: Maximize2, off: whole, act: () => fit },
    ]
    const Layer = useBasemap(mapOn)
    const drawingBox = { viewBox: [-width / 2, -height / 2, width, height].join(' '), 'aria-hidden': true } as const
    const placed = {
        className: view.eased ? 'eased' : undefined,
        style: { transform: `scale(${camera.zoom}) translate(${-camera.x}px, ${-camera.y}px)` },
    }
    return (
        <section className="wd rt" aria-labelledby={titleId}>
            <div className="wd-bar">
                <h3 id={titleId} className="micro">
                    Route
                </h3>
                {colorable && (
                    <Segments
                        label="Color route by"
                        selected={key}
                        select={setKey}
                        options={quantities.map(one => [one.key, one.label] as const)}
                    />
                )}
            </div>
            <div className="rt-stage">
                <div
                    ref={map}
                    className="rt-map"
                    role="application"
                    tabIndex={0}
                    aria-label="Route map"
                    aria-describedby={helpId}
                    data-hold={dragging ? 'dragging' : whole ? undefined : 'ready'}
                    onKeyDown={press}
                    onPointerDown={down}
                    onPointerMove={move}
                    onPointerUp={up}
                    onPointerCancel={up}
                    onPointerLeave={event => {
                        if (event.pointerType === 'mouse') inspect(null)
                    }}
                >
                    {/* Apart from the line, so that only the map fades out at the edges of the card. */}
                    <div className="rt-field">
                        {Layer && card && (
                            <svg {...drawingBox}>
                                <g {...placed}>
                                    <Layer
                                        track={track}
                                        camera={camera}
                                        view={card}
                                        found={setMapped}
                                        feet={every?.name === 'mile'}
                                        contours={linesOn}
                                        heights={setHeights}
                                    />
                                </g>
                            </svg>
                        )}
                    </div>
                    <svg ref={drawing} {...drawingBox}>
                        <g {...placed}>
                            {over && <Casing lines={plain} />}
                            <Lines lines={drawn?.lines ?? plain} />
                            <Marks marks={numbered} scale={markScale} />
                            {dot && (
                                <>
                                    <path className="rt-dot ring" d={`M${dot.x} ${dot.y}h0`} />
                                    <path className="rt-dot" d={`M${dot.x} ${dot.y}h0`} />
                                </>
                            )}
                        </g>
                    </svg>
                </div>
                <div className="rt-bar">
                    <div className="rt-toggles">
                        {markable.length > 0 && (
                            <div role="group" aria-label="Markers on the route" className="rt-tools glass">
                                {markable.map(({ kind, text, title }) => {
                                    const on = marking === kind
                                    return (
                                        <button
                                            key={kind}
                                            aria-pressed={on}
                                            title={(on ? 'Hide ' : 'Show ') + title}
                                            onClick={() => setMarking(on ? 'off' : kind)}
                                        >
                                            {text}
                                        </button>
                                    )
                                })}
                            </div>
                        )}
                        {(!mapOn || (mapped ?? wasOff)) && (
                            <div role="group" aria-label="Under the route" className="rt-tools rt-under glass">
                                <button aria-pressed={mapOn} title={mapOn ? 'Hide map' : 'Show map'} onClick={toggleMap}>
                                    Map
                                </button>
                                {over && heights && (
                                    <button
                                        aria-pressed={linesOn}
                                        title={linesOn ? 'Hide contour lines' : 'Show contour lines'}
                                        onClick={toggleLines}
                                    >
                                        Contours
                                    </button>
                                )}
                            </div>
                        )}
                    </div>
                    <div role="group" aria-label="Map view" className="rt-tools rt-zoom glass">
                        {buttons.map(({ name, Icon, off, act }) => (
                            <button
                                key={name}
                                aria-label={name}
                                title={name}
                                aria-disabled={off}
                                onClick={() => {
                                    if (!off) change(act, true)
                                }}
                            >
                                <Icon size={16} aria-hidden="true" />
                            </button>
                        ))}
                    </div>
                </div>
                {drawn && (
                    <p className="rt-legend glass" aria-hidden="true">
                        <span>{quantity.format(drawn.ends[0])}</span>
                        <span className="rt-ramp">
                            {Array.from({ length: steps }, (_, step) => (
                                <i key={step} style={tone(stepColor(quantity, step))} />
                            ))}
                        </span>
                        <span>
                            {quantity.format(drawn.ends[1])} {quantity.unit}
                        </span>
                    </p>
                )}
                {over && (
                    <p className="rt-credit glass">
                        <a
                            href="https://www.openstreetmap.org/copyright"
                            rel="noreferrer"
                            title="Map data © OpenStreetMap contributors, under the Open Database License. Map tiles made by Protomaps."
                        >
                            © OpenStreetMap
                        </a>
                        {heights && linesOn && (
                            <a
                                href="https://mapterhorn.com/attribution"
                                rel="noreferrer"
                                title="Contour lines are made from Mapterhorn terrain data. The page lists the sources."
                            >
                                © Mapterhorn
                            </a>
                        )}
                    </p>
                )}
            </div>
            <p id={helpId} className="sr-only">
                Plus and minus zoom, the arrow keys move a zoomed route, and zero shows all of it.
                {track.timed && ' The traces below read out the values along it.'}
            </p>
            {colorable && !drawn && <p className="wd-note">{quantity.empty}</p>}
            <p className="wd-note rt-note">
                {readout && dot ? (
                    <b>{readout}</b>
                ) : (
                    <>
                        {[endsNotes[ends], mapOn && wasOff && mapped === false && 'There is no map of this place.']
                            .filter(Boolean)
                            .join(' ')}
                        <span className="rt-touch"> Two fingers zoom.</span>
                    </>
                )}
            </p>
        </section>
    )
}
