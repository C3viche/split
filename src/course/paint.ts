/** Materials that follow the theme, and the few changes made to how three.js draws them. */
import {
    Color,
    DoubleSide,
    LinearSRGBColorSpace,
    MeshBasicMaterial,
    MeshDepthMaterial,
    MeshStandardMaterial,
    RGBADepthPacking,
    Vector3,
    type Material,
    type MeshStandardMaterialParameters,
    type WebGLProgramParametersWithUniforms,
} from 'three'
import type { Pair } from './palette'

/** What every shader is told about the view. */
export const seen = () => ({
    /** The color of the page, written after tone mapping. */
    page: { value: new Color() },
    night: { value: 0 },
    /** How far the member has come, in pieces of road. */
    front: { value: 0 },
    eye: { value: new Vector3() },
    goal: { value: new Vector3() },
    /** 1 while whatever hides the runner should sink away. */
    clear: { value: 0 },
})
export type Seen = ReturnType<typeof seen>

/** Colors with a light and a dark form, and all else that has to be thrown away in the end. */
export class Paints {
    private pairs: [Color, Pair][] = []
    private things: { dispose: () => void }[] = []
    private dark = false

    constructor(readonly seen: Seen) {}

    color(pair: Pair, color = new Color()) {
        color.set(pair[+this.dark]!)
        this.pairs.push([color, pair])
        return color
    }
    keep<T extends { dispose: () => void }>(thing: T): T {
        this.things.push(thing)
        return thing
    }
    matte(pair: Pair, more?: MeshStandardMaterialParameters) {
        const material = this.keep(new MeshStandardMaterial({ roughness: 0.85, ...more }))
        this.color(pair, material.color)
        return material
    }
    theme(dark: boolean) {
        this.dark = dark
        for (const [color, pair] of this.pairs) color.set(pair[+dark]!)
    }
    dispose() {
        for (const thing of this.things) thing.dispose()
        this.things = []
        this.pairs = []
    }
}

/** Written to the depth of the picture only, so that what is behind it does not show through something see-through. */
export const depthOnly = () => new MeshBasicMaterial({ colorWrite: false })

const sinks = `#include <begin_vertex>
#ifdef USE_INSTANCING
{vec3 o=(modelMatrix*instanceMatrix*vec4(0.,0.,0.,1.)).xyz;float top=o.y+length(instanceMatrix[1].xyz)*1.3;
vec2 way=uGoal.xz-uEye.xz;float t=clamp(dot(o.xz-uEye.xz,way)/max(dot(way,way),.01),0.,1.03),off=distance(o.xz,uEye.xz+way*t),ray=mix(uEye.y,uGoal.y,min(t,1.));
float r=mix(2.6,1.5,min(t,1.)),hide=uClear*(1.-smoothstep(r+.4,r+.75,off))*smoothstep(ray-1.1,ray-.75,top);transformed*=1.-hide;}
#endif`
/** Trees and houses between the camera and the runner sink away while they are there. */
export function sinking<T extends Material>(material: T, { eye, goal, clear }: Seen): T {
    material.onBeforeCompile = shader => {
        Object.assign(shader.uniforms, { uEye: eye, uGoal: goal, uClear: clear })
        shader.vertexShader =
            'uniform vec3 uEye,uGoal;uniform float uClear;\n' + shader.vertexShader.replace('#include <begin_vertex>', sinks)
    }
    material.customProgramCacheKey = () => 'sinking'
    return material
}
export const sinkingShadow = (seen: Seen) => sinking(new MeshDepthMaterial({ depthPacking: RGBADepthPacking }), seen)

/** One paint for a thing with parts of different colors. Each corner has the number of its part in `tone`. */
export function toned(paints: Paints, pairs: Pair[]) {
    const material = paints.keep(new MeshStandardMaterial({ roughness: 0.85, flatShading: true, side: DoubleSide })),
        tones = pairs.map(pair => paints.color(pair))
    sinking(material, paints.seen)
    const sink = material.onBeforeCompile.bind(material)
    material.onBeforeCompile = (shader, renderer) => {
        sink(shader, renderer)
        shader.uniforms.uTones = { value: tones }
        shader.vertexShader =
            `uniform vec3 uTones[${tones.length}];attribute float tone;varying vec3 vTone;\n` +
            shader.vertexShader.replace('#include <color_vertex>', '#include <color_vertex>\nvTone=uTones[int(tone+.5)];')
        shader.fragmentShader =
            'varying vec3 vTone;\n' +
            shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb*=vTone;')
    }
    material.customProgramCacheKey = () => 'toned' + tones.length
    return material
}

