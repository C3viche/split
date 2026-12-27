/**
 * Every moment of every pose of the crowd, and every way from rest to cheering, worked out once for one body and kept in a table
 * on the graphics card, so that a frame costs almost nothing.
 */
import { DataTexture, Euler, Matrix4, NearestFilter, Quaternion, RGBAIntegerFormat, ShortType, Vector3 } from 'three'
import { habits, type P3, type Pose } from './poses'

/** From rest to cheering, moments in a cycle, and how many units a height has. */
export const steps = 6
export const frames = 24
export const unit = 20000
/** Which bone each bone hangs on. The hips are the first, then the back, two arms and two legs. */
const parent = [-1, 0, 1, 2, 3, 4, 3, 6, 7, 8, 3, 10, 11, 12, 0, 14, 15, 0, 17, 18]
const bonesN = parent.length

export interface Body {
    count: number
    place: Float32Array
    normal: Float32Array
    bones: Uint8Array
    /** Four for each corner, out of 255, the largest first. */
    weights: Uint8Array
    rest: P3[]
}

/** Three of the four numbers of a corner are its place. The fourth is its normal, folded into two bytes. */
export function foldNormal(x: number, y: number, z: number): number {
    const sum = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1
    let a = x / sum,
        b = y / sum
    if (z < 0) [a, b] = [(1 - Math.abs(b)) * (a < 0 ? -1 : 1), (1 - Math.abs(a)) * (b < 0 ? -1 : 1)]
    return Math.round(a * 127) * 256 + (Math.round(b * 127) & 255)
}
/** The same the other way round, for the shader. */
export const unfoldNormal = `
vec3 unfold(int w){vec2 e=vec2(float(w>>8),float((w<<24)>>24))/127.;vec3 n=vec3(e,1.-abs(e.x)-abs(e.y));float t=max(-n.z,0.);n.x+=n.x>=0.?-t:t;n.y+=n.y>=0.?-t:t;return normalize(n);}`

/** Turns every bone so that hands and feet are where a pose wants them. */
function poser(rest: Vector3[], from: Vector3[]) {
    const euler = new Euler(),
        v = new Vector3(),
        w = new Vector3()
    const turn = (x: number, y: number, z: number) => new Quaternion().setFromEuler(euler.set(x, y, z, 'YXZ'))
    /** Turns `q` on, so that what pointed along `was` points along `to`. */
    const aim = (q: Quaternion, was: Vector3, to: Vector3) =>
        new Quaternion().setFromUnitVectors(v.copy(was).applyQuaternion(q).normalize(), w.copy(to).normalize()).multiply(q)
    /** Shoulder, elbow and hand, or hip, knee and foot: where the middle one goes, and how far the last one gets. */
    const joint = (a: Vector3, b: Vector3, upper: number, lower: number, pole: Vector3) => {
        const way = b.clone().sub(a),
            far = Math.min(Math.max(way.length(), Math.abs(upper - lower) + 1e-3), upper + lower - 1e-3)
        way.normalize()
        const along = (upper * upper - lower * lower + far * far) / (2 * far),
            out = pole.clone().addScaledVector(way, -pole.dot(way)).normalize()
        const middle = a
            .clone()
            .addScaledVector(way, along)
            .addScaledVector(out, Math.sqrt(Math.max(0, upper * upper - along * along)))
        return [middle, a.clone().addScaledVector(way, far)] as const
    }
    /** Where a bone begins. */
    const placeOf = (turns: Quaternion[], hip: Vector3, bone: number): Vector3 =>
        bone ? placeOf(turns, hip, parent[bone]!).add(from[bone]!.clone().applyQuaternion(turns[parent[bone]!]!)) : hip.clone()

    return ({ hip: moved, feet, knee, hands, elbow, palm, lift = 0, tip = 0, bend = 0.03, roll = 0, turn: round = 0 }: Pose) => {
        const turns = Array.from({ length: bonesN }, () => new Quaternion()),
            hip = rest[0]!.clone().add(new Vector3(...moved)),
            pelvis = turn(tip, 0, 0),
            spine = turn(bend, round, roll)
        turns[0] = pelvis
        for (let k = 1; k <= 3; k++) turns[k] = pelvis.clone().multiply(new Quaternion().slerp(spine, k / 3))
        // The head stays level.
        const head = turn((tip + bend) * 0.18, round * 0.6, roll * 0.4)
        turns[4] = turns[3]!.clone().slerp(head, 0.6)
        turns[5] = head
        ;[6, 10].forEach((bone, side) => {
            const raised = typeof lift === 'number' ? lift : lift[side]!
            turns[bone] = turns[3]!.clone().multiply(turn(0, 0, (side ? -1 : 1) * raised))
            const at = placeOf(turns, hip, bone + 1),
                [upper, fore] = [from[bone + 2]!, from[bone + 3]!],
                [middle, end] = joint(at, new Vector3(...hands[side]!), upper.length(), fore.length(), new Vector3(...elbow[side]!)),
                way = palm?.[side]
            turns[bone + 1] = aim(turns[bone], upper, middle.clone().sub(at))
            turns[bone + 2] = aim(turns[bone + 1]!, fore, end.clone().sub(middle))
            turns[bone + 3] = way ? aim(turns[bone + 2]!, fore, new Vector3(...way)) : turns[bone + 2]!.clone()
        })
        ;[14, 17].forEach((bone, side) => {
            const at = placeOf(turns, hip, bone),
                [upper, lower] = [from[bone + 1]!, from[bone + 2]!],
                [middle, end] = joint(at, new Vector3(...feet[side]!), upper.length(), lower.length(), new Vector3(...knee))
            turns[bone] = aim(turns[0]!, upper, middle.clone().sub(at))
            turns[bone + 1] = aim(turns[bone], lower, end.clone().sub(middle))
            turns[bone + 2] = turn(0, side ? -0.12 : 0.12, 0)
        })
        return { turns, hip }
    }
}

