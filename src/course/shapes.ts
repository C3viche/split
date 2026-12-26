/** The shapes of everything that stands beside a road: simple ones made here, and the finer ones from their file. */
import {
    BoxGeometry,
    BufferGeometry,
    ConeGeometry,
    ExtrudeGeometry,
    Float32BufferAttribute,
    IcosahedronGeometry,
    Mesh,
    Shape,
    Vector2,
} from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { fileOf } from './catalog'

/** Each is one unit tall. Its zones are the parts that have a color of their own, counted by `tone` at every corner. */
export interface Shaped {
    geometry: BufferGeometry
    size: [number, number, number]
    zones: string[]
}
export type Shapes = Map<string, Shaped>

const box = (w: number, h: number, d: number, y = 0) => new BoxGeometry(w, h, d).translate(0, y + h / 2, 0)
const cone = (r: number, h: number, y: number) => new ConeGeometry(r, h, 7).translate(0, y + h / 2, 0)
const gable: [number, number][] = [
    [-0.3, 0],
    [0.3, 0],
    [0.3, 0.4],
    [0, 0.62],
    [-0.3, 0.4],
]
const simple: Record<string, () => BufferGeometry> = {
    round: () => new IcosahedronGeometry(0.4, 1).scale(1, 1.2, 1).translate(0, 0.42, 0),
    fir: () => mergeGeometries([cone(0.34, 0.62, 0.1), cone(0.27, 0.55, 0.42), cone(0.18, 0.5, 0.74)]),
    home: () =>
        new ExtrudeGeometry(new Shape(gable.map(([x, y]) => new Vector2(x, y))), { depth: 0.75, bevelEnabled: false }).translate(
            0,
            0,
            -0.37,
        ),
    terrace: () => mergeGeometries([box(0.86, 0.34, 0.36), box(0.36, 0.42, 0.8)]),
    tower0: () => box(0.62, 1, 0.62),
    tower1: () => mergeGeometries([box(0.74, 0.55, 0.74), box(0.52, 0.3, 0.52, 0.55), box(0.3, 0.15, 0.3, 0.85)]),
    tower2: () => mergeGeometries([box(0.8, 0.4, 0.6), box(0.46, 0.6, 0.5, 0.4)]),
}

/** Gives every triangle its own corners, and each of them the number of its zone. */
export function shaped(from: BufferGeometry, size: Shaped['size'], zones: [name: string, from: number, to: number][]): Shaped {
    const geometry = new BufferGeometry(),
        loose = from.index ? from.toNonIndexed() : from,
        position = loose.getAttribute('position'),
        tone = new Float32Array(position.count)
    zones.forEach(([, first, last], i) => tone.fill(i, first * 3, last * 3))
    geometry.setAttribute('position', position)
    geometry.setAttribute('tone', new Float32BufferAttribute(tone, 1))
    return { geometry, size, zones: zones.map(([name]) => name) }
}

/** The finer ones come in one file. Without it the simple ones are enough for a course. */
export async function loadShapes(): Promise<Shapes> {
    const shapes: Shapes = new Map(Object.entries(simple).map(([name, make]) => [name, shaped(make(), [1, 1, 1], [['plain', 0, 1e4]])]))
    const file = await new GLTFLoader().loadAsync(fileOf('objects.glb')).catch(() => undefined)
    file?.scene.traverse(part => {
        if (!(part instanceof Mesh)) return
        // Written by the same script as the shapes.
        const { size, zones } = part.userData as { size: Shaped['size']; zones: Parameters<typeof shaped>[2] }
        shapes.set(part.name, shaped(part.geometry as BufferGeometry, size, zones))
    })
    return shapes
}
