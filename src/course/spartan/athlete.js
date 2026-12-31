// The athlete: clips from Meshy, two-bone IK on top, and the choreography of every obstacle.
//
//   setup(THREE, GLTFLoader, obstacles)          once, before anything else (obstacles = the module obstacles.js)
//   loadClips(buffer)         -> clips           reads clips.glb (rotations only, one skeleton for every runner)
//   makeAthlete(clips, scene) -> athlete         scene = a loaded runner (gltf.scene). Add athlete.frame to your scene.
//   placeRunning(a, o)                           the pose between obstacles and on the penalty loop
//   placeAtObstacle(a, id, u, result, clock, o)  the pose inside an obstacle. u from 0 to 1 and the result are all it needs
//
// Every pose depends only on what is passed in, never on what was shown before, so a slider may jump anywhere.
let T, G, O, K = 0 // three.js, GLTFLoader, obstacles module, scratch holder
const lerp = (a, b, t) => a + (b - a) * t, clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t) }
export function setup(THREE, GLTFLoader, obstacles) {
    T = THREE; G = GLTFLoader; O = obstacles
    K = { v1: new T.Vector3(), v2: new T.Vector3(), v3: new T.Vector3(), v4: new T.Vector3(), q1: new T.Quaternion(), q2: new T.Quaternion(), q3: new T.Quaternion(), m1: new T.Matrix4(), up: new T.Vector3(0, 1, 0) }
}

/* ---------------------------------------------------------------- the clips */
export const BONES = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase', 'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase']
export async function loadClips(buffer) {
    const gltf = await new G().parseAsync(buffer, ''), rest = {}, clips = {}
    for (const b of BONES) { const n = gltf.scene.getObjectByName('mixamorig' + b); rest[b] = n.quaternion.clone() }
    const hips = gltf.scene.getObjectByName('mixamorigHips').position.clone(), meta = gltf.parser.json.extras.clips
    for (const clip of gltf.animations) {
        const c = { name: clip.name, duration: meta[clip.name].duration, source: meta[clip.name].source, rot: {}, pos: null }
        for (const tr of clip.tracks) {
            const [node, prop] = tr.name.split('.'), bone = node.slice(9), it = tr.createInterpolant()
            if (prop === 'quaternion') c.rot[bone] = tr.times.length === 1 ? { one: tr.values } : { it }; else c.pos = { it }
        }
        clips[clip.name] = c
    }
    return { clips, rest, hips }
}

const out4 = [0, 0, 0, 0]
/** One clip at one moment: a quaternion for each bone, and the hips offset, still in the clip's own units. */
export function sampleClip(clips, name, time, loop = false, out = newPose()) {
    const c = clips.clips[name]; if (!c) throw new Error('no clip ' + name)
    const t = loop ? ((time % c.duration) + c.duration) % c.duration : clamp(time, 0, c.duration)
    for (const b of BONES) {
        const r = c.rot[b]
        if (!r) out.q[b].copy(clips.rest[b]); else if (r.one) out.q[b].set(r.one[0], r.one[1], r.one[2], r.one[3]); else { const v = r.it.evaluate(t); out.q[b].set(v[0], v[1], v[2], v[3]) }
    }
    if (c.pos) { const v = c.pos.it.evaluate(t); out.hips.set(v[0], v[1], v[2]) } else out.hips.copy(clips.hips)
    return out
}
export function newPose() { const q = {}; for (const b of BONES) q[b] = new T.Quaternion(); return { q, hips: new T.Vector3() } }
/** a = a * (1 - w) + b * w */
export function mixPose(a, b, w) { if (w <= 0) return a; for (const n of BONES) a.q[n].slerp(b.q[n], w); a.hips.lerp(b.hips, w); return a }

/* ---------------------------------------------------------------- the body */
export function makeAthlete(clips, scene) {
    const frame = new T.Group(), root = new T.Group(), body = scene
    frame.matrixAutoUpdate = false; frame.add(root); root.add(body)
    const box = new T.Box3().setFromObject(body, true), k = 1.76 / (box.max.y - box.min.y)
    body.scale.setScalar(k); body.rotation.y = Math.PI / 2
    const bones = {}
    for (const b of BONES) bones[b] = body.getObjectByName('mixamorig' + b) ?? body.getObjectByName('mixamorig:' + b)
    const fix = {}; for (const b of BONES) fix[b] = bones[b].quaternion.clone().multiply(clips.rest[b].clone().invert())
    body.updateMatrixWorld(true)
    const a = { frame, root, body, bones, fix, k, clips, hipsRest: bones.Hips.position.clone(), hipsScale: bones.Hips.position.y / clips.hips.y, pose: newPose(), tmp: newPose(), props: new T.Group(), sway: 0 }
    frame.add(a.props)
    a.footTilt = { LeftFoot: bones.LeftFoot.getWorldQuaternion(new T.Quaternion()).invert(), RightFoot: bones.RightFoot.getWorldQuaternion(new T.Quaternion()).invert() }
    a.legLen = bones.LeftUpLeg.getWorldPosition(new T.Vector3()).distanceTo(bones.LeftFoot.getWorldPosition(new T.Vector3()))
    body.traverse(m => { if (m.isMesh) { m.castShadow = true; m.frustumCulled = false } })
    return a
}
/** Writes the pose into the bones. offset = how far the hips move in the clip (clip units), kept apart from the placing. */
export function applyPose(a, p) { for (const b of BONES) a.bones[b].quaternion.copy(a.fix[b]).multiply(p.q[b]) }
/** Puts the hips at point h (frame space, meters) and turns the body to face yaw (0 = along +x, turning toward -z as it grows). */
export function pinHips(a, h, yaw, offset, pitch = 0) {
    a.root.position.copy(h); a.root.rotation.set(0, yaw, pitch, 'YZX')
    a.bones.Hips.position.copy(a.hipsRest); if (offset) a.bones.Hips.position.add(offset)
    a.body.position.set(0, 0, 0); a.root.updateMatrixWorld(true)
    a.bones.Hips.getWorldPosition(K.v1); a.root.worldToLocal(K.v1); a.body.position.copy(K.v1).negate()
    a.root.updateMatrixWorld(true)
}

/* ---------------------------------------------------------------- two-bone IK: arms and legs reach points */
const LIMB = { LeftHand: ['LeftArm', 'LeftForeArm', 'LeftHand'], RightHand: ['RightArm', 'RightForeArm', 'RightHand'], LeftFoot: ['LeftUpLeg', 'LeftLeg', 'LeftFoot'], RightFoot: ['RightUpLeg', 'RightLeg', 'RightFoot'] }
/** Turns a bone about a pivot so that the line pivot->from points at pivot->to. */
function swing(bone, pivot, from, to) {
    K.v1.copy(from).sub(pivot).normalize(); K.v2.copy(to).sub(pivot).normalize()
    K.q1.setFromUnitVectors(K.v1, K.v2); bone.getWorldQuaternion(K.q2).premultiply(K.q1)
    bone.parent.getWorldQuaternion(K.q3).invert(); bone.quaternion.copy(K.q3.multiply(K.q2)); bone.updateMatrixWorld(true)
}
const W = {} // scratch world points
function twoBone(a, limb, goal, hint) {
    const [n1, n2, n3] = LIMB[limb].map(n => a.bones[n]); a.root.updateMatrixWorld(true)
    const A = n1.getWorldPosition(W.a ??= new T.Vector3()), B = n2.getWorldPosition(W.b ??= new T.Vector3()), C = n3.getWorldPosition(W.c ??= new T.Vector3())
    const l1 = A.distanceTo(B), l2 = B.distanceTo(C), to = (W.t ??= new T.Vector3()).copy(goal).sub(A), d = clamp(to.length(), Math.abs(l1 - l2) + 1e-3, l1 + l2 - 1e-3); to.normalize()
    const pole = (W.p ??= new T.Vector3()).copy(hint ?? B).sub(A); pole.addScaledVector(to, -pole.dot(to)); if (pole.lengthSq() < 1e-8) pole.set(0, 0, 1).addScaledVector(to, -to.z); pole.normalize()
    const x = (l1 * l1 - l2 * l2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, l1 * l1 - x * x))
    const nb = (W.n ??= new T.Vector3()).copy(A).addScaledVector(to, x).addScaledVector(pole, h), oldC = (W.o ??= new T.Vector3())
    swing(n1, A, B, nb); n3.getWorldPosition(oldC); n2.getWorldPosition(W.b)
    const reach = (W.r ??= new T.Vector3()).copy(A).addScaledVector(to, d); swing(n2, W.b, oldC, reach)
}
/** Moves the whole body (not the pose) until the limb can reach: a hold that is too far pulls the hips to it. */
function pullBody(a, limb, goal, k = 1) {
    const [n1, n2, n3] = LIMB[limb].map(n => a.bones[n]); a.root.updateMatrixWorld(true)
    const A = n1.getWorldPosition(K.v3), l1 = n1.getWorldPosition(K.v1).distanceTo(n2.getWorldPosition(K.v2)), l2 = n2.getWorldPosition(K.v1).distanceTo(n3.getWorldPosition(K.v2)), far = l1 + l2 - 0.03
    const d = A.distanceTo(goal); if (d > far) { K.v4.copy(goal).sub(A).setLength((d - far) * k); a.root.position.add(K.v4); a.root.updateMatrixWorld(true) }
}
/** contacts = [{limb, p: Vector3 (frame space), n?: Vector3 surface normal for a foot or hand, w?, hint?}] */
export function reach(a, contacts) {
    a.contacts = contacts // kept so a test can measure how close the hands and feet came
    const feet = contacts.filter(c => c.limb.endsWith('Foot')), hands = contacts.filter(c => c.limb.endsWith('Hand')) // hands last, so they win
    for (let pass = 0; pass < 6; pass++) for (const c of [...feet, ...hands]) { const g = smooth(c.w ?? 1); if (g > 0) pullBody(a, c.limb, c.p, (pass < 3 ? .6 : 1) * (1 - Math.pow(1 - g, 1 / 6))) } // a fading hold pulls less and less (six passes add up to about g), never all at once
    for (const c of contacts) {
        if (c.w === 0) continue
        if (c.w !== undefined && c.w < 1) { // partial: aim between where the limb is and the point
            const end = a.bones[LIMB[c.limb][2]].getWorldPosition(K.v3).clone(); twoBone(a, c.limb, end.lerp(c.p, c.w), c.hint); continue
        }
        twoBone(a, c.limb, c.p, c.hint)
        if (c.n && c.limb.endsWith('Foot')) flatFoot(a, c.limb, c.n)
    }
}
/** the sole of a foot lies on a surface with normal n */
function flatFoot(a, limb, n) {
    const f = a.bones[limb]; f.updateWorldMatrix(true, false)
    K.v1.set(0, 1, 0).applyQuaternion(f.getWorldQuaternion(K.q1).multiply(a.footTilt[limb]))
    K.q2.setFromUnitVectors(K.v1, n); f.getWorldQuaternion(K.q1).premultiply(K.q2); f.parent.getWorldQuaternion(K.q3).invert(); f.quaternion.copy(K.q3.multiply(K.q1)); f.updateMatrixWorld(true)
}

/** Legs that must clear the top of a wall or rail: a foot over the barrier (x0..x1 along x, top at y) is kept above it, fading out m metres either side. */
function legsOver(a, o, yaw) {
    a.root.updateMatrixWorld(true)
    const gate = smooth((a.bones.Hips.getWorldPosition(new T.Vector3()).x - (o.x0 - 1.2)) / .3) // only once the hips are at the barrier
    for (const [limb, knee] of [['LeftFoot', 'LeftLeg'], ['RightFoot', 'RightLeg']]) {
        const cw = Math.max(0, ...(a.contacts ?? []).filter(c => c.limb === limb).map(c => c.w ?? 1)); if (gate <= 0 || cw >= .6) continue
        const f = a.bones[limb].getWorldPosition(new T.Vector3()), dx = f.x < o.x0 ? o.x0 - f.x : f.x > o.x1 ? f.x - o.x1 : 0, wx = gate * (1 - smooth(dx / (o.m ?? .3))) * smooth((f.y - (o.y - 1.5)) / .7) * (1 - smooth(cw / .6)), gy = Math.max(f.y, o.y + .17) // not for a foot far below the top (still on the way up)
        if (wx <= 0 || gy - f.y < .004) continue
        const k = a.bones[limb === 'LeftFoot' ? 'LeftUpLeg' : 'RightUpLeg'].getWorldPosition(new T.Vector3()).add(f).multiplyScalar(.5); k.x += Math.cos(yaw) * .1; k.z -= Math.sin(yaw) * .1; k.y += .8 // knee up (above the barrier) from the hip-foot line
        twoBone(a, limb, f.set(f.x, lerp(f.y, gy, wx), f.z), k)
    }
}

