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
import { makeAthlete, placeAthlete, type Athlete } from './athlete'
import { loopColor, theme, wood } from './colors'
import { markSvg, outcomeOf, type Outcome } from './marks'
import { makeObstacle, recolor, size } from './models'
import { isObstacle, obstacleFacts, type ObstacleId } from './obstacles'
import type { Plan } from './plan'
import type { Race } from './sim'

export interface Arena extends Extra {
    /** The race to show, and how long a penalty loop is in meters. */
    set: (race: Race, plan: Plan, loopM: number) => void
    /** The moment of the race that is shown, and the clock of the picture. */
    at: (time: number, beat: number) => void
    /** Whether anything on it still moves with the clock. */
    animated: () => boolean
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
/** The order that the names are kept in when they would cover one another. */
const urgency: Outcome[] = ['misses', 'unknown', 'clears', 'must']

export function makeArena(): Arena {
    let scene: Scene | undefined,
        terrain: Terrain | undefined,
        file: CourseFile | undefined,
        built: Built[] = [],
        dark = false,
        race: Race | undefined,
        plan: Plan | undefined,
        loopM = 200,
        time = 0,
        beat = 0,
        athlete: Athlete | undefined,
        heading = 0,
        roll = 0
    const stance = { on: false, position: new Vector3(), moving: true, speed: 1 }
    const face = new Quaternion(),
        pitch = new Quaternion(),
        basis = new Matrix4(),
        spot = new Vector3(),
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

    /** Where the member is and how, from the moment of the race. */
    function stand() {
        stance.on = false
        const piece = plan?.at(time)
        if (!piece || piece.kind === 'run' || !race) return
        const b = built[piece.i],
            u = clamp((time - piece.t0) / Math.max(0.01, piece.t1 - piece.t0), 0, 1)
        if (!b) return
        stance.on = true
        if (piece.kind === 'loop') {
            loopPoint(b, u, stance.position)
            loopPoint(b, Math.min(1, u + 0.01), ahead)
            if (u > 0.985)
                loopPoint(b, u - 0.01, behind)
                    .negate()
                    .addScaledVector(stance.position, 2)
            else behind.copy(ahead)
            stance.moving = true
            stance.speed = 1
            heading = Math.atan2(behind.x - stance.position.x, behind.z - stance.position.z)
            roll = 0
            return
        }
        const placing = placeAthlete({ obstacle: b.id, along: u, clears: !piece.miss, clock: beat })
        basis.makeBasis(b.dir, b.top, b.side).setPosition(b.at.x, b.at.y + 0.05, b.at.z)
        stance.position.set(placing.x, placing.y, placing.z).applyMatrix4(basis)
        // Facing: along the obstacle, turned toward the left by `yaw`.
        spot.set(Math.cos(placing.yaw), 0, -Math.sin(placing.yaw)).transformDirection(basis)
        if (placing.back) stance.position.addScaledVector(spot, -placing.back)
        heading = Math.atan2(spot.x, spot.z)
        roll = placing.pitch
        stance.moving = b.id !== 'spear' || u < 0.6
        stance.speed = 0.6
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
        at(next, clock) {
            time = next
            beat = clock
            stand()
        },
        animated: () => stance.on,
        attach(sceneIn, terrainIn, fileIn, tagsIn) {
            scene = sceneIn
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
        },
        theme(isDark) {
            dark = isDark
            for (const b of built) {
                recolor(b.group, wood[theme(dark)])
                if (b.ring) (b.ring.material as MeshStandardMaterial).color.set(loopColor[theme(dark)])
            }
        },
        where(out) {
            if (!stance.on) return false
            out.copy(stance.position)
            return true
        },
        dress(next) {
            athlete?.dispose()
            athlete = undefined
            if (next) athlete = makeAthlete(next)
        },
        style(who, scale) {
            if (!stance.on || !race || !plan) {
                who.posed = undefined
                athlete?.rest()
                return undefined
            }
            const piece = plan.at(time),
                { group } = who
            group.position.copy(stance.position)
            face.setFromAxisAngle(up, heading)
            if (roll) group.quaternion.copy(face).multiply(pitch.setFromAxisAngle(new Vector3(1, 0, 0), roll))
            else group.quaternion.copy(face)
            group.scale.setScalar(scale)
            if (piece.kind === 'stop') {
                const b = built[piece.i]
                if (b && athlete) {
                    const moment = {
                        obstacle: b.id,
                        along: clamp((time - piece.t0) / Math.max(0.01, piece.t1 - piece.t0), 0, 1),
                        clears: !piece.miss,
                        clock: beat,
                    }
                    who.posed = () => athlete?.pose(moment)
                }
            } else {
                who.posed = undefined
                athlete?.rest()
            }
            return { moving: stance.moving, speed: stance.speed }
        },
        frame({ camera, width, height, wide, near, free }) {
            if (!file) return false
            const far = wide || near > 300,
                now = plan?.meters(time) ?? 0,
                taken: [number, number, number][] = []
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
                let ok = !!x && close && free(x.x, x.y),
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
            return stance.on
        },
        dispose() {
            athlete?.dispose()
        },
    }

    function project(camera: PerspectiveCamera, at: Vector3, rise: number, width: number, height: number) {
        projected.copy(at)
        projected.y += rise
        projected.project(camera)
        return projected.z > 1 ? undefined : { x: ((projected.x + 1) / 2) * width, y: ((1 - projected.y) / 2) * height }
    }
}
