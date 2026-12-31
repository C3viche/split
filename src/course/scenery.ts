/** Builds what a course looks like: land, road, bridges, trees, buildings and landmarks. */
import {
    BoxGeometry,
    BufferGeometry,
    Color,
    CylinderGeometry,
    DoubleSide,
    Float32BufferAttribute,
    Group,
    InstancedMesh,
    Mesh,
    Object3D,
    Vector3,
    type Material,
    type MeshStandardMaterial,
} from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import type { Kit, Landmark } from './catalog'
import { depthOnly, edgePaint, landPaint, Paints, roadPaint, toned, type Seen } from './paint'
import { gates, ground, palettes, lane, road as roadColors, tones, type Pair } from './palette'
import type { Shaped, Shapes } from './shapes'
import type { Terrain } from './terrain'
import { thingsOf, type Crowd } from './things'

/** A landmark that turns to glass while it is in front of the runner. */
interface Famous {
    mesh: Mesh
    veil: Mesh
    paint: MeshStandardMaterial
    clear: number
    reach: number
    top: number
}
export interface Scenery {
    group: Group
    land: Mesh
    crowds: Crowd[]
    famous: Famous[]
    theme: (dark: boolean) => void
    dispose: () => void
}
export interface Built {
    mark: Landmark
    shape: Shaped
}

