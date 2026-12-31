// The athlete: clips from Meshy, two-bone IK on top, and the choreography of every obstacle.
//
//   setup(THREE, GLTFLoader, obstacles)          once, before anything else (obstacles = the module obstacles.js)
//   loadClips(buffer)         -> clips           reads clips.glb (rotations only, one skeleton for every runner)
//   makeAthlete(clips, scene) -> athlete         scene = a loaded runner (gltf.scene). Add athlete.frame to your scene.
//   placeRunning(a, o)                           the pose between obstacles and on the penalty loop
//   placeAtObstacle(a, id, u, result, clock, o)  the pose inside an obstacle. u from 0 to 1 and the result are all it needs
//
// Every pose depends only on what is passed in, never on what was shown before, so a slider may jump anywhere.
let T,
    G,
    O,
    K = 0 // three.js, GLTFLoader, obstacles module, scratch holder
const lerp = (a, b, t) => a + (b - a) * t,
    clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const smooth = t => {
    t = clamp(t, 0, 1)
    return t * t * (3 - 2 * t)
}
export function setup(THREE, GLTFLoader, obstacles) {
    T = THREE
    G = GLTFLoader
    O = obstacles
    K = {
        v1: new T.Vector3(),
        v2: new T.Vector3(),
        v3: new T.Vector3(),
        v4: new T.Vector3(),
        q1: new T.Quaternion(),
        q2: new T.Quaternion(),
        q3: new T.Quaternion(),
        m1: new T.Matrix4(),
        up: new T.Vector3(0, 1, 0),
    }
}

/* ---------------------------------------------------------------- the clips */
export const BONES = [
    'Hips',
    'Spine',
    'Spine1',
    'Spine2',
    'Neck',
    'Head',
    'LeftShoulder',
    'LeftArm',
    'LeftForeArm',
    'LeftHand',
    'RightShoulder',
    'RightArm',
    'RightForeArm',
    'RightHand',
    'LeftUpLeg',
    'LeftLeg',
    'LeftFoot',
    'LeftToeBase',
    'RightUpLeg',
    'RightLeg',
    'RightFoot',
    'RightToeBase',
]
export async function loadClips(buffer) {
    const gltf = await new G().parseAsync(buffer, ''),
        rest = {},
        clips = {}
    for (const b of BONES) {
        const n = gltf.scene.getObjectByName('mixamorig' + b)
        rest[b] = n.quaternion.clone()
    }
    const hips = gltf.scene.getObjectByName('mixamorigHips').position.clone(),
        meta = gltf.parser.json.extras.clips
    for (const clip of gltf.animations) {
        const c = { name: clip.name, duration: meta[clip.name].duration, source: meta[clip.name].source, rot: {}, pos: null }
        for (const tr of clip.tracks) {
            const [node, prop] = tr.name.split('.'),
                bone = node.slice(9),
                it = tr.createInterpolant()
            if (prop === 'quaternion') c.rot[bone] = tr.times.length === 1 ? { one: tr.values } : { it }
            else c.pos = { it }
        }
        clips[clip.name] = c
    }
    return { clips, rest, hips }
}

const out4 = [0, 0, 0, 0]
/** One clip at one moment: a quaternion for each bone, and the hips offset, still in the clip's own units. */
export function sampleClip(clips, name, time, loop = false, out = newPose()) {
    const c = clips.clips[name]
    if (!c) throw new Error('no clip ' + name)
    const t = loop ? ((time % c.duration) + c.duration) % c.duration : clamp(time, 0, c.duration)
    for (const b of BONES) {
        const r = c.rot[b]
        if (!r) out.q[b].copy(clips.rest[b])
        else if (r.one) out.q[b].set(r.one[0], r.one[1], r.one[2], r.one[3])
        else {
            const v = r.it.evaluate(t)
            out.q[b].set(v[0], v[1], v[2], v[3])
        }
    }
    if (c.pos) {
        const v = c.pos.it.evaluate(t)
        out.hips.set(v[0], v[1], v[2])
    } else out.hips.copy(clips.hips)
    return out
}
export function newPose() {
    const q = {}
    for (const b of BONES) q[b] = new T.Quaternion()
    return { q, hips: new T.Vector3() }
}
/** a = a * (1 - w) + b * w */
export function mixPose(a, b, w) {
    if (w <= 0) return a
    for (const n of BONES) a.q[n].slerp(b.q[n], w)
    a.hips.lerp(b.hips, w)
    return a
}

/* ---------------------------------------------------------------- the body */
export function makeAthlete(clips, scene) {
    const frame = new T.Group(),
        root = new T.Group(),
        body = scene
    frame.matrixAutoUpdate = false
    frame.add(root)
    root.add(body)
    const box = new T.Box3().setFromObject(body, true),
        k = 1.76 / (box.max.y - box.min.y)
    body.scale.setScalar(k)
    body.rotation.y = Math.PI / 2
    const bones = {}
    for (const b of BONES) bones[b] = body.getObjectByName('mixamorig' + b) ?? body.getObjectByName('mixamorig:' + b)
    const fix = {}
    for (const b of BONES) fix[b] = bones[b].quaternion.clone().multiply(clips.rest[b].clone().invert())
    body.updateMatrixWorld(true)
    const a = {
        frame,
        root,
        body,
        bones,
        fix,
        k,
        clips,
        hipsRest: bones.Hips.position.clone(),
        hipsScale: bones.Hips.position.y / clips.hips.y,
        pose: newPose(),
        tmp: newPose(),
        props: new T.Group(),
        sway: 0,
    }
    frame.add(a.props)
    a.footTilt = {
        LeftFoot: bones.LeftFoot.getWorldQuaternion(new T.Quaternion()).invert(),
        RightFoot: bones.RightFoot.getWorldQuaternion(new T.Quaternion()).invert(),
    }
    a.legLen = bones.LeftUpLeg.getWorldPosition(new T.Vector3()).distanceTo(bones.LeftFoot.getWorldPosition(new T.Vector3()))
    body.traverse(m => {
        if (m.isMesh) {
            m.castShadow = true
            m.frustumCulled = false
        }
    })
    return a
}
/** Writes the pose into the bones. offset = how far the hips move in the clip (clip units), kept apart from the placing. */
export function applyPose(a, p) {
    for (const b of BONES) a.bones[b].quaternion.copy(a.fix[b]).multiply(p.q[b])
}
/** Puts the hips at point h (frame space, meters) and turns the body to face yaw (0 = along +x, turning toward -z as it grows). */
export function pinHips(a, h, yaw, offset) {
    a.root.position.copy(h)
    a.root.rotation.set(0, yaw, 0)
    a.bones.Hips.position.copy(a.hipsRest)
    if (offset) a.bones.Hips.position.add(offset)
    a.body.position.set(0, 0, 0)
    a.root.updateMatrixWorld(true)
    a.bones.Hips.getWorldPosition(K.v1)
    a.root.worldToLocal(K.v1)
    a.body.position.copy(K.v1).negate()
    a.root.updateMatrixWorld(true)
}

