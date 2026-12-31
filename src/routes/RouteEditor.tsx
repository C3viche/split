/** Draws a route: points on a map that are joined by streets and trails or by straight lines, with the distance counted as they are placed. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Crosshair, Download, LocateFixed, Minus, Plus, Redo2, Repeat2, Undo2 } from 'lucide-react'
import { RequestFailed, SettingsConflict } from '../client'
import { amount, unitOf } from '../scheduleUnits'
import type { Unit } from '../metrics'
import { changeRoute, saveRoute } from './api'
import { cameraAt, fitting, pan, toGround, toScreen, zoomAt, type Camera } from './camera'
import {
    add,
    closeLoop,
    commit,
    drawn,
    fresh,
    insert,
    missing,
    move,
    outAndBack,
    redo,
    remove,
    reverse,
    seed,
    setSnap,
    stateOf,
    undo,
    type Found,
    type History,
    type Point,
} from './draft'
import { finder } from './finder'
import { fileNameOf, gpxOf, type GpxKind } from './gpx'
import { decodeLine, encodeLine, type LatLng } from './geo'
import { RouteCanvas } from './RouteCanvas'
import { PointList } from './PointList'
import type { SavedRoute } from './saved'
import { towns } from './places'
import type { Start } from './startView'
import { WatchSteps } from './WatchSteps'

const noteWords = {
    off: (n: number) => `No street or trail is near point ${n}, so that stretch is straight.`,
    none: (n: number) => `No way was found to point ${n}, so that stretch is straight.`,
    nomap: () => 'The map is not there just now, so the lines are straight.',
    far: (n: number) => `Point ${n} is too far for streets to be followed, so that stretch is straight.`,
} as const

export function RouteEditor({
    viewer,
    unit,
    start,
    route,
    back,
    saved,
}: {
    viewer: string
    unit: Unit
    start: Start
    /** The route to change, or none for a new one. */
    route?: SavedRoute
    /** Leaves the editor. Called only after the member has been asked about unsaved work. */
    back: () => void
    /** After the route was stored. */
    saved: (message: string) => void
}) {
    const initial = useMemo(() => {
        const points = route?.points ?? []
        return { points, found: route ? seed(points, decodeLine(route.line) ?? []) : (new Map() as Found) }
    }, [route])
    const [history, setHistory] = useState<History>(() => fresh(initial.points))
    const [found, setFound] = useState<Found>(initial.found)
    const [name, setName] = useState(route?.name ?? '')
    const [follow, setFollow] = useState(true)
    const [selected, setSelected] = useState<number | null>(null)
    const [camera, setCameraState] = useState<Camera>(() => cameraAt({ lat: 30, lng: 0 }, 3))
    const [mapped, setMapped] = useState<boolean>()
    const [stored, setStored] = useState<{ id: string; changed: number } | undefined>(route && { id: route.id, changed: route.changed })
    const [problem, setProblem] = useState('')
    const [busy, setBusy] = useState(false)
    const [place, setPlace] = useState('')
    const [more, setMore] = useState(false)
    const [announce, setAnnounce] = useState('')
    const stage = useRef<HTMLDivElement>(null)
    const moved = useRef(!!route)
    const asked = useRef(new Set<string>())
    const baseline = useRef(stateOf(route?.name ?? '', initial.points))

    const points = history.now
    const setCamera = useCallback((next: (camera: Camera) => Camera) => {
        moved.current = true
        setCameraState(next)
    }, [])
    const look = (next: Camera) => {
        moved.current = true
        setCameraState(next)
    }
    const line = useMemo(() => drawn(points, found), [points, found])
    const dirty = stateOf(name, points) !== baseline.current

    // A saved route opens showing all of it. A new one opens where the member's own workouts were, if that is known.
    useEffect(() => {
        const box = stage.current!
        const all = route && fitting(initial.points, { width: box.clientWidth, height: box.clientHeight })
        if (all) setCameraState(all)
    }, [route, initial])
    useEffect(() => {
        if (!moved.current && start.status === 'ready' && start.home) setCameraState(cameraAt(start.home, 13))
    }, [start])

    // Stretches that follow streets are asked for once each, and kept while the points change.
    useEffect(() => {
        let live = true
        for (const { key, a, b } of missing(points, found, asked.current)) {
            asked.current.add(key)
            void finder(a, b).then(way => {
                if (live) setFound(old => new Map(old).set(key, way))
            })
        }
        return () => {
            live = false
        }
    }, [points, found])
    useEffect(() => {
        if (found.size < 400) return
        // Only what the route needs is worth keeping.
        const wanted = new Set(missing(points, new Map(), new Set()).map(m => m.key))
        setFound(old => new Map([...old].filter(([key]) => wanted.has(key))))
        asked.current = new Set([...asked.current].filter(key => wanted.has(key)))
    }, [found, points])

    useEffect(() => {
        if (!dirty) return
        const warn = (event: BeforeUnloadEvent) => event.preventDefault()
        addEventListener('beforeunload', warn)
        return () => removeEventListener('beforeunload', warn)
    }, [dirty])

    // The distance is read out when it has settled, not at every change.
    const words = `${amount(line.meters, 'run', unit)} ${unitOf('run', unit) === 'mi' ? 'miles' : 'kilometers'}, ${points.length} ${points.length === 1 ? 'point' : 'points'}`
    useEffect(() => {
        const timer = setTimeout(() => setAnnounce(points.length ? words : ''), 800)
        return () => clearTimeout(timer)
    }, [words, points.length])

    const change = (next: Point[]) => setHistory(h => commit(h, next))
    const place1 = (at: LatLng) => {
        change(add(points, at, follow))
        setSelected(points.length)
        clear(at)
    }
    /** A placed point that lands under a button or the readout is brought out from under it, so that it can be seen and grabbed. */
    function clear(at: LatLng) {
        const box = stage.current
        if (!box) return
        const room = box.getBoundingClientRect()
        const spot = toScreen(camera, { width: room.width, height: room.height }, at)
        const covered = [...box.querySelectorAll('.glass:not(.re-start)')].some(el => {
            const r = el.getBoundingClientRect()
            return (
                spot.x > r.left - room.left - 26 &&
                spot.x < r.right - room.left + 26 &&
                spot.y > r.top - room.top - 26 &&
                spot.y < r.bottom - room.top + 26
            )
        })
        if (covered) look(pan(camera, room.width / 2 - spot.x, room.height * 0.42 - spot.y))
    }
    const problems = line.stretches.flatMap((s, i) =>
        s.note && s.note !== 'waiting' && points[i + 1]?.snap ? [{ n: i + 2, note: s.note }] : [],
    )
    const counting = line.stretches.some(s => s.note === 'waiting')
    const pending = counting ? 'Finding the way…' : ''
    const trouble = problems[0] && noteWords[problems[0].note](problems[0].n)

    function leave() {
        if (!dirty || confirm('Leave without saving this route?')) back()
    }
    async function save() {
        if (busy) return
        if (points.length < 2) return setProblem('Place at least two points first.')
        if (!name.trim()) return setProblem('Give the route a name.')
        setBusy(true)
        setProblem('')
        const body = {
            name: name.trim(),
            points: points.map(p => ({ lat: +p.lat.toFixed(6), lng: +p.lng.toFixed(6), snap: p.snap })),
            line: encodeLine(line.line),
        }
        try {
            if (stored) {
                const answer = await changeRoute(viewer, stored.id, body, stored.changed)
                setStored({ id: stored.id, changed: answer.changed })
            } else {
                const answer = await saveRoute(viewer, body)
                setStored({ id: answer.id, changed: answer.changed })
            }
            baseline.current = stateOf(name, points)
            saved(`${body.name} saved.`)
        } catch (error) {
            setProblem(
                error instanceof SettingsConflict
                    ? 'This route was changed somewhere else. Close it and open it again to see that version.'
                    : error instanceof RequestFailed && error.status === 400
                      ? 'This route could not be saved. You may already have 100 routes, or it is longer than 600 miles.'
                      : 'Could not save. Check your connection, then try again. Your route is still here.',
            )
        }
        setBusy(false)
    }

    const size = () => ({ width: stage.current?.clientWidth ?? 0, height: stage.current?.clientHeight ?? 0 })
    const zoom = (by: number) => {
        const { width, height } = size()
        look(zoomAt(camera, { width, height }, width / 2, height / 2, camera.zoom + by))
    }
    function locate() {
        navigator.geolocation.getCurrentPosition(
            ({ coords }) => look(cameraAt({ lat: coords.latitude, lng: coords.longitude }, 15)),
            () => setProblem('Could not get your location. Pick a town instead, or move the map.'),
            { maximumAge: 60_000, timeout: 15_000 },
        )
    }
    const showAll = () => {
        const all = fitting(line.line, size())
        if (all) look(all)
    }
    const [kind, setKind] = useState<GpxKind>('track')
    function download() {
        const file = new Blob([gpxOf(name.trim() || 'Route', line.line, kind)], { type: 'application/gpx+xml' })
        const link = document.createElement('a')
        link.href = URL.createObjectURL(file)
        link.download = fileNameOf(name.trim() || 'route')
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 4000)
    }

    const unitName = unitOf('run', unit)
    const number = amount(line.meters, 'run', unit)
    const ownTowns = start.status === 'ready' ? start.own : []
    const choices = [
        ...ownTowns.map(t => ({ ...t, own: true })),
        ...towns.filter(t => !ownTowns.some(o => o.name === t.name)).map(t => ({ ...t, own: false })),
    ]
    return (
        <section className="re" aria-label="Route maker">
            <div className="re-head">
                <button type="button" className="soft-button re-back" onClick={leave} aria-label="Back to routes">
                    <ArrowLeft size={16} aria-hidden="true" /> <span>Routes</span>
                </button>
                <label className="re-name">
                    <span className="sr-only">Name of the route</span>
                    <input
                        value={name}
                        onChange={event => setName(event.target.value)}
                        maxLength={80}
                        placeholder="Name your route"
                        autoComplete="off"
                    />
                </label>
                <button type="button" className="soft-button strong" onClick={() => void save()} disabled={busy || points.length < 2}>
                    {busy ? 'Saving…' : dirty || !stored ? 'Save' : 'Saved'}
                </button>
            </div>
            <div className="re-stage" ref={stage}>
                <RouteCanvas
                    {...{ points, found, selected, camera, setCamera, unit }}
                    label="Route map"
                    describedBy="re-help"
                    onAdd={place1}
                    onInsert={(stretch, at) => {
                        change(insert(points, stretch + 1, at))
                        setSelected(stretch + 1)
                    }}
                    onMove={(index, at) => change(move(points, index, at))}
                    onSelect={setSelected}
                    onMap={setMapped}
                />
                <div className="re-readout glass" aria-hidden="true">
                    <b>{number}</b> <span>{unitName}</span>
                    <small>
                        {pending ||
                            (points.length ? `${points.length} ${points.length === 1 ? 'point' : 'points'}` : 'Tap the map to start')}
                    </small>
                </div>
                <div role="status" className="sr-only">
                    {announce}
                </div>
                <div role="group" aria-label="Map view" className="re-tools glass">
                    <button type="button" className="re-zoom" aria-label="Zoom in" title="Zoom in" onClick={() => zoom(1)}>
                        <Plus size={18} aria-hidden="true" />
                    </button>
                    <button type="button" className="re-zoom" aria-label="Zoom out" title="Zoom out" onClick={() => zoom(-1)}>
                        <Minus size={18} aria-hidden="true" />
                    </button>
                    <button
                        type="button"
                        aria-label="Show all of the route"
                        title="Show all of the route"
                        disabled={!line.line.length}
                        onClick={showAll}
                    >
                        <Crosshair size={18} aria-hidden="true" />
                    </button>
                    <button type="button" aria-label="Use my location" title="Use my location" onClick={locate}>
                        <LocateFixed size={18} aria-hidden="true" />
                    </button>
                </div>
                {!points.length && (
                    <div className="re-start glass">
                        <p>Tap the map to place the start.</p>
                        <label>
                            <span>Or look at</span>
                            <select
                                value={place}
                                onChange={event => {
                                    setPlace(event.target.value)
                                    const to = choices.find(t => t.name === event.target.value)
                                    if (to) look(cameraAt(to, 13))
                                }}
                            >
                                <option value="">A place…</option>
                                {ownTowns.length > 0 && (
                                    <optgroup label="Where you have trained">
                                        {ownTowns.map(t => (
                                            <option key={t.name}>{t.name}</option>
                                        ))}
                                    </optgroup>
                                )}
                                <optgroup label="Large towns">
                                    {choices
                                        .filter(t => !t.own)
                                        .map(t => (
                                            <option key={t.name}>{t.name}</option>
                                        ))}
                                </optgroup>
                            </select>
                        </label>
                    </div>
                )}
                <div className="re-bar glass" role="toolbar" aria-label="Route tools">
                    <button type="button" aria-label="Undo" title="Undo" disabled={!history.past.length} onClick={() => setHistory(undo)}>
                        <Undo2 size={18} aria-hidden="true" />
                    </button>
                    <button type="button" aria-label="Redo" title="Redo" disabled={!history.future.length} onClick={() => setHistory(redo)}>
                        <Redo2 size={18} aria-hidden="true" />
                    </button>
                    <span className="re-rule" aria-hidden="true" />
                    <button
                        type="button"
                        className="re-switch"
                        role="switch"
                        aria-label="Follow streets and trails"
                        aria-checked={follow}
                        onClick={() => setFollow(!follow)}
                    >
                        <i aria-hidden="true" />
                        <span className="re-long">Follow streets and trails</span>
                        <span className="re-short" aria-hidden="true">
                            Follow streets
                        </span>
                    </button>
                    <button type="button" className="re-morebtn" aria-expanded={more} onClick={() => setMore(!more)}>
                        More
                    </button>
                    <div className="re-helpers" data-open={more || undefined}>
                        <span className="re-rule" aria-hidden="true" />
                        <button type="button" disabled={points.length < 2} onClick={() => change(closeLoop(points, follow))}>
                            Back to start
                        </button>
                        <button type="button" disabled={points.length < 2} onClick={() => change(outAndBack(points))}>
                            Out and back
                        </button>
                        <button type="button" disabled={points.length < 2} onClick={() => change(reverse(points))}>
                            <Repeat2 size={16} aria-hidden="true" /> Reverse
                        </button>
                        <button type="button" disabled={!points.length} onClick={() => change([])}>
                            Clear
                        </button>
                    </div>
                </div>
                <div
                    className="re-note glass"
                    role="status"
                    hidden={!(problem || trouble || mapped === false)}
                    data-bad={problem ? '' : undefined}
                >
                    {problem || trouble || (mapped === false ? 'There is no map of this place, so the lines are straight.' : '')}
                </div>
                <a className="re-credit glass" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
                    © OpenStreetMap
                </a>
            </div>
            <p id="re-help" className="sr-only">
                Tap or press Enter to place a point. Drag a point to move it. Tap the line to add a point on it. Arrow keys move the map,
                plus and minus zoom.
            </p>
            <PointList
                {...{ points, selected, unit, line }}
                select={setSelected}
                remove={i => {
                    change(remove(points, i))
                    setSelected(null)
                }}
                nudge={(i, dx, dy) => {
                    // Eight pixels of the card, or a finer step when the map is close.
                    const box = size(),
                        p = toScreen(camera, box, points[i]!)
                    change(move(points, i, toGround(camera, box, p.x + dx * 8, p.y + dy * 8)))
                }}
                toggle={(i, snap) => change(setSnap(points, i, snap))}
                show={i => {
                    const p = points[i]
                    if (p) look(cameraAt(p, Math.max(camera.zoom, 15)))
                }}
            />
            {points.length > 1 && (
                <details className="re-get">
                    <summary>Send to a watch</summary>
                    <div className="re-getbody">
                        <label>
                            <span>File for</span>
                            <select value={kind} onChange={event => setKind(event.target.value as GpxKind)}>
                                <option value="track">Garmin Connect</option>
                                <option value="route">COROS app</option>
                            </select>
                        </label>
                        <button type="button" className="soft-button strong" onClick={download}>
                            <Download size={16} aria-hidden="true" /> Download GPX
                        </button>
                        <WatchSteps kind={kind} />
                    </div>
                </details>
            )}
        </section>
    )
}