export function sceneryOf(terrain: Terrain, built: Built[], kit: Kit, shapes: Shapes, done: Color, seen: Seen): Scenery {
    const { course, afloat, road, pieces, grid, over, spans, at, side, groundAt, edge } = terrain
    const obstacles = !!course.obstacles?.length
    const paints = new Paints(seen),
        palette = palettes[course.look],
        group = new Group(),
        helper = new Object3D()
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
                kinds.push(kind === 2 && (afloat || gap[n]! > 0.8 || bare[n]) ? 1 : 0, gap[n]!, kind === 6 || kind === 5 ? 1 : 0)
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
            spread: number[] = [],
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
            spread.push(-right.x * half, 0, -right.z * half, right.x * half, 0, right.z * half)
            if (i < steps) faces.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2)
        }
        // Inside a tight corner the edge runs backwards. Those pieces are turned over, or they would look like shadows.
        for (let f = 0; f < faces.length; f += 3) {
            const [a, b, c] = [faces[f]! * 3, faces[f + 1]! * 3, faces[f + 2]! * 3]
            const up =
                (position[b + 2]! - position[a + 2]!) * (position[c]! - position[a]!) -
                (position[b]! - position[a]!) * (position[c + 2]! - position[a + 2]!)
            if (up < 0) [faces[f + 1], faces[f + 2]] = [faces[f + 2]!, faces[f + 1]!]
        }
        const strip = put(mesh({ position: [position, 3], along: [along, 1], spread: [spread, 3] }, faces), material)
        strip.receiveShadow = true
        // An obstacle course is drawn wider than it is, from far away. That is outside of what the mesh was measured from.
        strip.frustumCulled = !obstacles
    }

    /** Banks under both edges of the road, for where the land beside it is lower. */
    function buildBanks() {
        const steps = pieces * 3,
            position: number[] = [],
            faces: number[] = [],
            right = new Vector3(),
            point = new Vector3()
        for (let i = 0; i <= steps; i++) {
            const place = i / steps,
                deep = over[Math.round(place * pieces)] ? 0 : 1.6
            side(place, right)
            at(place, point)
            for (const way of [-0.6, 0.6]) {
                const x = point.x + right.x * way,
                    z = point.z + right.z * way
                position.push(x, point.y + 0.04, z, x + right.x * way * deep * 0.75, point.y + 0.04 - deep, z + right.z * way * deep * 0.75)
            }
            const n = i * 4
            if (i < steps) for (const a of [n, n + 2]) faces.push(a, a + 1, a + 4, a + 1, a + 5, a + 4)
        }
        put(mesh({ position: [position, 3] }, faces), paints.matte(palette.wood, { side: DoubleSide })).receiveShadow = true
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
            new InstancedMesh(
                paints.keep(new BoxGeometry(0.95, 1, 0.22).translate(0, -0.5, 0)),
                paints.matte(palette.tower, { flatShading: true }),
                piers.length,
            ),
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
        for (const { mark, shape } of built) {
            const { geometry, zones } = shape
            const paint = toned(
                paints,
                zones.map(zone => tones[zone] ?? palette.tower),
            )
            const model = new Mesh(geometry, paint)
            model.castShadow = model.receiveShadow = true
            const turn = ((90 - mark.bearing) * Math.PI) / 180 + Math.atan2(course.frame.sin, course.frame.cos)
            if (mark.kind === 'bridge' && afloat) {
                // Swum under, at its own size. Its cables would hardly show at their true width.
                const { x, z } = terrain.onMap(mark),
                    long = mark.real / course.unit
                if (terrain.nearest(x, z).far > edge) continue
                model.scale.set(long, long, long * 1.6)
                model.position.set(x, 0, z)
                model.rotation.y = turn
                group.add(model)
                continue
            } else if (mark.kind === 'bridge') {
                const span = spans.find(span => span.mark === mark)
                if (!span) continue
                const a = road[span.from]!,
                    b = road[span.to]!,
                    long = a.distanceTo(b) * 1.02,
                    tall = mark.tall ?? 1
                model.position.addVectors(a, b).multiplyScalar(0.5)
                model.position.y += 0.03 - (mark.deck ?? 0) * long * tall
                // Wide enough for the road, which is drawn many times wider than it is.
                model.scale.set(long, long * tall, long * (mark.wide ?? 1.35))
                model.rotation.y = Math.atan2(a.z - b.z, b.x - a.x)
                taken.push({ x: model.position.x, z: model.position.z, room: 2.4 })
            } else {
                let { x, z } = terrain.onMap(mark)
                const { at: beside, far } = terrain.nearest(x, z)
                if (far > edge * 0.7) continue
                // The longest side counts, or a stadium would be as wide as a town.
                const [wide, , deep] = mark.size,
                    most = Math.max(wide, 1, deep),
                    real = (mark.real * most) / course.unit,
                    size = (mark.scale ? real * mark.scale : real + (2.5 + real * 1.2) * Math.min(1, course.unit / 150)) / most,
                    along = { x: Math.cos(turn), z: -Math.sin(turn) }
                // It keeps clear of the road, by how far it reaches in that direction.
                const point = road[beside]!,
                    out = { x: (x - point.x) / (far || 0.01), z: (z - point.z) / (far || 0.01) },
                    lies = Math.abs(out.x * along.x + out.z * along.z),
                    room = 0.9 + (size * (wide * lies + deep * Math.sqrt(1 - Math.min(1, lies ** 2)))) / 2
                if (far < room) {
                    x = point.x + out.x * room
                    z = point.z + out.z * room
                }
                model.scale.setScalar(size)
                model.position.set(x, (groundAt(x, z)?.y ?? 0) - 0.05 - (mark.sunk ?? 0), z)
                model.rotation.y = turn
                // A long building takes a row of circles, not one that would clear the streets around it.
                const short = (Math.min(wide, deep) * size) / 2,
                    reach = (Math.max(wide, deep) * size) / 2 - short,
                    line = wide > deep ? along : { x: -along.z, z: along.x },
                    circles = Math.ceil(reach / short)
                for (let k = -circles; k <= circles; k++) {
                    const far = circles ? (k / circles) * reach : 0
                    taken.push({ x: x + line.x * far, z: z + line.z * far, room: short + 0.35 })
                }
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
                paint,
                clear: 1,
                reach:
                    Math.max(model.scale.x * mark.size[0] * (mark.kind === 'bridge' ? 0.36 : 0.5), (model.scale.z * mark.size[2]) / 2) +
                    0.5,
                top: model.position.y + model.scale.y * mark.size[1],
            })
        }
        return taken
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
    if (afloat) ribbon(0.3, 0.04, roadPaint(paints, lane, done))
    else {
        ribbon(0.62, 0.05, obstacles ? edgePaint(paints, roadColors.outline, 1.7) : edgePaint(paints, roadColors.edge))
        buildBridges()
        if (course.look === 'mountain') buildBanks()
        ribbon(0.5, 0.07, roadPaint(paints, roadColors.surface, done))
    }
    const crowds = thingsOf(terrain, kit, shapes, paints, palette, group, buildLandmarks())
    // Nobody can put an arch where a swim starts. Two buoys mark it.
    if (!afloat) gate(0.0015, gates.start)
    gate(0.9985, gates.finish)
    return { group, land, crowds, famous, theme: dark => paints.theme(dark), dispose: () => paints.dispose() }
}
