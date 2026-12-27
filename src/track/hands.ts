/** What the models of the runners do not come with: smooth shading, and hands that close. */
import { BufferAttribute, MathUtils, Vector3, type BufferGeometry, type SkinnedMesh } from 'three'

/**
 * A normal for each corner from places alone, `shift`ed if asked. The models have several corners in one place where their paint
 * has a seam. Those share one normal, so that no seam shows.
 */
export function smoothNormals({ index, attributes: { position } }: BufferGeometry, shift?: Float32Array): Float32Array {
    const at = position!,
        sums = new Map<string, Vector3>(),
        out = new Float32Array(at.count * 3)
    const own = Array.from({ length: at.count }, (_, i) => {
        const key = `${at.getX(i).toFixed(4)},${at.getY(i).toFixed(4)},${at.getZ(i).toFixed(4)}`
        let sum = sums.get(key)
        if (!sum) sums.set(key, (sum = new Vector3()))
        return sum
    })
    const read = (to: Vector3, i: number) => {
        to.set(at.getX(i), at.getY(i), at.getZ(i))
        if (shift) to.set(to.x + shift[i * 3]!, to.y + shift[i * 3 + 1]!, to.z + shift[i * 3 + 2]!)
        return to
    }
    const a = new Vector3(),
        b = new Vector3(),
        c = new Vector3(),
        corner = (i: number) => (index ? index.getX(i) : i)
    for (let t = 0; t < (index ?? at).count; t += 3) {
        const p = corner(t),
            q = corner(t + 1),
            r = corner(t + 2)
        read(a, p)
        // Not made one long, so that a large face counts for more.
        read(b, q).sub(a).cross(read(c, r).sub(a))
        for (const i of [p, q, r]) own[i]!.add(b)
    }
    for (const sum of sums.values()) sum.normalize()
    own.forEach((sum, i) => sum.toArray(out, i * 3))
    return out
}

const rad = Math.PI / 180
/** The three joints of a finger: where along it, and how far each bends. Spread over a short stretch, so that nothing creases. */
const joints = [
    [0, 52],
    [0.4, 62],
    [0.72, 34],
] as const
/** How far a finger has bent at this part of its length, in radians. */
export const fingerBend = (part: number, more = 1) =>
    joints.reduce((sum, [at, by]) => sum + by * rad * more * MathUtils.smoothstep(part, at - 0.09, at + 0.13), 0)
/** Where that part of a finger of this length comes to lie: along the hand, and into the palm. */
export function fingerAt(long: number, size: number, more = 1): { along: number; into: number } {
    const steps = 24
    let along = 0,
        into = 0
    for (let k = 0; k < steps; k++) {
        const bend = fingerBend(((k + 0.5) / steps) * (long / size), more)
        along += (Math.cos(bend) * long) / steps
        into += (Math.sin(bend) * long) / steps
    }
    return { along, into }
}

/**
 * The runners' bones end at the hand, so their fingers cannot be posed. This works out a second shape of the mesh in which they
 * are curled into a loose fist, with the thumb over them: how far each corner moves.
 */
export function curledHands({ geometry, skeleton, bindMatrix }: SkinnedMesh): Float32Array {
    const { position, skinIndex, skinWeight } = geometry.attributes,
        shift = new Float32Array(position!.count * 3),
        long = new Vector3(0, 1, 0),
        v = new Vector3()
    for (const side of ['Left', 'Right']) {
        const bone = skeleton.bones.findIndex(({ name }) => name.endsWith(side + 'Hand'))
        if (bone < 0) continue
        const into = skeleton.boneInverses[bone]!.clone().multiply(bindMatrix),
            back = into.clone().invert()
        // In the pose the model was made in, the palms look down and the thumbs forward.
        const palm = new Vector3(0, -1, 0).transformDirection(into)
        palm.addScaledVector(long, -palm.dot(long)).normalize()
        const thumb = new Vector3(0, 0, 1).transformDirection(into)
        thumb.addScaledVector(long, -thumb.dot(long)).addScaledVector(palm, -thumb.dot(palm)).normalize()

        const own: { i: number; weight: number; y: number; p: number; t: number }[] = []
        for (let i = 0; i < position!.count; i++) {
            let weight = 0
            for (let k = 0; k < 4; k++) if (skinIndex!.getComponent(i, k) === bone) weight += skinWeight!.getComponent(i, k)
            if (weight <= 0.6) continue
            v.fromBufferAttribute(position!, i).applyMatrix4(into)
            own.push({ i, weight, y: v.y, p: v.dot(palm), t: v.dot(thumb) })
        }
        if (!own.length) continue
        const top = Math.max(...own.map(({ y }) => y)),
            knuckle = top * 0.52,
            size = top - knuckle,
            fingers = own.filter(({ y }) => y > top * 0.75),
            depths = fingers.map(({ p }) => p),
            sides = fingers.map(({ t }) => t),
            deep = (Math.min(...depths) + Math.max(...depths)) / 2,
            edge = Math.max(...sides),
            far = Math.min(...sides)
        for (const { i, weight, y, p, t } of own) {
            let toY = y,
                toP = p,
                toT = t
            if (t > edge + 0.0015 && y < top * 0.78 && y > top * 0.24) {
                // From its root the thumb folds across the palm and lies along the curled fingers.
                const l = MathUtils.smoothstep((y - top * 0.24) / (top * 0.3), 0, 1),
                    by = 34 * rad * l,
                    over = 26 * rad * l,
                    y0 = top * 0.27,
                    t0 = edge * 0.7
                toT = t0 + (t - t0) * Math.cos(by) - (y - y0) * Math.sin(by) * 0.75
                toY = y0 + (y - y0) * Math.cos(by) + (t - t0) * Math.sin(by) * 0.75
                toP = deep + (p - deep) * Math.cos(over) + (toY - y0) * Math.sin(over) * 1.15
                toY -= (1 - Math.cos(over)) * (toY - y0)
            } else if (y > knuckle - size * 0.1) {
                // The little finger closes a bit more, and the fingers move together.
                const l = y - knuckle,
                    more = 1 + (0.12 * (edge - t)) / (edge - far),
                    { along, into: closed } = fingerAt(Math.max(0, l), size, more),
                    bend = fingerBend(l / size, more),
                    off = p - deep
                toY = knuckle + Math.min(0, l) + along - Math.sin(bend) * off
                toP = deep + closed + Math.cos(bend) * off
                toT = t + ((edge + far) / 2 - t) * 0.12 * MathUtils.clamp(l / size, 0, 1)
            }
            v.set(0, 0, 0)
                .addScaledVector(long, (toY - y) * weight)
                .addScaledVector(palm, (toP - p) * weight)
                .addScaledVector(thumb, (toT - t) * weight)
            const m = back.elements
            for (let c = 0; c < 3; c++) shift[i * 3 + c] = m[c]! * v.x + m[4 + c]! * v.y + m[8 + c]! * v.z
        }
    }
    return shift
}

/** Gives a runner smooth shading and hands that close. `mesh.morphTargetInfluences[0]` goes from open (0) to closed (1). */
export function finishBody(mesh: SkinnedMesh) {
    const { geometry } = mesh,
        shift = curledHands(mesh),
        open = smoothNormals(geometry),
        closed = smoothNormals(geometry, shift).map((n, i) => n - open[i]!)
    geometry.setAttribute('normal', new BufferAttribute(open, 3))
    geometry.morphAttributes.position = [new BufferAttribute(shift, 3)]
    geometry.morphAttributes.normal = [new BufferAttribute(closed, 3)]
    geometry.morphTargetsRelative = true
    mesh.updateMorphTargets()
}
