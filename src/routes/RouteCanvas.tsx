/** The map of the route maker: place points, drag them, pinch and move the map. Pointers, fingers and keys all end up here. */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { Basemap as BasemapType, View } from '../Basemap'
import type { Track } from '../analysis/routeView'
import { unitOf } from '../scheduleUnits'
import { drawn, type Found, type Point } from './draft'
import { mileM, marksAlong, type LatLng } from './geo'
import { pan, toGround, toScreen, zoomAt, type Camera, type Size } from './camera'
import { lineAt, pathOf, pointAt, type Px } from './hit'

/** Pixels from a point that still count as on it. Fingers are given a full 44 pixel target. */
const reach = { touch: 24, mouse: 14 }
/** A touch that moves less than this is a tap. */
const slop = { touch: 8, mouse: 4 }
/** A finger that drags a point holds it this far above itself, so that the point is not under the finger. */
const lift = 60
const keyStep = 80
export const everyKm = 1000

/** The map is drawn on a plane of its own, whose units are small enough for the numbers to stay plain. */
const unitsPerWorld = 1e6
const trackAt = (c: Camera): Track => ({
    frame: { x: c.x, y: c.y, scale: unitsPerWorld, width: 1000, height: 1000 },
    parts: [],
    timed: false,
    extentM: (1000 * 40_075_016.686 * Math.cos((toGroundY(c.y) * Math.PI) / 180)) / unitsPerWorld,
})
const toGroundY = (y: number) => (Math.atan(Math.sinh(Math.PI - 2 * Math.PI * y)) * 180) / Math.PI

type Gesture =
    | { kind: 'pending'; id: number; start: Px; touch: boolean; hit: { point: number } | { stretch: number } | undefined }
    | { kind: 'pan'; id: number; last: Px }
    | { kind: 'drag'; id: number; point: number; touch: boolean }
    | { kind: 'pinch'; zoom: number; spread: number; middle: Px }

export interface CanvasProps {
    points: Point[]
    found: Found
    selected: number | null
    camera: Camera
    setCamera: (next: (camera: Camera) => Camera) => void
    unit: 'km' | 'mi'
    label: string
    describedBy: string
    onAdd: (at: LatLng) => void
    onInsert: (stretch: number, at: LatLng) => void
    onMove: (index: number, at: LatLng) => void
    onSelect: (index: number | null) => void
    onMap: (any: boolean) => void
}

