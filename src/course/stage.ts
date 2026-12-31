/** The course as a 3D picture. React starts it, tells it what to show, and stops it. It never reads or changes anything else. */
import {
    Box3,
    Color,
    DirectionalLight,
    Fog,
    HemisphereLight,
    Matrix4,
    Mesh,
    PCFShadowMap,
    PerspectiveCamera,
    PlaneGeometry,
    PMREMGenerator,
    Quaternion,
    Raycaster,
    Scene,
    Vector2,
    Vector3,
    WebGLRenderer,
    type Group,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import type { CourseId, Fuel, RaceSport } from '../data'
import { bikeShape } from './bike'
import { kits, landmarks } from './catalog'
import { itemOf, loadAthlete, loadLandmark, personM, personOf, type Model, type Person } from './figures'
import type { CourseFile } from './model'
import { seen as makeSeen, setPage, thinned, wakePaint } from './paint'
import { lights } from './palette'
import { rememberedQuality } from './quality'
import { sceneryOf, type Scenery } from './scenery'
import { loadShapes, type Shapes } from './shapes'
import { terrainOf, type Terrain } from './terrain'

export interface Figure {
    id: string
    name: string
    /** Which of the athletes of the sport. */
    athlete: number
    /** A CSS color, such as `var(--athlete-2)`. */
    color: string
    /** How far beside the middle of the road they run. */
    lane: number
}
/** How wide the road of an obstacle course is, in meters (its surface). */
const obstacleRoad = 1
export interface Placed extends Fuel {
    id: number
}
export interface Showing {
    /** The member is the first. */
    figures: Figure[]
    fuel: Placed[]
    /** The piece of fuel that is picked. */
    picked: number | null
    /** The whole course, or up close with the member. */
    wide: boolean
    racing: boolean
    /** Someone is on their way, so nobody stands still. */
    playing: boolean
}
/**
 * What a course with more on it than a road puts in the picture: an obstacle race. The stage still moves the camera, the people and the
 * light, and asks this for the rest. All of it is in meters, because a course that has this is drawn at a scale of one unit to a meter.
 */
export interface Extra {
    /** A course is built: add to the scene what belongs on it, and the words that name it to `tags`. */
    attach: (scene: Scene, terrain: Terrain, file: CourseFile, tags: HTMLElement) => void
    /** Another course is coming, or none: take away what `attach` added. */
    detach: () => void
    theme: (dark: boolean) => void
    /** Where the member is when it is not at their place on the road: fills `out` and answers yes. */
    where: (out: Vector3) => boolean
    /** What to look at and from where while the member is on an obstacle. Answers no when the camera is to follow them as usual. */
    shot?: (out: Shot) => boolean
    /** The member's body is made, or gone. */
    dress: (person: Person | undefined) => void
    /**
     * Sets where the member stands and how, before the clips move their body, when it is not on the road. `scale` is the size the stage gave
     * their group. Answers how their legs go, or nothing where the road is right.
     */
    style: (person: Person, scale: number) => { moving: boolean; speed: number } | undefined
    /** Answers whether the whole course puts a ring or a name of its own where a place name, `wide` pixels wide, would stand at x and y. */
    takes?: (camera: PerspectiveCamera, width: number, height: number, x: number, y: number, wide: number) => boolean
    /** Once a frame: puts the words in place, and answers whether something is still moving. `free` tells whether the words may go there. */
    frame: (
        look: {
            camera: PerspectiveCamera
            width: number
            height: number
            wide: boolean
            near: number
            free: (x: number, y: number) => boolean
        },
        seconds: number,
    ) => boolean
    dispose: () => void
}
/** How an obstacle race wants to be seen while the member is on an obstacle: all of these points, from this side. */
export interface Shot {
    /** Another one means the camera has to fly there. */
    key: number
    points: Vector3[]
    /** Which way the camera lies from what is looked at: a unit vector. */
    toward: Vector3
    /** The picture is taller than it is wide, so the camera looks down more, to keep the ground behind the obstacle. */
    portrait: boolean
    /** Where the runner's feet are, when there are feet to show. */
    feet?: Vector3
}
export interface Stage {
    /** Shows another course. Rejects when its files cannot be loaded, and then the one before stays. */
    course: (id: CourseId, file: CourseFile) => Promise<void>
    show: (next: Showing) => void
    /**
     * Draws one frame, with everyone where they are at this moment, from 0 to 1. `tempo` is how fast their legs move, 1 as usual.
     * `ms` is the whole time since the frame before. Answers whether anything goes on moving.
     */
    draw: (places: ReadonlyMap<string, number>, seconds: number, tempo: number, ms: number) => boolean
    dispose: () => void
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))
/** The share of the way to go in a moment, the same at any frame rate. */
const soon = (rate: number, seconds: number) => 1 - Math.exp(-rate * seconds)
const up = new Vector3(0, 1, 0)

/**
 * What each level of quality draws: the share of the screen's pixels in each direction, the side of the picture of the shadows, and
 * whether every tree, house and spectator is there. Nothing here makes the shaders new, which would stop the picture for a moment.
 */
