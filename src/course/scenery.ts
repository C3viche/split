/** Builds what a course looks like: land, road, bridges, trees, buildings and landmarks. */
import {
    BoxGeometry,
    BufferGeometry,
    Color,
    ConeGeometry,
    CylinderGeometry,
    DoubleSide,
    ExtrudeGeometry,
    Float32BufferAttribute,
    Group,
    IcosahedronGeometry,
    InstancedMesh,
    Mesh,
    Object3D,
    Shape,
    Vector2,
    Vector3,
    type Material,
    type MeshStandardMaterial,
} from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Landmark } from './catalog'
import { depthOnly, landPaint, Paints, roadPaint, sinking, sinkingShadow, type Seen } from './paint'
import { gates, ground, palettes, road as roadColors, type Pair, type Thing } from './palette'
import { unit, type Terrain } from './terrain'

/** Always the same numbers, so that a course looks the same on every visit. */
function numbers(seed = 7) {
    return () => (seed = (seed * 16807) % 2147483647) / 2147483647
}
const box = (w: number, h: number, d: number, y = 0) => new BoxGeometry(w, h, d).translate(0, y + h / 2, 0)
const cone = (r: number, h: number, y: number) => new ConeGeometry(r, h, 7).translate(0, y + h / 2, 0)
const points = (list: [number, number][]) => list.map(([x, y]) => new Vector2(x, y))

/** Simple shapes, each about one unit high. */
const shapes = {
    round: () => new IcosahedronGeometry(0.4, 1).scale(1, 1.2, 1).translate(0, 0.42, 0),
    fir: () => mergeGeometries([cone(0.34, 0.62, 0.1), cone(0.27, 0.55, 0.42), cone(0.18, 0.5, 0.74)]),
    home: () =>
        new ExtrudeGeometry(
            new Shape(
                points([
                    [-0.3, 0],
                    [0.3, 0],
                    [0.3, 0.4],
                    [0, 0.62],
                    [-0.3, 0.4],
                ]),
            ),
            { depth: 0.75, bevelEnabled: false },
        ).translate(0, 0, -0.37),
    terrace: () => mergeGeometries([box(0.86, 0.34, 0.36), box(0.36, 0.42, 0.8)]),
    tower0: () => box(0.62, 1, 0.62),
    tower1: () => mergeGeometries([box(0.74, 0.55, 0.74), box(0.52, 0.3, 0.52, 0.55), box(0.3, 0.15, 0.3, 0.85)]),
    tower2: () => mergeGeometries([box(0.8, 0.4, 0.6), box(0.46, 0.6, 0.5, 0.4)]),
}

/** A landmark that turns to glass while it is in front of the runner. */
interface Famous {
    mesh: Mesh
    veil: Mesh
    mats: MeshStandardMaterial[]
    clear: number
    reach: number
    top: number
}
export interface Scenery {
    group: Group
    land: Mesh
    famous: Famous[]
    theme: (dark: boolean) => void
    dispose: () => void
}
export interface Built {
    mark: Landmark
    geometry: BufferGeometry
}

