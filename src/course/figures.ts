/** The athletes, their bikes, and the fuel that stands on the road. */
import {
    AnimationMixer,
    Box3,
    CylinderGeometry,
    Group,
    LatheGeometry,
    Mesh,
    MeshStandardMaterial,
    Object3D,
    SkinnedMesh,
    SphereGeometry,
    SRGBColorSpace,
    TextureLoader,
    Vector2,
    Vector3,
    type AnimationClip,
    type BufferGeometry,
    type Color,
    type MeshStandardMaterialParameters,
    type Texture,
} from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import type { Fuel, RaceSport } from '../data'
import { bikeAt, type Bike } from './bike'
import { athleteFile, fileOf, type Landmark } from './catalog'
import { depthOnly, washed } from './paint'
import { fuelColors } from './palette'
import { shaped, type Shaped } from './shapes'

/** How tall a person of an obstacle race is, in meters: the course is drawn at a scale of one unit to a meter. */
export const personM = 1.76

export interface Model {
    scene: Group
    clips: AnimationClip[]
    skin: Texture
}
/** An athlete's shape and the picture on it. They are two files because the page may not read a picture from inside another file. */
export async function loadAthlete(sport: RaceSport, number: number): Promise<Model> {
    const file = athleteFile(sport, number)
    const [model, skin] = await Promise.all([
        new GLTFLoader().loadAsync(fileOf(file + '.glb')),
        new TextureLoader().loadAsync(fileOf(file + '.jpg')),
    ])
    skin.flipY = false
    skin.colorSpace = SRGBColorSpace
    skin.anisotropy = 8
    return { scene: model.scene, clips: model.animations, skin }
}
export async function loadLandmark({ file, size, zones }: Landmark): Promise<Shaped> {
    const { scene } = await new GLTFLoader().loadAsync(fileOf(`landmarks/${file}.glb`))
    let found: BufferGeometry | undefined
    scene.traverse(part => {
        if (part instanceof Mesh) found = part.geometry as BufferGeometry
    })
    if (!found) throw new Error('Nothing in ' + file)
    return shaped(found, size, zones ?? [['main', 0, Infinity]])
}

export interface Person {
    group: Group
    /** The body inside the group, with its bones, for whatever poses it by hand. */
    body: Object3D
    /** How tall it is in the group's own units, before the group is scaled. */
    height: number
    /** Called after the clips have moved the body, to put the limbs where something else wants them. */
    posed?: () => void
    /** Moves arms and legs. Someone who stops comes to rest: standing, on one foot beside the saddle, or swimming slowly. */
    step: (seconds: number, moving: boolean) => void
    dispose: () => void
}
/** Two of the wheels turn while the rider does, and the cranks go round once for each time the legs do. */
function bikeOf(shape: Bike, add: (shape: BufferGeometry, at: readonly [number, number, number]) => Mesh) {
    add(shape.frame, [0, 0, 0])
    const wheels = [add(shape.wheel, bikeAt.rear), add(shape.wheel, bikeAt.front)],
        crank = add(shape.crank, bikeAt.crank),
        pedals = [1, -1].map(side => ({ side, mesh: add(shape.pedal, [0, 0, 0]) }))
    return (round: number, rolled: number) => {
        const angle = round * Math.PI * 2,
            [, low, middle] = bikeAt.crank
        crank.rotation.x = angle
        for (const wheel of wheels) wheel.rotation.x += rolled
        for (const { side, mesh } of pedals)
            mesh.position.set(side * bikeAt.pedal, low - side * Math.sin(angle) * bikeAt.arm, middle + side * Math.cos(angle) * bikeAt.arm)
    }
}
/** The member wears their athlete's own colors. Everyone else is see-through and has the color they have in all of Split. */
export function personOf({ scene, clips, skin }: Model, bike?: Bike, wash?: Color): Person {
    const group = new Group(),
        body = clone(scene),
        hidden = depthOnly(),
        paints: MeshStandardMaterial[] = []
    const paintOf = (look: MeshStandardMaterialParameters) => {
        const paint = new MeshStandardMaterial({ flatShading: true, ...look })
        if (wash) washed(paint, wash)
        paints.push(paint)
        return paint
    }
    /** Drawn into the depth first, so that the far arm does not show through the chest. */
    const dress = (mesh: Mesh, paint: MeshStandardMaterial, depth?: Mesh) => {
        mesh.material = paint
        mesh.frustumCulled = false
        mesh.castShadow = true
        if (!depth) return
        depth.frustumCulled = false
        depth.renderOrder = 1
        mesh.renderOrder = 2
    }
    const paint = paintOf({ map: skin, roughness: 0.75 })
    body.scale.setScalar(1.9)
    const meshes: SkinnedMesh[] = []
    body.traverse(part => {
        if (part instanceof SkinnedMesh) meshes.push(part as SkinnedMesh)
    })
    for (const mesh of meshes) {
        const depth = wash && new SkinnedMesh(mesh.geometry, hidden)
        depth?.bind(mesh.skeleton, mesh.bindMatrix)
        depth?.position.copy(mesh.position)
        depth?.quaternion.copy(mesh.quaternion)
        depth?.scale.copy(mesh.scale)
        dress(mesh, paint, depth)
        if (depth) mesh.parent?.add(depth)
    }
    group.add(body)
    const height = new Box3().setFromObject(body, true).getSize(new Vector3()).y
    const metal = bike && paintOf({ vertexColors: true, roughness: 0.6 })
    const ride =
        bike &&
        metal &&
        bikeOf(bike, (shape, at) => {
            const part = new Mesh(shape),
                depth = wash && new Mesh(shape, hidden)
            part.position.set(...at)
            dress(part, metal, depth)
            if (depth) part.add(depth)
            group.add(part)
            return part
        })

    const mixer = new AnimationMixer(body),
        action = (name: string) => {
            const clip = clips.find(clip => clip.name === name)
            return clip && mixer.clipAction(clip).play()
        }
    const move = action('move') ?? action('run'),
        rest = action('rest') ?? action('idle'),
        long = move?.getClip().duration ?? 1
    // The clips are moved on by hand. A rider's feet belong to the pedals, so they stop only where the resting pose has them.
    if (move) move.timeScale = 0
    let going = 0,
        time = ride ? 0 : Math.random() * long,
        turning = false
    const person: Person = {
        group,
        body,
        height,
        step(seconds, moving) {
            const next = time + seconds * (rest ? 1 : 0.45 + 0.55 * going)
            if (moving) turning = true
            else if (!ride || next >= long) turning = false
            if (turning || !ride) time = next % long
            else time = 0
            going = Math.min(1, Math.max(0, going + (turning ? 1 : -1) * seconds * 5))
            if (move) move.time = time
            move?.setEffectiveWeight(rest ? going : 1)
            rest?.setEffectiveWeight(1 - going)
            mixer.update(seconds)
            person.posed?.()
            ride?.(time / long, turning ? seconds * 9 : 0)
        },
        dispose() {
            mixer.stopAllAction()
            for (const mesh of meshes) mesh.skeleton.dispose()
            for (const paint of paints) paint.dispose()
            hidden.dispose()
        },
    }
    return person
}

