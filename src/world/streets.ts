/** The streets around a place, anywhere on earth, with the routes on them. */
import { closestZoom } from '../mapTiles'
import {
    BufferAttribute,
    BufferGeometry,
    Color,
    DoubleSide,
    Mesh,
    PerspectiveCamera,
    Scene,
    ShaderMaterial,
    type WebGLRenderer,
} from 'three'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js'
import { grid, type MapTile, type NameKind, type TileId } from '../analysis/basemap'
import type { Position } from '../analysis/route'
import { pairs } from '../pairs'
import type { Stretch } from '../workouts/stretch'
import { makeTaken, placeNames, type Label } from './names'
import { paints, type Theme } from './paint'
import {
    eyeOf,
    isNear,
    keyOf,
    parentOf,
    planeAt,
    project,
    sight,
    standing,
    switchAt,
    tilesInView,
    tileSquare,
    toPlane,
    type Eye,
    type Ground,
    type Look,
    type Plane,
    type Room,
    type Size,
} from './plane'
import { shadeOf } from '../workouts/stretches'
import { fillOf, lineLayers, linesOf, mostSide, type Mesh as Shape } from './shapes'
import { coverOf, makeLoader } from './tiles'

/** Meters that each kind of line is wide on the ground, and the pixels it never gets narrower than. As `lineLayers` has them. */
const widths = [6, 5, 11, 24],
    leastPx = [0.9, 0.7, 0.7, 1]
/** Tiles that are held. Those that were not seen for longest go first. */
const mostHeld = 72
/** Closer than this the streets only get bigger. The server says how far its file goes, and it may be less. */
const finest = 15
const deepest = () => Math.min(finest, closestZoom())
/** Levels further out at which the ground is loaded as well. It fills in where the finer tiles are still missing. */
const coarser = 3
const appearMs = 260,
    /** How often names are chosen again while the picture moves. In between they only move along. */
    chooseMs = 220

const fillVertex = `
attribute vec2 spot;
void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(spot.x, 0., spot.y, 1.); }`
const fillFragment = `
uniform vec3 tone;
uniform float shown;
void main() {
    gl_FragColor = vec4(tone, shown);
    #include <colorspace_fragment>
}`
const lineVertex = `
attribute vec4 spot;
attribute vec2 side;
uniform vec3 tones[4];
uniform vec4 shown;
uniform vec4 width, least;
/** Meters that a pixel takes one meter away, grid steps in a meter, and the size of a meter in the map against the equator. */
uniform float pixel, steps, shrink;
varying vec4 color;
void main() {
    int kind = int(spot.z + .5);
    vec4 middle = projectionMatrix * modelViewMatrix * vec4(spot.x, 0., spot.y, 1.);
    float here = middle.w * pixel;
    float thin = least[kind] * here;
    vec2 at = spot.xy + side * ${mostSide.toFixed(1)} * max(width[kind], thin) * .5 * steps;
    // What would be narrower than a pixel is paler instead. Small ways are gone before the next coarser tile, which lacks them.
    float strength = kind == 3 ? max(.45, min(1., width[3] / thin)) : min(1., width[kind] / thin);
    float far = here / shrink;
    if (kind == 1) strength *= 1. - smoothstep(${(switchAt(13) * 0.7).toFixed(2)}, ${switchAt(13).toFixed(2)}, far);
    if (kind == 2) strength *= 1. - smoothstep(${(switchAt(12) * 0.8).toFixed(2)}, ${switchAt(12).toFixed(2)}, far);
    color = vec4(tones[kind], strength * shown[kind]);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(at.x, 0., at.y, 1.);
}`
const lineFragment = `
varying vec4 color;
void main() {
    gl_FragColor = color;
    #include <colorspace_fragment>
}`

/** Within a tile, bottom to top. The same layer of all tiles is drawn before the next one, so no edge of a tile shows. */
const [ground, green, water, lines, layersOfTile] = [0, 1, 2, 3, 4] as const
/** Tiles that only fill in lie below, the coarser the lower. */
const ownTier = 20
const routesOrder = 1000

interface Held {
    id: TileId
    tile: MapTile | null
    /** Undefined until it was turned into triangles. */
    parts?: Mesh[]
    /** Milliseconds since it was first shown, or undefined before. */
    age?: number
    /** Which kinds of lines were already there when it came, from a coarser or finer tile, and so do not appear slowly. */
    before: { fills: boolean; lines: [number, number, number, number] }
    used: number
}
interface ShownName extends Ground {
    tag: HTMLElement
    label: Label
}

