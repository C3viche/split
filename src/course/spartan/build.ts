/**
 * Obstacles are built from boxes, pipes, domes and rings, merged into one mesh for each color. One unit is a meter, the base is at
 * y = 0, and whoever runs it goes toward +x, with lanes side by side along z. Everything is plain shapes: nothing here is a brand.
 */
import {
    BoxGeometry,
    BufferAttribute,
    BufferGeometry,
    CylinderGeometry,
    Euler,
    Group,
    Matrix4,
    Mesh,
    MeshStandardMaterial,
    Quaternion,
    SphereGeometry,
    TorusGeometry,
    Vector3,
} from 'three'

export type V3 = [x: number, y: number, z: number]
/** What the hips of whoever runs it are doing, which decides how the rest of the body is held. */
export type Pose = 'run' | 'climb' | 'hang' | 'crawl' | 'carry' | 'throw' | 'pull' | 'wade' | 'jump'
/** Where the hips go: along, up, across, and the pose there. A standing adult's hips are about 0.95 m high, hanging they are 1 m below the hands, crawling 0.25 m. */
export type Step = [x: number, y: number, z: number, pose: Pose]
export const colorKeys = ['frame', 'panel', 'rope', 'metal', 'ground', 'water', 'accent'] as const
export type ColorKey = (typeof colorKeys)[number]
export type Colors = Record<ColorKey, string>

export const D = Math.PI / 180
export const lanesZ = (n: number, pitch: number) => Array.from({ length: n }, (_, i) => (i - (n - 1) / 2) * pitch)

export interface Builder {
    /** A centered box. `rot` is an Euler angle in radians. */
    box: (key: ColorKey, pos: V3, size: V3, rot?: V3) => void
    /** A square bar from one end to the other. */
    bar: (key: ColorKey, a: V3, b: V3, thick?: number, thick2?: number) => void
    /** A round pipe from one end to the other. */
    pipe: (key: ColorKey, a: V3, b: V3, radius?: number, sides?: number) => void
    /** An upright cylinder, or one lying down along x or z. */
    cyl: (key: ColorKey, pos: V3, radius: number, height: number, axis?: 'x' | 'y' | 'z', sides?: number) => void
    sph: (key: ColorKey, pos: V3, radius: number, w?: number, h?: number, squash?: number) => void
    /** The upper half of a sphere, standing on the ground at `pos`. */
    dome: (key: ColorKey, pos: V3, radius: number, squash?: number, w?: number, h?: number) => void
    /** A ring in the x-y plane, unless turned. */
    ring: (key: ColorKey, pos: V3, big: number, small: number, rot?: V3) => void
    /** A flat net: lines along `v` for each step of `u`, and along `u` for each step of `v`. */
    net: (key: ColorKey, a: V3, u: V3, v: V3, nu: number, nv: number, thick?: number) => void
    /** A finished shape in the obstacle's own coordinates. */
    raw: (key: ColorKey, geometry: BufferGeometry) => void
    bell: (x: number, y: number, z: number) => void
    flag: (x: number, z: number, height?: number, cloth?: ColorKey) => void
    build: (colors: Colors, off?: [number, number]) => Group
}

