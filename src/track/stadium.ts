/** Draws the stadium: two solid pieces, one of rods, and one of nets and panes. */
import {
    DoubleSide,
    Mesh,
    MeshBasicMaterial,
    MeshDepthMaterial,
    MeshLambertMaterial,
    RGBADepthPacking,
    Vector2,
    type BufferGeometry,
    type IUniform,
    type Material,
    type Scene,
} from 'three'
import { buildStadium } from './buildings'
import { builtNo, builtOf } from './colors'
import { clearing, speck, type Look } from './look'
import { clamp } from './moves'
import { main } from './stands'
import type { Field } from './types'

const vertexHead = `attribute vec2 tone;uniform float uKind,uPixel;flat varying float vTone;varying vec3 vWhere;varying float vShow;
float shown(){return tone.y<.5?1.:tone.y<1.5?1.-uKind:uKind;}`
const fragmentHead = `uniform vec3 uTone[${builtOf.length}];flat varying float vTone;varying float vShow;
${clearing}
${speck}`
interface Code {
    head?: string
    move: string
    body?: string
    color: string
}
/** What belongs to the other field sinks into the ground. */
const sink = (depth: number) => `transformed.y=mix(${depth.toFixed(1)},transformed.y,smoothstep(0.,1.,vShow));`
const solid: Code = {
    move: sink(-0.3),
    // Seats are one long shape: the gaps between them are drawn, and go when they are too small to see.
    body: `
vec3 seats(vec3 c){float x=(vWhere.x-(${main.x0.toFixed(1)})-.85)/10.;float in10=fract(x)*10./.51875,e=fwidth(vWhere.x)/.51875;float f=abs(fract(in10)-.5),see=1.-smoothstep(.25,.8,e);
 float pick=step(.62,fract(sin(dot(vec2(floor(in10)+floor(x)*17.,floor(vWhere.z/.8)),vec2(12.9898,78.233)))*43758.5453));
 c=mix(c,uTone[${builtNo('seat2')}],mix(.38,pick,see));return mix(c,c*.7,smoothstep(.455-e*.5,.455+e*.5,f)*see);}`,
    color: `if(vShow<.02||uCut>0.&&speck(gl_FragCoord.xy)>clear())discard;
diffuseColor.rgb=uTone[int(vTone+.5)];if(int(vTone+.5)==${builtNo('seat')})diffuseColor.rgb=seats(diffuseColor.rgb);`,
}
/** A rod is never drawn thinner than a pixel. It becomes fainter instead, so it does not flicker. */
const rods: Code = {
    head: 'attribute vec3 core;varying float vThin;',
    move: `vec3 off=transformed-core;float thick=length(off),least=.62*uPixel*max(.1,-(modelViewMatrix*vec4(core,1.)).z),wide=max(thick,least);transformed=core+off/thick*wide;vThin=thick/wide;${sink(0)}`,
    body: 'varying float vThin;',
    color: 'diffuseColor=vec4(uTone[int(vTone+.5)],vShow*clear()*smoothstep(.07,.2,vThin)*vThin);if(diffuseColor.a<.01)discard;',
}
/** Threads close up, and from afar the even veil that they add up to. */
const nets: Code = {
    head: 'attribute vec4 mesh;varying vec4 vMesh;',
    move: 'vMesh=mesh;' + sink(0),
    body: `varying vec4 vMesh;
float threads(){vec2 q=vec2(vMesh.x+vMesh.y,vMesh.x-vMesh.y)*.7071,e=max(fwidth(q),vec2(1e-5)),f=abs(fract(q)-.5);float w=vMesh.z;
 vec2 wide=max(vec2(w),e*.9),line=(1.-smoothstep(wide*.5-e*.5,wide*.5+e*.5,.5-f))*(w/wide);float near=1.-smoothstep(.25,.6,max(e.x,e.y));return mix(min(1.,w*2.6),max(line.x,line.y)*1.25,near);}`,
    color: 'float see=vMesh.z>0.?min(1.,threads()*1.5):vMesh.w;diffuseColor=vec4(uTone[int(vTone+.5)],see*vShow*clear());if(diffuseColor.a<.004)discard;',
}

