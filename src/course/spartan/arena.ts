/**
 * What an obstacle race adds to the picture of its course: the obstacles where they stand, the penalty loops that were earned, their
 * names over them, and where the member is while they are on an obstacle or on a loop. Everything is in meters.
 */
import {
    BufferGeometry,
    DoubleSide,
    Float32BufferAttribute,
    Group,
    Matrix4,
    Mesh,
    MeshStandardMaterial,
    Quaternion,
    Vector3,
    type PerspectiveCamera,
    type Scene,
} from 'three'
import type { CourseFile } from '../model'
import type { Extra } from '../stage'
import type { Terrain } from '../terrain'
import type { Athlete, Clips } from './athlete.js'
import { fileOf } from '../catalog'
import { loopColor, theme, wood } from './colors'
import { markSvg, outcomeOf, type Outcome } from './marks'
import { makeObstacle, recolor, size } from './models'
import { isObstacle, obstacleFacts, type ObstacleId } from './obstacles'
import type { Plan } from './plan'
import type { Race } from './sim'

/** What the runner's legs need to know of how the race is being played. */
export interface Drive {
    /** Real seconds spent playing. */
    wall: number
    /** Race seconds for each real second. */
    rate: number
    moving: boolean
    /** Meters a second on flat ground. */
    speed: number
}
export interface Arena extends Extra {
    /** The race to show, and how long a penalty loop is in meters. */
    set: (race: Race, plan: Plan, loopM: number) => void
    /** The moment of the race that is shown, and how it is being played. */
    at: (time: number, drive: Drive) => void
}

interface Built {
    id: ObstacleId
    index: number
    holder: Group
    group: Group
    at: Vector3
    /** Along the course, and which way is across it, up, and across to the right. */
    dir: Vector3
    side: Vector3
    top: Vector3
    loopSide: 1 | -1
    ring?: Mesh
    tag: HTMLElement
    wide: number
}

const up = new Vector3(0, 1, 0)
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))
/** Obstacles that hide the runner from the usual side: they climb up the face that is turned the other way. */
const otherSide = new Set<ObstacleId>(['olympus', 'zwall', 'helix', 'aframe', 'overwalls'])
/** The order that the names are kept in when they would cover one another. */
const urgency: Outcome[] = ['misses', 'unknown', 'clears', 'must']

/** Reads the motion clips and the code that puts hands and feet on the holds, which come when the first obstacle race is opened. */
export async function makeArena(): Promise<Arena> {
    const [motion, three, { GLTFLoader }, { sizes }, { pathOf }] = await Promise.all([
        import('./athlete.js'),
        import('three'),
        import('three/addons/loaders/GLTFLoader.js'),
        import('./sizes'),
        import('./models'),
    ])
    const {
        Box3,
        BoxGeometry,
        CapsuleGeometry,
        CylinderGeometry,
        IcosahedronGeometry,
        Matrix4,
        Mesh,
        MeshStandardMaterial,
        TorusGeometry,
    } = three
    motion.setup(
        {
            Box3,
            BoxGeometry,
            CapsuleGeometry,
            CylinderGeometry,
            Group,
            IcosahedronGeometry,
            Matrix4,
            Mesh,
            MeshStandardMaterial,
            Quaternion,
            TorusGeometry,
            Vector3,
        },
        GLTFLoader,
        {
            path: id => (isObstacle(id) ? pathOf(id) : []),
            _sizes: sizes,
            size: id => size(id as ObstacleId),
            makeObstacle: (_three, id, colors) => makeObstacle(id as ObstacleId, colors as never),
        },
    )
    const clips = await motion.loadClips(await (await fetch(fileOf('athlete/clips.glb'))).arrayBuffer())
    return arena(motion, clips)
}

/** Where the race starts and where it finishes, with their words in the whole view. */
interface End {
    tag: HTMLElement
    at: Vector3
    wide?: number
}