/** The land: contour lines, shores that stay sharp up close, and a fade into the page at its edge. */
export function landPaint(paints: Paints, water: Color, line: Color, edge: number) {
    const material = paints.keep(new MeshStandardMaterial({ roughness: 0.95, envMapIntensity: 0.6 }))
    material.onBeforeCompile = shader => {
        const { page, night } = paints.seen
        Object.assign(shader.uniforms, {
            uWater: { value: water },
            uLine: { value: line },
            uPage: page,
            uNight: night,
            uEdge: { value: edge },
        })
        shader.vertexShader =
            'attribute vec3 kinds,day,night;uniform float uNight;varying vec3 vKind,vTone;varying float vHigh;\n' +
            shader.vertexShader.replace(
                '#include <begin_vertex>',
                '#include <begin_vertex>\nvKind=kinds;vTone=mix(day,night,uNight);vHigh=position.y;',
            )
        shader.fragmentShader =
            'uniform vec3 uWater,uLine,uPage;uniform float uEdge;varying vec3 vKind,vTone;varying float vHigh;\n' +
            shader.fragmentShader
                .replace(
                    '#include <color_fragment>',
                    `vec3 tone=vTone;float up=vHigh/.55,wide=fwidth(up);
float ring=(1.-smoothstep(.5,1.5,abs(fract(up-.5)-.5)/max(wide,.0001)))*(1.-smoothstep(.2,.5,wide))*(1.-vKind.z*.6);
tone=mix(tone*.955,uLine,ring*.8);float soft=max(fwidth(vKind.x),.01);tone=mix(tone,uWater,smoothstep(.5-soft,.5+soft,vKind.x));diffuseColor.rgb=tone;`,
                )
                .replace(
                    '#include <dithering_fragment>',
                    'gl_FragColor.rgb=mix(gl_FragColor.rgb,uPage,smoothstep(uEdge*.5,uEdge*.92,vKind.y));',
                )
    }
    return material
}
/** The color of the page for `landPaint`, which mixes it in after the picture has been turned into screen colors. */
export const setPage = ({ page }: Seen, color: string) => page.value.setStyle(color, LinearSRGBColorSpace)

/** The road. What is done has the member's color, and it ends exactly under the runner, not at the next piece of road. */
export function roadPaint(paints: Paints, pair: Pair, done: Color) {
    const material = paints.matte(pair, { side: DoubleSide, roughness: 0.7 })
    material.onBeforeCompile = shader => {
        Object.assign(shader.uniforms, { uFront: paints.seen.front, uDone: { value: done } })
        shader.vertexShader =
            'attribute float along;varying float vAlong;\n' +
            shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvAlong=along;')
        shader.fragmentShader =
            'uniform float uFront;uniform vec3 uDone;varying float vAlong;\n' +
            shader.fragmentShader.replace(
                '#include <color_fragment>',
                'float soft=max(fwidth(vAlong),1e-5)*.75;diffuseColor.rgb=mix(uDone,diffuseColor.rgb,smoothstep(uFront-soft,uFront+soft,vAlong));',
            )
    }
    return material
}

/** A friend is see-through and washed with their color. */
export function washed(material: MeshStandardMaterial, wash: Color) {
    material.transparent = true
    material.opacity = 0.86
    material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
        shader.uniforms.uWash = { value: wash }
        shader.fragmentShader =
            'uniform vec3 uWash;\n' +
            shader.fragmentShader.replace(
                '#include <map_fragment>',
                '#include <map_fragment>\ndiffuseColor.rgb=mix(uWash,uWash*.5+diffuseColor.rgb*.8,.34);',
            )
    }
}