/* ---------------------------------------------------------------- two-bone IK: arms and legs reach points */
const LIMB = {
    LeftHand: ['LeftArm', 'LeftForeArm', 'LeftHand'],
    RightHand: ['RightArm', 'RightForeArm', 'RightHand'],
    LeftFoot: ['LeftUpLeg', 'LeftLeg', 'LeftFoot'],
    RightFoot: ['RightUpLeg', 'RightLeg', 'RightFoot'],
}
/** Turns a bone about a pivot so that the line pivot->from points at pivot->to. */
function swing(bone, pivot, from, to) {
    K.v1.copy(from).sub(pivot).normalize()
    K.v2.copy(to).sub(pivot).normalize()
    K.q1.setFromUnitVectors(K.v1, K.v2)
    bone.getWorldQuaternion(K.q2).premultiply(K.q1)
    bone.parent.getWorldQuaternion(K.q3).invert()
    bone.quaternion.copy(K.q3.multiply(K.q2))
    bone.updateMatrixWorld(true)
}
const W = {} // scratch world points
function twoBone(a, limb, goal, hint) {
    const [n1, n2, n3] = LIMB[limb].map(n => a.bones[n])
    a.root.updateMatrixWorld(true)
    const A = n1.getWorldPosition((W.a ??= new T.Vector3())),
        B = n2.getWorldPosition((W.b ??= new T.Vector3())),
        C = n3.getWorldPosition((W.c ??= new T.Vector3()))
    const l1 = A.distanceTo(B),
        l2 = B.distanceTo(C),
        to = (W.t ??= new T.Vector3()).copy(goal).sub(A),
        d = clamp(to.length(), Math.abs(l1 - l2) + 1e-3, l1 + l2 - 1e-3)
    to.normalize()
    const pole = (W.p ??= new T.Vector3()).copy(hint ?? B).sub(A)
    pole.addScaledVector(to, -pole.dot(to))
    if (pole.lengthSq() < 1e-8) pole.set(0, 0, 1).addScaledVector(to, -to.z)
    pole.normalize()
    const x = (l1 * l1 - l2 * l2 + d * d) / (2 * d),
        h = Math.sqrt(Math.max(0, l1 * l1 - x * x))
    const nb = (W.n ??= new T.Vector3()).copy(A).addScaledVector(to, x).addScaledVector(pole, h),
        oldC = (W.o ??= new T.Vector3())
    swing(n1, A, B, nb)
    n3.getWorldPosition(oldC)
    n2.getWorldPosition(W.b)
    const reach = (W.r ??= new T.Vector3()).copy(A).addScaledVector(to, d)
    swing(n2, W.b, oldC, reach)
}
/** Moves the whole body (not the pose) until the limb can reach: a hold that is too far pulls the hips to it. */
function pullBody(a, limb, goal, k = 1) {
    const [n1, n2, n3] = LIMB[limb].map(n => a.bones[n])
    a.root.updateMatrixWorld(true)
    const A = n1.getWorldPosition(K.v3),
        l1 = n1.getWorldPosition(K.v1).distanceTo(n2.getWorldPosition(K.v2)),
        l2 = n2.getWorldPosition(K.v1).distanceTo(n3.getWorldPosition(K.v2)),
        far = l1 + l2 - 0.03
    const d = A.distanceTo(goal)
    if (d > far) {
        K.v4
            .copy(goal)
            .sub(A)
            .setLength((d - far) * k)
        a.root.position.add(K.v4)
        a.root.updateMatrixWorld(true)
    }
}
/** contacts = [{limb, p: Vector3 (frame space), n?: Vector3 surface normal for a foot or hand, w?, hint?}] */
export function reach(a, contacts) {
    a.contacts = contacts // kept so a test can measure how close the hands and feet came
    for (let pass = 0; pass < 5; pass++) for (const c of contacts) if (c.w !== 0) pullBody(a, c.limb, c.p, pass < 3 ? 0.6 : 1)
    for (const c of contacts) {
        if (c.w === 0) continue
        if (c.w !== undefined && c.w < 1) {
            // partial: aim between where the limb is and the point
            const end = a.bones[LIMB[c.limb][2]].getWorldPosition(K.v3).clone()
            twoBone(a, c.limb, end.lerp(c.p, c.w), c.hint)
            continue
        }
        twoBone(a, c.limb, c.p, c.hint)
        if (c.n && c.limb.endsWith('Foot')) flatFoot(a, c.limb, c.n)
    }
}
/** the sole of a foot lies on a surface with normal n */
function flatFoot(a, limb, n) {
    const f = a.bones[limb]
    f.updateWorldMatrix(true, false)
    K.v1.set(0, 1, 0).applyQuaternion(f.getWorldQuaternion(K.q1).multiply(a.footTilt[limb]))
    K.q2.setFromUnitVectors(K.v1, n)
    f.getWorldQuaternion(K.q1).premultiply(K.q2)
    f.parent.getWorldQuaternion(K.q3).invert()
    f.quaternion.copy(K.q3.multiply(K.q1))
    f.updateMatrixWorld(true)
}

/* ---------------------------------------------------------------- gait: how far into a walking or running clip we are */
const NATURAL = { run: 4.4 } // ground speed the clip moves at, m/s; the others are read from how far their hips travel
function speedOf(a, name) {
    if (NATURAL[name]) return NATURAL[name]
    const c = a.clips.clips[name],
        p = c.pos ? c.pos.it : null
    if (!p) return 1
    const z0 = p.evaluate(0)[2],
        z1 = p.evaluate(c.duration)[2]
    return (NATURAL[name] = Math.max(0.15, (Math.abs(z1 - z0) * a.hipsScale * a.k) / c.duration))
}
/** Clip time after dist meters, with no sliding unless the display is so fast that the legs would blur (then the cadence is capped). */
function gaitTime(a, name, dist, vShown, cap = 2.2) {
    return dist / Math.max(speedOf(a, name), vShown / cap)
}

const ease = smooth
const cacheP = {}
const pathOf = id =>
    (cacheP[id] ??= (p => {
        p.total = 0
        for (let i = 1; i < p.length; i++) p.total += Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y, p[i].z - p[i - 1].z)
        return p
    })(O.path(id)))
/** The hips on the path between points i and j, s from 0 to 1 by distance. Writes into out, returns the heading in out.yaw. */
function onPath(pts, i, j, s, out) {
    const t = lerp(pts[i].t, pts[j].t, clamp(s, 0, 1))
    let k = Math.min(j, Math.max(i + 1, 1))
    while (k < j && pts[k].t < t) k++
    const A = pts[k - 1],
        B = pts[k],
        f = clamp((t - A.t) / Math.max(1e-6, B.t - A.t), 0, 1)
    out.set(lerp(A.x, B.x, f), lerp(A.y, B.y, f), lerp(A.z, B.z, f))
    out.dx = B.x - A.x
    out.dz = B.z - A.z
    out.pose = f < 0.5 ? A.pose : B.pose
    return out
}
const headingOf = (dx, dz, keep = 0) => (Math.hypot(dx, dz) < 1e-4 ? keep : Math.atan2(-dz, dx))
function turnTo(from, to, k) {
    let d = to - from
    d = Math.atan2(Math.sin(d), Math.cos(d))
    return from + d * k
}