const looks = [
    { sharp: 1, shadows: 2048, full: true },
    { sharp: 0.75, shadows: 2048, full: true },
    { sharp: 0.62, shadows: 1024, full: true },
    { sharp: 0.55, shadows: 1024, full: false },
] as const
/** On a screen with large pixels fewer than these would show. */
const roughest = 0.7
/** With reduced motion, this many seconds after the last change everything has come to rest. */
const settling = 3

interface Runner {
    figure: Figure
    color: Color
    tag: HTMLElement
    wide: number
    lift: number
    before: number
    person?: Person
}

/** What differs in the picture: how high a name floats, how high the camera looks, how close it comes, and how far apart people go. */
const views = {
    run: { head: 2.05, look: 1, near: 1, apart: 1 },
    ride: { head: 2.1, look: 1, near: 0.92, apart: 1.4 },
    swim: { head: 0.6, look: 0.35, near: 0.52, apart: 2.4 },
} as const satisfies Record<RaceSport, unknown>

/** At one unit to a meter the runner is as tall as a person, and the camera comes as close as it did to a runner of a marathon. */
const obstacleView = { head: 1, look: 1, near: 0.42, apart: 1 }

/**
 * `host` gets the picture and the names over it. `corner` and `dock` are the words that lie over it, top left and at the bottom,
 * and are kept clear. `tap` is told of a place on the road that was tapped, and `wake` when there is something to draw again.
 */