export interface Streets {
    readonly plane: Plane | undefined
    /** Makes the graphics card ready for the first time that streets are drawn. */
    warm: (renderer: WebGLRenderer) => void
    /** Moves the ground to another place. Nothing is drawn of the last one. */
    open: (at: Position) => void
    close: () => void
    paint: (theme: Theme) => void
    /** The routes to draw, paler when they are not what this is about. */
    routes: (list: Stretch[], quiet: boolean) => void
    /** One route over all others. A break in it stays a break. */
    pick: (segments: Position[][] | null) => void
    /** How much of the picked route is drawn, from 0 to 1. */
    reveal: (share: number) => void
    /** Where the picture is going, so that its tiles are there in time. */
    expect: (look: Look, size: Size, room: Room) => void
    /** Whether all that is expected is there, or cannot be had for now. */
    ready: () => boolean
    /** A little of what is waiting to be done. Answers whether there is more, or something still moves. */
    work: (ms: number, still: boolean) => boolean
    draw: (renderer: WebGLRenderer, look: Look, size: Size, room: Room, now: number) => void
    /** Whether names are to be chosen again although nothing moves. */
    unnamed: (now: number) => boolean
    hide: () => void
    /** Leaves out the smallest ways, for a device that is slow. */
    plain: (on: boolean) => void
    dispose: () => void
}