/** Across the table the corners of the body and then its neck, down it every moment of every pose. */
export function poseTable(body: Body) {
    const { count, place, normal, bones, weights } = body,
        rest = body.rest.map(p => new Vector3(...p)),
        from = rest.map((bone, i) => (i ? bone.clone().sub(rest[parent[i]!]!) : bone.clone())),
        pose = poser(rest, from)
    const wide = count + 1,
        rows = habits.length * steps * frames,
        data = new Int16Array(wide * rows * 4),
        /** Three rows of four for each bone: turned, and then moved. */
        moves = new Float32Array(bonesN * 12),
        matrix = new Matrix4(),
        at = Array.from({ length: bonesN }, () => new Vector3())

    function write(row: number, turns: Quaternion[], hip: Vector3) {
        for (let b = 0; b < bonesN; b++) {
            const up = parent[b]!,
                middle = at[b]!
            if (b) middle.copy(from[b]!).applyQuaternion(turns[up]!).add(at[up]!)
            else middle.copy(hip)
            const e = matrix.makeRotationFromQuaternion(turns[b]!).elements,
                { x, y, z } = rest[b]!
            for (let c = 0; c < 3; c++) {
                const k = b * 12 + c * 4,
                    [i, j, l] = [e[c]!, e[4 + c]!, e[8 + c]!]
                moves[k] = i
                moves[k + 1] = j
                moves[k + 2] = l
                moves[k + 3] = middle.getComponent(c) - i * x - j * y - l * z
            }
        }
        let o = row * wide * 4
        const share = unit / 255
        for (let i = 0; i < count; i++, o += 4) {
            const x = place[3 * i]!,
                y = place[3 * i + 1]!,
                z = place[3 * i + 2]!,
                nx = normal[3 * i]!,
                ny = normal[3 * i + 1]!,
                nz = normal[3 * i + 2]!
            let px = 0,
                py = 0,
                pz = 0,
                qx = 0,
                qy = 0,
                qz = 0
            for (let c = 0; c < 4; c++) {
                const g = weights[4 * i + c]!
                if (!g) break
                const k = bones[4 * i + c]! * 12,
                    [a, b, d] = [moves[k]! * g, moves[k + 1]! * g, moves[k + 2]! * g],
                    [e, f, h] = [moves[k + 4]! * g, moves[k + 5]! * g, moves[k + 6]! * g],
                    [l, m, n] = [moves[k + 8]! * g, moves[k + 9]! * g, moves[k + 10]! * g]
                px += a * x + b * y + d * z + moves[k + 3]! * g
                py += e * x + f * y + h * z + moves[k + 7]! * g
                pz += l * x + m * y + n * z + moves[k + 11]! * g
                qx += a * nx + b * ny + d * nz
                qy += e * nx + f * ny + h * nz
                qz += l * nx + m * ny + n * nz
            }
            data[o] = px * share
            data[o + 1] = py * share
            data[o + 2] = pz * share
            data[o + 3] = foldNormal(qx, qy, qz)
        }
        // The last column holds the neck, about which the head turns.
        const neck = at[4]!
        data[o] = neck.x * unit
        data[o + 1] = neck.y * unit
        data[o + 2] = neck.z * unit
    }

    const between = Array.from({ length: bonesN }, () => new Quaternion()),
        hip = new Vector3()
    habits.forEach(([calm, lively], k) => {
        const a = pose(calm),
            first = k * steps * frames
        write(first, a.turns, a.hip)
        // At rest nothing moves, so all its moments are the same.
        for (let f = 1; f < frames; f++) data.copyWithin((first + f) * wide * 4, first * wide * 4, (first + 1) * wide * 4)
        for (let f = 0; f < frames; f++) {
            const b = pose(lively(f / frames))
            for (let level = 1; level < steps; level++) {
                const t = level / (steps - 1)
                between.forEach((q, i) => q.slerpQuaternions(a.turns[i]!, b.turns[i]!, t))
                write(first + level * frames + f, between, hip.lerpVectors(a.hip, b.hip, t))
            }
        }
    })
    const texture = new DataTexture(data, wide, rows, RGBAIntegerFormat, ShortType)
    texture.internalFormat = 'RGBA16I'
    texture.minFilter = texture.magFilter = NearestFilter
    texture.needsUpdate = true
    return texture
}