export interface Stadium {
    field: (field: Field) => void
    /** `seconds` since the last frame. */
    update: (seconds: number, still: boolean) => void
}
export function openStadium(scene: Scene, { tint, kind, eye, aim, cut, keep, fades }: Look): Stadium {
    const pixel = { value: 0.001 }
    const shared: Record<string, IUniform> = {
        uTone: { value: builtOf.map(name => tint[name].value) },
        uKind: kind,
        uPixel: pixel,
        uEye: { value: eye },
        uAim: { value: aim },
        uCut: cut,
    }
    function dressed(material: Material, key: string, { head = '', move, body = '', color }: Code) {
        material.onBeforeCompile = shader => {
            Object.assign(shader.uniforms, shared)
            shader.vertexShader =
                `${vertexHead}${head}\n` +
                shader.vertexShader.replace(
                    '#include <begin_vertex>',
                    `#include <begin_vertex>\nvTone=tone.x;vShow=shown();${move}\nvWhere=transformed;`,
                )
            shader.fragmentShader =
                `${fragmentHead}${body}\n` +
                shader.fragmentShader.replace('#include <color_fragment>', color).replace(
                    '#include <lights_fragment_end>',
                    `#include <lights_fragment_end>
// The sun stands behind the main stand: what faces the track gets light back from it.
reflectedLight.indirectDiffuse*=mix(vec3(1.26,1.29,1.33),vec3(1.),abs(dot(normal,(viewMatrix*vec4(0.,1.,0.,0.)).xyz)));`,
                )
        }
        material.customProgramCacheKey = () => 'stadium' + key
        return keep(fades(material))
    }
    const size = new Vector2()
    const add = (geometry: BufferGeometry, material: Material, order = 0) => {
        const mesh = new Mesh(keep(geometry), material)
        mesh.receiveShadow = true
        mesh.renderOrder = order
        mesh.onBeforeRender = (renderer, _, camera) => {
            renderer.getDrawingBufferSize(size)
            pixel.value = 2 / (camera.projectionMatrix.elements[5] * size.y)
        }
        scene.add(mesh)
        return mesh
    }
    const { big, small, wire, veil, dark } = buildStadium()
    const paint = dressed(new MeshLambertMaterial({ flatShading: true }), 'solid', solid)
    // Only the large parts cast a shadow.
    add(big.done(), paint).castShadow = true
    add(small.done(), paint)
    const thin = dressed(new MeshLambertMaterial({ flatShading: true, transparent: true, depthWrite: false }), 'rods', rods),
        cloth = dressed(new MeshLambertMaterial({ side: DoubleSide, transparent: true, depthWrite: false }), 'nets', nets)
    add(wire.done('core', 3), thin, 1)
    // A tent of cloth would be lit from one side only: nets and panes take the light of the sky.
    add(veil.done('mesh', 4), cloth, 2).receiveShadow = false

    // Seen only by the sun: the goals of the field that is shown.
    const ghost = new Mesh(keep(dark.done()), keep(new MeshBasicMaterial({ colorWrite: false, depthWrite: false }))),
        depth = keep(new MeshDepthMaterial({ depthPacking: RGBADepthPacking }))
    depth.onBeforeCompile = shader => {
        shader.uniforms.uKind = kind
        shader.vertexShader =
            'uniform float uKind;attribute vec2 tone;\n' +
            shader.vertexShader.replace(
                '#include <begin_vertex>',
                '#include <begin_vertex>\nif((tone.y<1.5?1.-uKind:uKind)<.5)transformed*=0.;',
            )
    }
    depth.customProgramCacheKey = () => 'goals'
    ghost.customDepthMaterial = depth
    ghost.castShadow = true
    scene.add(ghost)

    let goal = 0
    return {
        field(field) {
            goal = +(field === 'football')
        },
        update(seconds, still) {
            // One sinks into the grass while the other rises.
            const step = still ? 1 : seconds / 0.9
            kind.value += clamp(goal - kind.value, -step, step)
        },
    }
}