/* ---------------------------------------------------------------- putting a pose on the screen */
const V3 = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z)
/** d: clip + time (+ clip2, mix), hips (frame space) or at (ground point) , yaw, lean (radians forward), contacts */
function show(a, d) {
    a.contacts = null
    sampleClip(a.clips, d.clip, d.time, d.loop, a.pose)
    if (d.clip2) mixPose(a.pose, sampleClip(a.clips, d.clip2, d.time2, d.loop2, a.tmp), d.mix)
    applyPose(a, a.pose)
    if (d.lean) {
        for (const [n, f] of [
            ['Spine', 0.4],
            ['Spine1', 0.35],
            ['Spine2', 0.25],
        ])
            a.bones[n].quaternion.multiply(K.q1.setFromAxisAngle(K.v1.set(1, 0, 0), d.lean * f))
        a.bones.Neck.quaternion.multiply(K.q1.setFromAxisAngle(K.v1.set(1, 0, 0), -d.lean * 0.3))
    }
    let h = d.hips ?? V3(d.at.x, d.at.y + a.pose.hips.y * a.hipsScale * a.k, d.at.z)
    pinHips(a, h, d.yaw)
    if (d.contacts?.length) reach(a, d.contacts)
    if (d.floor != null) {
        // never let a foot go through the ground: lift the whole body by what is missing
        a.root.updateMatrixWorld(true)
        const low = Math.min(a.bones.LeftFoot.getWorldPosition(K.v2).y, a.bones.RightFoot.getWorldPosition(K.v3).y),
            miss = d.floor + 0.115 - low
        if (miss > 0) {
            a.root.position.y += miss
            a.root.updateMatrixWorld(true)
        }
    }
}
const hipsYOf = (a, clip, time, loop) => sampleClip(a.clips, clip, time, loop, a.tmp).hips.y * a.hipsScale * a.k

/* ---------------------------------------------------------------- running, between obstacles and on the penalty loop */
export function placeRunning(a, o) {
    // o: { at: Vector3 (the ground under the runner), yaw, speed (m/s on the course), rate (race seconds per real second), distance (m along the way),
    //      wall (real seconds), moving (false = a still picture), tired (0..1), frame (Matrix4 or null) }
    const v = o.speed ?? 3.3,
        rate = o.rate ?? 1,
        tired = o.tired ?? 0,
        shown = v * rate
    const dur = a.clips.clips.run.duration,
        vNat = speedOf(a, 'run') * (1 - 0.15 * tired)
    let cycA,
        mix = 0,
        cycB = 0
    cycA = (o.distance ?? 0) / Math.max(vNat, 1e-3) / dur // no sliding: one cycle per stride length
    if (o.moving === false) mix = 0
    else if (shown > 1.6 * vNat) {
        cycB = (o.wall ?? 0) * (1.45 - 0.25 * tired)
        mix = smooth((shown - 1.6 * vNat) / (1.2 * vNat))
    } // human cadence when the display is fast
    const idle = o.moving === false ? 1 : 0
    const d = { clip: 'run', time: cycA * dur, loop: true, at: o.at, yaw: o.yaw, lean: 0.06 + 0.16 * tired }
    if (mix > 0) {
        d.clip2 = 'run'
        d.time2 = cycB * dur
        d.loop2 = true
        d.mix = mix
    }
    place(a, o.frame)
    show(a, d)
    a.props.visible = false
    finish(a, o.frame)
}
/** frame: a Matrix4 that carries everything (the obstacle holder), or null for world space. The solve itself runs with the frame undone. */
function place(a, frame) {
    a.frame.matrix.identity()
    a.frame.matrixWorldNeedsUpdate = true
    a.frame.updateMatrixWorld(true)
}
function finish(a, frame) {
    if (frame) a.frame.matrix.copy(frame)
    else a.frame.matrix.identity()
    a.frame.matrixWorldNeedsUpdate = true
}

/* ---------------------------------------------------------------- limbs that step from hold to hold */
/** Where along the path (meters from the start of the stage) a limb has its hand or foot when the hips are d meters in.
 *  The limb waits on one hold, then steps to the next during the last part of each pitch. phi shifts left from right. */
function holdAt(d, pitch, phi, lead, step = 0.4) {
    const x = d / pitch - phi,
        m = Math.floor(x),
        f = x - m
    return pitch * (m + phi + smooth((f - (1 - step)) / step)) + lead + 0 * m
}
const lift = (d, pitch, phi, step = 0.4) => {
    const f = d / pitch - phi - Math.floor(d / pitch - phi)
    return Math.sin(Math.PI * clamp((f - (1 - step)) / step, 0, 1))
}
/** the hips path extended past its ends along the end directions. dist = meters from point i. */
function pathAtDist(pts, i, j, dist, out) {
    const len = (pts[j].t - pts[i].t) * pts.total,
        s = dist / len
    onPath(pts, i, j, clamp(s, 0, 1), out)
    if (s < 0 || s > 1) {
        const a = s < 0 ? pts[i] : pts[j - 1],
            b = s < 0 ? pts[i + 1] : pts[j],
            l = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) || 1,
            r = s < 0 ? dist : dist - len
        out.x += ((b.x - a.x) / l) * r
        out.y += ((b.y - a.y) / l) * r
        out.z += ((b.z - a.z) / l) * r
    }
    return out
}

/* ---------------------------------------------------------------- things that are carried, pulled or thrown */
const PROPS = {
    bucket: () => new T.CylinderGeometry(0.17, 0.14, 0.36, 12),
    sandbag: () => new T.CapsuleGeometry(0.14, 0.5, 3, 8).rotateZ(Math.PI / 2),
    atlas: () => new T.IcosahedronGeometry(0.23, 2),
    chain: () => new T.TorusGeometry(0.2, 0.05, 5, 12).rotateX(Math.PI / 2),
    spear: () => new T.CylinderGeometry(0.012, 0.012, 1.7, 5).rotateZ(Math.PI / 2),
    plate: () => new T.CylinderGeometry(0.23, 0.23, 0.2, 12),
    weight: () => new T.BoxGeometry(0.4, 0.5, 0.4),
    rope: () => new T.CylinderGeometry(0.02, 0.02, 1, 5),
    rope2: () => new T.CylinderGeometry(0.02, 0.02, 1, 5),
}
export function prop(a, kind) {
    a.thing ??= {}
    if (!a.thing[kind]) {
        const m = new T.Mesh(PROPS[kind](), a.material ? a.material(kind) : new T.MeshStandardMaterial({ color: 0x77705f, roughness: 1 }))
        m.castShadow = true
        m.frustumCulled = false
        a.props.add(m)
        a.thing[kind] = m
    }
    a.thing[kind].visible = true
    return a.thing[kind]
}
/** a thin rope between two points */
function link(a, p, q, kind = 'rope') {
    const m = prop(a, kind),
        d = K.v3.copy(q).sub(p),
        l = d.length()
    m.position.copy(p).addScaledVector(d, 0.5)
    m.scale.set(1, l, 1)
    m.quaternion.setFromUnitVectors(K.up, d.normalize())
    m.updateMatrix()
}
const hideProps = a => {
    for (const k in a.thing ?? {}) a.thing[k].visible = false
}

/* ---------------------------------------------------------------- the stages an obstacle is made of
   Each stage has a weight w (how much of the time it takes) and a kind. i and j are points of the path from obstacles.js,
   so a stage always starts where the one before it ended. */