/* ---------------------------------------------------------------- gait: how far into a walking or running clip we are */
const NATURAL = { run: 4.4 } // ground speed the clip moves at, m/s; the others are read from how far their hips travel
function speedOf(a, name) {
    if (NATURAL[name]) return NATURAL[name]
    const c = a.clips.clips[name], p = c.pos ? c.pos.it : null; if (!p) return 1
    const z0 = p.evaluate(0)[2], z1 = p.evaluate(c.duration)[2]
    return NATURAL[name] = Math.max(.15, Math.abs(z1 - z0) * a.hipsScale * a.k / c.duration)
}
/** Clip time after dist meters, with no sliding unless the display is so fast that the legs would blur (then the cadence is capped). */
function gaitTime(a, name, dist, vShown, cap = 2.2) { return dist / Math.max(speedOf(a, name), vShown / cap) }

const ease = smooth
const cacheP = {}
/** Hips paths that go round an obstacle properly (the ones from obstacles.js are a first guess): id -> fn(points [x, y, z, pose]) returns the points to use */
const REROUTE = {}
const pathOf = id => cacheP[id] ??= (raw => {
    let q = raw.map(p => [p.x, p.y, p.z, p.pose]); if (REROUTE[id]) q = REROUTE[id](q)
    const d = [0]; for (let i = 1; i < q.length; i++) d.push(d[i - 1] + Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1], q[i][2] - q[i - 1][2]))
    const p = q.map((v, i) => ({ t: d[i] / (d.at(-1) || 1), x: v[0], y: v[1], z: v[2], pose: v[3] })); p.total = d.at(-1) || 1; return p
})(O.path(id))
/** The hips on the path between points i and j, s from 0 to 1 by distance. Writes into out, returns the heading in out.yaw. */
function onPath(pts, i, j, s, out) {
    const t = lerp(pts[i].t, pts[j].t, clamp(s, 0, 1)); let k = Math.min(j, Math.max(i + 1, 1))
    while (k < j && pts[k].t < t) k++
    const A = pts[k - 1], B = pts[k], f = clamp((t - A.t) / Math.max(1e-6, B.t - A.t), 0, 1)
    out.set(lerp(A.x, B.x, f), lerp(A.y, B.y, f), lerp(A.z, B.z, f)); out.dx = B.x - A.x; out.dz = B.z - A.z; out.pose = f < .5 ? A.pose : B.pose
    return out
}
const headingOf = (dx, dz, keep = 0) => Math.hypot(dx, dz) < 1e-4 ? keep : Math.atan2(-dz, dx)
function turnTo(from, to, k) { let d = to - from; d = Math.atan2(Math.sin(d), Math.cos(d)); return from + d * k }

/* ---------------------------------------------------------------- putting a pose on the screen */
const V3 = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z)
/** d: clip + time (+ clip2, mix), hips (frame space) or at (ground point) , yaw, lean (radians forward), contacts */
const clonePose = p => { const o = newPose(); for (const b of BONES) o.q[b].copy(p.q[b]); o.hips.copy(p.hips); return o }
/** Works out what a picture needs (the clip pose, where the hips go, which limbs reach where) without touching the bones. */
function prepare(a, d) {
    sampleClip(a.clips, d.clip, d.time, d.loop, a.pose)
    if (d.clip2) mixPose(a.pose, sampleClip(a.clips, d.clip2, d.time2, d.loop2, a.tmp), d.mix)
    const h = d.hips ? d.hips.clone() : V3(d.at.x, d.at.y + a.pose.hips.y * a.hipsScale * a.k, d.at.z)
    return { pose: clonePose(a.pose), h, yaw: d.yaw, lean: d.lean ?? 0, tilt: d.tilt ?? 0, pitch: d.pitch ?? 0, floor: d.floor, contacts: d.contacts ?? [], over: d.over }
}
/** Two prepared pictures mixed, w = 0 is all r0. Contacts are mixed too, so a hand that holds in both stays on its hold. */
function blendRec(r0, r1, w) {
    const pose = mixPose(clonePose(r0.pose), r1.pose, w), contacts = []
    for (const c1 of r1.contacts) { const c0 = r0.contacts.find(c => c.limb === c1.limb); contacts.push(c0 ? { ...c1, p: c0.p.clone().lerp(c1.p, w), hint: c1.hint && c0.hint ? c0.hint.clone().lerp(c1.hint, w) : c1.hint ?? c0.hint, w: Math.min(1, lerp(c0.w ?? 1, c1.w ?? 1, w)) } : { ...c1, w: Math.min(c1.w ?? 1, w * 1.0) }) }
    for (const c0 of r0.contacts) if (!r1.contacts.some(c => c.limb === c0.limb)) contacts.push({ ...c0, w: Math.min(c0.w ?? 1, 1 - w) })
    return { pose, h: r0.h.clone().lerp(r1.h, w), yaw: turnTo(r0.yaw, r1.yaw, w), lean: lerp(r0.lean, r1.lean, w), tilt: lerp(r0.tilt, r1.tilt, w), pitch: lerp(r0.pitch, r1.pitch, w), floor: r1.floor ?? r0.floor, contacts, over: w < .5 ? r0.over ?? r1.over : r1.over ?? r0.over }
}
function renderOnce(a, r) {
    a.contacts = null; a.aimY = r.h.y; a.hopOver = !!r.over
    applyPose(a, r.pose)
    if (r.lean) { for (const [n, f] of [['Spine', .4], ['Spine1', .35], ['Spine2', .25]]) a.bones[n].quaternion.multiply(K.q1.setFromAxisAngle(K.v1.set(1, 0, 0), r.lean * f)); a.bones.Neck.quaternion.multiply(K.q1.setFromAxisAngle(K.v1.set(1, 0, 0), -r.lean * .3)) }
    if (r.tilt) { a.bones.Head.quaternion.multiply(K.q1.setFromAxisAngle(K.v1.set(1, 0, 0), r.tilt * .6)); a.bones.Neck.quaternion.multiply(K.q1.setFromAxisAngle(K.v1.set(1, 0, 0), r.tilt * .4)) }
    pinHips(a, r.h, r.yaw, undefined, r.pitch ?? 0)
    if (r.contacts.length) reach(a, r.contacts)
    if (r.over) legsOver(a, r.over, r.yaw)
    if (r.floor != null) { // never let a foot go through the ground: lift the whole body by what is missing
        a.root.updateMatrixWorld(true)
        const low = Math.min(a.bones.LeftFoot.getWorldPosition(K.v2).y, a.bones.RightFoot.getWorldPosition(K.v3).y), miss = r.floor + .115 - low
        if (miss > 0) { a.root.position.y += miss; a.root.updateMatrixWorld(true) }
    }
}
/* ---------------------------------------------------------------- keeping the body out of the obstacle
   solidOf(id) is the obstacle's own meshes as a point query (winding number of the triangles over a point, so overlapping bars are fine).
   render() asks it where the body is inside something and moves the hips out, then solves the limbs again, so hands and feet keep their holds. */
const SOLIDS = {}, CELL = .25
const COLORS = { frame: 0x9a8c74, panel: 0xb9ab8f, rope: 0x6d6657, metal: 0x808790, ground: 0x8d8472, water: 0x6f8fa8, accent: 0xc2503a }
export function solidOf(id) {
    if (SOLIDS[id]) return SOLIDS[id]
    const g = O.makeObstacle(T, id, COLORS), tris = [], grid = new Map(); g.updateMatrixWorld(true)
    g.traverse(m => {
        if (!m.isMesh) return
        const key = Object.entries(g.userData.materials).find(([k, mat]) => mat === m.material)?.[0]; if (key === 'ground' || key === 'water') return
        const p = m.geometry.attributes.position, idx = m.geometry.index, n = idx ? idx.count : p.count
        for (let i = 0; i < n; i += 3) {
            const t = [0, 1, 2].map(k => new T.Vector3().fromBufferAttribute(p, idx ? idx.getX(i + k) : i + k).applyMatrix4(m.matrixWorld)), ti = tris.length; tris.push(t)
            const x0 = Math.min(t[0].x, t[1].x, t[2].x), x1 = Math.max(t[0].x, t[1].x, t[2].x), z0 = Math.min(t[0].z, t[1].z, t[2].z), z1 = Math.max(t[0].z, t[1].z, t[2].z)
            for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) for (let cz = Math.floor(z0 / CELL); cz <= Math.floor(z1 / CELL); cz++) { const k = cx + ',' + cz; (grid.get(k) ?? grid.set(k, []).get(k)).push(ti) }
        }
    })
    g.traverse(m => { if (m.isMesh) m.geometry.dispose() })
    const winding = (x, y, z) => {
        let w = 0
        for (const ti of grid.get(Math.floor(x / CELL) + ',' + Math.floor(z / CELL)) ?? []) {
            const [A_, B, C] = tris[ti], d = (B.z - C.z) * (A_.x - C.x) + (C.x - B.x) * (A_.z - C.z); if (Math.abs(d) < 1e-9) continue
            const l1 = ((B.z - C.z) * (x - C.x) + (C.x - B.x) * (z - C.z)) / d, l2 = ((C.z - A_.z) * (x - C.x) + (A_.x - C.x) * (z - C.z)) / d, l3 = 1 - l1 - l2
            if (l1 < 0 || l2 < 0 || l3 < 0) continue
            if (l1 * A_.y + l2 * B.y + l3 * C.y < y) continue
            w += d > 0 ? -1 : 1
        }
        return w
    }
    const inside = (x, y, z) => winding(x, y, z) > 0
    /** the top of whatever stands under (x, z), looking down from y0; 0 if nothing */
    const topAt = (x, z, y0) => { for (let y = y0; y > 0; y -= .02) if (inside(x, y, z)) return y + .02; return 0 }
    /** the ground a runner (going along +x) stands on at (x, z): the tops of low things (step blocks) seen from y = .75, looked for from .3 m behind to 1 m ahead
     *  and blurred over .7 m, so the hips are up on the block's height before the first foot reaches it and come down after the last foot has left it */
    const memo = new Map(), top1 = (x, z) => { const k = Math.round(x * 10) * 4000 + Math.round(z * 10); let v = memo.get(k); if (v === undefined) { v = topAt(x, z, .75); if (v > .76) v = 0 // something taller than a step is not ground
        memo.set(k, v) } return v }
    const reachMax = (x, z) => { let m = 0; for (let d = -.3; d <= 1.001; d += .1) m = Math.max(m, top1(x + d, z)); return m }
    const ground = (x, z) => { let sum = 0, ws = 0; for (let d = -.35; d <= .351; d += .1) { const w = 1 - Math.abs(d) / .5; sum += w * reachMax(x + d, z); ws += w } return sum / ws }
    return SOLIDS[id] = { inside, topAt, ground }
}
const BODY = ['Hips', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftLeg', 'RightLeg', 'LeftUpLeg', 'RightUpLeg', 'LeftForeArm', 'RightForeArm', 'LeftArm', 'RightArm']
const DIRS = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0], [.7, .7, 0], [-.7, .7, 0], [0, .7, .7], [0, .7, -.7]]
/** how far the whole body must move to be clear of the solids (feet are lifted onto what they stand on).
 *  The push is continuous: it is the depth of the body point below the skin of the solid (found to a millimetre) less a margin, so it grows from nothing as a point enters. */