function arena(motion: typeof import('./athlete.js'), clips: Clips): Arena {
    let scene: Scene | undefined,
        terrain: Terrain | undefined,
        file: CourseFile | undefined,
        built: Built[] = [],
        ends: End[] = [],
        dark = false,
        race: Race | undefined,
        plan: Plan | undefined,
        loopM = 200,
        time = 0,
        athlete: Athlete | undefined,
        drive: Drive = { wall: 0, rate: 1, moving: false, speed: 3.3 }
    /** Where the runner's feet are. */
    const feet = new Vector3()
    const sceneUp = new Matrix4()
    const corners: Vector3[] = []
    const spot = new Vector3(),
        ahead = new Vector3(),
        behind = new Vector3(),
        projected = new Vector3()

    const ground = (x: number, z: number, fallback: number) => terrain?.groundAt(x, z)?.y ?? fallback

    /** Where on a loop beside an obstacle, from 0 to 1 once round. */
    function loopPoint(b: Built, u: number, out: Vector3) {
        const radius = loopM / (2 * Math.PI),
            outside = size(b.id).width / 2 + 2,
            a = u * Math.PI * 2,
            back = -Math.cos(a) * radius,
            along = Math.sin(a) * radius
        const lateral = outside + radius + back
        out.set(b.at.x + b.side.x * b.loopSide * lateral + b.dir.x * along, 0, b.at.z + b.side.z * b.loopSide * lateral + b.dir.z * along)
        out.y = ground(out.x, out.z, b.at.y)
        return out
    }

    /** A ribbon along a line, laid on the land. */
    function ribbon(points: Vector3[], width: number, color: string) {
        const position: number[] = [],
            index: number[] = []
        points.forEach((point, i) => {
            const before = points[Math.max(0, i - 1)]!,
                after = points[Math.min(points.length - 1, i + 1)]!,
                long = Math.hypot(after.x - before.x, after.z - before.z) || 1,
                sx = (-(after.z - before.z) / long) * width,
                sz = ((after.x - before.x) / long) * width
            for (const s of [-1, 1]) position.push(point.x + sx * s, point.y + 0.06, point.z + sz * s)
            if (i) index.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i - 1, 2 * i + 1, 2 * i)
        })
        const geometry = new BufferGeometry()
        geometry.setAttribute('position', new Float32BufferAttribute(position, 3))
        geometry.setIndex(index)
        geometry.computeVertexNormals()
        const paint = new MeshStandardMaterial({
            color,
            roughness: 1,
            side: DoubleSide,
            polygonOffset: true,
            polygonOffsetFactor: -4,
            polygonOffsetUnits: -40,
        })
        const mesh = new Mesh(geometry, paint)
        mesh.frustumCulled = false
        mesh.receiveShadow = true
        return mesh
    }

    function rings() {
        if (!scene || !race) return
        for (const b of built) {
            if (b.ring) {
                scene.remove(b.ring)
                b.ring.geometry.dispose()
                ;(b.ring.material as MeshStandardMaterial).dispose()
                b.ring = undefined
            }
            if (race.legs[b.index]?.outcome === 'misses') {
                const points = Array.from({ length: 121 }, (_, k) => loopPoint(b, k / 120, new Vector3()))
                b.ring = ribbon(points, 0.35, loopColor[theme(dark)])
                scene.add(b.ring)
            }
        }
    }

    function words() {
        built.forEach(b => {
            const outcome = outcomeOf(b.id, race?.legs[b.index]?.outcome ?? 'unknown')
            b.tag.dataset.outcome = outcome
            b.tag.innerHTML = markSvg(outcome) + `<span>${obstacleFacts[b.id].name}</span>`
            b.wide = 0
        })
    }

    /** The runner at this moment of the race, on the road, on an obstacle or on a penalty loop. */
    function stand() {
        const piece = plan?.at(time)
        if (!athlete || !piece || !race || !terrain || !file) return
        const L = file.lengthM
        if (piece.kind === 'stop') {
            const b = built[piece.i]
            if (!b) return
            const u = clamp((time - piece.t0) / Math.max(0.01, piece.t1 - piece.t0), 0, 1)
            loopPoint(b, 0, spot).applyMatrix4(sceneUp.copy(b.holder.matrix).invert())
            motion.placeAtObstacle(athlete, b.id, u, piece.miss ? 'misses' : 'clears', time, {
                duration: piece.t1 - piece.t0,
                rate: drive.rate,
                wall: drive.wall,
                moving: drive.moving,
                frame: b.holder.matrix,
                exit: { x: spot.x, z: spot.z },
            })
        } else if (piece.kind === 'loop') {
            const b = built[piece.i]
            if (!b) return
            const u = clamp((time - piece.t0) / Math.max(0.01, piece.t1 - piece.t0), 0, 1)
            loopPoint(b, u, spot)
            loopPoint(b, Math.min(1, u + 0.01), ahead)
            if (u > 0.985)
                loopPoint(b, u - 0.01, ahead)
                    .negate()
                    .addScaledVector(spot, 2)
            motion.placeRunning(athlete, {
                at: spot,
                yaw: Math.atan2(-(ahead.z - spot.z), ahead.x - spot.x),
                speed: drive.speed,
                rate: drive.rate,
                distance: u * loopM,
                wall: drive.wall,
                moving: drive.moving,
                tired: 1,
            })
        } else {
            const m = plan?.meters(time) ?? 0
            terrain.at(m / L, spot)
            terrain.at(Math.min(1, m / L + 3 / L), ahead)
            motion.placeRunning(athlete, {
                at: spot,
                yaw: Math.atan2(-(ahead.z - spot.z), ahead.x - spot.x),
                speed: drive.speed,
                rate: drive.rate,
                distance: m,
                wall: drive.wall,
                moving: drive.moving,
            })
        }
        athlete.frame.updateMatrixWorld(true)
        athlete.bones.Hips!.getWorldPosition(feet)
        feet.y -= 0.95
    }
    function mount() {
        if (scene && athlete && !athlete.frame.parent) scene.add(athlete.frame)
    }

    return {
        set(next, nextPlan, length) {
            race = next
            plan = nextPlan
            loopM = length
            rings()
            words()
            stand()
        },
        at(next, how) {
            time = next
            drive = how
            stand()
        },
        attach(sceneIn, terrainIn, fileIn, tagsIn) {
            scene = sceneIn
            mount()
            terrain = terrainIn
            file = fileIn
            const { obstacles = [], lengthM, lineLengthM = lengthM } = fileIn
            built = obstacles.flatMap((o, index) => {
                if (!isObstacle(o.id)) return []
                const place = (o.m * lengthM) / lineLengthM / lengthM,
                    reach = 5 / lengthM,
                    holder = new Group(),
                    group = makeObstacle(o.id, wood[theme(dark)]),
                    at = terrainIn.at(place, new Vector3())
                terrainIn.at(place + reach, ahead)
                terrainIn.at(place - reach, behind)
                const dir = new Vector3().subVectors(ahead, behind).normalize(),
                    side = new Vector3().crossVectors(dir, up).normalize(),
                    top = new Vector3().crossVectors(side, dir)
                holder.matrixAutoUpdate = false
                holder.matrix.makeBasis(dir, top, side).setPosition(at.x, at.y + 0.05, at.z)
                holder.matrixWorldNeedsUpdate = true
                group.traverse(part => {
                    if (part instanceof Mesh) part.castShadow = part.receiveShadow = true
                })
                holder.add(group)
                sceneIn.add(holder)
                // The loop goes where it is drier.
                const wet = (sign: number) => {
                    let n = 0
                    for (let k = 0; k < 24; k++) {
                        const a = (k / 24) * Math.PI * 2
                        if (
                            terrainIn.groundAt(at.x + side.x * sign * 34 + Math.cos(a) * 32, at.z + side.z * sign * 34 + Math.sin(a) * 32)
                                ?.kind === '2'
                        )
                            n++
                    }
                    return n
                }
                const tag = document.createElement('span')
                tag.className = 'course-tag course-spartan'
                tagsIn.append(tag)
                return [
                    {
                        id: o.id,
                        index,
                        holder,
                        group,
                        at,
                        dir,
                        side,
                        top,
                        loopSide: wet(1) <= wet(-1) ? 1 : -1,
                        tag,
                        wide: 0,
                    } satisfies Built,
                ]
            })
            ends = [
                ['Start', 0.0015],
                ['Finish', 0.9985],
            ].map(([text, place]) => {
                const tag = document.createElement('span')
                tag.className = 'course-tag course-spartan course-end'
                tag.textContent = text as string
                tagsIn.append(tag)
                return { tag, at: terrainIn.at(place as number, new Vector3()) }
            })
            rings()
            words()
            stand()
        },
        detach() {
            for (const b of built) {
                scene?.remove(b.holder)
                b.group.traverse(part => {
                    if (part instanceof Mesh) {
                        ;(part.geometry as BufferGeometry).dispose()
                        ;(part.material as MeshStandardMaterial).dispose()
                    }
                })
                if (b.ring) {
                    scene?.remove(b.ring)
                    b.ring.geometry.dispose()
                    ;(b.ring.material as MeshStandardMaterial).dispose()
                }
                b.tag.remove()
            }
            built = []
            for (const end of ends) end.tag.remove()
            ends = []
        },
        theme(isDark) {
            dark = isDark
            for (const b of built) {
                recolor(b.group, wood[theme(dark)])
                if (b.ring) (b.ring.material as MeshStandardMaterial).color.set(loopColor[theme(dark)])
            }
        },
        shot(out) {
            const piece = plan?.at(time),
                b = piece?.kind === 'stop' ? built[piece.i] : undefined
            if (!athlete || !b) return false
            const { length, width, height } = size(b.id)
            out.key = b.index
            out.feet = feet
            // A long obstacle is too long to see whole and the runner in it: only the stretch around them, which moves along with them.
            const long = length > 9,
                here = clamp(spot.subVectors(feet, b.at).dot(b.dir), -length / 2, length / 2),
                from = long ? clamp(here - 4.5, -length / 2, length / 2 - 9) : -length / 2,
                to = long ? from + 9 : length / 2
            let k = 0
            for (const along of [from - 0.6, to + 0.6])
                for (const across of [-1, 1])
                    for (const high of [0, 1]) {
                        const corner = (corners[k++] ??= new Vector3())
                        corner
                            .copy(b.at)
                            .addScaledVector(b.dir, along)
                            .addScaledVector(b.side, across * (width / 2))
                        corner.y += high * (height + 0.5)
                        out.points.push(corner)
                    }
            // The runner is in it, even when they have gone off the end of the obstacle.
            for (const high of [0, 1.9]) {
                const point = (corners[k++] ??= new Vector3())
                point.copy(feet)
                point.y += high
                out.points.push(point)
            }
            // From the side that has no penalty loop, a little ahead of the runner, and higher up for what is taller. Over the net of the
            // A-frame, or the net it goes down on would be in front of the runner.
            const lift =
                    clamp(0.16 + height * 0.04, 0.2, 0.42) +
                    (long && height < 1.8 ? 0.2 : 0) +
                    (out.portrait ? 0.3 : 0) +
                    (b.id === 'aframe' && !out.portrait ? 0.3 : 0),
                turn = 0.5,
                // From the side that has the course go from the left to the right, unless a hill of that side would hide it.
                low = ground(b.at.x + b.side.x * 16, b.at.z + b.side.z * 16, 0) - ground(b.at.x - b.side.x * 16, b.at.z - b.side.z * 16, 0),
                sign = (low > 4 ? -1 : 1) * (otherSide.has(b.id) ? -1 : 1)
            out.toward
                .copy(b.side)
                .multiplyScalar(sign * Math.cos(turn))
                .addScaledVector(b.dir, Math.sin(turn))
                .multiplyScalar(Math.cos(lift))
            out.toward.y += Math.sin(lift)
            out.toward.normalize()
            return true
        },
        where(out) {
            if (!athlete) return false
            out.copy(feet)
            return true
        },
        dress(next) {
            if (athlete) {
                athlete.frame.removeFromParent()
                athlete = undefined
            }
            if (next) {
                // The athlete sizes the body itself, to the height of a person, from what it measures: so from the model as it comes.
                next.body.scale.setScalar(1)
                athlete = motion.makeAthlete(clips, next.body)
                mount()
                stand()
            }
        },
        style(who) {
            if (!athlete) return undefined
            who.group.position.copy(feet)
            // The athlete poses the body by itself, over what the clip did.
            who.posed = stand
            return { moving: drive.moving, speed: 1 }
        },
        frame({ camera, width, height, wide, near, free }) {
            if (!file) return false
            const far = wide || near > 300,
                now = plan?.meters(time) ?? 0,
                taken: [number, number, number][] = [],
                piece = plan?.at(time),
                opened = piece?.kind === 'stop' ? piece.i : -1
            const order = far
                ? built.toSorted(
                      (a, b) => urgency.indexOf(a.tag.dataset.outcome as Outcome) - urgency.indexOf(b.tag.dataset.outcome as Outcome),
                  )
                : built
            for (const b of order) {
                b.wide ||= b.tag.offsetWidth
                const rise = far ? 0 : size(b.id).height + 1.2
                const x = project(camera, b.at, rise, width, height)
                const metersAway = (race?.legs[b.index]?.m ?? 0) - now
                const close = far || (metersAway > -30 && metersAway < 420 && camera.position.distanceTo(b.at) < 480)
                // The obstacle that is open has its name on the card.
                let ok = !!x && close && free(x.x, x.y) && !(!far && b.index === opened),
                    name = true
                if (ok && x) {
                    const hits = (w: number, h = 11) => taken.some(t => x.x - 9 < t[1] && x.x + w > t[0] && Math.abs(x.y - t[2]) < h * 1.7)
                    if (hits(b.wide) || x.x + b.wide > width - 6) name = false
                    if (!name && hits(9, 7)) ok = false
                    if (ok) taken.push([x.x - 9, x.x + (name ? b.wide : 9), x.y])
                }
                b.tag.style.visibility = ok ? 'visible' : 'hidden'
                const label = b.tag.lastElementChild as HTMLElement | null
                if (label) label.style.display = name ? '' : 'none'
                if (ok && x) b.tag.style.transform = `translate(${(x.x - 9).toFixed(1)}px,${(x.y - 10).toFixed(1)}px)`
            }
            for (const end of ends) {
                const x = project(camera, end.at, 0, width, height)
                const wide = (end.wide ||= end.tag.offsetWidth)
                const ok =
                    far && !!x && free(x.x, x.y) && !taken.some(t => x.x - 9 < t[1] && x.x + wide > t[0] && Math.abs(x.y - t[2]) < 19)
                end.tag.style.visibility = ok ? 'visible' : 'hidden'
                if (ok) {
                    end.tag.style.transform = `translate(${(x.x - 9).toFixed(1)}px,${(x.y - 10).toFixed(1)}px)`
                    taken.push([x.x - 9, x.x + wide, x.y])
                }
            }
            return drive.moving
        },
        takes(camera, width, height, x, y, wide) {
            const boxes: [number, number, number][] = []
            for (const b of built) {
                const p = project(camera, b.at, 0, width, height)
                if (p) boxes.push([p.x - 9, p.x - 9 + (b.wide || 120), p.y])
            }
            for (const end of ends) {
                const p = project(camera, end.at, 0, width, height)
                if (p) boxes.push([p.x - 9, p.x - 9 + (end.wide || 60), p.y])
            }
            // A place name stands over its point, and the ring is under its own.
            return boxes.some(t => x - wide / 2 - 4 < t[1] && x + wide / 2 + 4 > t[0] && y - 22 < t[2] + 12 && y + 4 > t[2] - 12)
        },
        dispose() {
            athlete?.frame.removeFromParent()
        },
    }

    function project(camera: PerspectiveCamera, at: Vector3, rise: number, width: number, height: number) {
        projected.copy(at)
        projected.y += rise
        projected.project(camera)
        return projected.z > 1 ? undefined : { x: ((projected.x + 1) / 2) * width, y: ((1 - projected.y) / 2) * height }
    }
}
