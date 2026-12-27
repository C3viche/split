/** A road bike in metres, from plain shapes. Forward is along z, up along y, and the chain is on the -x side. */
import {
    BoxGeometry,
    BufferGeometry,
    CatmullRomCurve3,
    Color,
    CylinderGeometry,
    ExtrudeGeometry,
    Float32BufferAttribute,
    LatheGeometry,
    Matrix4,
    RingGeometry,
    Shape,
    TorusGeometry,
    TubeGeometry,
    Vector2,
    Vector3,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { bikeColors as colors } from './palette'

type Point = [x: number, y: number, z: number]
/** Where its moving parts go, and how far a pedal is from the middle of the crank and from the frame. */
export const bikeAt = {
    rear: [0, 0.34, -0.41],
    front: [0, 0.34, 0.585],
    crank: [0, 0.27, 0],
    arm: 0.17,
    pedal: 0.105,
} as const

/** Shapes put together into one, with their colors in its corners. */
function parts() {
    const list: BufferGeometry[] = []
    const add = (from: BufferGeometry, color: string) => {
        const shape = new BufferGeometry(),
            position = (from.index ? from.toNonIndexed() : from).getAttribute('position'),
            paint = new Color(color).toArray()
        shape.setAttribute('position', position)
        shape.setAttribute('color', new Float32BufferAttribute(Array.from({ length: position.count }, () => paint).flat(), 3))
        list.push(shape)
    }
    return {
        add,
        /** From one point to another. `flat` is how wide it is for its depth. */
        tube: (from: Point, to: Point, start: number, end: number, color: string, flat = 1, sides = 8) => {
            const a = new Vector3(...from),
                way = new Vector3(...to).sub(a),
                y = way.clone().normalize(),
                x = new Vector3(1, 0, 0).addScaledVector(y, -y.x).normalize()
            const shape = new CylinderGeometry(end, start, way.length(), sides).scale(flat, 1, 1)
            shape.applyMatrix4(new Matrix4().makeBasis(x, y, x.clone().cross(y)))
            add(shape.translate(...a.addScaledVector(way, 0.5).toArray()), color)
        },
        pipe: (points: Point[], thick: number, color: string, steps: number) => {
            add(new TubeGeometry(new CatmullRomCurve3(points.map(point => new Vector3(...point))), steps, thick, 6), color)
        },
        disc: (radius: number, wide: number, [x, y, z]: Point, color: string, sides: number) => {
            add(new CylinderGeometry(radius, radius, wide, sides).rotateZ(Math.PI / 2).translate(x, y, z), color)
        },
        done: () => mergeGeometries(list),
    }
}

function frameShape() {
    const { add, tube, pipe, disc, done } = parts(),
        { frame, grip, metal, white, accent, rim } = colors
    const crank: Point = [0, 0.27, 0],
        low: Point = [0, 0.71, 0.473],
        high: Point = [0, 0.845, 0.432]
    // Down tube, top tube, seat tube, head and seat post.
    tube(crank, low, 0.031, 0.027, frame, 0.72)
    tube([0, 0.765, -0.145], [0, 0.812, 0.442], 0.017, 0.023, frame, 0.85)
    tube(crank, [0, 0.8, -0.17], 0.024, 0.019, frame, 0.62)
    tube([0, 0.69, 0.479], high, 0.024, 0.021, frame)
    tube([0, 0.79, -0.167], [0, 0.915, -0.203], 0.0135, 0.0125, grip, 0.8)
    tube([0, 0.695, 0.476], [0, 0.735, 0.466], 0.032, 0.026, frame, 1.1)
    disc(0.026, 0.075, crank, grip, 12)
    const saddle: [number, number][] = [
        [0, 0.14],
        [0.018, 0.12],
        [0.024, 0.03],
        [0.062, -0.08],
        [0.066, -0.125],
        [0.03, -0.14],
        [-0.03, -0.14],
        [-0.066, -0.125],
        [-0.062, -0.08],
        [-0.024, 0.03],
        [-0.018, 0.12],
    ]
    const seat = new ExtrudeGeometry(new Shape(saddle.map(([x, z]) => new Vector2(x, z))), {
        depth: 0.022,
        bevelSize: 0.006,
        bevelThickness: 0.006,
        bevelSegments: 1,
    })
    add(seat.rotateX(Math.PI / 2).translate(0, 0.937, -0.195), grip)
    // Stem and bars.
    tube(high, [0, 0.905, 0.414], 0.018, 0.018, grip)
    tube([0, 0.9, 0.41], [0, 0.925, 0.462], 0.017, 0.0165, grip)
    pipe(
        [
            [-0.2, 0.925, 0.462],
            [-0.1, 0.928, 0.462],
            [0, 0.925, 0.462],
            [0.1, 0.928, 0.462],
            [0.2, 0.925, 0.462],
        ],
        0.0125,
        grip,
        8,
    )
    for (const s of [1, -1]) {
        // The stays, the fork, and two stripes along the frame.
        tube([s * 0.018, 0.27, -0.02], [s * 0.062, 0.34, -0.41], 0.011, 0.0075, frame)
        tube([s * 0.012, 0.715, -0.143], [s * 0.062, 0.345, -0.405], 0.0085, 0.007, frame)
        tube([s * 0.03, 0.7, 0.476], [s * 0.052, 0.34, 0.585], 0.0165, 0.0085, frame, 0.6)
        tube([s * 0.0205, 0.4, 0.137], [s * 0.019, 0.62, 0.375], 0.0075, 0.0075, white, 0.25, 4)
        tube([s * 0.0195, 0.388, 0.147], [s * 0.018, 0.608, 0.385], 0.0075, 0.0075, accent, 0.25, 4)
        tube([s * 0.0145, 0.789, 0.16], [s * 0.0185, 0.806, 0.36], 0.006, 0.006, accent, 0.3, 4)
        // Drops, hoods and levers.
        pipe(
            [
                [s * 0.19, 0.926, 0.462],
                [s * 0.202, 0.924, 0.49],
                [s * 0.205, 0.905, 0.535],
                [s * 0.208, 0.86, 0.552],
                [s * 0.21, 0.815, 0.53],
                [s * 0.212, 0.797, 0.48],
                [s * 0.213, 0.795, 0.42],
            ],
            0.0125,
            grip,
            16,
        )
        tube([s * 0.203, 0.932, 0.49], [s * 0.203, 0.956, 0.565], 0.0165, 0.015, grip)
        tube([s * 0.203, 0.95, 0.56], [s * 0.203, 0.99, 0.578], 0.016, 0.011, grip)
        tube([s * 0.206, 0.94, 0.577], [s * 0.212, 0.835, 0.592], 0.008, 0.005, metal, 0.6, 5)
    }
    // Bottle, gears and chain.
    tube([0, 0.395, 0.085], [0, 0.53, 0.225], 0.034, 0.034, rim, 1, 10)
    tube([0, 0.53, 0.225], [0, 0.548, 0.244], 0.022, 0.018, white)
    disc(0.045, 0.03, [-0.035, 0.34, -0.41], metal, 14)
    tube([-0.045, 0.3, -0.4], [-0.045, 0.235, -0.375], 0.012, 0.012, grip, 0.6, 5)
    tube([-0.045, 0.365, -0.005], [-0.045, 0.383, -0.41], 0.0035, 0.0035, metal, 1, 4)
    tube([-0.045, 0.175, -0.005], [-0.045, 0.225, -0.375], 0.0035, 0.0035, metal, 1, 4)
    return done()
}

function wheelShape() {
    const { add, tube, disc, done } = parts(),
        { tyre, rim, white, metal } = colors
    add(new TorusGeometry(0.327, 0.0135, 6, 36).rotateY(Math.PI / 2), tyre)
    const outline: [number, number][] = [
        [0.318, 0.0095],
        [0.292, 0.0115],
        [0.262, 0.003],
        [0.262, -0.003],
        [0.292, -0.0115],
        [0.318, -0.0095],
    ]
    add(
        new LatheGeometry(
            outline.map(([r, x]) => new Vector2(r, x)),
            36,
        ).rotateZ(Math.PI / 2),
        rim,
    )
    for (const x of [0.0108, -0.0108]) add(new TorusGeometry(0.306, 0.0022, 3, 36).rotateY(Math.PI / 2).translate(x, 0, 0), white)
    for (let i = 0; i < 18; i++) {
        const a = (i / 18) * Math.PI * 2,
            s = i % 2 ? 1 : -1
        tube(
            [s * 0.026, Math.cos(a + s * 0.3) * 0.018, Math.sin(a + s * 0.3) * 0.018],
            [0, Math.cos(a) * 0.266, Math.sin(a) * 0.266],
            0.0017,
            0.0017,
            metal,
            1,
            3,
        )
    }
    disc(0.017, 0.07, [0, 0, 0], metal, 8)
    disc(0.058, 0.003, [0.03, 0, 0], rim, 18)
    return done()
}

/** At an angle of 0 the left crank points forward. */
function crankShape() {
    const { add, tube, disc, done } = parts(),
        { grip, metal } = colors
    add(new RingGeometry(0.078, 0.1, 28).rotateY(-Math.PI / 2).translate(-0.045, 0, 0), metal)
    disc(0.1, 0.004, [-0.045, 0, 0], grip, 28)
    disc(0.045, 0.007, [-0.047, 0, 0], metal, 10)
    for (const s of [1, -1]) {
        tube([s * 0.058, 0, 0], [s * 0.07, 0, s * bikeAt.arm], 0.015, 0.011, metal, 0.6, 6)
        disc(0.007, 0.05, [s * 0.09, 0, s * bikeAt.arm], metal, 6)
    }
    return done()
}
function pedalShape() {
    const { add, done } = parts()
    add(new BoxGeometry(0.075, 0.014, 0.07), colors.grip)
    return done()
}

export type Bike = Record<'frame' | 'wheel' | 'crank' | 'pedal', BufferGeometry>
export const bikeShape = (): Bike => ({ frame: frameShape(), wheel: wheelShape(), crank: crankShape(), pedal: pedalShape() })
