/** The runners, and the fuel that stands on the road. */
import {
    AnimationMixer,
    CylinderGeometry,
    Group,
    LatheGeometry,
    Mesh,
    MeshStandardMaterial,
    SkinnedMesh,
    SphereGeometry,
    SRGBColorSpace,
    TextureLoader,
    Vector2,
    type AnimationClip,
    type BufferGeometry,
    type Color,
    type Texture,
} from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import type { Fuel } from '../data'
import { fileOf, type Landmark } from './catalog'
import { depthOnly, washed } from './paint'
import { fuelColors } from './palette'
import { shaped, type Shaped } from './shapes'

export interface Model {
    scene: Group
    clips: AnimationClip[]
    skin: Texture
}
/** A runner's shape and the picture on it. They are two files because the page may not read a picture from inside another file. */
export async function loadRunner(number: number): Promise<Model> {
    const [model, skin] = await Promise.all([
        new GLTFLoader().loadAsync(fileOf(`runners/${number}.glb`)),
        new TextureLoader().loadAsync(fileOf(`runners/${number}.jpg`)),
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
    /** Moves the legs. Someone who stops walks into standing still. */
    step: (seconds: number, moving: boolean) => void
    dispose: () => void
}
/** The member wears their runner's own colors. Everyone else is see-through and has the color they have in all of Split. */
export function personOf({ scene, clips, skin }: Model, wash?: Color): Person {
    const group = new Group(),
        body = clone(scene),
        paint = new MeshStandardMaterial({ map: skin, flatShading: true, roughness: 0.75 }),
        hidden = depthOnly()
    if (wash) washed(paint, wash)
    body.scale.setScalar(1.9)
    const meshes: SkinnedMesh[] = []
    body.traverse(part => {
        if (part instanceof SkinnedMesh) meshes.push(part as SkinnedMesh)
    })
    for (const mesh of meshes) {
        mesh.material = paint
        mesh.frustumCulled = false
        mesh.castShadow = true
        if (!wash) continue
        // Drawn into the depth first, so that the far arm does not show through the chest.
        const depth = new SkinnedMesh(mesh.geometry, hidden)
        depth.bind(mesh.skeleton, mesh.bindMatrix)
        depth.position.copy(mesh.position)
        depth.quaternion.copy(mesh.quaternion)
        depth.scale.copy(mesh.scale)
        depth.frustumCulled = false
        depth.renderOrder = 1
        mesh.renderOrder = 2
        mesh.parent?.add(depth)
    }
    group.add(body)
    const mixer = new AnimationMixer(body),
        action = (name: string) => {
            const clip = clips.find(clip => clip.name === name)
            return clip && mixer.clipAction(clip).play()
        }
    const run = action('run'),
        idle = action('idle')
    if (run) run.time = Math.random() * 0.6
    let running = 0
    return {
        group,
        step(seconds, moving) {
            running = Math.min(1, Math.max(0, running + (moving ? 1 : -1) * seconds * 5))
            run?.setEffectiveWeight(running)
            idle?.setEffectiveWeight(1 - running)
            mixer.update(seconds)
        },
        dispose() {
            mixer.stopAllAction()
            for (const mesh of meshes) mesh.skeleton.dispose()
            paint.dispose()
            hidden.dispose()
        },
    }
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
