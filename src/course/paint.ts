/** Materials that follow the theme, and the few changes made to how three.js draws them. */
import {
    Color,
    DoubleSide,
    LinearSRGBColorSpace,
    MeshBasicMaterial,
    MeshDepthMaterial,
    MeshStandardMaterial,
    RGBADepthPacking,
    ShaderMaterial,
    Vector3,
    type Material,
    type MeshStandardMaterialParameters,
    type WebGLProgramParametersWithUniforms,
} from 'three'
import type { Pair } from './palette'

/** Each thing has a tint of its own, and those that a plainer picture can do without have the darkest. Nobody sees the difference. */
export const thinned: { none: number; all: number; spare: [number, number]; kept: [number, number] } = {
    none: 0.93,
    all: 0.96,
    spare: [0.93, 0.95],
    kept: [0.96, 1],
}

/** What every shader is told about the view. */
export const seen = () => ({
    /** The color of the page, written after tone mapping. */
    page: { value: new Color() },
    night: { value: 0 },
    /** Seconds, for the water. It stands still with reduced motion. */
    time: { value: 0 },
    /** How far the member has come, in pieces of road. */
    front: { value: 0 },
    /** How many times wider than true the road is drawn, so that it stays a line from far away. 1 is as wide as it is. */
    widen: { value: 1 },
    /** How far above the land a widened road is lifted, so that the land does not cover it. */
    lift: { value: 0 },
    eye: { value: new Vector3() },
    goal: { value: new Vector3() },
    /** 1 while whatever hides the runner should sink away. */
    clear: { value: 0 },
    /** Things with a tint below this have sunk away, one after another, so that there are fewer. */
    thin: { value: thinned.none },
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
float r=mix(2.6,1.5,min(t,1.)),hide=uClear*(1.-smoothstep(r+.4,r+.75,off))*smoothstep(ray-1.1,ray-.75,top);
#ifdef USE_INSTANCING_COLOR
hide=max(hide,smoothstep(instanceColor.r,instanceColor.r+.01,uThin));
#endif
transformed*=1.-hide;}
#endif`
/** Trees and houses between the camera and the runner sink away while they are there. */
export function sinking<T extends Material>(material: T, { eye, goal, clear, thin }: Seen): T {
    material.onBeforeCompile = shader => {
        Object.assign(shader.uniforms, { uEye: eye, uGoal: goal, uClear: clear, uThin: thin })
        shader.vertexShader =
            'uniform vec3 uEye,uGoal;uniform float uClear,uThin;\n' + shader.vertexShader.replace('#include <begin_vertex>', sinks)
    }
    material.customProgramCacheKey = () => 'sinking'
    return material
}
export const sinkingShadow = (seen: Seen) => sinking(new MeshDepthMaterial({ depthPacking: RGBADepthPacking }), seen)

/** One paint for a thing with parts of different colors. Each corner has the number of its part in `tone`. */
export function toned(paints: Paints, pairs: Pair[]) {
    const material = paints.keep(new MeshStandardMaterial({ roughness: 0.85, flatShading: true, side: DoubleSide, forceSinglePass: true })),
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
        const { page, night, time } = paints.seen
        Object.assign(shader.uniforms, {
            uWater: { value: water },
            uLine: { value: line },
            uPage: page,
            uNight: night,
            uTime: time,
            uEdge: { value: edge },
        })
        shader.vertexShader =
            'attribute vec3 kinds,day,night;uniform float uNight;varying vec3 vKind,vTone;varying float vHigh;varying vec2 vPlace;\n' +
            shader.vertexShader.replace(
                '#include <begin_vertex>',
                '#include <begin_vertex>\nvKind=kinds;vTone=mix(day,night,uNight);vHigh=position.y;vPlace=position.xz;',
            )
        shader.fragmentShader =
            'uniform vec3 uWater,uLine,uPage;uniform float uEdge,uTime,uNight;varying vec3 vKind,vTone;varying float vHigh;varying vec2 vPlace;\n' +
            shader.fragmentShader
                .replace(
                    '#include <color_fragment>',
                    `vec3 tone=vTone;float up=vHigh/.55,wide=fwidth(up);
float ring=(1.-smoothstep(.5,1.5,abs(fract(up-.5)-.5)/max(wide,.0001)))*(1.-smoothstep(.2,.5,wide))*(1.-vKind.z*.6);
tone=mix(tone*.955,uLine,ring*.8);vec2 p=vPlace*vec2(1.1,2.6);float a=p.y+sin(p.x*.9+uTime*.35)*.55+sin(p.x*2.1-p.y*.6-uTime*.5)*.22,b=sin(p.x*1.7+floor(a)*2.4+uTime*.25)+sin(p.x*.63-floor(a)*1.7);
float grain=fwidth(p.y)+fwidth(p.x)*.4,line=abs(fract(a)-.5);float crest=(1.-smoothstep(.035,.06+grain,line*(1.+max(0.,1.1-b))))*smoothstep(.55,1.15,b)*(1.-smoothstep(.12,.5,grain));
vec3 sea=mix(uWater,vec3(1.),crest*mix(.42,.07,uNight));
float soft=max(fwidth(vKind.x),.01);tone=mix(tone,sea,smoothstep(.5-soft,.5+soft,vKind.x));diffuseColor.rgb=tone;`,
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

/** A road that is drawn wider than it is, by what `spread` (its edge, from its middle) is multiplied with, and a little higher. */
const WIDEN_VERTEX = 'attribute vec3 spread;uniform float uWiden;uniform float uLift;\n'
const widenVertex = (vertex: string, more = 1) =>
    WIDEN_VERTEX +
    vertex.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\ntransformed+=spread*(max(1.,uWiden*${more.toFixed(2)})-1.)+vec3(0.,uLift,0.);`,
    )
/** The edge of the road, and how much wider than the road it is drawn when the road is drawn wider than it is. */
export function edgePaint(paints: Paints, pair: Pair, more = 1) {
    const material = paints.matte(pair, { side: DoubleSide })
    material.onBeforeCompile = shader => {
        Object.assign(shader.uniforms, { uWiden: paints.seen.widen, uLift: paints.seen.lift })
        shader.vertexShader = widenVertex(shader.vertexShader, more)
    }
    return material
}

/** The road. What is done has the member's color, and it ends exactly under the runner, not at the next piece of road. */
export function roadPaint(paints: Paints, pair: Pair, done: Color) {
    const material = paints.matte(pair, { side: DoubleSide, roughness: 0.7 })
    material.onBeforeCompile = shader => {
        Object.assign(shader.uniforms, {
            uFront: paints.seen.front,
            uDone: { value: done },
            uWiden: paints.seen.widen,
            uLift: paints.seen.lift,
        })
        shader.vertexShader = widenVertex(
            'attribute float along;varying float vAlong;\n' +
                shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvAlong=along;'),
        )
        shader.fragmentShader =
            'uniform float uFront;uniform vec3 uDone;varying float vAlong;\n' +
            shader.fragmentShader.replace(
                '#include <color_fragment>',
                'float soft=max(fwidth(vAlong),1e-5)*.75;diffuseColor.rgb=mix(uDone,diffuseColor.rgb,smoothstep(uFront-soft,uFront+soft,vAlong));',
            )
    }
    return material
}

/** The waves behind a swimmer: two that spread from the shoulders, and small ones around the body. */
export function wakePaint({ night, time }: Seen) {
    return new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { uNight: night, uTime: time },
        vertexShader: 'varying vec2 vAt;void main(){vAt=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
        fragmentShader: `uniform float uNight,uTime;varying vec2 vAt;
void main(){float back=.42-vAt.y,side=abs(vAt.x),far=length(vAt-vec2(0.,.1));
float arm=smoothstep(.075,.0,abs(side-.1-back*.36))*smoothstep(0.,.12,back)*(1.-smoothstep(.3,1.3,back));
float churn=smoothstep(.13,.0,side+.03*sin(back*26.+uTime*7.))*smoothstep(.42,.6,back)*(1.-smoothstep(.6,1.4,back));
float ring=smoothstep(.55,1.,sin(far*34.-uTime*5.))*smoothstep(.22,.3,far)*(1.-smoothstep(.3,.62,far))*.35;
float alpha=clamp(arm*.8+churn*.75+ring,0.,1.)*mix(.9,.4,uNight);if(alpha<.01)discard;gl_FragColor=vec4(1.,1.,1.,alpha);}`,
    })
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
                '#include <color_fragment>',
                '#include <color_fragment>\ndiffuseColor.rgb=mix(uWash,uWash*.5+diffuseColor.rgb*.8,.34);',
            )
    }
}