export function RouteCanvas(props: CanvasProps) {
    const { points, found, selected, camera, setCamera, unit, label, describedBy, onAdd, onInsert, onMove, onSelect, onMap } = props
    const element = useRef<HTMLDivElement>(null)
    const [size, setSize] = useState<Size>({ width: 0, height: 0 })
    const [dragged, setDragged] = useState<{ point: number; at: LatLng; held: Px } | null>(null)
    const gesture = useRef<Gesture>({ kind: 'pending', id: -1, start: { x: 0, y: 0 }, touch: false, hit: undefined })
    const pointers = useRef(new Map<number, Px>())
    const [Layer, setLayer] = useState<typeof BasemapType>()
    // The plane of the map moves with the camera when it has gone far, so that its numbers stay small.
    const [plane, setPlane] = useState(camera)
    if (Math.abs(plane.x - camera.x) > 0.01 || Math.abs(plane.y - camera.y) > 0.01) setPlane(camera)

    useEffect(() => {
        void import('../Basemap').then(chunk => setLayer(() => chunk.Basemap))
    }, [])
    useEffect(() => {
        const box = element.current!
        const measure = () => setSize({ width: box.clientWidth, height: box.clientHeight })
        const observer = new ResizeObserver(measure)
        observer.observe(box)
        measure()
        return () => observer.disconnect()
    }, [])
    // The wheel zooms the map that is the page. React listens for it passively, so it is added here.
    const cameraRef = useRef({ camera, size })
    useEffect(() => {
        cameraRef.current = { camera, size }
    })
    useEffect(() => {
        const box = element.current!
        function wheel(event: WheelEvent) {
            event.preventDefault()
            const rect = box.getBoundingClientRect()
            const lines = event.deltaMode === 1 ? 16 : 1
            const factor = Math.max(-60, Math.min(60, event.deltaY * lines)) / (event.ctrlKey ? 60 : 240)
            setCamera(now => zoomAt(now, cameraRef.current.size, event.clientX - rect.left, event.clientY - rect.top, now.zoom - factor))
        }
        box.addEventListener('wheel', wheel, { passive: false })
        return () => box.removeEventListener('wheel', wheel)
    }, [setCamera])

    const display = useMemo(
        () => (dragged ? points.map((p, i) => (i === dragged.point ? { ...p, lat: dragged.at.lat, lng: dragged.at.lng } : p)) : points),
        [points, dragged],
    )
    const line = useMemo(() => drawn(display, found), [display, found])
    const pxOf = (at: LatLng) => toScreen(camera, size, at)
    const stretchPx = useMemo(() => line.stretches.map(s => s.line.map(at => toScreen(camera, size, at))), [line, camera, size])
    const path = useMemo(() => pathOf(stretchPx.flat()), [stretchPx])
    const marks = useMemo(() => marksAlong(line.line, unit === 'mi' ? mileM : everyKm), [line.line, unit])
    const pointPx = display.map(pxOf)

    const View: View = {
        width: size.width,
        height: size.height,
        x: size.width / 2,
        y: size.height / 2,
        scale: 512 / unitsPerWorld,
        covers: [],
    }
    const local = { x: (camera.x - plane.x) * unitsPerWorld, y: (camera.y - plane.y) * unitsPerWorld, zoom: 2 ** camera.zoom }
    const sheet = useMemo(() => trackAt(plane), [plane])
    const pixelsPerUnit = (512 * 2 ** camera.zoom) / unitsPerWorld

    function at(event: PointerEvent): Px {
        const rect = element.current!.getBoundingClientRect()
        return { x: event.clientX - rect.left, y: event.clientY - rect.top }
    }
    const isTouch = (event: PointerEvent) => event.pointerType !== 'mouse'

    function down(event: PointerEvent) {
        if (event.pointerType === 'mouse' && event.button) return
        element.current!.setPointerCapture(event.pointerId)
        const place = at(event)
        pointers.current.set(event.pointerId, place)
        if (pointers.current.size === 2) {
            const [a, b] = [...pointers.current.values()] as [Px, Px]
            gesture.current = {
                kind: 'pinch',
                zoom: camera.zoom,
                spread: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)),
                middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
            }
            setDragged(null)
            return
        }
        const touch = isTouch(event)
        const marker = pointAt(pointPx, place, touch ? reach.touch : reach.mouse)
        const onLine = marker === undefined ? lineAt(stretchPx, place, touch ? reach.touch : reach.mouse - 2) : undefined
        gesture.current = {
            kind: 'pending',
            id: event.pointerId,
            start: place,
            touch,
            hit: marker !== undefined ? { point: marker } : onLine ? { stretch: onLine.stretch } : undefined,
        }
    }

    function move(event: PointerEvent) {
        const state = gesture.current
        const place = at(event)
        if (pointers.current.has(event.pointerId)) pointers.current.set(event.pointerId, place)
        if (state.kind === 'pinch') {
            if (pointers.current.size < 2) return
            const [a, b] = [...pointers.current.values()] as [Px, Px]
            const spread = Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)),
                middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
            const [before, now] = [state.middle, middle]
            const zoom = state.zoom + Math.log2(spread / state.spread)
            // The place that was between the fingers stays between them.
            setCamera(c => pan(zoomAt(c, size, before.x, before.y, zoom), now.x - before.x, now.y - before.y))
            gesture.current = { ...state, zoom, spread, middle }
            return
        }
        if (event.pointerId !== ('id' in state ? state.id : -1)) return
        if (state.kind === 'pending') {
            if (Math.hypot(place.x - state.start.x, place.y - state.start.y) < (state.touch ? slop.touch : slop.mouse)) return
            if (state.hit && 'point' in state.hit)
                gesture.current = { kind: 'drag', id: state.id, point: state.hit.point, touch: state.touch }
            else gesture.current = { kind: 'pan', id: state.id, last: state.start }
        }
        const now = gesture.current
        if (now.kind === 'pan') {
            const [dx, dy] = [place.x - now.last.x, place.y - now.last.y]
            setCamera(c => pan(c, dx, dy))
            gesture.current = { ...now, last: place }
        } else if (now.kind === 'drag') {
            // A finger holds the point above itself, so that the point can be seen.
            const held = { x: place.x, y: place.y - (now.touch ? lift : 0) }
            setDragged({ point: now.point, at: toGround(camera, size, held.x, held.y), held })
        }
    }

    function end(event: PointerEvent) {
        const state = gesture.current
        pointers.current.delete(event.pointerId)
        if (state.kind === 'pinch') {
            if (pointers.current.size === 0)
                gesture.current = { kind: 'pending', id: -1, start: { x: 0, y: 0 }, touch: true, hit: undefined }
            return
        }
        if (!('id' in state) || state.id !== event.pointerId) return
        gesture.current = {
            kind: 'pending',
            id: -1,
            start: { x: 0, y: 0 },
            touch: state.kind === 'pending' ? state.touch : false,
            hit: undefined,
        }
        if (event.type === 'pointercancel') return setDragged(null)
        if (state.kind === 'drag') {
            const current = dragged
            setDragged(null)
            if (current && current.point === state.point) onMove(state.point, current.at)
        } else if (state.kind === 'pending') {
            const place = at(event)
            if (state.hit && 'point' in state.hit) onSelect(state.hit.point === selected ? null : state.hit.point)
            else if (state.hit) onInsert(state.hit.stretch, toGround(camera, size, place.x, place.y))
            else onAdd(toGround(camera, size, place.x, place.y))
        }
    }

    function press(event: KeyboardEvent) {
        if (event.ctrlKey || event.metaKey || event.altKey) return
        const far = event.shiftKey ? keyStep * 3 : keyStep
        const moves: Record<string, [number, number]> = {
            ArrowLeft: [far, 0],
            ArrowRight: [-far, 0],
            ArrowUp: [0, far],
            ArrowDown: [0, -far],
        }
        const step = moves[event.key]
        if (step) setCamera(c => pan(c, ...step))
        else if (event.key === '+' || event.key === '=') setCamera(c => zoomAt(c, size, size.width / 2, size.height / 2, c.zoom + 1))
        else if (event.key === '-') setCamera(c => zoomAt(c, size, size.width / 2, size.height / 2, c.zoom - 1))
        else if (event.key === 'Enter' || event.key === ' ') onAdd(toGround(camera, size, size.width / 2, size.height / 2))
        else if (event.key === 'Escape') onSelect(null)
        else return
        event.preventDefault()
    }

    const last = display.length - 1
    return (
        <div
            ref={element}
            className="re-map"
            role="application"
            tabIndex={0}
            aria-label={label}
            aria-describedby={describedBy}
            data-zoom={camera.zoom.toFixed(2)}
            data-grab={dragged ? 'drag' : undefined}
            onKeyDown={press}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
        >
            <svg
                className="re-field"
                width={size.width}
                height={size.height}
                viewBox={`0 0 ${size.width} ${size.height}`}
                aria-hidden="true"
            >
                <g transform={`translate(${size.width / 2} ${size.height / 2}) scale(${pixelsPerUnit}) translate(${-local.x} ${-local.y})`}>
                    {Layer && size.width > 0 && (
                        <Layer
                            track={sheet}
                            camera={{ x: local.x, y: local.y, zoom: local.zoom }}
                            view={View}
                            found={onMap}
                            trails
                            feet={unitOf('run', unit) === 'mi'}
                        />
                    )}
                </g>
            </svg>
            <svg
                className="re-draw"
                width={size.width}
                height={size.height}
                viewBox={`0 0 ${size.width} ${size.height}`}
                aria-hidden="true"
            >
                {path && <path className="re-line casing" d={path} />}
                {path && <path className="re-line" d={path} />}
                {line.stretches.map((s, i) =>
                    s.note && s.note !== 'waiting' && display[i + 1]?.snap ? (
                        <path key={'s' + i} className="re-line straight" d={pathOf(stretchPx[i]!)} />
                    ) : null,
                )}
                {marks.map(mark => {
                    const p = pxOf(mark)
                    return (
                        <g key={mark.n} className="re-mark" transform={`translate(${p.x} ${p.y})`}>
                            <rect x="-15" y="-8" width="30" height="16" rx="8" />
                            <text>
                                {mark.n} {unit}
                            </text>
                        </g>
                    )
                })}
                {dragged?.held && gesture.current.kind === 'drag' && gesture.current.touch && (
                    <line className="re-stem" x1={dragged.held.x} y1={dragged.held.y} x2={dragged.held.x} y2={dragged.held.y + lift} />
                )}
                {pointPx.map((p, i) => (
                    <g
                        key={i}
                        className="re-point"
                        data-end={i === 0 ? 'start' : i === last ? 'end' : undefined}
                        data-selected={i === selected || undefined}
                        data-lifted={dragged?.point === i || undefined}
                        transform={`translate(${p.x} ${p.y})`}
                    >
                        <circle className="re-halo" r={i === selected || dragged?.point === i ? 17 : 13} />
                        <circle className="re-dot" r={i === 0 || i === last ? 8 : 9} />
                        {i > 0 && i < last && <text className="re-no">{i + 1}</text>}
                    </g>
                ))}
            </svg>
        </div>
    )
}
