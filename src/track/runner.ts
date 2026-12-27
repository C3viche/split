/** The runner: where they are, which way they face, and how they move. */
import {
    AnimationClip,
    AnimationMixer,
    Group,
    MeshStandardMaterial,
    Quaternion,
    SkinnedMesh,
    Vector3,
    type AnimationAction,
    type AnimationClipJSON,
    type Texture,
} from 'three'
import { loadAthlete } from '../course/figures'
import { readFile } from './files'
import { finishBody } from './hands'
import type { Look } from './look'
import { blend, clamp, doing, gaits, gripFor, hardness, leanFor, lerp, smooth, soon, strideAt, type Weights } from './moves'
import { bendR, inner, isBend, laneM, spot, turned } from './oval'
import { lapM, type Shot } from './types'

/** The movements made for the first of the runners, and how that one is built. */
interface Gaits {
    /** How the bones lie before anything moves them, those that differ between the runners. */
    rest: Record<string, [number, number, number, number]>
    /** The usual height of the hips in the run. */
    hips: number
    clips: AnimationClipJSON[]
}
/** Metres to lower the body so that the soles meet the ground, for each runner and movement. */
const soles = [
    { jog: 0.004, run: 0.018, walk: 0.021, idle: -0.028 },
    { jog: 0.006, run: 0.014, walk: 0.018, idle: -0.033 },
    { jog: 0.007, run: 0.018, walk: 0.022, idle: -0.028 },
    { jog: -0.008, run: 0.01, walk: 0.021, idle: -0.032 },
    { jog: 0.004, run: 0.019, walk: 0.024, idle: -0.032 },
    { jog: -0.003, run: 0.024, walk: 0.021, idle: -0.028 },
    { jog: 0.007, run: 0.017, walk: 0.021, idle: -0.03 },
    { jog: 0.006, run: 0.026, walk: 0.021, idle: -0.025 },
]

/** The runners are built nearly alike. Heads and feet lie differently in their bones, and longer legs carry the hips higher. */
function fitted(clip: AnimationClip, { rest, hips }: Gaits, mesh: SkinnedMesh, own: AnimationClip | undefined) {
    const { bones, boneInverses } = mesh.skeleton
    const lies = (name: string) => {
        const i = bones.findIndex(bone => bone.name === name)
        if (i < 0) return undefined
        // The model is scaled, so its turn has to be taken apart from its size.
        const q = new Quaternion()
        boneInverses[i]!.clone().invert().decompose(new Vector3(), q, new Vector3())
        return q
    }
    const heights = own?.tracks.find(({ name }) => name.endsWith('Hips.position'))?.values
    let sum = 0
    heights?.forEach((value, i) => (sum += i % 3 === 1 ? value : 0))
    const taller = heights ? sum / (heights.length / 3) / hips : 1
    for (const { name: track, values } of clip.tracks) {
        const [name = '', what] = track.split('.')
        if (what === 'position') for (let i = 1; i < values.length; i += 3) values[i]! *= taller
        const above = bones.find(bone => bone.name === name)?.parent?.name ?? '',
            theirs = rest[name],
            under = rest[above],
            mine = lies(name),
            mineUnder = lies(above)
        if (!/(Head|Foot|ToeBase)\.quaternion$/.test(track) || !theirs || !under || !mine || !mineUnder) continue
        const before = mineUnder.invert().multiply(new Quaternion(...under)),
            after = new Quaternion(...theirs).invert().multiply(mine),
            q = new Quaternion()
        for (let i = 0; i < values.length; i += 4) q.fromArray(values, i).premultiply(before).multiply(after).toArray(values, i)
    }
    return clip
}