export function kit(): Builder {
    const buckets = Object.fromEntries(colorKeys.map(key => [key, [] as BufferGeometry[]])) as Record<ColorKey, BufferGeometry[]>
    const m4 = new Matrix4(),
        eu = new Euler(),
        p = new Vector3(),
        s = new Vector3(),
        up = new Vector3(0, 1, 0),
        dir = new Vector3()
    const cache = new Map<string, BufferGeometry>()
    const unit = (name: string, make: () => BufferGeometry) => {
        let found = cache.get(name)
        if (!found) cache.set(name, (found = make().toNonIndexed()))
        return found
    }
    const cube = () => unit('box', () => new BoxGeometry(1, 1, 1))
    const cylinder = (sides: number) => unit('cyl' + sides, () => new CylinderGeometry(1, 1, 1, sides, 1))
    const ball = (w: number, h: number) => unit(`sph${w}x${h}`, () => new SphereGeometry(1, w, h))
    const put = (key: ColorKey, geometry: BufferGeometry, pos: V3, quat: Quaternion, scale: V3) => {
        const g = geometry.clone()
        g.applyMatrix4(m4.compose(p.set(...pos), quat, s.set(...scale)))
        buckets[key].push(g)
    }
    const turned = (rot: V3) => new Quaternion().setFromEuler(eu.set(...rot))
    const between = (a: V3, b: V3) => {
        dir.set(b[0] - a[0], b[1] - a[1], b[2] - a[2])
        const length = dir.length()
        return {
            length,
            middle: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2] as V3,
            turn: new Quaternion().setFromUnitVectors(up, dir.normalize()),
        }
    }
    const api: Builder = {
        box: (key, pos, size, rot = [0, 0, 0]) => put(key, cube(), pos, turned(rot), size),
        bar(key, a, b, thick = 0.08, thick2 = thick) {
            const { length, middle, turn } = between(a, b)
            put(key, cube(), middle, turn, [thick, length, thick2])
        },
        pipe(key, a, b, radius = 0.04, sides = 5) {
            const { length, middle, turn } = between(a, b)
            put(key, cylinder(sides), middle, turn, [radius, length, radius])
        },
        cyl(key, pos, radius, height, axis = 'y', sides = 8) {
            const rot: V3 = axis === 'x' ? [0, 0, Math.PI / 2] : axis === 'z' ? [Math.PI / 2, 0, 0] : [0, 0, 0]
            put(key, cylinder(sides), pos, turned(rot), [radius, height, radius])
        },
        sph: (key, pos, radius, w = 7, h = 5, squash = 1) => put(key, ball(w, h), pos, new Quaternion(), [radius, radius * squash, radius]),
        dome(key, pos, radius, squash = 0.5, w = 8, h = 3) {
            const g = unit(`dome${w}x${h}`, () => new SphereGeometry(1, w, h, 0, Math.PI * 2, 0, Math.PI / 2))
            put(key, g, pos, new Quaternion(), [radius, radius * squash, radius])
        },
        ring(key, pos, big, small, rot = [0, 0, 0]) {
            put(
                key,
                unit(`tor${big}_${small}`, () => new TorusGeometry(big, small, 3, 8)),
                pos,
                turned(rot),
                [1, 1, 1],
            )
        },
        net(key, a, u, v, nu, nv, thick = 0.025) {
            for (let i = 0; i <= nu; i++) {
                const o: V3 = [a[0] + (u[0] * i) / nu, a[1] + (u[1] * i) / nu, a[2] + (u[2] * i) / nu]
                api.bar(key, o, [o[0] + v[0], o[1] + v[1], o[2] + v[2]], thick)
            }
            for (let j = 0; j <= nv; j++) {
                const o: V3 = [a[0] + (v[0] * j) / nv, a[1] + (v[1] * j) / nv, a[2] + (v[2] * j) / nv]
                api.bar(key, o, [o[0] + u[0], o[1] + u[1], o[2] + u[2]], thick)
            }
        },
        raw: (key, geometry) => buckets[key].push(geometry.index ? geometry.toNonIndexed() : geometry),
        bell(x, y, z) {
            api.pipe('metal', [x, y + 0.5, z], [x, y + 0.14, z], 0.012, 4)
            api.cyl('accent', [x, y + 0.08, z], 0.11, 0.16, 'y', 8)
            api.sph('accent', [x, y + 0.02, z], 0.045, 5, 3)
        },
        flag(x, z, height = 1.8, cloth = 'accent') {
            api.pipe('metal', [x, 0, z], [x, height, z], 0.014, 4)
            api.box(cloth, [x + 0.18, height - 0.14, z], [0.36, 0.26, 0.01])
        },
        build(colors, off = [0, 0]) {
            const group = new Group(),
                materials: Partial<Record<ColorKey, MeshStandardMaterial>> = {}
            let triangles = 0
            for (const key of colorKeys) {
                const list = buckets[key]
                if (!list.length) continue
                let n = 0
                for (const g of list) n += g.attributes.position!.count
                const pos = new Float32Array(n * 3),
                    nor = new Float32Array(n * 3)
                let o = 0
                for (const g of list) {
                    pos.set(g.attributes.position!.array, o)
                    nor.set(g.attributes.normal!.array, o)
                    o += g.attributes.position!.count * 3
                }
                const geometry = new BufferGeometry()
                geometry.setAttribute('position', new BufferAttribute(pos, 3))
                geometry.setAttribute('normal', new BufferAttribute(nor, 3))
                geometry.translate(-off[0], 0, -off[1])
                geometry.computeBoundingSphere()
                const water = key === 'water'
                const material = new MeshStandardMaterial({
                    color: colors[key],
                    roughness: water ? 0.35 : 0.85,
                    metalness: key === 'metal' ? 0.25 : 0,
                    transparent: water,
                    opacity: water ? 0.78 : 1,
                    depthWrite: !water,
                })
                materials[key] = material
                const mesh = new Mesh(geometry, material)
                mesh.name = key
                mesh.castShadow = !water
                mesh.receiveShadow = true
                group.add(mesh)
                triangles += n / 3
            }
            group.userData = { triangles, materials }
            return group
        },
    }
    return api
}