export function sceneryOf(terrain: Terrain, built: Built[], house: BufferGeometry | undefined, done: Color, seen: Seen): Scenery {
    const { course, road, pieces, grid, over, spans, at, side, groundAt, edge } = terrain
    const paints = new Paints(seen),
        palette = palettes[course.look],
        random = numbers(),
        group = new Group(),
        helper = new Object3D()
    const solid = (thing: Thing) => sinking(paints.matte(palette[thing], { flatShading: true }), seen)
    const put = (geometry: BufferGeometry, material: Material) => {
        const mesh = new Mesh(paints.keep(geometry), material)
        group.add(mesh)
        return mesh
    }
    const mesh = (attributes: Record<string, [number[], number]>, faces: number[]) => {
        const geometry = new BufferGeometry()
        for (const [name, [values, size]] of Object.entries(attributes))
            geometry.setAttribute(name, new Float32BufferAttribute(values, size))
        geometry.setIndex(faces)
        geometry.computeVertexNormals()
        return geometry
    }

    function buildLand() {
        const { w, h, land, gap, bare } = grid
        const position: number[] = [],
            day: number[] = [],
            night: number[] = [],
            kinds: number[] = [],
            faces: number[] = [],
            color = new Color()
        for (let j = 0; j < h; j++)
            for (let i = 0; i < w; i++) {
                const n = j * w + i,
                    kind = Number(course.kind[n]),
                    pair = palette[ground[kind]!]
                position.push(grid.x(i), land[n]!, grid.z(j))
                color.set(pair[0]).toArray(day, day.length)
                color.set(pair[1]).toArray(night, night.length)
                kinds.push(kind === 2 && (gap[n]! > 0.8 || bare[n]) ? 1 : 0, gap[n]!, kind === 6 || kind === 5 ? 1 : 0)
                if (grid.whole(i, j)) faces.push(n, n + 1, n + w + 1, n, n + w + 1, n + w)
            }
        const paint = landPaint(paints, paints.color(palette.water), paints.color(palette.line), edge)
        const earth = put(mesh({ position: [position, 3], day: [day, 3], night: [night, 3], kinds: [kinds, 3] }, faces), paint)
        earth.receiveShadow = true
        return earth
    }

    /** Where a course uses a street twice, the later pass lies a hair higher. */
    function ribbon(half: number, up: number, material: Material) {
        const steps = pieces * 5,
            position: number[] = [],
            along: number[] = [],
            faces: number[] = [],
            right = new Vector3(),
            point = new Vector3()
        for (let i = 0; i <= steps; i++) {
            const place = i / steps
            side(place, right)
            at(place, point)
            const y = point.y + up + place * 0.03
            position.push(point.x - right.x * half, y, point.z - right.z * half, point.x + right.x * half, y, point.z + right.z * half)
            along.push(place * pieces, place * pieces)
            if (i < steps) faces.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2)
        }
        put(mesh({ position: [position, 3], along: [along, 1] }, faces), material).receiveShadow = true
    }

    /** A slab under every other bridge, and piers down to the water. */
    function buildBridges() {
        const plain = (k: number) => over[k] && !spans.some(({ from, to }) => k >= from && k <= to)
        const position: number[] = [],
            faces: number[] = [],
            piers: { point: Vector3; turn: number }[] = [],
            right = new Vector3(),
            point = new Vector3()
        for (let k = 0; k < pieces; k++) {
            if (!plain(k) && !plain(k + 1)) continue
            for (let part = 0; part < 4; part++) {
                const n = position.length / 3
                for (const place of [(k + part / 4) / pieces, (k + (part + 1) / 4) / pieces]) {
                    side(place, right)
                    at(place, point)
                    for (const [out, down] of [
                        [-0.62, 0],
                        [-0.62, -0.2],
                        [0.62, -0.2],
                        [0.62, 0],
                    ] as const)
                        position.push(point.x + right.x * out, point.y + 0.04 + down, point.z + right.z * out)
                }
                for (const a of [0, 1, 2]) faces.push(n + a, n + a + 1, n + a + 5, n + a, n + a + 5, n + a + 4)
            }
            if (k % 5 === 0 && plain(k)) {
                side(k / pieces, right)
                piers.push({ point: road[k]!, turn: Math.atan2(-right.z, right.x) })
            }
        }
        if (!position.length) return
        put(mesh({ position: [position, 3] }, faces), paints.matte(palette.tower, { side: DoubleSide, flatShading: true })).castShadow =
            true
        const posts = paints.keep(
            new InstancedMesh(paints.keep(box(0.95, 1, 0.22, -1)), paints.matte(palette.tower, { flatShading: true }), piers.length),
        )
        piers.forEach(({ point, turn }, i) => {
            helper.position.set(point.x, point.y - 0.12, point.z)
            helper.rotation.set(0, turn, 0)
            helper.scale.set(1, Math.max(0.1, point.y - 0.02), 1)
            helper.updateMatrix()
            posts.setMatrixAt(i, helper.matrix)
        })
        posts.frustumCulled = false
        posts.castShadow = true
        group.add(posts)
    }

    const famous: Famous[] = []
    /** Real buildings where they stand, stretched like the hills or they would be specks. Answers the room they take. */
    function buildLandmarks() {
        const taken: { x: number; z: number; room: number }[] = []
        for (const { mark, geometry } of built) {
            const look = { side: DoubleSide, flatShading: true }
            const mats = [paints.matte(palette.tower, look), paints.matte(palette.mark, look)]
            geometry.clearGroups()
            const corners = geometry.index?.count ?? 0
            if (mark.detail) {
                geometry.addGroup(0, mark.detail * 3, 0)
                geometry.addGroup(mark.detail * 3, corners - mark.detail * 3, 1)
            }
            const model = new Mesh(geometry, mark.detail ? mats : mats[0])
            model.castShadow = model.receiveShadow = true
            if (mark.kind === 'bridge') {
                const span = spans.find(span => span.mark === mark)
                if (!span) continue
                const a = road[span.from]!,
                    b = road[span.to]!,
                    long = a.distanceTo(b) * 1.02,
                    tall = mark.file === 'tower-bridge' ? 0.8 : 1
                model.position.addVectors(a, b).multiplyScalar(0.5)
                model.position.y += 0.03 - (mark.deck ?? 0) * long * tall
                // Wide enough for the road, which is drawn many times wider than it is.
                model.scale.set(long, long * tall, long * (mark.file === 'tower-bridge' ? 2.7 : 1.35))
                model.rotation.y = Math.atan2(a.z - b.z, b.x - a.x)
                taken.push({ x: model.position.x, z: model.position.z, room: 2.4 })
            } else {
                let { x, z } = terrain.onMap(mark)
                const { at: beside, far } = terrain.nearest(x, z)
                if (far > edge * 0.7) continue
                const size = 2.5 + (mark.real / unit) * 2.2,
                    room = 0.9 + size * Math.max(mark.size[0], mark.size[2]) * 0.55,
                    point = road[beside]!
                if (far < room) {
                    x = point.x + ((x - point.x) / (far || 0.01)) * room
                    z = point.z + ((z - point.z) / (far || 0.01)) * room
                }
                model.scale.setScalar(size)
                model.position.set(x, (groundAt(x, z)?.y ?? 0) - 0.05, z)
                model.rotation.y = ((90 - mark.bearing) * Math.PI) / 180 + Math.atan2(course.frame.sin, course.frame.cos)
                taken.push({ x, z, room })
            }
            const veil = new Mesh(geometry, paints.keep(depthOnly()))
            veil.visible = false
            veil.renderOrder = 3
            model.renderOrder = 4
            model.add(veil)
            group.add(model)
            famous.push({
                mesh: model,
                veil,
                mats,
                clear: 1,
                reach:
                    Math.max(model.scale.x * mark.size[0] * (mark.kind === 'bridge' ? 0.36 : 0.5), (model.scale.z * mark.size[2]) / 2) +
                    0.5,
                top: model.position.y + model.scale.y * mark.size[1],
            })
        }
        return taken
    }

    type Spot = [x: number, y: number, z: number, size: number]
    function many(geometry: BufferGeometry, thing: Thing, spots: Spot[], set: (spot: Spot, i: number) => void) {
        if (!spots.length) return
        const all = paints.keep(new InstancedMesh(geometry, solid(thing), spots.length))
        all.customDepthMaterial = paints.keep(sinkingShadow(seen))
        all.frustumCulled = false
        all.castShadow = all.receiveShadow = true
        spots.forEach((spot, i) => {
            helper.rotation.set(0, 0, 0)
            helper.position.set(spot[0], spot[1] - 0.05, spot[2])
            helper.scale.setScalar(spot[3])
            set(spot, i)
            helper.updateMatrix()
            all.setMatrixAt(i, helper.matrix)
        })
        group.add(all)
    }

    /** Trees and houses by what the map says is there. Which ones, and how high, is made up. */
    function buildThings(taken: ReturnType<typeof buildLandmarks>) {
        const trees: Spot[] = [],
            homes: Spot[] = [],
            terraces: Spot[] = [],
            towers: Spot[][] = [[], [], []]
        const firs = course.look === 'mountain' || course.look === 'forest',
            city = course.look === 'city',
            { step } = grid
        const tries = step * step > 1.2 ? 2 : 1
        for (let j = 0; j < grid.h; j++)
            for (let i = 0; i < grid.w; i++) {
                if (!grid.whole(i, j)) continue
                for (let n = 0; n < tries; n++) {
                    const x = grid.x(i) + random() * step,
                        z = grid.z(j) - random() * step,
                        spot = groundAt(x, z)
                    if (!spot || spot.gap < 1.35 || spot.gap > edge * 0.72 || spot.kind === '2') continue
                    if (taken.some(place => (place.x - x) ** 2 + (place.z - z) ** 2 < place.room ** 2)) continue
                    const { y, gap, kind } = spot
                    if (kind === '1')
                        for (let t = 0; t < (firs ? 3 : 4); t++) {
                            const a = x + (random() - 0.5) * 1.2,
                                b = z + (random() - 0.5) * 1.2,
                                below = groundAt(a, b)
                            if (below && below.gap > 1.15 && below.kind !== '2') trees.push([a, below.y, b, 0.5 + random() * 0.4])
                        }
                    else if (kind === '4') {
                        if (random() > 0.86) continue
                        const tall = random() ** 2.4 * (city ? 4.5 : 3) + 0.7
                        towers[Math.floor(random() * 3)]!.push([x, y, z, tall])
                    } else if (kind === '3') {
                        if (city ? random() < 0.62 : random() < (gap < 4 ? 0.4 : 0.1))
                            (city && random() < 0.75 ? terraces : homes).push([x, y, z, 0.72 + random() * 0.35])
                        else if (random() < 0.06) trees.push([x, y, z, 0.45 + random() * 0.3])
                    } else if (kind === '8') {
                        if (random() < 0.3) trees.push([x, y, z, 0.45 + random() * 0.35])
                    } else if (kind === '0') {
                        if (random() < (firs ? 0.07 : 0.05)) trees.push([x, y, z, 0.45 + random() * 0.35])
                        else if (!city && random() < (gap < 4 ? 0.05 : 0.012)) homes.push([x, y, z, 0.7 + random() * 0.3])
                    }
                }
            }
        many(paints.keep(firs ? shapes.fir() : shapes.round()), 'tree', trees, ([, , , size], i) => {
            helper.rotation.y = i
            helper.scale.setScalar(size * (firs ? 0.95 : 0.8))
        })
        many(house ?? paints.keep(shapes.home()), 'house', homes, ([, , , size], i) => {
            helper.rotation.y = (i % 5) * 0.35 + (i % 2 ? Math.PI / 2 : 0)
            helper.scale.setScalar(size * (house ? 0.8 : 0.85))
        })
        many(paints.keep(shapes.terrace()), 'house', terraces, ([, , , size], i) => {
            helper.rotation.y = ((i % 4) * Math.PI) / 2
            helper.scale.set(size, size * (0.8 + (i % 3) * 0.3), size)
        })
        const kinds = [shapes.tower0, shapes.tower1, shapes.tower2]
        kinds.forEach((shape, k) =>
            many(paints.keep(shape()), 'tower', towers[k]!, ([, , , tall], i) => {
                const wide = 0.8 + (i % 3) * 0.14 + tall * 0.03
                helper.rotation.y = ((i % 2) * Math.PI) / 2
                helper.scale.set(wide, tall, wide)
            }),
        )
    }

    function gate(place: number, pair: Pair) {
        const arch = new Group(),
            paint = paints.matte(pair, { roughness: 0.5 }),
            post = paints.keep(new CylinderGeometry(0.045, 0.045, 2.9, 16))
        for (const x of [-1.05, 1.05]) {
            const pole = new Mesh(post, paint)
            pole.position.set(x, 1.45, 0)
            arch.add(pole)
        }
        const beam = new Mesh(paints.keep(new RoundedBoxGeometry(2.2, 0.42, 0.09, 3, 0.04)), paint)
        beam.position.y = 2.75
        arch.add(beam)
        for (const part of arch.children) part.castShadow = true
        at(place, arch.position)
        const right = side(place)
        arch.rotation.y = -Math.atan2(right.z, right.x)
        group.add(arch)
    }

    const land = buildLand()
    ribbon(0.62, 0.05, paints.matte(roadColors.edge, { side: DoubleSide }))
    buildBridges()
    ribbon(0.5, 0.07, roadPaint(paints, roadColors.surface, done))
    buildThings(buildLandmarks())
    gate(0.0015, gates.start)
    gate(0.9985, gates.finish)
    return { group, land, famous, theme: dark => paints.theme(dark), dispose: () => paints.dispose() }
}