const run = (i, j, w, more) => ({ k: 'run', i, j, w, ...more })
const D2R = Math.PI / 180
const SCRIPTS = {},
    TARGETS = {}
/** frame coordinates of a point given as raw builder coordinates */
const fr = (id, x, y, z) => {
    const o = O._sizes[id]
    return [x - o[3], y, z - o[4]]
}
const surfAt = (st, f) => {
    let r = st.surf[0]
    for (const q of st.surf) if (f >= q.at) r = q
    return r
}
const faceOf = n => headingOf(-n[0], -n[2])
/** the four limbs of a climb: left and right hand, left and right foot, each with its own rhythm */
function limbs(a, st, pts, s, yaw, out) {
    const len = (pts[st.j].t - pts[st.i].t) * pts.total,
        d = s * len,
        lat = V3(-Math.sin(yaw), 0, -Math.cos(yaw)),
        list = []
    for (const [limb, spec, phi, side] of [
        ['LeftHand', st.hand, 0, -1],
        ['RightHand', st.hand, 0.5, 1],
        ['LeftFoot', st.foot, 0.25, -1],
        ['RightFoot', st.foot, 0.75, 1],
    ]) {
        if (!spec) continue
        const q = holdAt(d, spec.pitch, phi, spec.lead * 0.8, spec.step ?? 0.4),
            P = pathAtDist(pts, st.i, st.j, q, V3()),
            sf = surfAt(st, clamp(q / len, 0, 1)),
            n = V3(...sf.n),
            p0 = V3(...sf.p0)
        if (spec.up) P.y += spec.up
        P.addScaledVector(lat, -side * (spec.side ?? 0.2))
        if (st.rope) {
            P.x = st.rope[0]
            P.z = st.rope[1] + side * 0.06
        } else P.addScaledVector(n, -P.clone().sub(p0).dot(n) + (spec.eps ?? 0.04))
        P.addScaledVector(n, lift(d, spec.pitch, phi, spec.step ?? 0.4) * (spec.arc ?? 0.1))
        const c = { limb, p: P }
        if (limb.endsWith('Foot')) {
            c.n = n.clone()
            c.hint = P.clone()
                .addScaledVector(n, 0.5)
                .add(V3(0, 0.2, 0))
        }
        list.push(c)
    }
    if (st.bell && s > 0.86) {
        const w = smooth((s - 0.86) / 0.1),
            c = list.find(c => c.limb === 'RightHand')
        if (c) c.p.lerp(V3(...st.bell).setZ(pts[st.j].z), w)
    }
    return list
}
function stage(a, id, st, s, ctx) {
    const pts = ctx.pts,
        len = (pts[st.j].t - pts[st.i].t) * pts.total,
        P = onPath(pts, st.i, st.j, s, V3()),
        dist = s * len
    if (st.dy) P.y += st.dy
    if (st.dz) P.z += st.dz * smooth(s / 0.2) * (1 - smooth((s - 0.75) / 0.25))
    let yaw = headingOf(P.dx, P.dz, ctx.yaw)
    const g = st.g ?? 0,
        shown = ctx.shown(st)
    hideProps(a)
    switch (st.k) {
        case 'run': {
            show(a, {
                clip: 'run',
                time: gaitTime(a, 'run', dist, shown),
                loop: true,
                at: V3(P.x, g, P.z),
                yaw,
                lean: 0.05 + 0.12 * (ctx.tired ?? 0),
            })
            break
        }
        case 'wade': {
            // through water or mud: slower, knees high, leaning in
            show(a, {
                clip: 'run',
                time: gaitTime(a, 'run', dist * 1.6, shown),
                loop: true,
                at: V3(P.x, 0, P.z),
                floor: g,
                yaw,
                lean: 0.16,
            })
            break
        }
        case 'hop': {
            // one leap over something, with hands on top of it if it has one
            const t = ease(s) * a.clips.clips.vault.duration * 0.98,
                hy = st.ypath ? 0 : hipsYOf(a, 'vault', t, false),
                c = []
            if (st.top) {
                const w = Math.sin(Math.PI * clamp((s - 0.15) / 0.6, 0, 1))
                if (w > 0.02)
                    for (const [limb, z] of [
                        ['LeftHand', -0.22],
                        ['RightHand', 0.22],
                    ])
                        c.push({ limb, p: V3(st.top.x ?? P.x, st.top.y, P.z + z), w: Math.min(1, w * 2.5) })
            }
            show(a, { clip: 'vault', time: t, hips: V3(P.x, st.ypath ? P.y : (st.lift ?? 0) + hy, P.z), yaw, contacts: c })
            break
        }
        case 'climb': {
            // hangs, climbs, traverses: hands and feet on holds, body from the path
            const sf = surfAt(st, s),
                face = st.yaw ?? faceOf(sf.n)
            yaw = face
            if (st.hang) P.y = lerp(P.y, st.surf[0].p0[1] - st.hang, smooth(s / 0.08) * (1 - smooth((s - 0.92) / 0.08)))
            const c0 = st.ph?.[0] ?? 0,
                c1 = st.ph?.[1] ?? 1,
                dur = a.clips.clips[st.clip].duration
            show(a, {
                clip: st.clip,
                time: (c0 + (c1 - c0) * s) * dur,
                loop: !!st.loop,
                hips: V3(P.x, P.y, P.z).addScaledVector(V3(...sf.n), st.stand ?? 0),
                yaw,
                contacts: limbs(a, st, pts, s, yaw),
                lean: st.lean,
            })
            ctx.yaw = yaw
            return
        }
        case 'drop': {
            // let go or step off and land: the jump-and-hang clip backwards
            const t = (1 - clamp(0.12 + 0.88 * ease(s), 0, 1)) * a.clips.clips.jumphang.duration,
                hy = hipsYOf(a, 'jumphang', t, false)
            show(a, {
                clip: 'jumphang',
                time: t,
                hips: V3(P.x, Math.max((st.g ?? 0) + hy, lerp(P.y, hipsYOf(a, 'jumphang', 0, false) + (st.g ?? 0), ease(s * 1.3))), P.z),
                yaw,
            })
            break
        }
        case 'crawl': {
            show(a, { clip: 'crawl', time: gaitTime(a, 'crawl', dist, shown), loop: true, at: V3(P.x, g, P.z), floor: g, yaw })
            break
        }
        case 'carry': {
            // a bucket, sandbag, stone or chain along a loop; bent over to pick it up and put it down
            const b = 1 - smooth(Math.min(s, 1 - s) / 0.07),
                cl = a.clips.clips.carry.duration,
                t = gaitTime(a, 'carry', dist, shown, 2),
                c = []
            if (st.prop === 'bucket' && b > 0.05) {
                const lat = V3(-Math.sin(yaw), 0, -Math.cos(yaw))
                for (const [limb, side] of [
                    ['RightHand', 1],
                    ['LeftHand', -1],
                ])
                    c.push({
                        limb,
                        p: V3(P.x, 0.0, P.z)
                            .addScaledVector(lat, -side * 0.27)
                            .add(V3(0, 0.55 + b * -0.25, 0))
                            .addScaledVector(V3(Math.cos(yaw), 0, -Math.sin(yaw)), b * 0.3),
                        w: 1,
                    })
            }
            show(a, {
                clip: 'carry',
                time: t,
                loop: true,
                hips: V3(P.x, g + hipsYOf(a, 'carry', t, true) - 0.1 * b, P.z),
                floor: g,
                yaw,
                lean: 0.06 + 0.85 * b,
                contacts: c,
            })
            carried(a, st.prop)
            break
        }
        default:
            extra(a, id, st, s, ctx, P, yaw, dist, shown)
    }
    ctx.yaw = yaw
}
/** the thing in the hands: between them, or hanging from the right hand (a bucket) */
function carried(a, kind) {
    const m = prop(a, kind)
    a.root.updateMatrixWorld(true)
    const r = a.bones.RightHand.getWorldPosition(K.v1),
        l = a.bones.LeftHand.getWorldPosition(K.v2)
    if (kind === 'bucket') m.position.copy(r).add(K.v3.set(0, -0.3, 0))
    else
        m.position
            .copy(r)
            .add(l)
            .multiplyScalar(0.5)
            .add(K.v3.set(0, -0.04, 0))
            .addScaledVector(K.v4.set(1, 0, 0).applyQuaternion(a.root.quaternion), 0.12)
    m.quaternion.copy(a.root.quaternion)
    m.updateMatrix()
}
/* ---- stages that need their own props or timing */
function extra(a, id, st, s, ctx, P, yaw, dist, shown) {
    switch (st.k) {
        case 'drag': {
            // a weight on a rope dragged behind
            show(a, { clip: 'drag', time: gaitTime(a, 'drag', dist, shown, 2), loop: true, at: V3(P.x, 0, P.z), yaw, lean: 0.22 })
            const m = prop(a, 'plate'),
                back = V3(-Math.cos(yaw), 0, Math.sin(yaw)),
                hip = a.bones.Hips.getWorldPosition(K.v1)
            m.position.set(hip.x + back.x * 1.9, 0.1, hip.z + back.z * 1.9)
            m.quaternion.identity()
            m.updateMatrix()
            link(a, hip, m.position)
            break
        }
        case 'hoist': {
            // pull a rope down hand over hand, feet planted, a weight goes up
            const c = a.clips.clips.hoist,
                fwd = V3(Math.cos(yaw), 0, -Math.sin(yaw)),
                lat = V3(-Math.sin(yaw), 0, -Math.cos(yaw)),
                base = V3(st.at[0], 0, st.at[1])
            const reachTop = 1.95,
                bottom = 1.1,
                cyc = s * (st.pulls ?? 5),
                contacts = []
            for (const [limb, off] of [
                ['LeftHand', 0],
                ['RightHand', 0.5],
            ]) {
                const f = (cyc + off) % 1,
                    hgt = f < 0.75 ? lerp(reachTop, bottom, smooth(f / 0.75)) : lerp(bottom, reachTop, smooth((f - 0.75) / 0.25))
                contacts.push({
                    limb,
                    p: V3(base.x + fwd.x * 0.45, hgt, base.z).addScaledVector(lat, limb === 'LeftHand' ? -0.12 : 0.12),
                    hint: V3(base.x, hgt - 0.6, base.z).addScaledVector(lat, limb === 'LeftHand' ? -0.6 : 0.6),
                })
            }
            for (const [limb, side, back] of [
                ['LeftFoot', -1, 0],
                ['RightFoot', 1, -0.35],
            ])
                contacts.push({ limb, p: V3(base.x + fwd.x * back, 0.12, base.z).addScaledVector(lat, side * 0.22), n: V3(0, 1, 0) })
            show(a, {
                clip: 'hoist',
                time: s * c.duration,
                hips: V3(base.x - fwd.x * 0.35, 0.88 + 0.03 * Math.sin(cyc * Math.PI * 2), base.z),
                yaw,
                lean: -0.12,
                floor: 0,
                contacts,
            })
            const pulley = V3(...st.pulley),
                top = clamp(s / 0.8, 0, 1),
                L = (ctx.cap ?? 1) * smooth(top),
                w = prop(a, 'weight')
            w.position.set(st.pulley[0] + 0.4, 0.3 + 5.4 * (ctx.weightY ?? L), st.pulley[2])
            w.quaternion.identity()
            w.updateMatrix()
            const hm = a.bones.LeftHand.getWorldPosition(K.v1).clone().add(a.bones.RightHand.getWorldPosition(K.v2)).multiplyScalar(0.5)
            link(a, pulley, hm, 'rope')
            link(a, pulley.clone().add(V3(0.04, 0, 0)), w.position.clone().add(V3(0, 0.25, 0)), 'rope2')
            break
        }
        case 'throw': {
            const c = a.clips.clips.spear,
                t0 = st.clip?.[0] ?? 0,
                t1 = st.clip?.[1] ?? 0.6
            show(a, { clip: 'spear', time: (t0 + (t1 - t0) * s) * c.duration, at: V3(P.x, 0, P.z), yaw: 0 })
            ctx.spearAt = lerp(0, 0.4, s)
            break
        }
    }
}
/* ---------------------------------------------------------------- one script per obstacle (positions are in the obstacle's own frame) */
const HANG = { pitch: 1, lead: 0.5, up: 0, side: 0.17, eps: 0.03 }
function scripts(id) {
    const F = (x, y, z) => fr(id, x, y, z),
        at = (x, y, z) => F(x, y, z),
        bars = (i, j, w, top, hand, more) => ({
            k: 'climb',
            clip: 'barhang',
            i,
            j,
            w,
            surf: [{ at: 0, n: [0, -1, 0], p0: [0, top, 0] }],
            hand: { ...HANG, ...hand },
            hang: 1.2,
            bell: more?.bell,
            ...more,
        })
    const wallStage = (i, j, w, x, o = {}) => ({
        k: 'climb',
        clip: 'wall',
        i,
        j,
        w,
        surf: [{ at: 0, n: [-1, 0, 0], p0: [x, 0, 0] }],
        hand: { pitch: 0.55, lead: 0.7, side: 0.2, eps: 0.03 },
        foot: { pitch: 0.55, lead: -0.6, side: 0.15, eps: 0.06, arc: 0.08 },
        ...o,
    })
    switch (id) {
        case 'hurdles':
            return [
                run(0, 1, 0.6),
                ...[0, 1, 2, 3].flatMap(h => [
                    { k: 'hop', i: 1 + h * 3, j: 3 + h * 3, w: 0.9, top: { y: 0.96 }, lift: 0.5 },
                    ...(h < 3 ? [run(3 + h * 3, 4 + h * 3, 0.7)] : []),
                ]),
                run(12, 13, 0.5),
            ]
        case 'overwalls':
            return [
                run(0, 1, 0.5),
                ...[0, 1, 2]
                    .flatMap(h => [
                        { k: 'hop', i: 1 + h * 4, j: 4 + h * 4, w: 1.2, ypath: true, top: { x: F(-4 + 4 * h, 0, 0)[0], y: 1.27 } },
                        run(4 + h * 4, 5 + h * 4, h < 2 ? 0.8 : 0.4),
                    ])
                    .slice(0, -1),
                run(12, 13, 0.5),
            ]
        case 'wall7':
            return [
                run(0, 2, 0.6),
                { k: 'hop', i: 2, j: 5, w: 1.4, ypath: true, top: { x: F(0, 0, 0)[0], y: 2.15 } },
                { k: 'drop', i: 5, j: 6, w: 0.7 },
                run(6, 7, 0.5),
            ]
        case 'stairway':
            return [
                run(0, 2, 0.6),
                wallStage(2, 4, 1.6, F(-0.05, 0, 0)[0], { stand: 0.25 }),
                { k: 'hop', i: 4, j: 6, w: 1.1, ypath: true, top: { x: F(0, 0, 0)[0], y: 2.46 } },
                { k: 'drop', i: 6, j: 7, w: 0.7 },
                run(7, 8, 0.5),
            ]
        case 'invertedwall': {
            const n = [-0.94, -0.342, 0]
            return [
                run(0, 2, 0.6),
                wallStage(2, 5, 1.8, 0, { surf: [{ at: 0, n, p0: F(0, 0, 0) }], stand: 0.3 }),
                { k: 'hop', i: 5, j: 7, w: 1.1, ypath: true, top: { y: 2.58 } },
                { k: 'drop', i: 7, j: 8, w: 0.7 },
                run(8, 9, 0.5),
            ]
        }
        case 'verticalcargo':
            return [
                run(0, 2, 0.6),
                wallStage(2, 4, 1.6, F(0, 0, 0)[0], { clip: 'ladder', loop: true, stand: 0.22 }),
                { k: 'hop', i: 4, j: 6, w: 1.1, ypath: true, top: { x: F(0, 0, 0)[0], y: 3.42 } },
                { k: 'drop', i: 6, j: 8, w: 0.8 },
                run(8, 9, 0.5),
            ]
        case 'bender': {
            const n1 = [-0.93, 0.37, 0],
                n2 = [0, 1, 0],
                n3 = [0.94, 0.34, 0],
                P = F(-1.9, 0, 0),
                Q = F(0, 3.0, 0),
                R = F(0.9, 3.0, 0)
            return [
                run(0, 2, 0.6),
                {
                    k: 'climb',
                    clip: 'ladder',
                    loop: true,
                    i: 2,
                    j: 7,
                    w: 3.4,
                    surf: [
                        { at: 0, n: n1, p0: P },
                        { at: 0.36, n: n2, p0: Q },
                        { at: 0.6, n: n3, p0: R },
                    ],
                    hand: { pitch: 0.46, lead: 0.6, side: 0.2, eps: 0.04 },
                    foot: { pitch: 0.46, lead: -0.6, side: 0.13, eps: 0.05, arc: 0.08 },
                    stand: 0.3,
                },
                { k: 'drop', i: 7, j: 8, w: 0.8 },
                run(8, 9, 0.5),
            ]
        }
        case 'aframe': {
            const n1 = [-0.73, 0.68, 0],
                n2 = [0.73, 0.68, 0]
            return [
                run(0, 2, 0.6),
                wallStage(2, 4, 1.8, 0, {
                    clip: 'ladder',
                    loop: true,
                    surf: [{ at: 0, n: n1, p0: F(-5, 0.1, 0) }],
                    hand: { pitch: 0.8, lead: 0.8, side: 0.2, eps: 0.06 },
                    foot: { pitch: 0.8, lead: -0.7, side: 0.15, eps: 0.08 },
                    stand: 0.4,
                }),
                { k: 'hop', i: 4, j: 6, w: 1.2, ypath: true, top: { x: F(0, 0, 0)[0], y: 5.65 } },
                wallStage(6, 8, 1.8, 0, {
                    clip: 'ladder',
                    loop: true,
                    surf: [{ at: 0, n: n2, p0: F(5, 0.1, 0) }],
                    hand: { pitch: 0.8, lead: -0.8, side: 0.2, eps: 0.06 },
                    foot: { pitch: 0.8, lead: 0.7, side: 0.15, eps: 0.08 },
                    stand: 0.4,
                }),
                { k: 'drop', i: 8, j: 9, w: 0.8 },
                run(9, 10, 0.5),
            ]
        }
        case 'slipwall': {
            const n = [-0.729, 0.683, 0],
                P = F(-3.3, 0, 0)
            return [
                run(0, 2, 0.6),
                {
                    k: 'climb',
                    clip: 'wall',
                    i: 2,
                    j: 5,
                    w: 2.4,
                    surf: [{ at: 0, n, p0: P }],
                    hand: { pitch: 0.5, lead: 0.8, side: 0.16, eps: 0.55 },
                    foot: { pitch: 0.6, lead: -0.2, side: 0.13, eps: 0.08, arc: 0.12 },
                },
                { k: 'hop', i: 5, j: 7, w: 1.1, ypath: true, top: { x: F(0.3, 0, 0)[0], y: 3.3 } },
                { k: 'drop', i: 7, j: 9, w: 1 },
            ]
        }
        case 'ropeclimb': {
            const r = [0, -2.1]
            return [
                run(0, 1, 0.7),
                {
                    k: 'climb',
                    clip: 'rope',
                    i: 1,
                    j: 6,
                    w: 4,
                    rope: r,
                    surf: [{ at: 0, n: [-1, 0, 0], p0: [0, 0, 0] }],
                    hand: { pitch: 0.8, lead: 0.6, side: 0.12, eps: 0 },
                    foot: { pitch: 0.8, lead: -0.75, side: 0.06, arc: 0.05 },
                    stand: 0.3,
                    bell: F(0.35, 5.43, -2.1),
                },
                {
                    k: 'climb',
                    clip: 'rope',
                    i: 6,
                    j: 8,
                    w: 1.3,
                    rope: r,
                    surf: [{ at: 0, n: [-1, 0, 0], p0: [0, 0, 0] }],
                    hand: { pitch: 1, lead: -0.7, side: 0.12 },
                    foot: { pitch: 1, lead: 0.8, side: 0.06, arc: 0.05 },
                    stand: 0.3,
                },
                { k: 'drop', i: 8, j: 9, w: 0.7 },
                run(9, 9 + 0, 0.1),
            ].slice(0, 4)
        }
        case 'monkeybars':
            return [
                run(0, 1, 0.6),
                bars(1, 8, 4.5, 2.5, { pitch: 1, lead: 0.47, side: 0.17 }, { bell: F(4.05, 2.1, 0.65) }),
                { k: 'drop', i: 8, j: 9, w: 0.8 },
                run(9, 10, 0.5),
            ]
        case 'beater':
            return [
                run(0, 1, 0.6),
                bars(1, 8, 5, 2.55, { pitch: 2.3, lead: 1.12 }, { bell: F(4.2, 2.1, 0.65) }),
                { k: 'drop', i: 8, j: 9, w: 0.8 },
                run(9, 10, 0.5),
            ]
        case 'twister':
            return [
                run(0, 1, 0.6),
                bars(1, 8, 5, 2.65, { pitch: 1.1, lead: 0.55 }, { bell: F(4.2, 2.4, 0.65) }),
                { k: 'drop', i: 8, j: 9, w: 0.8 },
                run(9, 10, 0.5),
            ]
        case 'multirig':
            return [
                run(0, 1, 0.6),
                { ...bars(1, 8, 6, 2.55, { pitch: 1.5, lead: 0.35 }, { bell: F(4.7, 2.6, -1.3) }), dy: -0.45 },
                { k: 'drop', i: 8, j: 9, w: 0.8 },
                run(9, 10, 0.5),
            ]
        case 'helix': {
            const n = [0, -0.342, -0.94],
                p0 = F(0, 1.66, 0)
            return [
                run(0, 1, 0.6),
                {
                    k: 'climb',
                    clip: 'barhang',
                    i: 1,
                    j: 7,
                    w: 5,
                    surf: [{ at: 0, n, p0 }],
                    hand: { pitch: 0.9, lead: 0.5, up: 1.0, side: 0.22, eps: 0.04 },
                    foot: { pitch: 0.9, lead: -0.1, up: -0.7, side: 0.12, eps: 0.06, arc: 0.1 },
                    bell: F(4.15, 2.58, -0.3),
                },
                { k: 'drop', i: 7, j: 8, w: 0.8 },
                run(8, 8 + 0, 0.1),
            ].slice(0, 3)
        }
        case 'olympus': {
            const n = [0, -0.342, -0.94],
                p0 = F(0, 1.7, -2.18)
            return [
                run(0, 1, 0.6),
                {
                    k: 'climb',
                    clip: 'barhang',
                    i: 1,
                    j: 8,
                    w: 6,
                    surf: [{ at: 0, n, p0 }],
                    hand: { pitch: 0.8, lead: 0.5, up: 0.95, side: 0.22, eps: 0.05 },
                    foot: { pitch: 0.8, lead: -0.1, up: -0.7, side: 0.12, eps: 0.06, arc: 0.1 },
                    bell: F(4.45, 2.28, -2.46),
                },
                { k: 'drop', i: 8, j: 9, w: 0.8 },
            ]
        }
        case 'zwall': {
            const nA = [0, 0, -1],
                nB = [0.581, 0, -0.814]
            return [
                run(0, 1, 0.6),
                {
                    k: 'climb',
                    clip: 'barhang',
                    i: 1,
                    j: 8,
                    w: 6.5,
                    surf: [
                        { at: 0, n: nA, p0: F(0, 0, -1.0) },
                        { at: 0.31, n: nB, p0: F(-1.4, 0, -1.0) },
                        { at: 0.64, n: nA, p0: F(0, 0, 1.0) },
                    ],
                    hand: { pitch: 0.7, lead: 0.5, up: 0.55, side: 0.22, eps: 0.08 },
                    foot: { pitch: 0.7, lead: -0.1, up: -0.75, side: 0.13, eps: 0.08, arc: 0.1 },
                    bell: F(4.3, 2.52, 0.95),
                },
                { k: 'drop', i: 8, j: 9, w: 0.8 },
            ]
        }
        case 'barbedwire':
            return [run(0, 1, 0.5), { k: 'crawl', i: 1, j: 7, w: 6 }, run(7, 8, 0.5)]
        case 'netcrawl':
            return [run(0, 1, 0.5), { k: 'crawl', i: 1, j: 7, w: 6 }, run(7, 8, 0.5)]
        case 'dunkwall':
            return [
                run(0, 1, 0.5),
                { k: 'wade', i: 1, j: 3, w: 1.2 },
                { k: 'crawl', i: 3, j: 6, w: 2, g: -0.1 },
                { k: 'wade', i: 6, j: 8, w: 1.2 },
                run(8, 9, 0.5),
            ]
        case 'rollingmud':
            return [run(0, 1, 0.5), { k: 'wade', i: 1, j: 9, w: 6 }, run(9, 11, 0.6)]
        case 'bucket':
        case 'sandbag':
        case 'chain': {
            const n = id === 'bucket' ? 11 : 11
            return [run(0, 1, 0.4), { k: 'carry', prop: id, i: 1, j: n, w: 8 }, run(n, n, 0.01)].slice(0, 2)
        }
        case 'atlas':
            return [run(0, 1, 0.4), { k: 'carry', prop: 'atlas', i: 1, j: 11, w: 6 }]
        case 'platedrag':
            return [run(0, 1, 0.5), { k: 'drag', i: 1, j: 10, w: 7 }]
        case 'hoist':
            return [
                run(0, 2, 0.6),
                { k: 'hoist', i: 2, j: 8, w: 4, at: [F(-1.5, 0, 0)[0], F(0, 0, 0)[2]], pulley: F(0.5, 6.1, 0), pulls: 5 },
                run(8, 10, 0.6),
            ]
        case 'spear':
            TARGETS.spear = F(2.34, 0.98, 0)
            TARGETS.release = F(-3.9, 1.65, 0)
            return [run(0, 2, 0.6), { k: 'throw', i: 2, j: 4, w: 1.6 }, { k: 'run', i: 4, j: 9, w: 1.4, dz: 1.1 }]
    }
    throw new Error('no script for ' + id)
}