/** One obstacle: how it is drawn, and where the hips of whoever runs it go. */
export interface Model {
    build: (b: Builder) => void
    path: () => Step[]
}

// ---- Pieces that several obstacles share.
export function step(b: Builder, x: number, z: number, w = 1.0, h = 0.4, d = 0.7) {
    b.box('frame', [x, h / 2, z], [d, h, w])
}
/** A plain wall with its feet: panel, cap and two diagonal braces behind. Its face is toward -x and its braces at +x. */
export function wall(b: Builder, x: number, z: number, w: number, h: number, { thick = 0.1, brace = true } = {}) {
    b.box('panel', [x, h / 2, z], [thick, h, w])
    b.box('frame', [x, h + 0.04, z], [thick + 0.1, 0.08, w + 0.1])
    for (const dz of [-w / 2 + 0.25, 0, w / 2 - 0.25]) b.box('frame', [x, h / 2, z + dz], [thick + 0.05, h, 0.09])
    if (brace) for (const dz of [-w / 2 + 0.2, w / 2 - 0.2]) b.bar('frame', [x + 0.05, h * 0.9, z + dz], [x + h * 0.8, 0, z + dz], 0.09)
}
/** Points along x for a run-in. */
export const runTo = (x0: number, x1: number, y = 1.0, z = 0, n = 2): Step[] =>
    Array.from({ length: n }, (_, i) => [x0 + ((x1 - x0) * i) / n, y, z, 'run'])
export const over = (x: number, peak: number, z = 0, pose: Pose = 'jump'): Step[] => [
    [x - 0.9, 1.0, z, 'run'],
    [x, peak, z, pose],
    [x + 0.9, 1.0, z, 'run'],
]

// shared by Beater and Monkey bars: the frame of two lanes, start step and bell. top = height of the bars.
export function overheadFrame(b: Builder, L: number, lanes: number, top: number) {
    const zs = lanesZ(lanes, 1.3)
    const edge = zs[zs.length - 1]! + 0.75
    for (const z of [...zs.map(z => z - 0.65), edge])
        for (const x of [-L / 2 + 0.6, 0, L / 2 - 0.6]) b.pipe('metal', [x, 0, z], [x, top + 0.45, z], 0.05)
    for (const z of [...zs.map(z => z - 0.65), edge]) b.pipe('metal', [-L / 2 + 0.6, top + 0.45, z], [L / 2 - 0.6, top + 0.45, z], 0.05)
    for (const x of [-L / 2 + 0.6, L / 2 - 0.6]) b.pipe('metal', [x, top + 0.45, zs[0]! - 0.65], [x, top + 0.45, edge], 0.05)
    for (const z of zs) {
        step(b, -L / 2 + 0.2, z, 1.0, 0.55, 0.6)
        b.bell(L / 2 - 0.15, top - 0.5, z)
    }
    return zs
}