export function makeStreets(
    labels: HTMLElement,
    loadTile: (id: TileId, signal: AbortSignal) => Promise<MapTile | null>,
    /** Called when there is something new to draw. */
    wake: () => void,
): Streets {
    const scene = new Scene(),
        camera = new PerspectiveCamera(sight, 1, 1, 10)
    // Placed once for each picture by `draw`, and by nothing else.
    scene.matrixWorldAutoUpdate = false
    let plane: Plane | undefined,
        colors = paints.light,
        clock = 0

    // ---- Tiles
    const flat = { depthTest: false, depthWrite: false, transparent: true, side: DoubleSide }
    const fillPaint = () =>
        new ShaderMaterial({
            ...flat,
            vertexShader: fillVertex,
            fragmentShader: fillFragment,
            uniforms: { tone: { value: new Color() }, shown: { value: 1 } },
        })
    const fills = [fillPaint(), fillPaint(), fillPaint()] as const
    const linePaint = new ShaderMaterial({
        ...flat,
        vertexShader: lineVertex,
        fragmentShader: lineFragment,
        uniforms: {
            tones: { value: lineLayers.map(() => new Color()) },
            shown: { value: [1, 1, 1, 1] },
            width: { value: widths },
            least: { value: leastPx },
            pixel: { value: 1 },
            steps: { value: 1 },
            shrink: { value: 1 },
        },
    })
    const square = new BufferGeometry()
        // A hair more than the tile, so that nothing beneath shows between two of them.
        .setAttribute('spot', new BufferAttribute(Int16Array.of(-4, -4, grid + 4, -4, grid + 4, grid + 4, -4, grid + 4), 2))
        .setIndex([0, 1, 2, 0, 2, 3])

    // Making the shaders ready takes a moment, which would show at the first sight of the streets. These are never drawn.
    const early = new Scene(),
        stroke = new LineSegmentsGeometry().setPositions([0, 0, 0, 1, 0, 0]),
        strokePaints = [true, false].map(vertexColors => new LineMaterial({ vertexColors, transparent: true }))
    early.add(
        ...[...fills, linePaint].map(material => new Mesh(square, material)),
        ...strokePaints.map(paint => new LineSegments2(stroke, paint)),
    )

    let held = new Map<string, Held>()
    /** Arrived, and not yet turned into triangles. */
    let waiting: Held[] = [],
        drawn: Held[] = [],
        smallest = true
    /** The coarsest level at which each town or neighborhood is named. The coarser, the better known. */
    const known = new Map<string, number>()
    const loader = makeLoader(loadTile, (id, tile) => {
        const one: Held = { id, tile, before: { fills: false, lines: [0, 0, 0, 0] }, used: clock }
        held.set(keyOf(id), one)
        waiting.push(one)
        for (const { text, kind } of tile?.names ?? []) if (kind === 'place') known.set(text, Math.min(known.get(text) ?? Infinity, id.z))
        wake()
    })

    function geometryOf({ spot, side, index }: Shape) {
        const geometry = new BufferGeometry().setAttribute('spot', new BufferAttribute(spot, side ? 4 : 2))
        if (side) geometry.setAttribute('side', new BufferAttribute(side, 2, true))
        return geometry.setIndex(new BufferAttribute(spot.length / (side ? 4 : 2) > 65535 ? index : Uint16Array.from(index), 1))
    }
    function build(one: Held) {
        one.parts = []
        if (!plane) return
        const { x, z, side } = tileSquare(plane, one.id),
            { shapes } = one.tile ?? {}
        const add = (order: number, geometry: BufferGeometry, material: ShaderMaterial, before: () => void) => {
            const mesh = new Mesh(geometry, material)
            mesh.frustumCulled = false
            mesh.matrixAutoUpdate = false
            mesh.matrix.makeScale(side / grid, 1, side / grid).setPosition(x, 0, z)
            mesh.matrixWorld.copy(mesh.matrix)
            mesh.userData.order = order
            mesh.visible = false
            // The materials are shared by all tiles. Only what differs is set for each.
            mesh.onBeforeRender = () => {
                before()
                material.uniformsNeedUpdate = true
            }
            scene.add(mesh)
            one.parts!.push(mesh)
        }
        const appeared = () => Math.min(1, (one.age ?? 0) / appearMs)
        const fill = (order: 0 | 1 | 2, geometry: BufferGeometry) => {
            const material = fills[order]
            add(order, geometry, material, () => {
                material.uniforms.shown!.value = one.before.fills ? 1 : appeared()
            })
        }
        fill(ground, square)
        if (!shapes) return
        for (const [order, layer] of [
            [green, 'green'],
            [water, 'water'],
        ] as const) {
            const shape = fillOf(shapes[layer])
            if (shape) fill(order, geometryOf(shape))
        }
        const shape = linesOf(shapes)
        if (!shape) return
        const { shown, steps } = linePaint.uniforms as Record<'shown' | 'steps', { value: unknown }>
        add(lines, geometryOf(shape), linePaint, () => {
            const now = appeared()
            shown.value = one.before.lines.map((before, kind) => (kind === 1 && !smallest ? 0 : Math.max(before, now)))
            steps.value = grid / side
        })
    }
    function drop(one: Held) {
        for (const mesh of one.parts ?? []) {
            scene.remove(mesh)
            if (mesh.geometry !== square) mesh.geometry.dispose()
        }
        waiting = waiting.filter(other => other !== one)
        held.delete(keyOf(one.id))
        loader.forget(keyOf(one.id))
    }

    /** Chooses which tiles are drawn, and in which order. */
    function lay(eye: Eye, plane: Plane) {
        const last = new Set(drawn.map(({ id }) => keyOf(id)))
        const { own, beneath } = coverOf(tilesInView(eye, plane, deepest()), key => !!held.get(key)?.parts)
        const next: Held[] = []
        const show = (id: TileId, tier: number) => {
            const one = held.get(keyOf(id))!
            one.used = clock
            if (one.age === undefined) {
                one.age = 0
                // What was on the screen here until now decides what has to appear, and what only changes its shape.
                let level: number | undefined
                for (let up = 1; up <= id.z && level === undefined; up++) if (last.has(keyOf(parentOf(id, up)))) level = id.z - up
                for (const { id: other } of level === undefined ? drawn : [])
                    if (other.z > id.z && keyOf(parentOf(other, other.z - id.z)) === keyOf(id)) level = other.z
                if (level !== undefined) one.before = { fills: true, lines: [1, +(level > 12), +(level > 11), 1] }
            }
            for (const mesh of one.parts!) {
                mesh.visible = true
                mesh.renderOrder = tier * layersOfTile + (mesh.userData.order as number)
            }
            next.push(one)
        }
        for (const one of drawn) for (const mesh of one.parts ?? []) mesh.visible = false
        for (const id of beneath) show(id, id.z)
        for (const id of own) show(id, ownTier)
        drawn = next
    }

    // ---- Routes
    let stretches: Stretch[] = [],
        quiet = false,
        picked: Position[][] | null = null,
        share = 1,
        routes: LineSegments2 | undefined,
        /** The dark line and the light one around it. */
        mark: [halo: LineSegments2, line: LineSegments2] | undefined,
        /** The same lines as plain pairs of ends, for names to keep away from. */
        routeEnds: Float32Array | undefined,
        markEnds: Float32Array | undefined,
        thin = false
    function strokes(ends: Float32Array, order: number, tones?: Float32Array) {
        const geometry = new LineSegmentsGeometry()
        geometry.setPositions(ends)
        if (tones) geometry.setColors(tones)
        const line = new LineSegments2(
            geometry,
            new LineMaterial({ vertexColors: !!tones, depthTest: false, depthWrite: false, transparent: true }),
        )
        line.renderOrder = routesOrder + order
        line.frustumCulled = false
        scene.add(line)
        return line
    }
    function erase(line: LineSegments2 | undefined) {
        if (!line) return
        scene.remove(line)
        line.geometry.dispose()
        line.material.dispose()
    }
    const onGround = (plane: Plane, line: Position[]) => line.map(at => toPlane(plane, at))
    function thicken() {
        if (routes) routes.material.linewidth = thin ? 3 : 4
        if (mark) [mark[0].material.linewidth, mark[1].material.linewidth] = thin ? [7.5, 4] : [9, 4.5]
    }
    function drawRoutes() {
        erase(routes)
        routes = routeEnds = undefined
        if (!plane) return
        const here = plane
        const found = stretches
            .map(({ points, times, discipline, who }) => ({ points: onGround(here, points), times, discipline, who }))
            .filter(({ points }) => points.length > 1 && points.every(isNear))
            // The busiest on top.
            .sort((a, b) => a.times - b.times)
        const most = found.at(-1)?.times ?? 0
        const ends: number[] = [],
            tones: number[] = [],
            [from, to, pale] = [new Color(), new Color(), new Color(colors.streets.land)]
        for (const { points, times, discipline, who } of found) {
            const [light, usual, dark] = who === undefined ? colors.ramp[discipline] : colors.people[who % colors.people.length]!,
                step = shadeOf(times, most) / 3
            if (step < 0.5) from.set(light).lerp(to.set(usual), step * 2)
            else from.set(usual).lerp(to.set(dark), step * 2 - 1)
            if (quiet) from.lerp(pale, 0.62)
            for (const [a, b] of pairs(points)) {
                ends.push(a.x, 0, a.z, b.x, 0, b.z)
                tones.push(from.r, from.g, from.b, from.r, from.g, from.b)
            }
        }
        if (!ends.length) return
        routeEnds = Float32Array.from(ends)
        routes = strokes(routeEnds, 0, Float32Array.from(tones))
        thicken()
    }
    function drawMark() {
        mark?.forEach(erase)
        mark = markEnds = undefined
        if (!plane || !picked) return
        const here = plane
        const ends = picked.flatMap(part =>
            pairs(onGround(here, part)).flatMap(([a, b]) => (isNear(a) && isNear(b) ? [a.x, 0, a.z, b.x, 0, b.z] : [])),
        )
        if (!ends.length) return
        markEnds = Float32Array.from(ends)
        mark = [strokes(markEnds, 1), strokes(markEnds, 2)]
        mark[0].material.color.set(colors.halo)
        mark[1].material.color.set(colors.pick)
        thicken()
        uncover()
    }
    function uncover() {
        if (!mark || !markEnds) return
        const count = Math.max(1, Math.round((markEnds.length / 6) * share))
        for (const line of mark) line.geometry.instanceCount = count
    }

    // ---- Names
    const sheet = document.createElement('div')
    sheet.className = 'world-names'
    // The names of streets are part of the picture. Everything that matters is in the page's text.
    sheet.setAttribute('aria-hidden', 'true')
    labels.prepend(sheet)
    const names = new Map<string, ShownName>(),
        ruler = document.createElement('canvas').getContext('2d'),
        lengths = new Map<string, number>()
    let chosen = -Infinity,
        stale = false
    function lengthOf(text: string, kind: NameKind) {
        const key = kind + text
        let length = lengths.get(key)
        if (length === undefined) {
            if (ruler) ruler.font = `500 ${kind === 'road' ? 11 : 12}px ${getComputedStyle(labels).fontFamily}`
            length = Math.ceil(ruler?.measureText(text).width ?? text.length * 7.4) + 2
            lengths.set(key, length)
        }
        return length
    }
    function takenBy(eye: Eye, ends: Float32Array | undefined) {
        const taken = makeTaken()
        for (let i = 0; ends && i < ends.length; i += 6) {
            const a = project(eye, ends[i]!, ends[i + 2]!),
                b = project(eye, ends[i + 3]!, ends[i + 5]!)
            const seen = (x: number, y: number) => x > -50 && x < eye.width + 50 && y > -50 && y < eye.height + 50
            if (seen(a.x, a.y) || seen(b.x, b.y)) taken.line(a.x, a.y, b.x, b.y)
        }
        return taken
    }
    function choose(eye: Eye, size: Size, room: Room) {
        if (!plane) return
        const found: Label[] = [],
            spots = new Map<string, Ground>()
        // Street names help once streets can be told apart, and would only be noise over a whole town.
        const close = eye.d / eye.focus < 4.2
        drawn.forEach(({ id, tile }) => {
            if (!tile) return
            const { x: west, z: north, side } = tileSquare(plane!, id),
                step = side / grid
            tile.names.forEach(({ text, kind, x, y, angle, room: along }, i) => {
                if (text.length > 34 || (kind === 'road' && !close)) return
                const at = { x: west + x * step, z: north + y * step },
                    seen = project(eye, at.x, at.z)
                if (seen.x < 0 || seen.x > size.width || seen.y < 0 || seen.y > size.height) return
                const key = [kind, text, Math.round(at.x / 40), Math.round(at.z / 40)].join(' ')
                let slope = 0,
                    space = Infinity
                if (along < Infinity) {
                    ;({ slope, space } = leaning(eye, at, angle, along * step))
                    if (space < 60) return
                }
                const rank =
                    kind === 'place'
                        ? (known.get(text) ?? id.z) * 10
                        : kind === 'road'
                          ? 300 - Math.min(90, space / 10)
                          : kind === 'green'
                            ? 160
                            : 150
                spots.set(key, at)
                // One that is there already stays before others like it, so that names do not come and go.
                found.push({
                    key,
                    text,
                    kind,
                    x: seen.x,
                    y: seen.y,
                    angle: slope,
                    width: lengthOf(text, kind),
                    space,
                    rank: rank + i / 1000 - (names.has(key) ? 6 : 0),
                })
            })
        })
        const free = (size.width - room.left - room.right) * (size.height - room.top - room.bottom)
        const most = Math.max(6, Math.min(26, Math.round(free / 34_000)))
        const placed = placeNames(
            found,
            size,
            { left: room.left + 8, top: room.top + 40, right: room.right + 8, bottom: room.bottom + 22 },
            most,
            {
                all: takenBy(eye, markEnds),
                routes: takenBy(eye, routeEnds),
            },
        )
        const keep = new Set(placed.map(({ key }) => key))
        for (const [key, name] of names)
            if (!keep.has(key)) {
                names.delete(key)
                name.tag.dataset.gone = ''
                setTimeout(() => name.tag.remove(), 220)
            }
        for (const label of placed) {
            const old = names.get(label.key)
            if (old) {
                old.label = label
                continue
            }
            const tag = document.createElement('span')
            tag.className = 'world-name ' + label.kind
            tag.textContent = label.text
            sheet.append(tag)
            names.set(label.key, { ...spots.get(label.key)!, tag, label })
        }
    }
    /** How a direction on the ground leans in the picture, and how many pixels a length along it takes. */
    function leaning(eye: Eye, { x, z }: Ground, angle: number, length: number) {
        const turned = (angle * Math.PI) / 180,
            [east, south] = [(Math.cos(turned) * length) / 2, (Math.sin(turned) * length) / 2],
            a = project(eye, x - east, z - south),
            b = project(eye, x + east, z + south)
        const slope = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI
        return { slope: slope > 90 ? slope - 180 : slope < -90 ? slope + 180 : slope, space: Math.hypot(b.x - a.x, b.y - a.y) }
    }
    function moveNames(eye: Eye, size: Size, room: Room) {
        for (const { x, z, tag, label } of names.values()) {
            const at = project(eye, x, z)
            // Names fade before they reach the words of the page.
            const inside =
                at.x > room.left && at.x < size.width - room.right && at.y > room.top + 10 && at.y < size.height - room.bottom - 8
            tag.style.transform = `translate(${at.x.toFixed(1)}px,${at.y.toFixed(1)}px) translate(-50%,-50%) rotate(${label.angle.toFixed(1)}deg)`
            tag.classList.toggle('out', !inside)
        }
    }
    function clearNames() {
        sheet.replaceChildren()
        names.clear()
    }

    function recolor() {
        const { land, green, water, path, minor, major } = colors.streets
        fills.forEach((material, i) => (material.uniforms.tone!.value as Color).set([land, green, water][i]!))
        ;(linePaint.uniforms.tones!.value as Color[]).forEach((color, i) => color.set([water, path, minor, major][i]!))
        scene.background = new Color(land)
        drawRoutes()
        drawMark()
    }
    function close() {
        for (const one of [...held.values()]) drop(one)
        held = new Map()
        drawn = waiting = []
        known.clear()
        loader.want([])
        clearNames()
        plane = undefined
    }
    recolor()

    return {
        get plane() {
            return plane
        },
        warm: renderer => void renderer.compile(early, camera),
        open(at) {
            close()
            plane = planeAt(at)
            linePaint.uniforms.shrink!.value = Math.cos((at.lat * Math.PI) / 180)
            chosen = -Infinity
            drawRoutes()
            drawMark()
        },
        close,
        paint(theme) {
            colors = paints[theme]
            recolor()
        },
        routes(list, pale) {
            if (stretches === list && quiet === pale) return
            stretches = list
            quiet = pale
            drawRoutes()
        },
        pick(segments) {
            picked = segments
            drawMark()
            stale = true
        },
        reveal(to) {
            share = to
            uncover()
        },
        expect(look, size, room) {
            if (!plane) return
            const wanted = tilesInView(eyeOf(look, size, room), plane, deepest()),
                under = new Map(wanted.map(id => parentOf(id, coarser)).map(id => [keyOf(id), id]))
            for (const id of wanted) under.delete(keyOf(id))
            loader.want([...under.values(), ...wanted])
            // Only what is neither seen nor expected may go.
            const keep = new Set([...wanted, ...under.values(), ...drawn.map(({ id }) => id)].map(keyOf))
            const spare = [...held.values()].filter(({ id }) => !keep.has(keyOf(id))).sort((a, b) => a.used - b.used)
            for (const one of spare.slice(0, Math.max(0, held.size - mostHeld))) drop(one)
        },
        ready: () => !waiting.length && loader.settled(),
        work(ms, still) {
            clock++
            // One tile takes a few milliseconds, so no more than one for each picture.
            const next = waiting.shift()
            if (next) {
                build(next)
            }
            let moving = !!waiting.length || !!next
            for (const one of drawn) {
                if (one.age === undefined || one.age >= appearMs) continue
                one.age = still ? appearMs : one.age + ms
                moving = true
            }
            return moving
        },
        draw(renderer, look, size, room, now) {
            if (!plane) return
            const eye = eyeOf(look, size, room),
                { width, height } = size,
                stand = standing(look)
            lay(eye, plane)
            camera.aspect = width / height
            camera.near = look.d * 0.05
            camera.far = look.d * 8
            camera.setViewOffset(width, height, width / 2 - eye.middleX, height / 2 - eye.middleY, width, height)
            camera.position.set(stand.x, stand.y, stand.z)
            camera.lookAt(look.x, 0, look.z)
            camera.updateMatrixWorld()
            linePaint.uniforms.pixel!.value = 1 / eye.focus
            const narrow = width <= 760
            if (thin !== narrow) {
                thin = narrow
                thicken()
            }
            renderer.render(scene, camera)
            stale = now - chosen < chooseMs
            if (!stale) {
                choose(eye, size, room)
                chosen = now
            }
            moveNames(eye, size, room)
        },
        unnamed: now => stale && now - chosen >= chooseMs,
        hide: clearNames,
        plain(on) {
            smallest = !on
        },
        dispose() {
            loader.dispose()
            close()
            erase(routes)
            mark?.forEach(erase)
            sheet.remove()
            square.dispose()
            stroke.dispose()
            for (const material of [...fills, linePaint, ...strokePaints]) material.dispose()
        },
    }
}
