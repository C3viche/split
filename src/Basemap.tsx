import { memo, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import {
    chooseNames,
    layers,
    type Layer,
    nameStep,
    placeTile,
    tilesFor,
    type MapTile,
    type PlacedName,
    type TileId,
} from './analysis/basemap'
import type { Camera, Track } from './analysis/routeView'
import { contourStep, type ContourTile } from './analysis/contours'
import { heightZoom } from './analysis/heights'
import { contoursFor } from './contourFinder'
import { loadHeightTile } from './heightTiles'
import { closestZoom, known, loadTile } from './mapTiles'

/** The card in pixels, with the drawing inside it. */
export interface View {
    width: number
    height: number
    /** The middle of the drawing, where the camera points. */
    x: number
    y: number
    /** Pixels that a local unit takes while the whole route is shown. */
    scale: number
    /** What floats over the card. A name half under it could not be read. */
    covers: { left: number; right: number; top: number; bottom: number }[]
}
interface BasemapProps {
    track: Track
    camera: Camera
    view: View
    /** Says whether there is a map here, once that is known. */
    found: (any: boolean) => void
    /** For a route maker: steps are drawn, and peaks and trails are named. */
    trails?: boolean
    /** Say heights in feet. */
    feet?: boolean
    /** Draw contour lines. Off, the heights are only looked for, to say whether there are any. */
    contours?: boolean
    /** Says whether there are contour lines to show here, or heights while they are off, once that is known. */
    heights?: (any: boolean) => void
}
interface Drawn {
    id: TileId
    tile: MapTile
}

/** A zoom passes many levels on its way. Only the one it stops at is worth asking for. */
const settleMs = 120
const nameOfPlace = ({ z, x, y }: TileId) => [z, x, y].join('/')

/** Keeps what is drawn until the tiles that replace it are there, and gives up on those no longer wanted. */
function useTiles(wanted: TileId[], found: BasemapProps['found'], trails: boolean) {
    const [drawn, setDrawn] = useState<Drawn[]>([])
    const latest = useRef(wanted)
    const pending = useRef(new Map<string, AbortController>())
    const report = useRef(found)
    const any = useRef(false)
    const key = wanted.map(nameOfPlace).join(' ')
    useEffect(() => {
        latest.current = wanted
        report.current = found
    })

    useEffect(() => {
        const wanted = latest.current,
            loading = pending.current
        const names = new Set(wanted.map(nameOfPlace)),
            failed = new Set<string>()
        for (const [name, control] of loading)
            if (!names.has(name)) {
                control.abort()
                loading.delete(name)
            }
        let active = true
        function settle() {
            if (!active) return
            const ready = wanted.flatMap(id => {
                const tile = known(id, trails)
                return tile ? [{ id, tile }] : []
            })
            const done = wanted.every(id => known(id, trails) !== undefined || failed.has(nameOfPlace(id)))
            const zoom = wanted[0]?.z
            setDrawn(old =>
                done
                    ? ready
                    : old[0] && zoom !== undefined && old[0].id.z !== zoom
                      ? old
                      : [...ready, ...old.filter(({ id }) => !ready.some(next => nameOfPlace(next.id) === nameOfPlace(id)))],
            )
            any.current ||= ready.length > 0
            if (done || any.current) report.current(any.current)
        }
        const start = () => {
            settle()
            for (const id of wanted) {
                const name = nameOfPlace(id)
                if (known(id, trails) !== undefined) continue
                const control = loading.get(name) ?? new AbortController()
                loading.set(name, control)
                loadTile(id, control.signal, trails)
                    .catch(() => {
                        failed.add(name)
                    })
                    .finally(() => {
                        if (loading.get(name) === control) loading.delete(name)
                        settle()
                    })
            }
        }
        const timer = setTimeout(start, any.current ? settleMs : 0)
        return () => {
            active = false
            clearTimeout(timer)
        }
    }, [key, trails])
    useEffect(() => {
        const loading = pending.current
        return () => {
            for (const control of loading.values()) control.abort()
            loading.clear()
        }
    }, [])
    return drawn
}

/** Keeps the lines until those that replace them are there. Where nothing is wanted, it only finds out whether there are heights. */
function useContours(wanted: TileId[], step: number, feet: boolean, on: boolean, heights?: (any: boolean) => void) {
    const [drawn, setDrawn] = useState<{ id: TileId; tile: ContourTile }[]>([])
    const latest = useRef(wanted)
    const report = useRef(heights)
    useEffect(() => {
        latest.current = wanted
        report.current = heights
    })
    const key = wanted.map(nameOfPlace).join(' ')
    useEffect(() => {
        const ids = latest.current
        let active = true
        async function run() {
            if (!ids[0]) return
            if (!on) {
                if (!report.current) return
                const tile = await loadHeightTile(ids[0]).catch(() => undefined)
                if (active && tile !== undefined) report.current(!!tile)
                return
            }
            const found = await Promise.all(
                ids.map(id =>
                    contoursFor(id, step, feet).then(
                        tile => (tile ? { id, tile } : null),
                        () => undefined,
                    ),
                ),
            )
            if (!active) return
            const ready = found.flatMap(one => (one ? [one] : []))
            // A tile that could not be had is asked for again the next time, and the others are shown now.
            // Flat ground has heights and no lines, and a control that changes nothing would only puzzle.
            if (found.some(one => one !== undefined)) report.current?.(ready.some(({ tile }) => !!tile.lines || !!tile.index))
            setDrawn(ready)
        }
        const timer = setTimeout(() => void run(), settleMs)
        return () => {
            active = false
            clearTimeout(timer)
        }
    }, [key, step, feet, on])
    return on ? drawn : []
}

/** Faint lines of equal height, drawn under the streets. */
const Contours = memo(function Contours({ drawn, track }: { drawn: { id: TileId; tile: ContourTile }[]; track: Track }) {
    return (
        <g className="map-contours">
            {drawn.map(({ id, tile }) => {
                const { x, y, scale } = placeTile(track, id)
                const transform = `translate(${x} ${y}) scale(${scale})`
                return (
                    <g key={nameOfPlace(id)} transform={transform}>
                        {tile.lines && <path className="minor" d={tile.lines} />}
                        {tile.index && <path className="index" d={tile.index} />}
                    </g>
                )
            })}
        </g>
    )
})

/** One path for each class and tile. Kept apart so that moving and reading never build them again. */
const Shapes = memo(function Shapes({ drawn, track, only }: { drawn: Drawn[]; track: Track; only: readonly Layer[] }) {
    return only.map(layer => (
        <g key={layer} className={'map-' + layer}>
            {drawn.map(({ id, tile }) => {
                const { x, y, scale } = placeTile(track, id)
                return (
                    tile.shapes[layer] && (
                        <path key={nameOfPlace(id)} d={tile.shapes[layer]} transform={`translate(${x} ${y}) scale(${scale})`} />
                    )
                )
            })}
        </g>
    ))
})

/** Parks and water lie under the contour lines, and roads and paths over them. */
const under = layers.filter(layer => layer === 'green' || layer === 'water'),
    over = layers.filter(layer => layer !== 'green' && layer !== 'water')
/** Pixels from the edge of the card where the map begins to fade. */
const margin = 14
function Names({ names, scale, camera, view, feet }: { names: PlacedName[]; scale: number; camera: Camera; view: View; feet: boolean }) {
    return names.map(({ key, text, kind, x, y, angle, reachX, reachY, meters }) => {
        const [left, top] = [view.x + (x - camera.x) * scale, view.y + (y - camera.y) * scale]
        const whole =
            left - reachX > margin &&
            left + reachX < view.width - margin &&
            top - reachY > margin &&
            top + reachY < view.height - margin &&
            !view.covers.some(
                cover =>
                    left + reachX > cover.left && left - reachX < cover.right && top + reachY > cover.top && top - reachY < cover.bottom,
            )
        if (left + reachX < 0 || left - reachX > view.width || top + reachY < 0 || top - reachY > view.height) return null
        return (
            <g key={key} transform={`translate(${x} ${y}) rotate(${angle})`}>
                {/* The size of a name is in pixels, whatever the zoom. */}
                <text className={`map-name ${kind}${whole ? '' : ' cut'}`} style={{ transform: `scale(${1 / scale})` }}>
                    {meters === undefined
                        ? text
                        : `▲ ${text} ${feet ? Math.round(meters * 3.28084).toLocaleString('en-US') + ' ft' : Math.round(meters).toLocaleString('en-US') + ' m'}`}
                </text>
            </g>
        )
    })
}

const between = (least: number, most: number, value: number) => Math.max(least, Math.min(most, value))

/** The background under a route: water, green space, roads and a few names. It is placed as the route is. */
export const Basemap = memo(function Basemap({
    track,
    camera,
    view,
    found,
    trails = false,
    feet = false,
    contours = false,
    heights,
}: BasemapProps) {
    const scale = view.scale * camera.zoom
    const area = {
        left: camera.x - view.x / scale,
        right: camera.x + (view.width - view.x) / scale,
        top: camera.y - view.y / scale,
        bottom: camera.y + (view.height - view.y) / scale,
    }
    const wanted = tilesFor(track, area, scale, closestZoom())
    // Heights end at zoom 11, and lines are spaced by how close the map is looked at.
    const lines = useContours(
        tilesFor(track, area, scale, heightZoom),
        contourStep(Math.log2((track.frame.scale * scale) / 512), feet),
        feet,
        contours,
        heights,
    )
    const drawn = useTiles(wanted, found, trails)
    const step = view.scale * nameStep(camera.zoom)
    const names = useMemo(
        () =>
            chooseNames(
                [
                    ...drawn.map(({ id, tile }) => ({ id, names: tile.names })),
                    ...lines.map(({ id, tile }) => ({ id, names: tile.labels })),
                ].flatMap(({ id, names }) => {
                    const place = placeTile(track, id)
                    return names.map(name => ({
                        ...name,
                        x: place.x + name.x * place.scale,
                        y: place.y + name.y * place.scale,
                        room: name.room * place.scale,
                    }))
                }),
                track,
                step,
            ),
        [drawn, lines, track, step],
    )

    // Roads widen as they come closer, though less than they really would.
    const meter = (step * Math.max(track.frame.width, track.frame.height)) / track.extentM
    const widths = {
        '--major': between(1.5, 8, 14 * meter) + 'px',
        '--minor': between(0.8, 4.5, 8 * meter) + 'px',
        '--path': between(0.7, 1.6, 3 * meter) + 'px',
    } as CSSProperties
    return (
        <g className="map" style={widths}>
            <g className="map-shapes">
                <Shapes drawn={drawn} track={track} only={under} />
            </g>
            <Contours drawn={lines} track={track} />
            <g className="map-shapes">
                <Shapes drawn={drawn} track={track} only={over} />
            </g>
            <Names names={names} scale={scale} camera={camera} view={view} feet={feet} />
        </g>
    )
})