const MARGIN = .035
function depthOf(S, p, d) { // how far from p along d to the first point outside: coarse steps, then bisection
    let lo = 0, hi = 0
    for (let k = .03; k <= 1.2; k += .03) { if (!S.inside(p.x + d[0] * k, p.y + d[1] * k, p.z + d[2] * k)) { hi = k; break } lo = k }
    if (!hi) return 9
    for (let i = 0; i < 4; i++) { const m = (lo + hi) / 2; if (S.inside(p.x + d[0] * m, p.y + d[1] * m, p.z + d[2] * m)) lo = m; else hi = m }
    return hi
}
function escape(a) {
    const S = a.solid, out = new T.Vector3(); let best = 0
    a.root.updateMatrixWorld(true)
    const pts = BODY.map(b => a.bones[b].getWorldPosition(new T.Vector3()))
    for (const [p, q] of [['LeftUpLeg', 'LeftLeg'], ['RightUpLeg', 'RightLeg']]) pts.push(a.bones[p].getWorldPosition(new T.Vector3()).lerp(a.bones[q].getWorldPosition(new T.Vector3()), .5))
    for (const p of pts) {
        if (!S.inside(p.x, p.y, p.z)) continue
        let min = 9, dir = null
        for (const d of DIRS) { const k = depthOf(S, p, d) * (d[1] && d[0] + d[2] ? .8 : 1) / Math.hypot(...d); if (k < min) { min = k; dir = d } }
        const m = min * Math.hypot(...dir) - MARGIN
        if (dir && m > best) { best = m; out.set(dir[0], dir[1], dir[2]).normalize().multiplyScalar(m); a.pushWhy = p.x.toFixed(2) + ',' + p.y.toFixed(2) + ' dir ' + dir.join('') }
    }
    for (const f of ['LeftFoot', 'RightFoot']) {
        if (a.hopOver || a.contacts?.some(c => c.limb === f && (c.w ?? 1) > .05)) continue // over a barrier the legs are looked after by legsOver // a foot with a hold is put on it by the hold, not by this
        const p = a.bones[f].getWorldPosition(new T.Vector3()), tops = [[0, 0], [0, 0], [.12, 0], [-.12, 0], [0, .12], [0, -.12]].map(([x, z]) => S.topAt(p.x + x, p.z + z, p.y + .22)), under = tops.filter(t => t > 0).length
        const flat = under >= 6 && Math.max(...tops) - Math.min(...tops) < .08, top = flat ? tops.reduce((m, t) => m + t, 0) / 6 : tops[0] > 0 && tops[0] - p.y < .12 ? tops[0] : 0, /* flat under the whole foot, or the foot just sunk into the top of something */ need = top + .115 - p.y, w = 1 - smooth((need - .15) / .2) // a surface under the whole foot, not a thin wall it is next to; a high top is not stepped onto
        if (top > 0 && need > .005 && need * w * smooth(need / .06) > out.y) { out.y = need * w * smooth(need / .06); a.pushWhy = f + ' foot top ' + top.toFixed(2) }
    }
    return best > 0 || out.y > 0 ? out.clampLength(0, .5) : null
}
function render(a, r) {
    renderOnce(a, r)
    if (!a.solid) return
    a.pushed = 0
    for (let it = 0; it < 4; it++) { const d = escape(a); if (!d) break; a.pushed += d.length(); r = { ...r, h: r.h.clone().add(d) }; renderOnce(a, r) }
}
function show(a, d) { const r = prepare(a, d); if (a.cap) a.cap.push(r); else render(a, r) }
// where each carried thing sits against the body, in meters from the hips: [forward, left, up]
const HOLD = {
    bucket: { c: [.3, 0, .1], L: [.3, .19, .3], R: [.3, -.19, .3], lean: -.04 },
    sandbag: { c: [0, -.2, .68], L: [.3, -.05, .55], R: [.1, -.2, .86], lean: .0 },
    chain: { c: [.04, 0, .6], L: [.3, .24, .36], R: [.3, -.24, .36], lean: -.03 },
    atlas: { c: [.32, 0, .5], L: [.32, .26, .5], R: [.32, -.26, .5], lean: -.08 },
}
const hipsYOf = (a, clip, time, loop) => sampleClip(a.clips, clip, time, loop, a.tmp).hips.y * a.hipsScale * a.k

/* ---------------------------------------------------------------- running, between obstacles and on the penalty loop */
export function placeRunning(a, o) {
    a.solid = null
    // o: { at: Vector3 (the ground under the runner), yaw, speed (m/s on the course), rate (race seconds per real second), distance (m along the way),
    //      wall (real seconds), moving (false = a still picture), tired (0..1), frame (Matrix4 or null) }
    const v = o.speed ?? 3.3, rate = o.rate ?? 1, tired = o.tired ?? 0, shown = v * rate
    const dur = a.clips.clips.run.duration, vNat = speedOf(a, 'run') * (1 - .15 * tired)
    let cycA, mix = 0, cycB = 0
    cycA = (o.distance ?? 0) / Math.max(vNat, 1e-3) / dur          // no sliding: one cycle per stride length
    if (o.moving === false) mix = 0
    else if (shown > 1.6 * vNat) { cycB = (o.wall ?? 0) * (1.45 - .25 * tired); mix = smooth((shown - 1.6 * vNat) / (1.2 * vNat)) } // human cadence when the display is fast
    const idle = o.moving === false ? 1 : 0
    const d = { clip: 'run', time: cycA * dur, loop: true, at: o.at, yaw: o.yaw, lean: .06 + .16 * tired }
    if (mix > 0) { d.clip2 = 'run'; d.time2 = cycB * dur; d.loop2 = true; d.mix = mix }
    place(a, o.frame); show(a, d)
    a.props.visible = false; finish(a, o.frame)
}
/** frame: a Matrix4 that carries everything (the obstacle holder), or null for world space. The solve itself runs with the frame undone. */
function place(a, frame) { a.frame.matrix.identity(); a.frame.matrixWorldNeedsUpdate = true; a.frame.updateMatrixWorld(true) }
function finish(a, frame) { if (frame) a.frame.matrix.copy(frame); else a.frame.matrix.identity(); a.frame.matrixWorldNeedsUpdate = true }

/* ---------------------------------------------------------------- limbs that step from hold to hold */
/** Where along the path (meters from the start of the stage) a limb has its hand or foot when the hips are d meters in.
 *  The limb waits on one hold, then steps to the next during the last part of each pitch. phi shifts left from right. */
function holdAt(d, pitch, phi, lead, step = .4) {
    const x = d / pitch - phi, m = Math.floor(x), f = x - m
    return pitch * (m + phi + smooth((f - (1 - step)) / step)) + lead + 0 * m
}
const lift = (d, pitch, phi, step = .4) => { const f = d / pitch - phi - Math.floor(d / pitch - phi); return Math.sin(Math.PI * clamp((f - (1 - step)) / step, 0, 1)) }
/** the hips path extended past its ends along the end directions. dist = meters from point i. */
function pathAtDist(pts, i, j, dist, out) {
    const len = (pts[j].t - pts[i].t) * pts.total, s = dist / len
    onPath(pts, i, j, clamp(s, 0, 1), out)
    if (s < 0 || s > 1) {
        const a = s < 0 ? pts[i] : pts[j - 1], b = s < 0 ? pts[i + 1] : pts[j], l = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) || 1, r = s < 0 ? dist : dist - len
        out.x += (b.x - a.x) / l * r; out.y += (b.y - a.y) / l * r; out.z += (b.z - a.z) / l * r
    }
    return out
}

/* ---------------------------------------------------------------- things that are carried, pulled or thrown */
const PROPS = {
    bucket: () => new T.CylinderGeometry(.17, .14, .36, 12), sandbag: () => new T.CapsuleGeometry(.14, .5, 3, 8).rotateZ(Math.PI / 2), atlas: () => new T.IcosahedronGeometry(.23, 2),
    chain: () => new T.TorusGeometry(.2, .05, 5, 12).rotateX(Math.PI / 2), spear: () => new T.CylinderGeometry(.012, .012, 1.7, 5).rotateZ(Math.PI / 2), plate: () => new T.CylinderGeometry(.23, .23, .2, 12),
    weight: () => new T.BoxGeometry(.4, .5, .4), rope: () => new T.CylinderGeometry(.02, .02, 1, 5), rope2: () => new T.CylinderGeometry(.02, .02, 1, 5),
}
export function prop(a, kind) {
    a.thing ??= {}
    if (!a.thing[kind]) { const m = new T.Mesh(PROPS[kind](), a.material ? a.material(kind) : new T.MeshStandardMaterial({ color: 0x77705f, roughness: 1 })); m.castShadow = true; m.frustumCulled = false; a.props.add(m); a.thing[kind] = m }
    a.thing[kind].visible = true; return a.thing[kind]
}
/** a thin rope between two points */
function link(a, p, q, kind = 'rope') { const m = prop(a, kind), d = K.v3.copy(q).sub(p), l = d.length(); m.position.copy(p).addScaledVector(d, .5); m.scale.set(1, l, 1); m.quaternion.setFromUnitVectors(K.up, d.normalize()); m.updateMatrix() }
const hideProps = a => { for (const k in a.thing ?? {}) a.thing[k].visible = false }

/* ---------------------------------------------------------------- the stages an obstacle is made of
   Each stage has a weight w (how much of the time it takes) and a kind. i and j are points of the path from obstacles.js,
   so a stage always starts where the one before it ended. */
const run = (i, j, w, more) => ({ k: 'run', i, j, w, ...more })
const D2R = Math.PI / 180
const SCRIPTS = {}, TARGETS = {}
/** frame coordinates of a point given as raw builder coordinates */
const fr = (id, x, y, z) => { const o = O._sizes[id]; return [x - o[3], y, z - o[4]] }
const surfAt = (st, f) => { let r = st.surf[0]; for (const q of st.surf) if (f >= q.at) r = q; return r }
const faceOf = n => headingOf(-n[0], -n[2])
/** Explicit holds: st.holds = { LeftHand: [{ d, p: [x, y, z], n: [x, y, z] }, ...], ... }. A limb sits on a hold from the moment the hips have gone d metres along the stage and
 *  steps to the next one during the last st.step metres before that hold's d. The first hold of a list should have d = -1e9 (where the limb starts). */
function holdLimbs(st, dist) {
    const list = []
    for (const limb in st.holds) {
        const L = st.holds[limb]; let k = 0; while (k < L.length - 1 && L[k + 1].d <= dist) k++
        const A = L[k], B = L[Math.min(k + 1, L.length - 1)], ws = Math.min(st.step ?? .4, Math.max(.05, (B.d - Math.max(A.d, B.d - 3)) * .9)), f = k < L.length - 1 ? smooth((dist - (B.d - ws)) / ws) : 0
        const n = V3(...A.n).lerp(V3(...B.n), f).normalize(), p = V3(...A.p).lerp(V3(...B.p), f).addScaledVector(n, Math.sin(Math.PI * f) * (st.arc ?? .12))
        const c = { limb, p, w: 1 - .7 * Math.sin(Math.PI * f) } // while a limb is on its way to the next hold it is not pulling the body
        if (limb.endsWith('Hand')) c.hint = p.clone().addScaledVector(n, .5).add(V3(0, -.15, 0))
        else { const H = f < .5 ? A : B; c.n = V3(...H.n); c.hint = p.clone().addScaledVector(V3(...(H.wn ?? H.n)), .6).add(V3(0, .25, 0)) }
        list.push(c)
    }
    return list
}
/** hold lists from points on a surface: each point is {p, n, limb} and is taken where the hips path passes nearest to it, minus how far ahead the limb reaches (lead, negative = behind).
 *  pts and i, j: the hips path and the stage's points. A limb starts on its first hold (or on `start`) and waits there. */