export function openStage(
    host: HTMLElement,
    corner: HTMLElement,
    dock: HTMLElement,
    sport: RaceSport,
    still: () => boolean,
    { tap, wake }: { tap: (place: number) => void; wake: () => void },
    extra?: Extra,
): Stage {
    // Throws where there is no WebGL.
    const renderer = new WebGLRenderer({ antialias: true, alpha: true })
    const canvas = renderer.domElement,
        tags = document.createElement('div')
    canvas.className = 'course-canvas'
    tags.className = 'course-tags'
    host.append(canvas, tags)
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = PCFShadowMap

    const scene = new Scene(),
        camera = new PerspectiveCamera(30, 1, extra ? 0.3 : 0.6, extra ? 9000 : 3200),
        sky = new HemisphereLight(lights.sky, lights.ground, 1),
        sun = new DirectionalLight(lights.sun, 2),
        fog = new Fog(lights.sky, 30, 60),
        page = new Color(),
        done = new Color(),
        seen = makeSeen()
    sun.castShadow = true
    const quality = rememberedQuality('course')
    let look: (typeof looks)[number] = looks[quality.level]
    sun.shadow.mapSize.setScalar(look.shadows)
    Object.assign(sun.shadow.camera, { left: -34, right: 34, top: 34, bottom: -34, near: 1, far: 140 })
    sun.shadow.bias = -0.0015
    sun.shadow.normalBias = 0.09
    const soften = () => {
        sun.shadow.radius = 5 * (look.shadows / 2048)
    }
    soften()
    const maker = new PMREMGenerator(renderer),
        room = maker.fromScene(new RoomEnvironment(), 0.04)
    maker.dispose()
    scene.environment = room.texture
    scene.background = page
    scene.fog = fog
    scene.add(sky, sun, sun.target)

    const controls = new OrbitControls(camera, canvas)
    controls.enablePan = false
    controls.enableDamping = true
    controls.minDistance = extra ? 2.5 : 7
    controls.maxDistance = extra ? 30000 : 1400
    controls.maxPolarAngle = 1.45

    const view = extra ? obstacleView : views[sport],
        bike = sport === 'ride' ? bikeShape() : undefined,
        waves =
            sport === 'swim'
                ? { shape: new PlaneGeometry(2.6, 2.6).rotateX(-Math.PI / 2).rotateY(Math.PI), paint: wakePaint(seen) }
                : undefined
    let disposed = false,
        terrain: Terrain | undefined,
        scenery: Scenery | undefined,
        showing: Showing = { figures: [], fuel: [], picked: null, wide: false, racing: false, playing: false },
        places: ReadonlyMap<string, number> = new Map(),
        dark = false,
        asked = 0,
        /** A course is on its way, and there is none yet. */
        loading = false,
        /** Seconds left until everything has come to rest. */
        lively = settling,
        inSight = true
    /** Something changed, so there is something to draw. */
    function stir() {
        lively = settling
        wake()
    }
    const runners = new Map<string, Runner>(),
        items = new Map<number, { kind: Fuel['kind']; group: Group; dispose: () => void }>()
    let names: { tag: HTMLElement; at: Vector3; wide: number }[] = []
    const me = () => showing.figures[0]?.id
    const place = () => places.get(me() ?? '') ?? 0

    /** Loaded once and used by every course. */
    let shapes: Promise<Shapes> | undefined
    /** Each athlete's files once, however many are drawn as them. */
    const models = new Map<number, Promise<Model>>()
    function modelOf(number: number) {
        let model = models.get(number)
        if (!model) {
            model = loadAthlete(sport, number)
            models.set(number, model)
            model.catch(() => models.delete(number))
        }
        return model
    }

    function theme() {
        const style = getComputedStyle(host)
        dark = style.colorScheme === 'dark'
        const color = style.getPropertyValue('--canvas').trim()
        page.set(color)
        fog.color.set(color)
        setPage(seen, color)
        seen.night.value = +dark
        scene.environmentIntensity = dark ? 0.3 : 0.2
        sky.intensity = dark ? 0.8 : 1.15
        sun.intensity = dark ? 1.7 : 1.75
        for (const { color, figure } of runners.values()) readColor(color, figure.color)
        const mine = runners.get(me() ?? '')
        if (mine) done.copy(mine.color)
        scenery?.theme(dark)
        extra?.theme(dark)
        stir()
    }
    const swatch = document.createElement('i')
    tags.append(swatch)
    /** three.js knows no CSS variables, so the browser is asked what one stands for. */
    function readColor(color: Color, css: string) {
        swatch.style.color = css
        color.set(getComputedStyle(swatch).color)
    }

    // The part of the picture that no words lie over.
    let width = 1,
        height = 1,
        open = 1,
        below = 0,
        above = 0,
        /** How far the middle of the picture is moved to the right, out of the way of the words. */
        beside = 0,
        /** How much of the picture's right side is under a card. */
        cover = 0,
        sheet = { right: 0, bottom: 0 }
    function size() {
        width = host.clientWidth || 1
        height = host.clientHeight || 1
        const box = host.getBoundingClientRect(),
            words = corner.getBoundingClientRect()
        sheet = { right: words.right - box.left, bottom: words.bottom - box.top }
        below = dock.offsetHeight
        // A card that floats over the right of the picture, in the dock, takes that much of it.
        const card = dock.querySelector('[data-cover]')?.getBoundingClientRect()
        cover = card && width >= height ? clamp(box.right - card.left + 12, 0, width * 0.5) : 0
        above = width < height ? sheet.bottom + 8 : 0
        open = clamp((height - below - above) / height, extra ? 0.2 : 0.35, 1)
        camera.aspect = width / height
        aim()
        // The whole of an obstacle race is fitted to what the words leave free, so it is fitted again when that changes.
        if (extra && showing.wide) fly(true)
        // A new size empties the picture, and this may run after the last drawing before the screen shows it.
        if (fit() && terrain) renderer.render(scene, camera)
        stir()
    }
    /** Gives the picture its size in pixels. Answers whether it changed. */
    function fit() {
        const best = Math.min(devicePixelRatio, 2),
            ratio = Math.max(best * look.sharp, Math.min(best, roughest)),
            { width: wide, height: high } = canvas
        if (wide === Math.floor(width * ratio) && high === Math.floor(height * ratio)) return false
        renderer.setPixelRatio(ratio)
        renderer.setSize(width, height, false)
        return true
    }
    /** Goes to the level of quality that keeps the picture smooth. It is drawn right after, so nothing is ever empty. */
    function adapt() {
        const next = looks[quality.level]
        if (next === look) return
        const { shadows, full } = look
        look = next
        fit()
        if (next.shadows !== shadows) {
            sun.shadow.mapSize.setScalar(next.shadows)
            sun.shadow.map?.dispose()
            sun.shadow.map = null
            soften()
        }
        if (next.full && !full) crowd(true)
    }
    function crowd(whole: boolean) {
        for (const { mesh, all, kept } of scenery?.crowds ?? []) mesh.count = whole ? all : kept
    }
    /** Trees, houses and spectators sink into the ground one after another. Those that are gone are no longer drawn at all. */
    function thinOut(seconds: number) {
        const { thin } = seen,
            goal = look.full ? thinned.none : thinned.all
        if (thin.value === goal) return
        // Until they are gone nothing is saved, and the level cannot be judged.
        quality.pause()
        const step = still() ? 1 : (seconds / 1.2) * (thinned.all - thinned.none)
        thin.value = clamp(goal, thin.value - step, thin.value + step)
        if (thin.value === thinned.all) crowd(false)
    }
    function aim() {
        // This also brings the camera's own numbers up to date.
        camera.setViewOffset(width, height, -beside, (below - above) / 2, width, height)
    }
    /** Up close the land runs under the words and fades there. The whole course has to fit beside them. */
    const wantedBeside = () => (width >= height ? (showing.wide ? sheet.right / 2 : extra ? (sheet.right - cover) / 2 : -cover / 2) : 0)

    // From the side of an obstacle: far enough that all of it lies in the part of the picture that nothing covers.
    const shot: Shot = { key: -1, points: [], toward: new Vector3(), portrait: false },
        shotBox = new Box3(),
        shotRight = new Vector3(),
        shotUp = new Vector3(),
        shotBack = new Vector3(),
        shotAt = new Vector3(),
        closeA = new Vector3(),
        closeB = new Vector3()
    /** Fills `target` and `offset` and answers yes while there is an obstacle to look at. */
    function framed(target: Vector3, offset: Vector3) {
        shot.points.length = 0
        shot.portrait = width < height
        if (!extra?.shot?.(shot)) {
            shot.key = -1
            return false
        }
        shotBox.makeEmpty()
        const near = closer && shot.feet
        if (near) {
            // Close: a standing runner takes about two fifths of the free height, which leaves a crouching one a third and over 110 pixels.
            const half = 0.95 * Math.min(2.2, (height * open) / 140)
            shotBox.expandByPoint(closeA.copy(shot.feet!).addScaledVector(up, 0.95 - half))
            shotBox.expandByPoint(closeB.copy(shot.feet!).addScaledVector(up, 0.95 + half))
            shot.points.length = 0
            shot.points.push(closeA, closeB)
        } else for (const point of shot.points) shotBox.expandByPoint(point)
        shotBox.getCenter(target)
        shotBack.copy(shot.toward).negate()
        shotRight.crossVectors(shotBack, up).normalize()
        shotUp.crossVectors(shotRight, shotBack)
        const tanV = Math.tan((camera.fov * Math.PI) / 360),
            limitV = tanV * open * 0.9,
            limitH = tanV * ((width - cover - (width >= height ? sheet.right : 0)) / height) * 0.9
        let far = near ? 3.5 : 7
        for (const point of shot.points) {
            shotAt.copy(point).sub(target)
            far = Math.max(
                far,
                Math.abs(shotAt.dot(shotRight)) / limitH - shotAt.dot(shotBack),
                Math.abs(shotAt.dot(shotUp)) / limitV - shotAt.dot(shotBack),
            )
        }
        offset.copy(shot.toward).multiplyScalar(Math.min(far, 140))
        return true
    }

    // Where the camera wants to be. The rest of the time it only follows.
    let flight: { done: number; target: Vector3; offset: Vector3 } | undefined,
        faced = 0,
        raised = 0
    function wanted(terrain: Terrain) {
        const tall = width < height,
            target = new Vector3(),
            offset = new Vector3()
        if (showing.wide) {
            const { box, mean } = terrain,
                half = Math.tan((15 * Math.PI) / 180),
                x = (box.max.x - box.min.x) / 2 + 14,
                z = (box.max.z - box.min.z) / 2 + 10
            // From the south, or from the north where the hills are in the south.
            const front = mean.z < -0.35 ? -1 : 1
            if (tall && extra) {
                // An obstacle race is long and thin: turned so that its long side runs up the picture, it fills the free part.
                let sx = 0,
                    sz = 0,
                    xx = 0,
                    zz = 0,
                    xz = 0
                const { road } = terrain,
                    n = road.length
                for (const p of road) {
                    sx += p.x / n
                    sz += p.z / n
                }
                for (const p of road) {
                    xx += (p.x - sx) ** 2
                    zz += (p.z - sz) ** 2
                    xz += (p.x - sx) * (p.z - sz)
                }
                const turn = 0.5 * Math.atan2(2 * xz, xx - zz)
                let dx = Math.cos(turn),
                    dz = Math.sin(turn)
                // Along the picture, or across it, whichever the free part is more like.
                if (width > height * open * 1.3) [dx, dz] = [-dz, dx]
                if (dz > 0) {
                    dx = -dx
                    dz = -dz
                }
                target.set(sx, 0, sz)
                const tilt = 1.0,
                    back = new Vector3(-dx * Math.cos(tilt), Math.sin(tilt), -dz * Math.cos(tilt)),
                    across = new Vector3().crossVectors(back, up).normalize(),
                    high = new Vector3().crossVectors(across, back),
                    tanV = Math.tan((camera.fov * Math.PI) / 360),
                    limitV = tanV * open * 0.92,
                    limitH = tanV * camera.aspect * 0.94
                let far = 50
                for (const p of road) {
                    const dx2 = p.x - sx,
                        dy2 = p.y,
                        dz2 = p.z - sz,
                        along = dx2 * back.x + dy2 * back.y + dz2 * back.z
                    far = Math.max(
                        far,
                        Math.abs(dx2 * across.x + dz2 * across.z) / limitH + along,
                        Math.abs(dx2 * high.x + dy2 * high.y + dz2 * high.z) / limitV + along,
                    )
                }
                offset.copy(back).multiplyScalar(far * 1.06)
            } else if (tall) {
                const far = Math.max((x * 0.72) / (half * open), z / (half * camera.aspect)) * 1.02
                offset.set(-0.7 * far, 0.7 * far, 0.14 * far)
            } else {
                const far =
                    Math.max(x / (half * camera.aspect * (1 - sheet.right / width)), (z * 0.62 + box.max.y * 0.5) / (half * open * 0.8)) *
                    1.04
                target.y = far * 0.05
                offset.set(-far * 0.02, far * 0.62, far * 0.8 * front)
            }
        } else if (!framed(target, offset)) {
            if (!extra?.where(target)) terrain.at(place(), target)
            target.y += view.look
            const angle = terrain.bearing(place()),
                reach = (tall ? 17 : 18.4) * view.near
            offset.set(Math.sin(angle) * reach, (tall ? 9 : 7.4) * view.near, Math.cos(angle) * reach)
        }
        return { target, offset }
    }

    // The sun stands behind the viewer's shoulder, or most of what is in sight would be in the shade.
    const sunFrom = new Vector3(),
        sunOut = new Quaternion(),
        sunIn = new Quaternion()
    function sunrise({ mean }: Terrain) {
        const angle = showing.wide ? (mean.z < -0.35 ? Math.PI : 0) - 0.87 : Math.atan2(mean.x, mean.z) - 0.4
        sunFrom.set(Math.sin(angle) * 34, 48, Math.cos(angle) * 34)
        sunOut.setFromRotationMatrix(new Matrix4().lookAt(sunFrom, new Vector3(), up))
        sunIn.copy(sunOut).invert()
    }
    function fly(jump: boolean) {
        if (!terrain) return
        sunrise(terrain)
        if (jump || still()) {
            const { target, offset } = wanted(terrain)
            controls.target.copy(target)
            camera.position.copy(target).add(offset)
            faced = terrain.bearing(place())
            raised = 0
            flight = undefined
        } else flight = { done: 0, target: controls.target.clone(), offset: camera.position.clone().sub(controls.target) }
    }

    function nameTag(text: string, color?: string) {
        const tag = document.createElement('span')
        tag.className = color ? 'course-tag' : 'course-tag course-place'
        if (color) {
            const dot = document.createElement('i')
            dot.style.background = color
            tag.append(dot)
        }
        tag.append(text)
        tags.append(tag)
        return tag
    }
    function drop(runner: Runner) {
        if (runner.figure.id === me()) extra?.dress(undefined)
        runner.tag.remove()
        if (runner.person) scene.remove(runner.person.group)
        runner.person?.dispose()
    }
    async function dress(runner: Runner) {
        const { athlete: number, id } = runner.figure
        const model = await modelOf(number).catch(() => undefined)
        // They may have left or changed while the files were on their way. Without files there is still their name.
        const late = () => disposed || runners.get(id) !== runner || runner.figure.athlete !== number
        if (!model || late()) return
        const person = personOf(model, bike, id === me() ? undefined : runner.color)
        if (waves) {
            const behind = new Mesh(waves.shape, waves.paint)
            behind.position.y = 0.012
            behind.renderOrder = 3
            person.group.add(behind)
        }
        // The first with a new kind of paint would stop the picture for a moment.
        await renderer.compileAsync(person.group, camera, scene)
        if (late()) {
            person.dispose()
            return
        }
        if (runner.person) scene.remove(runner.person.group)
        runner.person?.dispose()
        runner.person = person
        scene.add(person.group)
        if (id === me()) extra?.dress(person)
        quality.pause()
        stir()
    }
    function show(next: Showing) {
        const wide = showing.wide !== next.wide
        showing = next
        for (const [id, runner] of runners)
            if (!next.figures.some(figure => figure.id === id)) {
                drop(runner)
                runners.delete(id)
            }
        for (const figure of next.figures) {
            const known = runners.get(figure.id)
            if (known && known.figure.name === figure.name && known.figure.color === figure.color) {
                const changed = known.figure.athlete !== figure.athlete
                known.figure = figure
                if (changed) void dress(known)
                continue
            }
            if (known) drop(known)
            const runner: Runner = { figure, color: new Color(), tag: nameTag(figure.name, figure.color), wide: 0, lift: 0, before: 0 }
            if (figure.id === me()) runner.tag.style.zIndex = '1'
            readColor(runner.color, figure.color)
            if (figure.id === me()) done.copy(runner.color)
            runners.set(figure.id, runner)
            void dress(runner)
        }
        for (const [id, item] of items)
            if (next.fuel.find(fuel => fuel.id === id)?.kind !== item.kind) {
                scene.remove(item.group)
                item.dispose()
                items.delete(id)
            }
        for (const { id, kind } of next.fuel) {
            if (items.has(id)) continue
            const things: { dispose: () => void }[] = []
            const group = itemOf(kind, thing => {
                things.push(thing)
                return thing
            })
            scene.add(group)
            items.set(id, { kind, group, dispose: () => things.forEach(thing => thing.dispose()) })
        }
        if (wide) fly(false)
        stir()
    }

    async function course(id: CourseId, file: CourseFile) {
        const ticket = ++asked
        loading = !terrain
        try {
            await build(id, file, ticket)
        } finally {
            if (ticket === asked) loading = false
        }
    }
    async function build(id: CourseId, file: CourseFile, ticket: number) {
        const marks = landmarks.filter(mark => mark.course === id),
            kit = kits[id]
        // A course without its landmarks is still the course.
        const [objects, ...found] = await Promise.all([
            (shapes ??= loadShapes()),
            ...marks.map(mark => loadLandmark(mark).catch(() => undefined)),
        ])
        const late = () => disposed || ticket !== asked
        if (late()) return
        const next = terrainOf(file, marks)
        const built = marks.flatMap((mark, i) => (found[i] ? [{ mark, shape: found[i] }] : []))
        const made = sceneryOf(next, built, kit, objects, done, seen)
        // The shaders are made ready while the course before is still in sight, and with them the glass a landmark can turn to.
        for (const clear of [true, false]) {
            for (const { paint } of made.famous) paint.transparent = clear
            if (clear) renderer.compile(made.group, camera, scene)
        }
        await renderer.compileAsync(made.group, camera, scene)
        if (late()) {
            made.dispose()
            return
        }
        const old = scenery
        if (old) scene.remove(old.group)
        extra?.detach()
        for (const { tag } of names) tag.remove()
        terrain = next
        scenery = {
            ...made,
            dispose() {
                made.dispose()
                for (const { shape } of built) shape.geometry.dispose()
            },
        }
        scene.add(made.group)
        extra?.attach(scene, next, file, tags)
        old?.dispose()
        names = file.places.map(([name, at]) => ({ tag: nameTag(name), at: next.at(at), wide: 0 }))
        crowd(seen.thin.value < thinned.all)
        theme()
        size()
        fly(true)
        quality.pause()
        stir()
    }

    // ---- Every frame
    const spot = new Vector3(),
        right = new Vector3(),
        focus = new Vector3(),
        move = new Vector3(),
        steady = new Vector3()
    let spin = 0,
        rested = false
    /** Where a point is on the picture, in CSS pixels, or nothing when it is behind the camera. */
    function onPage(point: Vector3, above: number) {
        spot.copy(point)
        spot.y += above
        spot.project(camera)
        return spot.z > 1 ? undefined : { x: ((spot.x + 1) / 2) * width, y: ((1 - spot.y) / 2) * height }
    }
    function put(tag: HTMLElement, at: { x: number; y: number } | undefined, shown = true) {
        const visible = shown && !!at && at.x > -40 && at.x < width + 40 && at.y > -20 && at.y < height + 20
        tag.style.visibility = visible ? 'visible' : 'hidden'
        if (visible) tag.style.transform = `translate(${at.x.toFixed(1)}px,${at.y.toFixed(1)}px) translate(-50%,-100%)`
    }

    function drawPeople({ at, side, pieces }: Terrain, seconds: number, tempo: number, grow: number) {
        const usual = grow * (showing.wide ? 0.72 : 0.6),
            labels: { x: number; y: number; wide: number }[] = []
        for (const { id, lane } of showing.figures) {
            const runner = runners.get(id)
            if (!runner) continue
            // At one unit to a meter a person is as tall as they are.
            const scale = extra && runner.person ? (grow * personM) / runner.person.height : usual
            const now = places.get(id) ?? 0,
                step = now - runner.before
            runner.before = now
            if (step) lively = settling
            at(now, spot)
            side(now, right)
            const out = lane * view.apart * Math.min(grow, 1.2)
            // A swimmer lies in the lane, which is drawn just above the water.
            move.set(spot.x + right.x * out, spot.y + (sport === 'swim' ? 0.045 : 0.1), spot.z + right.z * out)
            if (runner.person) {
                const { group } = runner.person
                group.position.copy(move)
                group.rotation.y = Math.atan2(right.z, -right.x) + (step < -1e-5 ? Math.PI : 0)
                group.scale.setScalar(scale)
                const off = id === me() ? extra?.style(runner.person, scale) : undefined
                if (off) move.copy(group.position)
                const moving = off ? off.moving : Math.abs(step) > 1e-6 || (showing.playing && now < 1)
                runner.person.step(still() ? 0 : seconds * (moving ? tempo * (off?.speed ?? 1) : 1), moving)
            }
            if (id === me()) seen.front.value = now * pieces
            // Names that would cover each other move up, one above the next.
            const point = onPage(move, extra ? grow * personM * 1.12 : view.head * scale)
            runner.wide ||= runner.tag.offsetWidth
            let lift = 0
            if (point) {
                for (let n = 0; n < showing.figures.length; n++) {
                    const hit = labels.find(
                        label =>
                            label.wide > 24 &&
                            Math.abs(label.x - point.x) < (label.wide + runner.wide) / 2 &&
                            Math.abs(label.y - point.y + lift) < 24,
                    )
                    if (!hit) break
                    lift = point.y - hit.y + 24
                }
                labels.push({ x: point.x, y: point.y - lift, wide: runner.wide })
                // Their body is in the way of a place name too.
                labels.push({ x: point.x, y: point.y + 26, wide: 24 })
            }
            runner.lift += (lift - runner.lift) * soon(10, seconds)
            put(runner.tag, point && { x: point.x, y: point.y - runner.lift })
        }
        for (const name of names) {
            name.wide ||= name.tag.offsetWidth
            const point = onPage(name.at, showing.wide ? 9 : 4.4),
                near = showing.wide || name.at.distanceTo(controls.target) < 38
            const free =
                !!point &&
                !(point.x < sheet.right + 50 && point.y < sheet.bottom + 24) &&
                !(showing.wide && extra?.takes?.(camera, width, height, point.x, point.y, name.wide)) &&
                (!showing.wide ||
                    !labels.some(
                        label => Math.abs(label.x - point.x) < (label.wide + name.wide) / 2 + 4 && Math.abs(label.y - point.y) < 22,
                    ))
            if (free && near && showing.wide) labels.push({ ...point, wide: name.wide })
            put(name.tag, point, free && near)
        }
    }

    function drawFuel({ at: along }: Terrain, grow: number) {
        const quiet = still(),
            size = Math.min(grow, 5.5),
            mine = place()
        for (const { id, at } of showing.fuel) {
            const item = items.get(id)
            if (!item) continue
            along(at, spot)
            // In the race it is taken: it rises and is gone.
            const taken = showing.racing && mine > at ? clamp((mine - at) * 260, 0, 1) : 0
            item.group.visible = taken < 1
            item.group.scale.setScalar(size * 0.42 * (1 - taken) * (id === showing.picked ? 1.25 : 1))
            item.group.position.set(spot.x, spot.y + (0.75 + taken * 1.1 + (quiet ? 0 : Math.sin(spin * 2 + id) * 0.12)) * size, spot.z)
            item.group.rotation.y = quiet ? 0.3 : spin * 1.2 + id
        }
    }

    /** The obstacle that the member is on, or -1. The camera flies when it changes. */
    function onObstacle() {
        shot.points.length = 0
        shot.portrait = width < height
        return extra?.shot?.(shot) ? shot.key : -1
    }
    let lastKey = -1,
        closer = false,
        touched = false
    function moveCamera(terrain: Terrain, seconds: number) {
        const { at, bearing, groundAt } = terrain
        const key = onObstacle()
        if (key !== lastKey) {
            lastKey = key
            closer = false
            touched = false
            if (!showing.wide && !flight) {
                fly(false)
                lively = settling
            }
        }
        // Playing through an obstacle brings the camera closer, unless they have moved it themselves.
        if (key >= 0 && showing.playing && !touched && !closer && !showing.wide) {
            closer = true
            fly(false)
            lively = settling
        }
        if (flight) {
            flight.done = Math.min(1, flight.done + seconds / 1.1)
            const t = 1 - (1 - flight.done) ** 3,
                { target, offset } = wanted(terrain)
            controls.target.lerpVectors(flight.target, target, t)
            camera.position.copy(controls.target).add(move.lerpVectors(flight.offset, offset, t))
            faced = bearing(place())
            raised = 0
            if (flight.done === 1) flight = undefined
        } else {
            camera.position.y -= raised
            if (!showing.wide) {
                if (framed(focus, move)) {
                    // On an obstacle the camera stays where it is, and the runner moves in the picture.
                } else if (!extra?.where(focus)) at(place(), focus)
                if (shot.key < 0) focus.y += view.look
                move.copy(focus).sub(controls.target)
                controls.target.add(move)
                camera.position.add(move)
                // It swings after them, or a sharp bend at a high speed would whip the picture round.
                const turn = shot.key >= 0 ? 0 : (bearing(place()) - faced) * (still() ? 1 : soon(4, seconds))
                if (shot.key >= 0) faced = bearing(place())
                if (turn) {
                    move.copy(camera.position).sub(controls.target).applyAxisAngle(up, turn)
                    camera.position.copy(controls.target).add(move)
                    faced += turn
                }
            }
        }
        controls.update()
        // Where a hillside would hide the runner, the camera looks from higher up.
        let need = 0
        if (!showing.wide)
            for (let k = 1; k <= 16; k++) {
                const t = k / 16,
                    from = controls.target,
                    to = camera.position,
                    ground = groundAt(lerp(from.x, to.x, t), lerp(from.z, to.z, t))
                if (ground) need = Math.max(need, (ground.y + (k < 4 ? 0.3 : 1) - lerp(from.y, to.y, t)) / t)
            }
        need = Math.min(need, 60)
        raised += (need - raised) * soon(need > raised ? 7 : 2.5, seconds)
        if (raised < 0.01) raised = 0
        camera.position.y += raised
        if (raised) camera.lookAt(controls.target)
        camera.updateMatrixWorld()
    }

    /** A landmark in front of the runner turns to glass. */
    function clearLandmarks(famous: Scenery['famous'], seconds: number) {
        const from = seen.eye.value,
            to = seen.goal.value,
            x = to.x - from.x,
            z = to.z - from.z
        for (const mark of famous) {
            const at = mark.mesh.position,
                t = clamp(((at.x - from.x) * x + (at.z - from.z) * z) / (x * x + z * z || 1), 0, 1)
            const before =
                Math.hypot(from.x + x * t - at.x, from.z + z * t - at.z) < mark.reach && lerp(from.y, to.y, t) < mark.top && !showing.wide
            const wanted = before ? 0.36 : 1
            if (mark.clear === wanted) continue
            mark.clear += (wanted - mark.clear) * soon(7, seconds)
            if (Math.abs(mark.clear - wanted) < 0.004) mark.clear = wanted
            mark.veil.visible = mark.clear < 1
            const { paint } = mark
            if (paint.transparent !== mark.clear < 1) {
                paint.transparent = mark.clear < 1
                paint.needsUpdate = true
            }
            paint.opacity = mark.clear
        }
    }

    function draw(now: ReadonlyMap<string, number>, seconds: number, tempo: number, ms: number) {
        places = now
        if (!terrain || !scenery) {
            quality.idle(ms)
            return loading
        }
        if (!inSight) return !(rested = true)
        if (rested) quality.pause()
        else quality.drew(ms)
        adapt()
        thinOut(seconds)
        spin += seconds
        if (!still()) seen.time.value = spin
        const far = camera.position.distanceTo(controls.target),
            grow = clamp(far / 30, 1, 9)
        // An obstacle course has a road that is a meter wide. Far away that is under a pixel, so it is drawn as wide as a line.
        const meters = (2 * far * Math.tan((camera.fov * Math.PI) / 360)) / height
        seen.widen.value = extra ? Math.max(1, ((width < height ? 2.4 : 3.2) * meters) / obstacleRoad) : 1
        seen.lift.value = seen.widen.value > 1 ? meters * 3 : 0
        if (extra) {
            // The whole of a race this long is further away than the camera used to see. Its depth is spread over what is in sight.
            const farPlane = Math.max(9000, far * 3),
                nearPlane = clamp(far * 0.003, 0.3, 40)
            if (camera.far !== farPlane || camera.near !== nearPlane) {
                camera.far = farPlane
                camera.near = nearPlane
                camera.updateProjectionMatrix()
            }
        }
        fog.near = far * 1.35
        fog.far = far * 2.9
        const aside = wantedBeside()
        if (beside !== aside) {
            beside = Math.abs(aside - beside) < 0.5 || still() ? aside : beside + (aside - beside) * soon(4, seconds)
            aim()
            lively = settling
        }
        moveCamera(terrain, seconds)
        drawPeople(terrain, seconds, tempo, grow)
        drawFuel(terrain, grow)
        seen.eye.value.copy(camera.position)
        if (!extra?.where(seen.goal.value)) terrain.at(place(), seen.goal.value)
        seen.goal.value.y += 0.7
        seen.clear.value += ((showing.wide ? 0 : 1) - seen.clear.value) * soon(5, seconds)
        clearLandmarks(scenery.famous, seconds)
        // The shadows move in whole steps of their picture, or their edges would crawl.
        const texel = 68 / look.shadows
        steady.copy(controls.target).applyQuaternion(sunIn)
        steady.x = Math.round(steady.x / texel) * texel
        steady.y = Math.round(steady.y / texel) * texel
        steady.applyQuaternion(sunOut)
        sun.target.position.copy(steady)
        sun.position.copy(steady).add(sunFrom)
        renderer.render(scene, camera)
        const free = (x: number, y: number) => !(x < sheet.right + 30 && y < sheet.bottom + 20) && y < height - below - 10
        if (extra?.frame({ camera, width, height, wide: showing.wide, near: far, free }, seconds)) lively = settling
        // People breathe, water flows and fuel turns, but not with reduced motion.
        lively = still() ? lively - seconds : settling
        rested = lively <= 0
        return !rested
    }

    // ---- Listening
    let down: { x: number; y: number } | undefined
    const ray = new Raycaster()
    const press = (event: PointerEvent) => {
        down = { x: event.clientX, y: event.clientY }
    }
    const release = (event: PointerEvent) => {
        if (!down || !terrain || !scenery || Math.hypot(event.clientX - down.x, event.clientY - down.y) > 6) return
        const box = canvas.getBoundingClientRect()
        ray.setFromCamera(
            new Vector2(((event.clientX - box.left) / box.width) * 2 - 1, 1 - ((event.clientY - box.top) / box.height) * 2),
            camera,
        )
        const [hit] = ray.intersectObject(scenery.land)
        if (!hit) return
        const { at, far } = terrain.nearest(hit.point.x, hit.point.z)
        if (far < (showing.wide ? 10 : 4)) tap(at / terrain.pieces)
    }
    canvas.addEventListener('pointerdown', press)
    canvas.addEventListener('pointerup', release)
    controls.addEventListener('start', () => {
        flight = undefined
        // Their own view of an obstacle stays until they open another.
        touched = true
    })
    controls.addEventListener('change', stir)
    const sight = new IntersectionObserver(([entry]) => {
        inSight = !!entry?.isIntersecting
        if (inSight) stir()
    })
    sight.observe(host)
    const sizes = new ResizeObserver(size)
    for (const part of [host, corner, dock]) sizes.observe(part)
    // A card comes and goes in the dock without changing its size.
    const cards = new MutationObserver(size)
    cards.observe(dock, { childList: true, subtree: true })
    const themed = host.closest('[data-theme]'),
        themes = new MutationObserver(theme)
    if (themed) themes.observe(themed, { attributes: true, attributeFilter: ['data-theme'] })
    theme()
    size()

    return {
        course,
        show,
        draw,
        dispose() {
            disposed = true
            sizes.disconnect()
            cards.disconnect()
            sight.disconnect()
            themes.disconnect()
            controls.dispose()
            for (const runner of runners.values()) drop(runner)
            for (const item of items.values()) item.dispose()
            for (const model of models.values())
                model.then(
                    ({ skin, scene }) => {
                        skin.dispose()
                        scene.traverse(part => {
                            if ('geometry' in part) (part.geometry as { dispose: () => void }).dispose()
                        })
                    },
                    () => {},
                )
            extra?.detach()
            extra?.dispose()
            scenery?.dispose()
            void shapes?.then(all => all.forEach(({ geometry }) => geometry.dispose()))
            for (const shape of Object.values(bike ?? {})) shape.dispose()
            waves?.shape.dispose()
            waves?.paint.dispose()
            room.dispose()
            sun.dispose()
            renderer.dispose()
            // A browser allows only a few at a time, and this page can be opened many times.
            renderer.forceContextLoss()
            canvas.remove()
            tags.remove()
        },
    }
}