/* ---------------------------------------------------------------- the entry point for an obstacle */
const FAILS = {
    // where in the script it goes wrong (share of the weights), and how
    helix: [0.55, 'fall'],
    bender: [0.5, 'fall'],
    stairway: [0.45, 'fall'],
    beater: [0.5, 'fall'],
    multirig: [0.55, 'fall'],
    ropeclimb: [0.45, 'fall'],
    invertedwall: [0.5, 'fall'],
    twister: [0.5, 'fall'],
    wall7: [0.5, 'fall'],
    olympus: [0.55, 'fall'],
    zwall: [0.55, 'fall'],
    slipwall: [0.5, 'fall'],
    monkeybars: [0.55, 'fall'],
    atlas: [0.5, 'prop'],
    hoist: [0.5, 'prop'],
    spear: [1, 'spear'],
}
const snap = a => ({
    q: BONES.map(b => a.bones[b].quaternion.clone()),
    p: a.root.position.clone(),
    r: a.root.rotation.y,
    b: a.body.position.clone(),
    h: a.bones.Hips.position.clone(),
})
const mixSnap = (a, s0, w) => {
    // blend what is now on the body toward the picture s0 (w = 1 is all s0)
    if (w <= 0) return
    BONES.forEach((b, i) => a.bones[b].quaternion.slerp(s0.q[i], w))
    a.root.position.lerp(s0.p, w)
    a.root.rotation.y = turnTo(a.root.rotation.y, s0.r, w)
    a.body.position.lerp(s0.b, w)
    a.bones.Hips.position.lerp(s0.h, w)
}
/** no foot below the ground, whatever was blended or solved before */
function groundClamp(a) {
    a.root.updateMatrixWorld(true)
    const low = Math.min(a.bones.LeftFoot.getWorldPosition(K.v2).y, a.bones.RightFoot.getWorldPosition(K.v3).y) - 0.115
    if (low < -0.02) {
        a.root.position.y -= low + 0.02
        a.root.updateMatrixWorld(true)
    }
}
export function placeAtObstacle(a, id, u, result, clock, o = {}) {
    // o: { duration (race seconds the obstacle takes), rate (race seconds per real second), wall (real seconds), moving (false = a still picture),
    //      frame (Matrix4 of the obstacle), exit: {x, z} (where the penalty loop starts, in the obstacle's frame), tired (0..1) }
    const script = (SCRIPTS[id] ??= scripts(id)),
        pts = pathOf(id),
        total = script.reduce((n, s) => n + s.w, 0),
        D = o.duration ?? 20,
        rate = o.rate ?? 1
    const miss = result === 'misses' && FAILS[id],
        ctx = { pts, yaw: 0, tired: o.tired ?? 0, shown: st => 0 }
    ctx.shown = st => (((pts[st.j].t - pts[st.i].t) * pts.total) / ((D * st.w) / total)) * rate
    place(a, o.frame)
    hideProps(a)
    const play = f => {
        // f = share of the script already done, 0..1
        let x = clamp(f, 0, 1) * total,
            k = 0
        while (k < script.length - 1 && x > script[k].w) {
            x -= script[k].w
            k++
        }
        const st = script[k],
            s = clamp(x / st.w, 0, 1)
        // from the end of the stage before, so that two clips never jump into each other
        const secs = (D * st.w) / total / rate,
            fade = clamp(0.22 / secs, 0, 0.5)
        if (k > 0 && s < fade) {
            const prev = script[k - 1]
            ctx.yaw0 = ctx.yaw
            stage(a, id, prev, 1, ctx)
            const before = snap(a)
            ctx.yaw = ctx.yaw0
            stage(a, id, st, s, ctx)
            a.fade = 1 - smooth(s / fade)
            mixSnap(a, before, a.fade)
        } else {
            a.fade = 0
            stage(a, id, st, s, ctx)
        }
    }
    const spear = f => {
        if (id === 'spear') spearFlight(a, script, total, f, result === 'misses')
    }
    if (!miss) {
        play(u)
        spear(u)
        ;(groundClamp(a), finish(a, o.frame))
        return
    }
    const [at, how] = FAILS[id],
        uA = how === 'spear' ? 0.52 : 0.5
    // the rest of a miss: the failure itself, a moment to get one's breath, then a walk to where the penalty loop starts
    const fail = uA + (how === 'spear' ? 0.1 : 0.14),
        rest = fail + 0.08
    if (u < uA) {
        const f = how === 'spear' ? (u / uA) * 0.74 : (at * u) / uA
        if (how === 'hoist') ctx.cap = 0.55
        play(f)
        spear(f)
        return (groundClamp(a), finish(a, o.frame))
    }
    const f0 = how === 'spear' ? 0.74 : at
    if (how === 'prop' && id === 'hoist') ctx.cap = 0.6
    play(f0)
    spear(f0)
    const hips = a.bones.Hips.getWorldPosition(new T.Vector3()),
        yaw = a.root.rotation.y,
        ground = 0
    if (u < fail) {
        const tau = (u - uA) / (fail - uA)
        if (how === 'fall') {
            const t = (1 - clamp(0.12 + 0.88 * ease(tau), 0, 1)) * a.clips.clips.jumphang.duration
            show(a, {
                clip: 'jumphang',
                time: t,
                hips: V3(
                    hips.x,
                    Math.max(
                        ground + hipsYOf(a, 'jumphang', t, false),
                        lerp(hips.y, ground + hipsYOf(a, 'jumphang', 0, false), ease(clamp(tau * 1.3, 0, 1))),
                    ),
                    hips.z,
                ),
                yaw,
            })
        } else if (how === 'prop') {
            const w = Math.max(0, 1 - tau * 2)
            a.thing &&
                Object.values(a.thing).forEach(m => {
                    if (m.visible && m !== a.thing.rope) {
                        m.position.y = Math.max(0.25, m.position.y - tau * tau * 4.9 * 2.2)
                        m.position.addScaledVector(K.v1.set(Math.cos(yaw), 0, -Math.sin(yaw)), tau * 0.5)
                        m.updateMatrix()
                    }
                })
        }
        return (groundClamp(a), finish(a, o.frame))
    }
    hideProps(a)
    const exit = o.exit ?? { x: hips.x, z: hips.z + 4 },
        dx = exit.x - hips.x,
        dz = exit.z - hips.z,
        len = Math.hypot(dx, dz),
        head = headingOf(dx, dz, yaw)
    if (u < rest) {
        show(a, {
            clip: 'idle',
            time: 1.5 - 1.5 * Math.cos(clock * 0.9),
            loop: false,
            at: V3(hips.x, ground, hips.z),
            yaw: turnTo(yaw, head, smooth((u - fail) / (rest - fail))),
            lean: 0.18,
        })
        if (how === 'prop') carriedDown(a, id, hips, yaw)
    } else {
        const w = (u - rest) / (1 - rest),
            seconds = D * (1 - rest),
            shown = (len / seconds) * rate
        show(a, {
            clip: 'run',
            time: gaitTime(a, 'run', w * len, shown),
            loop: true,
            at: V3(hips.x + dx * w, ground, hips.z + dz * w),
            yaw: head,
            lean: 0.2,
        })
        if (how === 'prop') carriedDown(a, id, hips, yaw)
    }
    ;(groundClamp(a), finish(a, o.frame))
}
/** the stone or the weight that was dropped stays where it fell */
function carriedDown(a, id, hips, yaw) {
    const m = prop(a, id === 'atlas' ? 'atlas' : 'weight')
    m.position.set(hips.x + Math.cos(yaw) * 0.6, id === 'atlas' ? 0.23 : 0.25, hips.z - Math.sin(yaw) * 0.6)
    m.quaternion.identity()
    m.updateMatrix()
}
/** The spear: in the hand, in the air, then in the target or on the ground in front of it. f = how much of the script is done. */
function spearFlight(a, script, total, f, missed) {
    const k = script.findIndex(s => s.k === 'throw'),
        w0 = script.slice(0, k).reduce((n, s) => n + s.w, 0) / total,
        w1 = w0 + script[k].w / total,
        release = w0 + 0.45 * (w1 - w0),
        q = (f - release) / (0.9 * (w1 - w0))
    const m = prop(a, 'spear'),
        tgt = V3(...TARGETS.spear),
        start = V3(...TARGETS.release)
    a.root.updateMatrixWorld(true)
    if (q <= 0) {
        a.bones.RightHand.getWorldPosition(m.position)
        m.position.add(K.v1.set(0, 0.1, 0))
        m.quaternion.setFromAxisAngle(K.up, 0).multiply(K.q1.setFromAxisAngle(V3(0, 0, 1), 0.5))
        m.rotation.z = 0.5
        m.updateMatrix()
        return
    }
    const end = missed ? V3(tgt.x - 0.9, 0.06, tgt.z + 0.35) : tgt.clone(),
        k2 = clamp(q, 0, 1)
    m.position.copy(start).lerp(end, k2)
    m.position.y += Math.sin(Math.PI * k2) * (missed ? 0.25 : 0.55) * (1 - 0.0)
    const dy = end.y - start.y + (Math.cos(Math.PI * k2) * -(missed ? 0.25 : 0.55) * Math.PI) / (end.x - start.x)
    m.rotation.set(0, 0, Math.atan2(dy, end.x - start.x))
    if (missed && q > 1) {
        m.rotation.z = -0.35
        m.position.y = 0.08
    }
    m.updateMatrix()
}