export interface Runner {
    group: Group
    /** Settles once they can be seen. Fails when their files do. */
    ready: Promise<void>
    /** Walking up and down in a stopped rest is laid over the place on the track. */
    pace: { along: number; out: number }
    /** Moves them. Gives how far they are out from lane 1. `t` is how much of the running view there is. */
    place: (shot: Shot, t: number, seconds: number, still: boolean) => number
    /** `grow` is how many times their size they are drawn. */
    pose: (shot: Shot, grow: number, seconds: number, still: boolean) => void
    lean: () => number
}
export function openRunner({ keep }: Look, room: Texture, number: number, gone: () => boolean): Runner {
    const group = new Group(),
        pace = { along: 0, out: 0 },
        weights: Weights = { run: 0, walk: 0, idle: 1 },
        sole = soles[number - 1] ?? soles[0]!
    let body: Group | undefined,
        mixer: AnimationMixer | undefined,
        hands: number[] | undefined,
        actions: Partial<Record<'run' | 'jog' | 'walk' | 'idle', AnimationAction>> = {},
        facing = 0,
        /** Metres a second at which they go over the ground, with their pacing up and down. */
        moved = 0,
        cycle = 0,
        curve = 0,
        lean = 0,
        push = 0,
        quiet = false

    async function load() {
        const [model, made] = await Promise.all([
            loadAthlete('run', number),
            // Without them they still have the run and the pose at rest that came with the model.
            readFile('gaits.json').then(
                response => response.json() as Promise<Gaits>,
                () => undefined,
            ),
        ])
        const meshes: SkinnedMesh[] = []
        model.scene.traverse(part => {
            if (part instanceof SkinnedMesh) meshes.push(part as SkinnedMesh)
        })
        const [mesh] = meshes
        if (!mesh || gone()) return
        finishBody(mesh)
        keep(mesh.geometry)
        keep(mesh.skeleton)
        hands = mesh.morphTargetInfluences
        mesh.material = keep(new MeshStandardMaterial({ map: keep(model.skin), roughness: 0.75, envMap: room, envMapIntensity: 0.2 }))
        mesh.castShadow = true
        mesh.frustumCulled = false
        body = model.scene
        body.scale.setScalar(1.9)
        group.add(body)

        const player = (mixer = new AnimationMixer(body)),
            own = (name: string) => model.clips.find(clip => clip.name === name)
        const play = (clip: AnimationClip | undefined) => clip && player.clipAction(clip).play().setEffectiveWeight(0)
        const other = (name: string) => {
            const clip = made?.clips.find(clip => clip.name === name)
            // three.js takes two clips without an id of their own for one.
            return made && clip && play(fitted(AnimationClip.parse({ ...clip, uuid: name }), made, mesh, own('run')))
        }
        actions = { run: play(own('run')), idle: play(own('idle')), jog: other('jog'), walk: other('walk') }
        // These are moved on by hand.
        for (const action of [actions.run, actions.jog, actions.walk]) if (action) action.timeScale = 0
    }

    return {
        group,
        pace,
        ready: load(),
        place({ at, into, pitch, stand, walk, pull }, t, seconds, still) {
            // On the plan they follow the spiral outward.
            const turns = into / lapM,
                whole = Math.floor(turns),
                slide = smooth(clamp((turns - whole - 0.95) / 0.05, 0, 1)),
                out = lerp(inner + pitch * (whole + slide + 0.5), inner + laneM / 2, t),
                soft = still ? 1 : soon(7, seconds),
                along = (walk.along - pace.along) * soft,
                aside = (walk.out - pace.out) * soft,
                vAlong = seconds > 0 ? along / seconds : 0,
                vOut = seconds > 0 ? aside / seconds : 0
            pace.along += along
            pace.out += aside
            moved = Math.hypot(vAlong + pull, vOut)
            const now = at + pace.along,
                { x, z } = spot(now, out + pace.out),
                pacing = stand && walk.on
            group.position.set(x, 0, z)
            // They face where they go. The few steps it takes to stop do not count.
            if (!pacing || Math.hypot(vAlong, vOut) > 0.25) {
                const by = (pacing ? Math.atan2(-vOut, vAlong) : 0) - facing
                // The short way round.
                facing += (by - 2 * Math.PI * Math.round(by / (2 * Math.PI))) * (still ? 1 : soon(4.5, seconds))
            }
            group.rotation.y = Math.PI / 2 + turned(now) + facing
            return out
        },
        pose(shot, grow, seconds, still) {
            group.scale.setScalar(grow)
            quiet = still
            if (!mixer || !body) return
            const { run, jog, walk, idle } = actions,
                { speed, pull } = shot
            blend(weights, doing(shot), seconds, still)
            // The jog and the run are one movement in between, in step with each other. A stride is as long as the ground it covers.
            const hard = hardness(speed),
                easy = jog ? 1 - hard : 0
            cycle += Math.min(Math.max(0, pull) / strideAt(hard) / Math.sqrt(grow), shot.quick * lerp(0.82, 1, hard)) * seconds
            if (jog) {
                jog.time = ((cycle + gaits.jog.step) % 1) * jog.getClip().duration
                jog.setEffectiveWeight(weights.run * easy)
            }
            if (run) {
                run.time = ((cycle + gaits.run.step) % 1) * run.getClip().duration
                run.setEffectiveWeight(weights.run * (1 - easy))
            }
            if (walk) {
                walk.time = (walk.time + (Math.min(moved, 2.2) / gaits.walk.speed) * seconds) % walk.getClip().duration
                walk.setEffectiveWeight(weights.walk)
            }
            idle?.setEffectiveWeight(weights.idle + (walk ? 0 : weights.walk))
            mixer.update(still ? 0 : seconds)
            if (hands) hands[0] = gripFor(weights)
            // Each movement was made at a slightly different height.
            body.position.y = -(weights.run * lerp(sole.jog, sole.run, 1 - easy) + weights.walk * sole.walk + weights.idle * sole.idle)
            curve += ((isBend(shot.at) ? 1 / bendR : 0) - curve) * soon(3, seconds)
            lean += (leanFor(speed, curve) * weights.run - lean) * soon(8, seconds)
            // Forward when they speed up.
            push += (clamp(shot.push * 0.012, -0.12, 0.14) - push) * soon(6, seconds)
            body.rotation.set(still ? 0 : push, 0, still ? 0 : -lean)
        },
        lean: () => (quiet ? 0 : lean),
    }
}
