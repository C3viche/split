/**
 * How the runner moves through an obstacle. This is the whole interface to the way it looks:
 * what is shown depends on nothing but the obstacle, how far through it (0 to 1), whether it is cleared, and the clock.
 * A better set of movements replaces this file and keeps what it exports.
 */
import {
    BufferGeometry,
    CapsuleGeometry,
    CylinderGeometry,
    Group,
    IcosahedronGeometry,
    Mesh,
    MeshStandardMaterial,
    Quaternion,
    TorusGeometry,
    Vector3,
} from 'three'
import type { Object3D } from 'three'
import { personM, type Person } from '../figures'
import type { Pose } from './build'
import { pathOf, type Waypoint } from './models'
import type { ObstacleId } from './obstacles'

export interface Moment {
    obstacle: ObstacleId
    /** How much of the time it takes has gone by, from 0 to 1. A missed one ends with the fall, so 1 is the end of that too. */
    along: number
    clears: boolean
    /** Seconds of picture time, which only drives what goes round and round: swinging arms and legs. */
    clock: number
}
/** Where the runner stands, in the obstacle's own frame: x along it, y up, z across, to the right. Meters. */
export interface Placing {
    x: number
    /** Of the feet. */
    y: number
    z: number
    /** Radians the runner is turned from the way the obstacle goes, toward the left. */
    yaw: number
    /** How far tipped forward, in radians: lying down to crawl. */
    pitch: number
    /** Meters the body is moved back from the spot, along the way it faces, for a body that lies instead of stands. */
    back: number
}
export interface Athlete {
    /** Poses the body, which has already been moved by its clip this frame and stands where `placeAthlete` says. */
    pose: (moment: Moment) => void
    /** Back to running and empty-handed. */
    rest: () => void
    dispose: () => void
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v))
const smooth = (t: number) => {
    const x = clamp(t, 0, 1)
    return x * x * (3 - 2 * x)
}
/** A vector in the old frame of the sketch's figure (x forward, y up, z to the right) as the body has it (forward is +z, right is -x). */
const dir = (x: number, y: number, z: number) => new Vector3(-z, y, x)

/** What is carried, and the shape it has. */
const shapes = () => ({
    bucket: new CylinderGeometry(0.17, 0.14, 0.36, 12),
    sandbag: new CapsuleGeometry(0.14, 0.5, 3, 8).rotateZ(Math.PI / 2),
    atlas: new IcosahedronGeometry(0.23, 2),
    chain: new TorusGeometry(0.2, 0.05, 5, 12),
    spear: new CylinderGeometry(0.012, 0.012, 1.5, 5).rotateX(Math.PI / 2),
})

const names = ['Arm', 'ForeArm', 'Hand', 'UpLeg', 'Leg', 'Foot'] as const
type Limb = Record<(typeof names)[number], Object3D>

const paths = new Map<ObstacleId, Waypoint[]>()
const pathFor = (id: ObstacleId) => {
    let found = paths.get(id)
    if (!found) paths.set(id, (found = pathOf(id)))
    return found
}

/** What the runner is doing at a moment, and where. */
function look({ obstacle: id, along: u, clears }: Moment) {
    const line = pathFor(id),
        miss = !clears
    // A miss comes up short, at the spear after the throw, and then the runner gives up and stands.
    const stopAt = miss && id !== 'spear' ? 0.62 : 1,
        w = Math.min(1, u / (miss ? 0.8 : 1)) * stopAt
    let k = 1
    while (k < line.length - 1 && line[k]!.t < w) k++
    const a = line[k - 1]!,
        c = line[k]!,
        t = clamp((w - a.t) / Math.max(0.0001, c.t - a.t), 0, 1),
        fall = miss ? smooth((u - 0.8) / 0.12) : 0
    let kind: Pose = t < 0.5 ? a.pose : c.pose
    if (kind === 'climb' && id === 'rollingmud') kind = 'run'
    if (kind === 'climb' && id === 'slipwall') kind = 'pull'
    const y = lerp(lerp(a.y, c.y, t), 0.95, fall)
    if (fall > 0.5) kind = 'run'
    const dx = c.x - a.x,
        dz = c.z - a.z,
        sideways = id === 'zwall' || id === 'olympus',
        lying = kind === 'crawl'
    // The hips are the path's point, and the feet are below them.
    const placing: Placing = {
        x: lerp(a.x, c.x, t),
        y: lying ? y - 0.95 - 0.1 : y - 0.95,
        z: lerp(a.z, c.z, t),
        yaw: kind === 'throw' || sideways || Math.hypot(dx, dz) < 0.15 ? 0 : -Math.atan2(dz, dx),
        pitch: lying ? (Math.PI / 2) * 0.95 : 0,
        back: lying ? 0.95 : 0,
    }
    return { kind, placing }
}