/** A gel, chews or a bottle, as plain shapes without a brand. `keep` is told of all that has to be thrown away. */
export function itemOf(kind: Fuel['kind'], keep: <T extends { dispose: () => void }>(thing: T) => T): Group {
    const group = new Group()
    const paint = (color: string) => keep(new MeshStandardMaterial({ color, roughness: 0.35 }))
    const main = paint(fuelColors[kind])
    const add = (geometry: BufferGeometry, material: MeshStandardMaterial, x = 0, y = 0, z = 0) => {
        const part = new Mesh(keep(geometry), material)
        part.position.set(x, y, z)
        part.castShadow = true
        group.add(part)
        return part
    }
    if (kind === 'gel') {
        const pouch = new SphereGeometry(1, 40, 28),
            corners = pouch.getAttribute('position')
        for (let i = 0; i < corners.count; i++) {
            const x = corners.getX(i),
                y = corners.getY(i),
                z = corners.getZ(i),
                round = Math.hypot(x, z) || 1,
                full = Math.min(1, round * 2.2)
            corners.setXYZ(i, (x / round) * 0.27 * full, y * 0.62, (z / round) * 0.15 * full * (1 - Math.abs(y) ** 5))
        }
        pouch.computeVertexNormals()
        const white = paint(fuelColors.label)
        add(pouch, main)
        add(new RoundedBoxGeometry(0.54, 0.13, 0.04, 2, 0.015), main, 0, 0.62)
        add(new RoundedBoxGeometry(0.54, 0.1, 0.04, 2, 0.015), main, 0, -0.62)
        for (const z of [0.135, -0.135]) add(new RoundedBoxGeometry(0.3, 0.34, 0.06, 3, 0.025), white, 0, 0, z)
    } else if (kind === 'chews')
        for (const [x, y, z, turn] of [
            [-0.27, -0.27, 0, 0.25],
            [0.29, -0.27, 0.06, -0.35],
            [0.02, 0.25, 0.02, 0.6],
        ] as const)
            add(new RoundedBoxGeometry(0.46, 0.46, 0.46, 5, 0.12), main, x, y, z).rotation.y = turn
    else {
        const outline: [number, number][] = [
            [0, -0.62],
            [0.22, -0.62],
            [0.26, -0.58],
            [0.26, 0.18],
            [0.23, 0.3],
            [0.13, 0.4],
            [0.13, 0.46],
        ]
        add(
            new LatheGeometry(
                outline.map(([x, y]) => new Vector2(x, y)),
                36,
            ),
            main,
        )
        add(new CylinderGeometry(0.16, 0.16, 0.16, 32), paint(fuelColors.cap), 0, 0.52)
        add(new CylinderGeometry(0.264, 0.264, 0.34, 36, 1, true), paint(fuelColors.label), 0, -0.18)
    }
    return group
}
