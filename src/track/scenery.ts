/** What stands around and is not built by us: trees, and a coach with a stopwatch. */
import {
    BufferAttribute,
    Color,
    DoubleSide,
    InstancedMesh,
    Matrix4,
    Mesh,
    MeshLambertMaterial,
    MeshStandardMaterial,
    Quaternion,
    SRGBColorSpace,
    TextureLoader,
    Vector3,
    type Scene,
    type Texture,
} from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { urlOf } from './files'
import { clearing, speck, type Look } from './look'
import { dice } from './moves'
import { inner, spot } from './oval'
import { placeTrees, treeKinds, type Tree, type TreeKind } from './places'

async function meshesOf(file: string) {
    const { scene } = await new GLTFLoader().loadAsync(urlOf(file)),
        meshes: Mesh[] = []
    scene.updateMatrixWorld(true)
    scene.traverse(part => {
        if (part instanceof Mesh) meshes.push(part as Mesh)
    })
    return meshes
}

/** Draws one kind of tree at all its places. The shape is one unit tall, with its foot on the ground and a zone `trunk` and `crown`. */
export function plant(
    scene: Scene,
    { keep, fades, tint }: Look,
    { geometry, matrixWorld, userData }: Mesh,
    places: Tree[],
    kind: TreeKind,
) {
    const at = geometry.getAttribute('position'),
        index = geometry.getIndex(),
        /** Whether a corner is part of the crown, and how high up it is. */
        leaf = new Float32Array(at.count * 2)
    // Written by the same script as the shapes.
    for (const [name, from, to] of (userData as { zones: [string, number, number][] }).zones)
        for (let i = from * 3; i < to * 3; i++) {
            const corner = index ? index.getX(i) : i
            leaf[corner * 2] = +(name === 'crown')
            leaf[corner * 2 + 1] = at.getY(corner)
        }
    geometry.setAttribute('leaf', new BufferAttribute(leaf, 2))
    const material = keep(new MeshLambertMaterial({ side: DoubleSide }))
    material.onBeforeCompile = shader => {
        Object.assign(shader.uniforms, { uTrunk: tint.trunk, uCrown: tint[kind] })
        shader.vertexShader =
            'attribute vec2 leaf;varying vec2 vLeaf;\n' +
            shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvLeaf=leaf;')
        shader.fragmentShader =
            'uniform vec3 uTrunk,uCrown;varying vec2 vLeaf;\n' +
            shader.fragmentShader
                // The top gets the most of the sky.
                .replace(
                    '#include <color_fragment>',
                    'diffuseColor.rgb=mix(uTrunk,uCrown*mix(.84,1.12,smoothstep(.25,1.,vLeaf.y)),step(.5,vLeaf.x));\n#include <color_fragment>',
                )
                // Crowns are lit softly, trunks have edges. A leaf seen from behind has the light of the crown too.
                .replace(
                    '#include <normal_fragment_begin>',
                    'vec3 normal=vLeaf.x<.5?normalize(cross(dFdx(vViewPosition),dFdy(vViewPosition))):normalize(vNormal);vec3 nonPerturbedNormal=normal;',
                )
    }
    material.customProgramCacheKey = () => 'tree'
    fades(material)
    const mesh = keep(new InstancedMesh(keep(geometry), material, places.length)),
        chance = dice(41 + places.length),
        matrix = new Matrix4(),
        turned = new Quaternion(),
        up = new Vector3(0, 1, 0),
        color = new Color()
    places.forEach(({ x, z, turn, tall }, i) => {
        const wide = tall * (0.92 + chance() * 0.16)
        matrix.compose(new Vector3(x, -0.1, z), turned.setFromAxisAngle(up, turn), new Vector3(wide, tall, wide))
        mesh.setMatrixAt(i, matrix.multiply(matrixWorld))
        // No two of them have quite the same green.
        const light = 0.9 + chance() * 0.17,
            warm = (chance() - 0.5) * 0.08
        mesh.setColorAt(i, color.setRGB(light * (1 + warm), light, light * (1 - warm)))
    })
    mesh.receiveShadow = true
    mesh.frustumCulled = false
    scene.add(mesh)
    return mesh
}
export async function openTrees(scene: Scene, look: Look, gone: () => boolean): Promise<void> {
    const all = await meshesOf('scenery.glb')
    if (gone()) return
    // A shape without a size would leave a gap where its trees are, so the full shape stands in for it.
    const shapes = all.filter(({ geometry, matrixWorld }) => {
        geometry.computeBoundingBox()
        const { min, max } = geometry.boundingBox!
        return max.y - min.y > 0 && matrixWorld.elements.every(Number.isFinite)
    })
    const trees = placeTrees()
    for (const kind of treeKinds)
        for (const near of [true, false]) {
            const shape = shapes.find(({ name }) => name === (near ? kind : kind + '-far')) ?? shapes.find(({ name }) => name === kind),
                places = trees.filter(tree => tree.kind === kind && tree.near === near)
            if (shape && places.length) plant(scene, look, shape, places, kind).castShadow = true
        }
}

/** The coach stands on the grass a few metres before the finish line and looks at whoever comes down the straight. */
export async function openCoach(scene: Scene, { keep, eye, aim, cut }: Look, room: Texture, gone: () => boolean): Promise<void> {
    const [[mesh], skin] = await Promise.all([meshesOf('coach.glb'), new TextureLoader().loadAsync(urlOf('coach.jpg'))])
    if (!mesh || gone()) return
    keep(skin)
    skin.flipY = false
    skin.colorSpace = SRGBColorSpace
    skin.anisotropy = 8
    const paint = keep(new MeshStandardMaterial({ map: skin, roughness: 0.75, envMap: room, envMapIntensity: 0.2 })),
        { x, z } = spot(-6, inner - 1.7)
    // Whoever films the runner looks past them.
    paint.onBeforeCompile = shader => {
        Object.assign(shader.uniforms, { uEye: { value: eye }, uAim: { value: aim }, uCut: cut })
        shader.vertexShader =
            'varying vec3 vWhere;\n' +
            shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvWhere=(modelMatrix*vec4(position,1.)).xyz;')
        shader.fragmentShader =
            `${clearing}\n${speck}\n` +
            shader.fragmentShader.replace(
                '#include <clipping_planes_fragment>',
                '#include <clipping_planes_fragment>\nif(uCut>0.&&speck(gl_FragCoord.xy)>clear())discard;',
            )
    }
    paint.customProgramCacheKey = () => 'coach'
    keep(mesh.geometry)
    mesh.material = paint
    mesh.castShadow = mesh.receiveShadow = true
    mesh.scale.multiplyScalar(1.8)
    mesh.position.set(x, 0, z)
    mesh.rotation.y = -Math.PI / 2 + 0.3
    scene.add(mesh)
}