/** Where the runner stands at a moment. It needs nothing of the body. */
export const placeAthlete = (moment: Moment): Placing => look(moment).placing

export function makeAthlete({ group, body, height }: Pick<Person, 'group' | 'body' | 'height'>): Athlete {
    const bone = (name: string) => {
        const found = body.getObjectByName('mixamorig:' + name) ?? body.getObjectByName('mixamorig' + name)
        if (!found) throw new Error('No bone ' + name)
        return found
    }
    const limbs = Object.fromEntries(
        (['Left', 'Right'] as const).map(side => [side, Object.fromEntries(names.map(name => [name, bone(side + name)])) as Limb]),
    ) as Record<'Left' | 'Right', Limb>
    const things = shapes(),
        held: Mesh<BufferGeometry, MeshStandardMaterial> = new Mesh(
            things.bucket,
            new MeshStandardMaterial({ roughness: 0.9, color: 0xce5728 }),
        )
    held.castShadow = true
    held.visible = false
    // What is held is measured in meters, as the runner is, whatever size the group has.
    const meters = new Group()
    meters.scale.setScalar(height / personM)
    meters.add(held)
    group.add(meters)
    const from = new Vector3(),
        to = new Vector3(),
        turn = new Quaternion(),
        world = new Quaternion(),
        parent = new Quaternion(),
        facing = new Quaternion()
    /** Points a bone, from its joint toward the next, in the direction given in the body's own frame. */
    function aim(start: Object3D, end: Object3D, way: Vector3) {
        start.updateWorldMatrix(true, true)
        start.getWorldPosition(from)
        end.getWorldPosition(to)
        to.sub(from).normalize()
        group.getWorldQuaternion(facing)
        const goal = way.clone().normalize().applyQuaternion(facing)
        turn.setFromUnitVectors(to, goal)
        start.getWorldQuaternion(world).premultiply(turn)
        start.parent?.getWorldQuaternion(parent).invert()
        start.quaternion.copy(parent.multiply(world))
    }

    function pose(kind: Pose, phase: number, id: ObstacleId) {
        const swing = Math.sin(phase),
            left = limbs.Left,
            right = limbs.Right
        held.visible = false
        if (kind === 'crawl') return
        if (kind === 'hang' || kind === 'climb')
            for (const [limb, s, z] of [
                [left, swing, -1],
                [right, -swing, 1],
            ] as const) {
                const climb = kind === 'climb'
                aim(limb.Arm, limb.ForeArm, dir(climb ? 0.45 : 0.2 * s, 1, z * 0.22))
                aim(limb.ForeArm, limb.Hand, dir(climb ? 0.35 : 0.12 * s, 1 + (climb ? 0.3 * s : 0), z * 0.05))
                aim(limb.UpLeg, limb.Leg, dir(climb ? 0.55 + 0.35 * s : 0.25 + 0.2 * s, -1, z * 0.08))
                aim(limb.Leg, limb.Foot, dir(climb ? -0.35 : -0.45 - 0.2 * s, -1, 0))
            }
        if (kind === 'carry' || kind === 'pull') {
            const pull = kind === 'pull'
            for (const [limb, z] of [
                [left, -1],
                [right, 1],
            ] as const) {
                aim(limb.Arm, limb.ForeArm, dir(pull ? 0.7 + 0.3 * swing * z : 0.25, pull ? -0.35 : -1, z * 0.18))
                aim(limb.ForeArm, limb.Hand, dir(1, pull ? 0.15 : 0.1, -z * 0.25))
            }
            const thing = (things as Partial<Record<ObstacleId, BufferGeometry>>)[id]
            if (thing && !pull) {
                held.geometry = thing
                held.visible = true
                held.position.copy(dir(0.36, 1.12, 0))
            }
        }
        if (kind === 'throw') {
            const t = smooth(phase)
            aim(right.Arm, right.ForeArm, dir(lerp(-0.6, 1, t), 0.35, 0.25))
            aim(right.ForeArm, right.Hand, dir(lerp(0.1, 1, t), lerp(1, 0.1, t), 0))
            aim(left.Arm, left.ForeArm, dir(1, 0.1, -0.2))
            if (t < 0.6) {
                held.geometry = things.spear
                held.visible = true
                held.position.copy(dir(0.05, 1.75, 0.3))
            }
        }
    }

    return {
        pose(moment) {
            // Swinging, hanging and pulling take over the arms and legs for the moment. The legs of the clip keep going.
            const { kind } = look(moment)
            pose(kind, kind === 'throw' ? moment.along * 2.2 - 0.8 : moment.clock * 5, moment.obstacle)
        },
        rest() {
            held.visible = false
        },
        dispose() {
            group.remove(meters)
            held.material.dispose()
            for (const geometry of Object.values(things)) geometry.dispose()
        },
    }
}