function makeHolds(pts, i, j, spec, start = {}) {
    const total = (pts[j].t - pts[i].t) * pts.total, S = V3(), samples = []
    for (let m = 0; m <= 240; m++) { pathAtDist(pts, i, j, total * m / 240, S); samples.push([S.x, S.z, total * m / 240]) }
    const arc = p => { let best = 1e9, d = 0; for (const q of samples) { const e = (q[0] - p[0]) ** 2 + (q[1] - p[2]) ** 2; if (e < best) { best = e; d = q[2] } } return d }
    const out = {}
    for (const limb in spec) {
        const { lead, list } = spec[limb], L = list.map(h => ({ d: arc(h.p) - (h.lead ?? lead), p: h.p, n: h.n, wn: h.wn })).sort((x, y) => x.d - y.d)
        const first = start[limb] ?? { p: L[0].p, n: L[0].n }
        const kept = []; for (const h of L) if (h.d > .05 && (!kept.length || h.d - kept.at(-1).d >= (spec[limb].gap ?? .6))) kept.push(h) // holds that lie closer together than a limb can step are dropped
        out[limb] = [{ d: -1e9, p: first.p, n: first.n }, ...kept]
    }
    return out
}
/** the four limbs of a climb: left and right hand, left and right foot, each with its own rhythm */
function limbs(a, st, pts, s, yaw, out) {
    const len = (pts[st.j].t - pts[st.i].t) * pts.total, d = s * len, lat = V3(-Math.sin(yaw), 0, -Math.cos(yaw)), list = st.holds ? holdLimbs(st, d) : []
    for (const [limb, spec, phi, side] of st.holds ? [] :  [['LeftHand', st.hand, 0, -1], ['RightHand', st.hand, .5, 1], ['LeftFoot', st.foot, .25, -1], ['RightFoot', st.foot, .75, 1]]) {
        if (!spec) continue
        const q = holdAt(d, spec.pitch, phi, spec.lead * .8, spec.step ?? .4), P = pathAtDist(pts, st.i, st.j, q, V3()), sf = surfAt(limb.endsWith('Foot') && st.fsurf ? { surf: st.fsurf } : st, clamp(q / len, 0, 1)), n = V3(...sf.n), p0 = V3(...sf.p0)
        if (spec.up) P.y += spec.up
        P.addScaledVector(lat, -side * (spec.side ?? .2))
        if (st.rope) { P.x = st.rope[0]; P.z = st.rope[1] + side * .06 } else P.addScaledVector(n, -(P.clone().sub(p0).dot(n)) + (spec.eps ?? .04))
        P.addScaledVector(n, lift(d, spec.pitch, phi, spec.step ?? .4) * (spec.arc ?? .1))
        const c = { limb, p: P }
        if (limb.endsWith('Hand')) c.hint = P.clone().addScaledVector(n, .5).add(V3(0, -.15, 0))
        if (limb.endsWith('Foot')) { c.n = n.clone(); c.hint = P.clone().addScaledVector(n, .5).add(V3(0, .2, 0)) }
        list.push(c)
    }
    if (st.bell && s > .86) { const w = smooth((s - .86) / .1), c = list.find(c => c.limb === 'RightHand'), hp = onPath(pts, st.i, st.j, s, V3()), bt = V3(...st.bell).setZ(pts[st.j].z); bt.y = Math.min(bt.y, st.hang ? st.surf[0].p0[1] - .25 : hp.y + (st.holds ? .6 : 1.1)); bt.x = clamp(bt.x, hp.x - .7, hp.x + (st.holds ? .3 : .7)); if (c) { c.p.lerp(bt, w); c.w = Math.min(c.w ?? 1, 1 - .85 * w) } } // a reach for the bell, a strike rather than a grip
    return list
}
const SMOOTH_YAW = new Set(['carry', 'run', 'wade', 'crawl'])
function stage(a, id, st, s, ctx) {
    const pts = ctx.pts, len = (pts[st.j].t - pts[st.i].t) * pts.total, P = onPath(pts, st.i, st.j, s, V3()), dist = s * len
    if (st.from) { const e = pts[st.j]; P.x = lerp(st.from[0], e.x, ease(s)); P.z = lerp(st.from[1], e.z, ease(s)); P.dx = e.x - st.from[0]; P.dz = e.z - st.from[1] }
    if (st.dy) P.y += st.dy; if (st.dz) P.z += st.dz * smooth(s / .2) * (1 - smooth((s - .75) / .25))
    let yaw = headingOf(P.dx, P.dz, ctx.yaw)
    if (SMOOTH_YAW.has(st.k) && len > 1.5) { // turn through a corner over about a metre and a half, not at once
        const tmp = V3(), h0 = yaw; let m = 0
        for (let k = -6; k <= 6; k++) { onPath(pts, st.i, st.j, clamp(s + k * .12 / len, 0, 1), tmp); let e = headingOf(tmp.dx, tmp.dz, h0) - h0; e -= Math.round(e / (2 * Math.PI)) * 2 * Math.PI; m += e / 13 }
        yaw = h0 + m }
    const g = st.g ?? 0, shown = ctx.shown(st)
    hideProps(a)
    switch (st.k) {
        case 'run': {
            show(a, { clip: 'run', time: gaitTime(a, 'run', dist, shown), loop: true, at: V3(P.x, g + (a.solid ? a.solid.ground(P.x, P.z) : 0) + Math.max(0, P.y - 1.0) * 1.3, P.z), yaw, lean: .05 + .12 * (ctx.tired ?? 0) }); break
        }
        case 'wade': { // through water or mud up to the waist: slow, high steps, arms up and out for balance
            const f = V3(Math.cos(yaw), 0, -Math.sin(yaw)), l = V3(-Math.sin(yaw), 0, -Math.cos(yaw)), t = gaitTime(a, 'run', dist * 2.2, shown * .5), hy = .93 + .04 * Math.sin(dist * 3.1)
            const arms = [['LeftHand', 1], ['RightHand', -1]].map(([limb, side]) => ({ limb, p: V3(P.x, hy + .42, P.z).addScaledVector(f, .22).addScaledVector(l, side * .62), hint: V3(P.x, hy + .2, P.z).addScaledVector(l, side * .6).addScaledVector(f, -.2) }))
            show(a, { clip: 'run', time: t, loop: true, hips: V3(P.x, hy, P.z), floor: g, yaw, lean: .1, contacts: arms })
        }
        case 'hop': { // one leap over something, with hands on top of it if it has one (planted on it, then let go while the hips go over)
            const t = ease(s) * a.clips.clips.vault.duration * .98, hy = st.ypath ? 0 : hipsYOf(a, 'vault', t, false), c = []
            const ox = st.over?.x ?? st.top?.x ?? pts[st.i + 1].x, hw = st.over?.hw ?? .12, oy = st.over?.y ?? (st.top ? st.top.y - .03 : null) // the top of the thing the hands rest on is a little under them
            let hw_ = 0
            if (st.top) { const w = hw_ = smooth((P.x - (ox - .75)) / .3) * (1 - smooth((P.x - (ox - .3)) / .35)); if (w > .02) for (const [limb, z] of [['LeftHand', -.22], ['RightHand', .22]]) c.push({ limb, p: V3((st.top.x ?? ox) + (st.top.dx ?? -.06), st.top.y, P.z + z), w: Math.min(1, w * 1.25) }) }
            // st.clear: the hips are at that height over the barrier (the hands can hold them about 0.2 m above what they rest on), falling back to the path 0.95 m either side
            const base = lerp(pts[st.i].y, pts[st.j].y, s), hipY = st.clear != null ? base + (st.clear - lerp(pts[st.i].y, pts[st.j].y, .5)) * smooth((.95 - Math.abs(P.x - ox)) / (st.ramp ?? .5)) : st.ypath ? P.y + (st.up ?? .35) * Math.sin(Math.PI * s) : (st.lift ?? 0) + hy
            show(a, { clip: 'vault', time: t, hips: V3(P.x, hipY, P.z), yaw, contacts: c, lean: (st.lean ?? .9) * hw_, over: oy == null ? null : { x0: ox - hw, x1: ox + hw, y: oy, m: st.over?.m } }); break
        }
        case 'climb': { // hangs, climbs, traverses: hands and feet on holds, body from the path
            const sf = st.surf ? surfAt(st, s) : null; let face = st.yaw ?? (sf ? faceOf(sf.n) : yaw)
            if (st.side) { const e = .35 / Math.max(len, 1), A_ = onPath(pts, st.i, st.j, clamp(s - e, 0, 1), V3()), B_ = onPath(pts, st.i, st.j, clamp(s + e, 0, 1), V3()); face = headingOf(-st.side * (B_.z - A_.z), st.side * (B_.x - A_.x), ctx.yaw) } // facing the wall that is on the side `side` of the way along
            yaw = face; if (st.hang) P.y = lerp(P.y, st.surf[0].p0[1] - st.hang, smooth(s / .08) * (1 - smooth((s - .92) / .08)))
            const c0 = st.ph?.[0] ?? 0, c1 = st.ph?.[1] ?? 1, dur = a.clips.clips[st.clip].duration
            const hips = V3(P.x, P.y, P.z); if (sf) hips.addScaledVector(V3(...sf.n), st.stand ?? 0); const contacts = limbs(a, st, pts, s, yaw), fw = V3(Math.cos(yaw), 0, -Math.sin(yaw)), lt = V3(-Math.sin(yaw), 0, -Math.cos(yaw))
            if (st.hang) { // swing a little with each reach, knees slightly bent
                const ph = Math.sin(2 * Math.PI * (s * (pts[st.j].t - pts[st.i].t) * pts.total) / (st.hand.pitch * 1)) * (1 - smooth(Math.abs(.5 - s) < .4 ? 0 : 1)); hips.addScaledVector(fw, .09 * ph)
                if (!st.fsurf) for (const [limb, side] of [['LeftFoot', 1], ['RightFoot', -1]]) contacts.push({ limb, p: hips.clone().addScaledVector(fw, -.2 - .06 * ph).addScaledVector(lt, side * .1).add(V3(0, -.8, 0)), hint: hips.clone().addScaledVector(fw, .6).addScaledVector(lt, side * .1).add(V3(0, -.45, 0)) })
            }
            if (st.rungs) { // feet on ledges, one at a time: each foot sits on a rung until the hips have risen to the next
                const q = hips.y - .88, R = st.rungs, footAt = qq => { let k = 0; while (k < R.length - 1 && R[k + 1].y <= qq) k++; const nx = R[Math.min(k + 1, R.length - 1)], f = k < R.length - 1 ? smooth((qq - (nx.y - .4)) / .4) : 0; return { x: lerp(R[k].x, nx.x, f), y: lerp(R[k].y, nx.y, f) + .12 * Math.sin(Math.PI * f) } }
                for (let i = contacts.length - 1; i >= 0; i--) if (contacts[i].limb.endsWith('Foot')) contacts.splice(i, 1)
                for (const [limb, side, lag] of [['RightFoot', -1, 0], ['LeftFoot', 1, .28]]) { const ft = footAt(q - lag); contacts.push({ limb, p: V3(ft.x, ft.y + .115, P.z + side * .2), n: V3(0, 1, 0), hint: V3(ft.x - .55, ft.y + .4, P.z + side * .25) }) }
            }
            show(a, { clip: st.clip, time: (c0 + (c1 - c0) * s) * dur, loop: !!st.loop, hips, yaw, contacts, lean: st.lean, tilt: st.tilt, pitch: typeof st.pitch === 'function' ? st.pitch(s) : st.pitch ?? 0 }); ctx.yaw = yaw; return
        }
        case 'drop': { // let go or step off and land: the jump-and-hang clip backwards
            const t = (1 - clamp(.12 + .88 * ease(s), 0, 1)) * a.clips.clips.jumphang.duration, hy = hipsYOf(a, 'jumphang', t, false)
            show(a, { clip: 'jumphang', time: t, hips: V3(P.x, Math.max((st.g ?? 0) + hy, lerp(P.y, hipsYOf(a, 'jumphang', 0, false) + (st.g ?? 0), ease(s * 1.3))), P.z), yaw }); break
        }
        case 'crawl': {
            show(a, { clip: 'crawl', time: gaitTime(a, 'crawl', dist, shown), loop: true, at: V3(P.x, g, P.z), floor: g, yaw }); break
        }
        case 'carry': { // bucket, sandbag, chain, atlas ball: held against the body, picked up and put down with a bend
            const b = 1 - smooth(Math.min(s, 1 - s) / .07), t = gaitTime(a, 'carry', dist, shown, 2), H = V3(P.x, g + hipsYOf(a, 'carry', t, true) - .38 * b, P.z)
            const f = V3(Math.cos(yaw), 0, -Math.sin(yaw)), l = V3(-Math.sin(yaw), 0, -Math.cos(yaw)), at = (o, k) => H.clone().addScaledVector(f, o[0]).addScaledVector(l, o[1]).add(V3(0, o[2], 0)),
                cfg = HOLD[st.prop], down = { c: [.55, 0, -H.y + g + .2], L: [.55, .2, -H.y + g + .2], R: [.55, -.2, -H.y + g + .2] }, mixO = (p, q) => [lerp(p[0], q[0], b), lerp(p[1], q[1], b), lerp(p[2], q[2], b)]
            const hands = [['LeftHand', mixO(cfg.L, down.L)], ['RightHand', mixO(cfg.R, down.R)]].map(([limb, o]) => ({ limb, p: at(o), hint: at([o[0] - .1, o[1] + (limb === 'LeftHand' ? .45 : -.45), o[2] - .3]) }))
            const bend = smooth(b * 2.5), feet = bend < .02 ? [] : [['LeftFoot', 1], ['RightFoot', -1]].map(([limb, side]) => ({ limb, p: V3(H.x, g + .115, H.z).addScaledVector(l, side * .17).addScaledVector(f, side > 0 ? .1 : -.08), n: V3(0, 1, 0), hint: V3(H.x, g + .4, H.z).addScaledVector(f, .6).addScaledVector(l, side * .25), w: bend }))
            show(a, { clip: 'carry', time: t, loop: true, hips: H, floor: g, yaw, lean: cfg.lean + .8 * b, contacts: [...hands, ...feet] })
            ctx.after = () => { const m = prop(a, st.prop); m.position.copy(at(mixO(cfg.c, down.c))); m.quaternion.setFromAxisAngle(K.up, yaw); m.updateMatrix() }; break
        }
        default: extra(a, id, st, s, ctx, P, yaw, dist, shown)
    }
    ctx.yaw = yaw
}
/** the thing in the hands: between them, or hanging from the right hand (a bucket) */
function carried(a, kind) {
    const m = prop(a, kind); a.root.updateMatrixWorld(true)
    const r = a.bones.RightHand.getWorldPosition(K.v1), l = a.bones.LeftHand.getWorldPosition(K.v2)
    if (kind === 'bucket') m.position.copy(r).add(K.v3.set(0, -.3, 0)); else m.position.copy(r).add(l).multiplyScalar(.5).add(K.v3.set(0, -.04, 0)).addScaledVector(K.v4.set(1, 0, 0).applyQuaternion(a.root.quaternion), .12)
    m.quaternion.copy(a.root.quaternion); m.updateMatrix()
}
/* ---- stages that need their own props or timing */
function extra(a, id, st, s, ctx, P, yaw, dist, shown) {
    switch (st.k) {
        case 'drag': { // walk to the post, squat and pull the plate in hand over hand, then walk it back with the rope in both hands
            const ox = O._sizes.platedrag[3], X0 = -5 - ox, XP = 3.9 - ox, XE = -5.4 - ox, sA = .2, sB = .58, ph = (v, p, q) => clamp((v - p) / (q - p), 0, 1), z0 = P.z
            const hand = (limb, p, hint) => ({ limb, p, hint }), plate = prop(a, 'plate'), ground = V3(0, 0, 0)
            let phaseRes; const phase = (s, k) => { // one of the three parts, evaluated at s
            let hips, yaw_, clip = 'run', time = 0, lean = 0, contacts = [], px, ropeTo
            const f_ = y_ => V3(Math.cos(y_), 0, -Math.sin(y_)), l_ = y_ => V3(-Math.sin(y_), 0, -Math.cos(y_))
            if (k === 0) { const x = lerp(X0, XP, ease(ph(s, 0, sA))); yaw_ = turnTo(0, Math.PI, smooth(ph(s, sA - .05, sA))); time = gaitTime(a, 'run', x - X0, shown); hips = V3(x, 0, z0); px = -5.2 - ox; ropeTo = V3(4.6 - ox, .04, z0); a.dragRun = true }
            else if (k === 1) {
                // sit down on the ground facing the plate, heels out in front, both hands on the rope, row it in, then get up
                const q = ph(s, sA, sB), sitIn = smooth(ph(q, 0, .15)), out = smooth(ph(q, .85, 1)), seat = sitIn * (1 - out), x = XP, y_ = lerp(lerp(.95, .17, sitIn), .6, out), cyc = ph(q, .15, .85) * 4; yaw_ = Math.PI; clip = 'hoist'; time = 0
                const k0 = cyc % 1, stroke = k0 < .7 ? smooth(k0 / .7) : 1 - smooth((k0 - .7) / .3), lean_ = lerp(.32, -.22, stroke)
                lean = seat * (cyc > 0 && cyc < 4 ? lean_ : .1) + out * .26 + (1 - sitIn) * 0
                hips = V3(x, y_, z0); const f = f_(yaw_), l = l_(yaw_); px = lerp(-5.2 - ox, 2.0 - ox, ease(ph(q, .15, .85)))
                for (const [limb, off, side] of [['LeftHand', 0, 1], ['RightHand', .5, -1]]) { const k = (cyc + off) % 1, d0 = k < .7 ? lerp(1.15, .4, smooth(k / .7)) : lerp(.4, 1.15, smooth((k - .7) / .3)), d1 = k < .7 ? lerp(.5, .16, smooth(k / .7)) : lerp(.16, .5, smooth((k - .7) / .3)), d = lerp(d0, d1, seat), hh = lerp(.1 + .22 * (1 - sitIn), .27, seat); const pc = V3(x, y_ - .05, z0).addScaledVector(f, -.18).addScaledVector(l, side * .17); contacts.push(hand(limb, V3(x, 0, z0).addScaledVector(f, d).addScaledVector(l, side * .13).add(V3(0, hh, 0)).lerp(pc, out), V3(x, y_ + .1, z0).addScaledVector(l, side * .6))) }
                for (const [limb, side] of [['LeftFoot', 1], ['RightFoot', -1]]) contacts.push({ limb, p: V3(x, .115, z0).addScaledVector(f, -.05 + .8 * seat).addScaledVector(l, side * (.2 + .1 * seat)), n: V3(0, 1, 0), hint: V3(x, .5 + .35 * seat, z0).addScaledVector(f, .6).addScaledVector(l, side * .3) })
                ropeTo = contacts[0].p.clone().add(contacts[1].p).multiplyScalar(.5)
            } else { const q = ph(s, sB, 1), x = lerp(XP, XE, ease(q)); yaw_ = Math.PI; clip = 'carry'; time = gaitTime(a, 'carry', Math.abs(x - XP), shown, 2); lean = .26; const stand = smooth(ph(q, 0, .12))
                hips = V3(x, lerp(.6, hipsYOf(a, 'carry', time, true), stand), z0); const f = f_(yaw_), l = l_(yaw_); px = x + 2.0
                for (const [limb, side] of [['LeftHand', 1], ['RightHand', -1]]) contacts.push(hand(limb, hips.clone().addScaledVector(f, -.18).addScaledVector(l, side * .17).add(V3(0, -.05, 0)), hips.clone().addScaledVector(l, side * .55).add(V3(0, -.3, 0))))
                ropeTo = contacts[0].p.clone().add(contacts[1].p).multiplyScalar(.5) }
            if (hips.y === 0) show(a, { clip, time, loop: true, at: hips, yaw: yaw_, floor: 0, lean }); else show(a, { clip, time, loop: true, hips, yaw: yaw_, floor: 0, lean, contacts })
            phaseRes = { px, ropeTo, yaw_ }; return phaseRes }
            // the three parts run into each other over .06 of the stage so that nothing jumps
            const k0 = s < sA ? 0 : s < sB ? 1 : 2, BW = .014, edge = k0 === 0 ? sA : k0 === 1 ? ((s - sA) < (sB - s) ? sA : sB) : sB, near = Math.abs(s - edge) < BW
            let res
            if (!near || !a.cap) res = phase(s, k0)
            else { const kA = edge === sA ? 0 : 1, kB = kA + 1; phase(s, kA); const r0 = a.cap.pop(), ra = phaseRes; res = null
                phase(s, kB); const r1 = a.cap.pop(), rb = phaseRes, w = smooth((s - (edge - BW)) / (2 * BW)); a.cap.push(blendRec(r0, r1, w))
                res = { px: lerp(ra.px, rb.px, w), ropeTo: ra.ropeTo.clone().lerp(rb.ropeTo, w), yaw_: turnTo(ra.yaw_, rb.yaw_, w) } }
            plate.position.set(res.px, .1, z0); plate.quaternion.identity(); plate.updateMatrix(); link(a, V3(res.px, .08, z0), res.ropeTo); ctx.yaw = res.yaw_; return
        }
        case 'hoist': { // stand at the rope, both hands closed on it, pull it down hand over hand leaning back, the weight goes up with each pull, then lower it
            const ox = O._sizes.hoist[3], ropeX = .5 - ox, wX = .9 - ox, z0 = 0, ph = (v, p, q) => clamp((v - p) / (q - p), 0, 1), N = st.pulls ?? 8, standX = -.8 - ox + .7 - .0
            const bx = ropeX - .5, yaw_ = 0, f = V3(1, 0, 0), l = V3(0, 0, -1), top = 1.6, bottom = 1.0
            const walk = ph(s, 0, .12), pull = ph(s, .12, .84), lower = ph(s, .84, 1), x = lerp(P.x, bx, ease(walk))
            const t = pull * N, k = Math.min(N - 1, Math.floor(t)), fr_ = pull >= 1 ? 1 : t - k, rise = (pull >= 1 ? N : k + smooth(fr_)) / N, cap = ctx.cap ?? 1
            const wy = lerp(.3, 5.5, Math.min(cap, rise)) * (1 - ease(lower)) + .3 * ease(lower)
            const contacts = []
            if (walk < 1) { // over the low fence on the way in
                const tv = ease(walk) * a.clips.clips.vault.duration * .98, w_ = Math.sin(Math.PI * clamp((walk - .1) / .8, 0, 1)), fx = -.6 - ox
                show(a, { clip: 'vault', time: tv, hips: V3(x, .5 + hipsYOf(a, 'vault', tv, false), z0), yaw: yaw_, contacts: w_ > .02 ? [['LeftHand', -.22], ['RightHand', .22]].map(([limb, zz]) => ({ limb, p: V3(fx, 1.16, z0 + zz), w: Math.min(.55, w_ * .9) })) : [] }) }
            else {
                const lean = -.12 - .06 * Math.sin(Math.PI * fr_), hy = .9 + .02 * Math.sin(Math.PI * fr_)
                for (const [limb, side, h] of [['LeftHand', 1, 0], ['RightHand', -1, 1]]) {
                    const u_ = (((t - h) % 2) + 2) % 2 / 2, hp = u_ < .5 ? lerp(top, bottom, smooth(u_ / .5)) : lerp(bottom, top, smooth((u_ - .5) / .5)), hy_ = lower > 0 ? lerp(hp, bottom + .3, ease(lower)) : hp
                    contacts.push({ limb, p: V3(ropeX, hy_, z0).addScaledVector(l, side * .05), hint: V3(bx, hy_ - .5, z0).addScaledVector(l, side * .55) })
                }
                for (const [limb, side, back] of [['LeftFoot', 1, 0], ['RightFoot', -1, -.2]]) contacts.push({ limb, p: V3(bx + .1 + back, .115, z0).addScaledVector(l, side * .2), n: V3(0, 1, 0), hint: V3(bx + .4, .5, z0).addScaledVector(l, side * .3) })
                const wv = 1 - smooth((s - .12) / .05); let r0 = null // the vault lands into the stance: blend the two so there is no jump
                if (wv > 0 && a.cap) { const tv = a.clips.clips.vault.duration * .98; show(a, { clip: 'vault', time: tv, hips: V3(bx, .5 + hipsYOf(a, 'vault', tv, false), z0), yaw: yaw_, contacts: [] }); r0 = a.cap.pop() }
                show(a, { clip: 'hoist', time: 0, hips: V3(bx + .1, hy, z0), yaw: yaw_, lean, floor: 0, contacts })
                if (r0) { const r1 = a.cap.pop(); a.cap.push(blendRec(r0, r1, smooth(1 - wv))) }
                ctx.hands = contacts
            }
            ctx.after = () => {
                const pulley = V3(ropeX, 6.1, z0), w = prop(a, 'weight'), hm = V3(ropeX, (ctx.hands ? Math.min(ctx.hands[0].p.y, ctx.hands[1].p.y) : 1.3) - .35, z0) // the rope runs past both hands and hangs below the lower one
                w.position.set(wX, wy + .25, z0); w.quaternion.identity(); w.updateMatrix()
                link(a, pulley.clone().add(V3(0, -.0, 0)), hm, 'rope'); link(a, V3(wX, 6.1, z0), w.position.clone().add(V3(0, .25, 0)), 'rope2')
            }; ctx.yaw = yaw_; return
        }
        case 'throw': {
            const c = a.clips.clips.spear, t0 = st.clip?.[0] ?? 0, t1 = st.clip?.[1] ?? .6
            show(a, { clip: 'spear', time: (t0 + (t1 - t0) * s) * c.duration, at: V3(P.x, 0, P.z), yaw: 0 })
            ctx.spearAt = lerp(0, .4, s); break
        }
    }
}
// Z wall (frame coordinates, panels A (-4.3,-1)-(-1.4,-1), B (-1.4,-1)-(1.4,1), C (1.4,1)-(4.3,1), the climber on the -z side): hips .45 m off the face, round the outside
// corner on a circle, straight to the inside corner
const ZPANELS = { A: { a: [-4.3, -1], c: [-1.4, -1] }, B: { a: [-1.4, -1], c: [1.4, 1] }, C: { a: [1.4, 1], c: [4.3, 1] } }
const zGeo = name => { const { a, c } = ZPANELS[name], len = Math.hypot(c[0] - a[0], c[1] - a[1]), u = [(c[0] - a[0]) / len, (c[1] - a[1]) / len]; return { a, c, len, u, n: [u[1], -u[0]], mid: [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2] } }
REROUTE.zwall = () => {
    const off = .4, B = zGeo('B'), th0 = -Math.PI / 2, th1 = Math.atan2(B.n[1], B.n[0]), y = 1.4, out = [[-5.5, 1, -2, 'run'], [-4.5, 1, -1.8, 'run'], [-4.05, 1.3, -1.5, 'climb'], [-3.2, y, -1 - off, 'climb'], [-2.3, y, -1 - off, 'climb']]
    for (let k = 0; k <= 4; k++) { const th = lerp(th0, th1, k / 4); out.push([-1.4 + off * Math.cos(th), y, -1 + off * Math.sin(th), 'climb']) }
    const b0 = [-1.4 + off * B.n[0], -1 + off * B.n[1]], t = (.55 - b0[1]) / B.u[1] // along the offset line to where it meets the offset of C (z = 1 - off)
    for (const f of [.3, .6, .85]) out.push([b0[0] + B.u[0] * t * f, y, b0[1] + B.u[1] * t * f, 'climb'])
    out.push([b0[0] + B.u[0] * t, y, .55, 'climb'], [2.5, y, .55, 'climb'], [3.3, y, .55, 'climb'], [3.8, 1.85, .55, 'climb'], [4.8, 1, .55, 'run'])
    return out
}
// Slip wall: over the top, then down the steps at the back facing the wall (hips at x .75 to 1, going straight down)
REROUTE.slipwall = q => [...q.slice(0, 7), [...fr('slipwall', .75, 3.4, 0), 'climb'], [...fr('slipwall', 1.0, 1.05, 0), 'climb'], [...fr('slipwall', 1.8, 1, 0), 'run'], [...fr('slipwall', 2.8, 1, 0), 'run']]
// the carries start and end beside the pile, not inside it; the bucket loop passes the rest bucket instead of through it
REROUTE.sandbag = q => q.map((p, i) => i === 0 ? [-3.4 - 0, p[1], .3, p[3]] : i === 1 ? [-3.5, p[1], 1.0, p[3]] : i === q.length - 2 ? [-3.5, p[1], -.5, p[3]] : i === q.length - 1 ? [-3.3, p[1], 0, p[3]] : p).map((p, i) => [p[0] - (O._sizes.sandbag[3] - O._sizes.sandbag[3]), p[1], p[2], p[3]])
REROUTE.chain = q => q.map((p, i) => i === 0 ? [-3.4, p[1], .3, p[3]] : i === 1 ? [-3.5, p[1], 1.0, p[3]] : i === q.length - 2 ? [-3.5, p[1], -.5, p[3]] : i === q.length - 1 ? [-3.3, p[1], 0, p[3]] : p)
// atlas: the way back is a lane beside the way out, with a wide turn at the far end (no 180 degree flip)
REROUTE.atlas = q => q.map((p, i) => i === 7 ? [5.3, p[1], -.45, p[3]] : i === 8 ? [3, p[1], -.9, p[3]] : i === 9 ? [0, p[1], -.9, p[3]] : i === 10 ? [-3, p[1], -.9, p[3]] : p)
REROUTE.bucket = q => q.map((p, i) => i === 7 ? [p[0], p[1], p[2] + .4, p[3]] : i === 8 ? [p[0], p[1], p[2] + .45, p[3]] : i === q.length - 2 ? [p[0] - .3, p[1], p[2], p[3]] : p)
REROUTE.wall7 = q => q.map((p, i) => i === 2 ? [p[0], 1.4, p[2], p[3]] : p) // up on the step block
/* ---------------------------------------------------------------- one script per obstacle (positions are in the obstacle's own frame) */
const HANG = { pitch: 1, lead: .5, up: 0, side: .17, eps: .03 }
function scripts(id) {
    const F = (x, y, z) => fr(id, x, y, z), at = (x, y, z) => F(x, y, z), bars = (i, j, w, top, hand, more) => ({ k: 'climb', clip: 'barhang', i, j, w, surf: [{ at: 0, n: [0, -1, 0], p0: [0, top, 0] }], hand: { ...HANG, ...hand }, hang: 1.2, bell: more?.bell, ...more })
    const wallStage = (i, j, w, x, o = {}) => ({ k: 'climb', clip: 'wall', i, j, w, surf: [{ at: 0, n: [-1, 0, 0], p0: [x, 0, 0] }], hand: { pitch: .55, lead: .7, side: .2, eps: .03 }, foot: { pitch: .55, lead: -.6, side: .15, eps: .06, arc: .08 }, ...o })
    switch (id) {
        case 'hurdles': return [run(0, 1, .6), ...[0, 1, 2, 3].flatMap(h => [{ k: 'hop', i: 1 + h * 3, j: 3 + h * 3, w: .9, top: { y: .99 }, over: { y: .96 }, clear: 1.2 }, ...(h < 3 ? [run(3 + h * 3, 4 + h * 3, .7)] : [])]), run(12, 13, .5)]
        case 'overwalls': return [run(0, 1, .5), ...[0, 1, 2].flatMap(h => [{ k: 'hop', i: 1 + h * 4, j: 4 + h * 4, w: 1.2, clear: 1.52, top: { x: F(-4 + 4 * h, 0, 0)[0], y: 1.33 } }, run(4 + h * 4, 5 + h * 4, h < 2 ? .8 : .4)]).slice(0, -1), run(12, 13, .5)]
        case 'wall7': return [run(0, 2, .6), { k: 'hop', i: 2, j: 5, w: 1.4, clear: 2.5, ramp: .85, top: { x: F(0, 0, 0)[0], y: 2.24 } }, { k: 'drop', i: 5, j: 6, w: .7 }, run(6, 7, .5)]
        case 'stairway': return [run(0, 2, .6), wallStage(2, 4, 1.6, F(-.05, 0, 0)[0], { stand: .25, rungs: [{ x: F(-.6, 0, 0)[0], y: .4 }, { x: F(-.17, 0, 0)[0], y: .595 }, { x: F(-.17, 0, 0)[0], y: 1.145 }, { x: F(-.17, 0, 0)[0], y: 1.695 }, { x: F(-.17, 0, 0)[0], y: 2.25 }] }), { k: 'hop', i: 4, j: 6, w: 1.1, clear: 2.85, ramp: .85, top: { x: F(0, 0, 0)[0], y: 2.55 } }, { k: 'drop', i: 6, j: 7, w: .7 }, run(7, 8, .5)]
        case 'invertedwall': { const n = [-.94, -.342, 0]; return [run(0, 2, .6), wallStage(2, 5, 1.8, 0, { surf: [{ at: 0, n, p0: F(0, 0, 0) }], stand: .3 }), { k: 'hop', i: 5, j: 7, w: 1.1, clear: 2.9, ramp: .85, top: { y: 2.61 } }, { k: 'drop', i: 7, j: 8, w: .7 }, run(8, 9, .5)] }
        case 'verticalcargo': return [run(0, 2, .6), wallStage(2, 4, 1.6, F(0, 0, 0)[0], { clip: 'ladder', loop: true, stand: .22 }), { k: 'hop', i: 4, j: 6, w: 1.1, clear: 3.83, ramp: .85, top: { x: F(0, 0, 0)[0], y: 3.53 } }, { k: 'drop', i: 6, j: 8, w: .8 }, run(8, 9, .5)]
        case 'bender': { const n1 = [-.93, .37, 0], n2 = [0, 1, 0], n3 = [.94, .34, 0], P = F(-1.9, 0, 0), Q = F(0, 3.0, 0), R = F(.9, 3.0, 0), pts = pathOf('bender')
            const rungs = [] // every rung there is: the front slope, the top, the back slope
            for (let i = 0; i < 8; i++) { const y = 1.7 + i * .185; rungs.push({ x: -1.9 + (y / 3) * 1.2, y, n: n1 }) }
            for (const x of [-.35, .1, .55]) rungs.push({ x, y: 3, n: n2 })
            for (let i = 0; i < 7; i++) { const y = 2.8 - i * .4; rungs.push({ x: .9 + ((3 - y) / 3) * 1.1, y, n: n3 }) }
            const back = r => r.n === n3, hand = (r, z) => ({ p: [F(r.x, 0, 0)[0], r.y + .02, z], n: r.n, lead: back(r) ? -.3 : r.n === n2 ? .4 : .6 }), foot = (r, z) => ({ p: [F(r.x, 0, 0)[0], r.y + .14, z], n: [0, 1, 0], wn: r.n, lead: back(r) ? .6 : r.n === n2 ? -.3 : -.5 }) // going down the back the feet are ahead of the hips and the hands behind
            const byParity = (k, f, z) => rungs.filter((_, i) => i % 2 === k).map(r => f(r, z))
            const holds = makeHolds(pts, 2, 7, { LeftHand: { lead: .6, gap: .3, list: byParity(0, hand, -.22) }, RightHand: { lead: .6, gap: .3, list: byParity(1, hand, .22) },
                LeftFoot: { lead: -.5, gap: .3, list: byParity(1, foot, -.2) }, RightFoot: { lead: -.5, gap: .3, list: byParity(0, foot, .2) } },
                { LeftFoot: foot({ x: -1.5, y: .9, n: n1 }, -.2), RightFoot: foot({ x: -1.5, y: .9, n: n1 }, .2) })
            return [run(0, 2, .6), { k: 'climb', clip: 'ladder', loop: true, i: 2, j: 7, w: 3.4, surf: [{ at: 0, n: n1, p0: P }, { at: .36, n: n2, p0: Q }, { at: .6, n: n3, p0: R }], holds, step: .35, arc: .1, stand: .3 }, { k: 'drop', i: 7, j: 8, w: .8 }, run(8, 9, .5)] }
        case 'aframe': { const n1 = [-.73, .68, 0], n2 = [.73, .68, 0]
            return [run(0, 2, .6), wallStage(2, 4, 1.8, 0, { clip: 'ladder', loop: true, surf: [{ at: 0, n: n1, p0: F(-5, .1, 0) }], hand: { pitch: .8, lead: .8, side: .2, eps: .06 }, foot: { pitch: .8, lead: -.7, side: .15, eps: .08 }, stand: .3, pitch: -.62 }),
                { k: 'hop', i: 4, j: 6, w: 1.2, ypath: true, top: { y: 5.82, dx: -.17 }, clear: 6.0, ramp: .9 }, wallStage(6, 8, 1.8, 0, { clip: 'ladder', loop: true, surf: [{ at: 0, n: n2, p0: F(5, .1, 0) }], hand: { pitch: .8, lead: -.8, side: .2, eps: .06 }, foot: { pitch: .8, lead: .7, side: .15, eps: .08 }, stand: .3, pitch: -.62 }), { k: 'drop', i: 8, j: 9, w: .8 }, run(9, 10, .5)] }
        case 'slipwall': { // up: hands on the two ropes, feet on the ramp; over the ledge; down the steps at the back facing the wall
            const pts = pathOf('slipwall'), nUp = [-.729, .683, 0]
            const L = Math.hypot(.25, 2.35), dOf = h => (3.4 - h) * L / 2.35, step = (k, z) => ({ p: [F(.62 + .1 * k, 0, 0)[0], [2.53, 1.83, 1.13, .43][k] + .115, z], n: [0, 1, 0], wn: [1, 0, 0] }), top = (k, z) => ({ p: [F(.66 + .1 * k, 0, 0)[0], [2.53, 1.83, 1.13, .43][k] + .04, z], n: [1, 0, 0] })
            const zL = F(0, 0, -.22)[2], zR = F(0, 0, .22)[2], capL = { p: [F(.36, 0, 0)[0], 3.31, F(0, 0, -.3)[2]], n: [1, 0, 0] }, capR = { p: [F(.36, 0, 0)[0], 3.31, F(0, 0, .3)[2]], n: [1, 0, 0] }
            const down = { RightFoot: [{ d: -1e9, ...step(0, zR) }, { d: dOf(2.8), ...step(1, zR) }, { d: dOf(2.1), ...step(2, zR) }, { d: dOf(1.4), ...step(3, zR) }, { d: dOf(1.15), p: [F(1, 0, 0)[0] - .1, .115, zR], n: [0, 1, 0], wn: [1, 0, 0] }], LeftFoot: [{ d: -1e9, ...step(0, zL) }, { d: dOf(2.65), ...step(1, zL) }, { d: dOf(1.95), ...step(2, zL) }, { d: dOf(1.25), ...step(3, zL) }],
                LeftHand: [{ d: -1e9, ...capL }, { d: dOf(2.6), ...top(0, zL - .05) }, { d: dOf(1.9), ...top(1, zL - .05) }], RightHand: [{ d: -1e9, ...capR }, { d: dOf(2.5), ...top(0, zR + .05) }, { d: dOf(1.75), ...top(1, zR + .05) }] }
            return [run(0, 2, .6), { k: 'climb', clip: 'ladder', loop: true, i: 2, j: 5, w: 2.6, surf: [{ at: 0, n: nUp, p0: F(-3.3, 0, 0) }], hand: { pitch: .8, lead: .8, side: .25, eps: .05 }, foot: { pitch: .8, lead: -.7, side: .15, eps: .08 }, stand: .3, pitch: -.62 }, { k: 'hop', i: 5, j: 7, w: 1.1, clear: 3.6, ramp: .8, top: { x: F(.3, 0, 0)[0], y: 3.32, dx: -.1 } },
                { k: 'climb', clip: 'ladder', loop: true, i: 7, j: 8, w: 1.5, surf: [{ at: 0, n: [1, 0, 0], p0: F(.34, 0, 0) }], holds: down, step: .35, arc: .08 }, run(8, 10, .6)] }
        case 'ropeclimb': { const r = [0, -2.1]
            return [run(0, 1, .7), { k: 'climb', clip: 'rope', i: 1, j: 6, w: 4, rope: r, surf: [{ at: 0, n: [-1, 0, 0], p0: [0, 0, 0] }], hand: { pitch: .8, lead: .6, side: .12, eps: 0 }, foot: { pitch: .8, lead: -.75, side: .06, arc: .05 }, stand: .3, tilt: .5, bell: F(.35, 5.43, -2.1) },
                { k: 'climb', clip: 'rope', i: 6, j: 8, w: 1.3, rope: r, surf: [{ at: 0, n: [-1, 0, 0], p0: [0, 0, 0] }], hand: { pitch: 1, lead: -.7, side: .12 }, foot: { pitch: 1, lead: .8, side: .06, arc: .05 }, stand: .3 }, { k: 'drop', i: 8, j: 9, w: .7 }, run(9, 9 + 0, .1)].slice(0, 4) }
        case 'monkeybars': return [run(0, 1, .6), bars(1, 8, 4.5, 2.5, { pitch: 1, lead: .47, side: .17 }, { bell: F(4.05, 2.1, .65) }), { k: 'drop', i: 8, j: 9, w: .8 }, run(9, 10, .5)]
        case 'beater': return [run(0, 1, .6), bars(1, 8, 5, 2.55, { pitch: 1.6, lead: .6 }, { bell: F(4.2, 2.1, .65) }), { k: 'drop', i: 8, j: 9, w: .8 }, run(9, 10, .5)]
        case 'twister': return [run(0, 1, .6), bars(1, 8, 5, 2.65, { pitch: 1.1, lead: .55 }, { bell: F(4.2, 2.4, .65) }), { k: 'drop', i: 8, j: 9, w: .8 }, run(9, 10, .5)]
        case 'multirig': return [run(0, 1, .6), { ...bars(1, 8, 6, 2.55, { pitch: 1.5, lead: .35 }, { bell: F(4.7, 2.6, -1.3) }), dy: -.45 }, { k: 'drop', i: 8, j: 9, w: .8 }, run(9, 10, .5)]
        case 'helix': { const n = [0, -.342, -.94], p0 = F(0, 1.66, 0), fp = F(0, 1.66, 0)
            return [run(0, 1, .6), { k: 'climb', clip: 'barhang', i: 1, j: 7, w: 5, surf: [{ at: 0, n, p0 }], fsurf: [{ at: 0, n: [0, .342, -.94], p0: fp }], stand: .25, hand: { pitch: .9, lead: .5, up: 1.0, side: .22, eps: .04 }, foot: { pitch: .5, lead: .1, up: -.45, side: .12, eps: .06, arc: .1 }, bell: F(4.15, 2.58, -.3) }, { k: 'drop', i: 7, j: 8, w: .8 }, run(8, 8 + 0, .1)].slice(0, 3) }
        case 'olympus': { const n = [0, -.342, -.94], p0 = F(0, 1.7, -2.18)
            return [run(0, 1, .6), { k: 'climb', clip: 'barhang', i: 1, j: 8, w: 6, surf: [{ at: 0, n, p0 }], fsurf: [{ at: 0, n, p0 }], stand: .25, hand: { pitch: .8, lead: .5, up: .95, side: .22, eps: .05 }, foot: { pitch: .5, lead: .1, up: -.7, side: .12, eps: .06, arc: .1 }, bell: F(4.45, 2.28, -2.46) }, { k: 'drop', i: 8, j: 9, w: .8 }]}
        case 'zwall': { // the blocks on the -z face: rows at .65 (feet), 1.35 and 1.95 (hands); even ones on rows .65 are red, odd on row 1.35
            const pts = pathOf('zwall'), e = pts.length - 1, jE = e - 1, lists = { LeftHand: [], RightHand: [], LeftFoot: [], RightFoot: [] }
            for (const name of ['A', 'B', 'C']) { const g = zGeo(name), step = (g.len - .7) / 5
                for (let i = 0; i < 6; i++) { const t = -g.len / 2 + .35 + i * step, cx = g.mid[0] + g.u[0] * t, cz = g.mid[1] + g.u[1] * t, face = (d, y) => [cx + g.n[0] * d, y, cz + g.n[1] * d], n = [g.n[0], 0, g.n[1]]
                    if (name === 'C' && i >= 4) { // the last two blocks: up on the middle row, hands on the top row, to reach the bell
                        if (i === 4) { lists.LeftFoot.push({ p: face(.1, 1.35 + .05 + .115), n: [0, 1, 0], wn: n }); lists.LeftHand.push({ p: face(.2, 1.95 + .08), n }) } else lists.RightFoot.push({ p: face(.1, 1.35 + .05 + .115), n: [0, 1, 0], wn: n }); continue }
                    if (i % 2 === 0) { lists.LeftFoot.push({ p: face(.1, .65 + .05 + .115), n: [0, 1, 0], wn: n }); lists.LeftHand.push({ p: face(.2, 1.35 + .08), n }) }
                    else { lists.RightFoot.push({ p: face(.1, .65 + .05 + .115), n: [0, 1, 0], wn: n }); lists.RightHand.push({ p: face(.2, 1.35 + .08), n }) } } }
            const holds = makeHolds(pts, 1, jE, { LeftHand: { lead: .3, list: lists.LeftHand }, RightHand: { lead: .3, list: lists.RightHand }, LeftFoot: { lead: 0, list: lists.LeftFoot }, RightFoot: { lead: 0, list: lists.RightFoot } },
                { LeftFoot: { p: [-4.1, .4 + .115, -1.4], n: [0, 1, 0] }, RightFoot: { p: [-4.3, .4 + .115, -1.7], n: [0, 1, 0] }, LeftHand: { p: [-3.95, 1.75, -1.2], n: [0, 0, -1] }, RightHand: { p: [-3.75, 1.55, -1.2], n: [0, 0, -1] } })
            globalThis.__holds = holds
            return [run(0, 1, .6), { k: 'climb', clip: 'wall', loop: true, i: 1, j: jE, w: 6.5, side: 1, holds, step: .45, arc: .1, bell: F(4.3, 2.52, .95) }, { k: 'drop', i: jE, j: e, w: .8 }] }
        case 'barbedwire': return [run(0, 1, .5), { k: 'crawl', i: 1, j: 7, w: 6 }, run(7, 8, .5)]
        case 'netcrawl': return [run(0, 1, .5), { k: 'crawl', i: 1, j: 7, w: 6 }, run(7, 8, .5)]
        case 'dunkwall': return [run(0, 1, .5), { k: 'wade', i: 1, j: 3, w: 1.2 }, { k: 'crawl', i: 3, j: 6, w: 2, g: -.1 }, { k: 'wade', i: 6, j: 8, w: 1.2 }, run(8, 9, .5)]
        case 'rollingmud': return [run(0, 1, .5), { k: 'wade', i: 1, j: 9, w: 6 }, run(9, 11, .6)]
        case 'bucket': case 'sandbag': case 'chain': { const n = id === 'bucket' ? 11 : 11; return [run(0, 1, .4), { k: 'carry', prop: id, i: 1, j: n, w: 8 }, run(n, n, .01)].slice(0, 2) }
        case 'atlas': return [run(0, 1, .4), { k: 'carry', prop: 'atlas', i: 1, j: 11, w: 6 }]
        case 'platedrag': return [run(0, 1, .5), { k: 'drag', i: 1, j: 9, w: 7 }]
        case 'hoist': return [run(0, 2, .6), { k: 'hoist', i: 2, j: 3, w: 4, at: [F(-1.5, 0, 0)[0], F(0, 0, 0)[2]], pulley: F(.5, 6.1, 0), pulls: 5 }, run(8, 10, .6, { from: [-.82, 0] })]
        case 'spear': TARGETS.spear = F(2.34, .98, 0); TARGETS.release = F(-3.9, 1.65, 0); return [run(0, 2, .6), { k: 'throw', i: 2, j: 4, w: 1.6 }, { k: 'run', i: 4, j: 9, w: 1.4, dz: 1.1 }]
    }
    throw new Error('no script for ' + id)
}

/* ---------------------------------------------------------------- the entry point for an obstacle */
const FAILS = { // where in the script it goes wrong (share of the weights), and how
    helix: [.55, 'fall'], bender: [.5, 'fall'], stairway: [.45, 'fall'], beater: [.5, 'fall'], multirig: [.55, 'fall'], ropeclimb: [.45, 'fall'], invertedwall: [.5, 'fall'], twister: [.5, 'fall'], wall7: [.38, 'fall'],
    olympus: [.55, 'fall'], zwall: [.55, 'fall'], slipwall: [.4, 'slide'], monkeybars: [.55, 'fall'], atlas: [.5, 'prop'], hoist: [.5, 'prop'], spear: [1, 'spear'],
}
const AROUND = new Set(['hoist']) // a long barrier: after a miss they walk out round its end, not through it
const SIDEWAYS = new Set(['zwall', 'helix']) // a wall climbed along: the fall is out from it, to the side of the way along
const FACE = new Set(['wall7', 'stairway', 'bender', 'invertedwall', 'zwall']) // a wall you face: the fall is backwards, away from it
const snap = a => ({ q: BONES.map(b => a.bones[b].quaternion.clone()), p: a.root.position.clone(), r: a.root.rotation.y, rq: a.root.quaternion.clone(), b: a.body.position.clone(), h: a.bones.Hips.position.clone() })
const mixSnap = (a, s0, w) => { // blend what is now on the body toward the picture s0 (w = 1 is all s0)
    if (w <= 0) return; BONES.forEach((b, i) => a.bones[b].quaternion.slerp(s0.q[i], w)); a.root.position.lerp(s0.p, w); a.root.quaternion.slerp(s0.rq, w); a.body.position.lerp(s0.b, w); a.bones.Hips.position.lerp(s0.h, w)
}
/** no foot below the ground, whatever was blended or solved before */
function groundClamp(a) {
    a.root.updateMatrixWorld(true)
    const low = Math.min(a.bones.LeftFoot.getWorldPosition(K.v2).y, a.bones.RightFoot.getWorldPosition(K.v3).y) - .115
    if (low < -.02) { a.root.position.y -= low + .02; a.root.updateMatrixWorld(true) }
}
export function placeAtObstacle(a, id, u, result, clock, o = {}) {
    // o: { duration (race seconds the obstacle takes), rate (race seconds per real second), wall (real seconds), moving (false = a still picture),
    //      frame (Matrix4 of the obstacle), exit: {x, z} (where the penalty loop starts, in the obstacle's frame), tired (0..1) }
    const script = SCRIPTS[id] ??= scripts(id), pts = pathOf(id), total = script.reduce((n, s) => n + s.w, 0), D = o.duration ?? 20, rate = o.rate ?? 1
    const miss = result === 'misses' && FAILS[id], ctx = { pts, yaw: 0, tired: o.tired ?? 0, shown: st => 0 }
    ctx.shown = st => ((pts[st.j].t - pts[st.i].t) * pts.total) / (D * st.w / total) * rate
    place(a, o.frame); hideProps(a); a.props.visible = true; a.solid = o.solids === false ? null : solidOf(id)
    const play = f => { // f = share of the script already done, 0..1
        let x = clamp(f, 0, 1) * total, k = 0
        while (k < script.length - 1 && x > script[k].w) { x -= script[k].w; k++ }
        const st = script[k], s = clamp(x / st.w, 0, 1); a.stage = k + ':' + st.k + '@' + s.toFixed(3)
        // from the end of the stage before, so that two clips never jump into each other
        const secs = D * st.w / total / rate, fade = clamp(.22 / secs, 0, .5)
        ctx.after = null; a.fade = 0
        const one = (stg, ss) => { a.cap = []; stage(a, id, stg, ss, ctx); const r = a.cap.pop(); a.cap = null; return r }
        if (k > 0 && s < fade) { const y0 = ctx.yaw, r0 = one(script[k - 1], 1); ctx.yaw = y0; a.fade = 1 - smooth(s / fade); const r1 = one(st, s); render(a, blendRec(r0, r1, smooth(s / fade))) } else render(a, one(st, s))
        ctx.after?.()
    }
    const spear = f => { if (id === 'spear') spearFlight(a, script, total, f, result === 'misses') }
    if (!miss) { play(u); spear(u); groundClamp(a), finish(a, o.frame); return }
    const [at, how] = FAILS[id], uA = how === 'spear' ? .52 : .5
    // the rest of a miss: the failure itself, a moment to get one's breath, then a walk to where the penalty loop starts
    const fail = uA + (how === 'spear' ? .1 : .14), rest = fail + .08
    if (u < uA) { const f = how === 'spear' ? u / uA * .74 : at * u / uA; if (how === 'hoist') ctx.cap = .55; play(f); spear(f); return groundClamp(a), finish(a, o.frame) }
    const f0 = how === 'spear' ? .74 : at; if (how === 'prop' && id === 'hoist') ctx.cap = .6
    play(f0); spear(f0)
    const hips = a.bones.Hips.getWorldPosition(new T.Vector3()), hips0 = hips.clone(), yaw = a.root.rotation.y, ground = 0, gAt = (x, z) => a.solid?.ground ? a.solid.ground(x, z) : 0, s0 = snap(a) // s0: the picture at the moment it went wrong
    const failPose = tau => { // the failing itself, tau 0..1
        if (how === 'fall') { const t = (1 - clamp(.12 + .88 * ease(tau), 0, 1)) * a.clips.clips.jumphang.duration, tn0 = pathTangent(pts, hips0), tn = SIDEWAYS.has(id) ? V3(-tn0.z, 0, tn0.x) : tn0, off = SIDEWAYS.has(id) ? 1.0 * smooth(tau * 3.5) : FACE.has(id) ? .75 * smooth(tau * 1.6) : 0, gl = gAt(hips0.x - tn.x * off, hips0.z - tn.z * off); render(a, prepare(a, { clip: 'jumphang', time: t, hips: V3(hips0.x - tn.x * off, Math.max(gl + hipsYOf(a, 'jumphang', t, false), lerp(hips0.y, gl + hipsYOf(a, 'jumphang', 0, false), ease(clamp(tau * 1.3, 0, 1)))), hips0.z - tn.z * off), yaw })) }
        else if (how === 'slide') { // lets go and slides down the ramp on the belly, feet first, to the water at its foot
            const ox = O._sizes.slipwall[3], slope = Math.atan2(3.2, 3.0), x0 = hips.x, x1 = -3.3 - ox, ramp = x => Math.max(0, (x + ox + 3.3) * 3.2 / 3.0), e = ease(clamp(tau * 1.1, 0, 1)), x = lerp(x0, x1, e * e)
            render(a, prepare(a, { clip: 'crawl', time: 1.2, hips: V3(x, ramp(x) + .36, hips.z), yaw: 0, pitch: slope }))
        }
        else if (how === 'prop') { a.thing && Object.values(a.thing).forEach(m => { if (m.visible && m !== a.thing.rope) { m.position.y = Math.max(.25, m.position.y - tau * tau * 4.9 * 2.2); m.position.addScaledVector(K.v1.set(Math.cos(yaw), 0, -Math.sin(yaw)), tau * .5); m.updateMatrix() } }) }
    }
    if (u < fail) {
        const tau = (u - uA) / (fail - uA), w = 1 - smooth(tau / .15)
        failPose(tau); if (w > 0) mixSnap(a, s0, w) // no jump from the climb into the fall
        return groundClamp(a), finish(a, o.frame)
    }
    if (SIDEWAYS.has(id) && how === 'fall') { const t0 = pathTangent(pts, hips0); hips.x += t0.z * 1.0; hips.z -= t0.x * 1.0 } // they have landed out from the wall
    if (how === 'slide') hips.set(-3.3 - O._sizes.slipwall[3] - .3, 1, hips.z) // they have slid to the foot of the ramp
    hideProps(a)
    // after the fall: step back on the side they came from (against the way they were going), then along the obstacle, then to the loop
    const exit = o.exit ?? { x: hips.x, z: hips.z + 4 }, tan = pathTangent(pts, hips)
    const back = V3(hips.x - tan.x * 1.3, 0, hips.z - tan.z * 1.3), sz = O.size(id), other = Math.sign(exit.z) !== Math.sign(hips.z) && Math.abs(hips.z) < sz.width / 2 + 1, endX = (hips.x < 0 ? -1 : 1) * (sz.length / 2 + 1.8),
        side_ = Math.sign(exit.z || 1) * (sz.width / 2 + 1), way = other && AROUND.has(id) ? [V3(hips.x, 0, hips.z), V3(hips.x, 0, side_), V3(endX, 0, side_), V3(endX, 0, exit.z), V3(exit.x, 0, exit.z)] : other ? [V3(hips.x, 0, hips.z), back, V3(endX, 0, back.z), V3(endX, 0, exit.z), V3(exit.x, 0, exit.z)] : [V3(hips.x, 0, hips.z), back, V3(back.x, 0, exit.z), V3(exit.x, 0, exit.z)], seg = [0]
    for (let k = 1; k < way.length; k++) seg.push(seg[k - 1] + way[k].distanceTo(way[k - 1]))
    const total_ = seg.at(-1), yawAt = d => { let k = 1; while (k < way.length - 1 && d > seg[k]) k++; return headingOf(way[k].x - way[k - 1].x, way[k].z - way[k - 1].z, yaw) }, posAt = d => { let k = 1; while (k < way.length - 1 && d > seg[k]) k++; return way[k - 1].clone().lerp(way[k], clamp((d - seg[k - 1]) / Math.max(1e-6, seg[k] - seg[k - 1]), 0, 1)) }
    const walkG = d => { const q = k => posAt(clamp(d + k, 0, total_)); return Math.min(gAt(q(-.3).x, q(-.3).z), gAt(q(0).x, q(0).z), gAt(q(.3).x, q(.3).z)) } // a thin rail across the way is not ground
    const idlePose = q => { render(a, prepare(a, { clip: 'idle', time: 1.5 - 1.5 * Math.cos(clock * .9), loop: false, at: V3(hips.x, gAt(hips.x, hips.z), hips.z), yaw: turnTo(yaw, yawAt(0), smooth(q)), lean: .18 })); if (how === 'prop') carriedDown(a, id, hips, yaw) }
    if (u < rest) { if (how === 'prop') hideProps(a); failPose(1); const sF = snap(a); idlePose((u - fail) / (rest - fail)); const w = 1 - smooth((u - fail) / ((rest - fail) * .6)); if (w > 0) mixSnap(a, sF, w) } // from where it landed
    else { const w = (u - rest) / (1 - rest), seconds = D * (1 - rest), shown = total_ / seconds * rate, d = w * total_, p = posAt(d), y = (b0 => { let m = 0; for (let k = -10; k <= 10; k++) { let e = yawAt(Math.max(0, d + k * .12)) - b0; e -= Math.round(e / (2 * Math.PI)) * 2 * Math.PI; m += e / 21 } return b0 + m })(yawAt(d)), b = 1 - smooth((u - rest) / .04)
        if (b > 0) idlePose(1)
        const sI = b > 0 ? snap(a) : null
        render(a, prepare(a, { clip: 'run', time: gaitTime(a, 'run', d, shown), loop: true, at: V3(p.x, walkG(d), p.z), yaw: y, lean: .2 })); if (how === 'prop') carriedDown(a, id, hips, yaw)
        if (sI) mixSnap(a, sI, b) }
    groundClamp(a), finish(a, o.frame)
}
/** which way the runner was going when the script reached share f of its length (a unit vector in the obstacle's plane) */
function pathTangent(pts, at) {
    let k = 1, best = 1e9; for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i].x - at.x, pts[i].z - at.z); if (d < best) { best = d; k = i } }
    const dx = pts[k].x - pts[k - 1].x, dz = pts[k].z - pts[k - 1].z, l = Math.hypot(dx, dz) || 1
    return Math.abs(dx) < .05 ? V3(1, 0, 0) : V3(dx / l, 0, dz / l)
}
/** the stone or the weight that was dropped stays where it fell */
function carriedDown(a, id, hips, yaw) { const m = prop(a, id === 'atlas' ? 'atlas' : 'weight'); m.position.set(hips.x + Math.cos(yaw) * .6, id === 'atlas' ? .23 : .25, hips.z - Math.sin(yaw) * .6); m.quaternion.identity(); m.updateMatrix() }
/** The spear: in the hand, in the air, then in the target or on the ground in front of it. f = how much of the script is done. */
function spearFlight(a, script, total, f, missed) {
    const k = script.findIndex(s => s.k === 'throw'), w0 = script.slice(0, k).reduce((n, s) => n + s.w, 0) / total, w1 = w0 + script[k].w / total, release = w0 + .45 * (w1 - w0), q = (f - release) / (.9 * (w1 - w0))
    const m = prop(a, 'spear'), tgt = V3(...TARGETS.spear), start = V3(...TARGETS.release)
    a.root.updateMatrixWorld(true)
    if (q <= 0) { a.bones.RightHand.getWorldPosition(m.position); m.position.add(K.v1.set(0, .1, 0)); m.quaternion.setFromAxisAngle(K.up, 0).multiply(K.q1.setFromAxisAngle(V3(0, 0, 1), .5)); m.rotation.z = .5; m.updateMatrix(); return }
    const end = missed ? V3(tgt.x - .9, .06, tgt.z + .35) : tgt.clone(), k2 = clamp(q, 0, 1)
    m.position.copy(start).lerp(end, k2); m.position.y += Math.sin(Math.PI * k2) * (missed ? .25 : .55) * (1 - .0)
    const dy = end.y - start.y + Math.cos(Math.PI * k2) * -(missed ? .25 : .55) * Math.PI / (end.x - start.x)
    m.rotation.set(0, 0, Math.atan2(dy, end.x - start.x)); if (missed && q > 1) { m.rotation.z = -.35; m.position.y = .08 }; m.updateMatrix()
}
