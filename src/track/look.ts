/** The colors of the track as three.js needs them, in the theme that the page has now. */
import { Color, SRGBColorSpace, Vector3, type Material } from 'three'
import { colors, type Tone } from './colors'

export interface Shared<T> {
    value: T
}
type Tints = Record<Tone, Shared<Color>>

/** For a shader that knows where a point is, `vWhere`: how much of what stands there is to be seen past the runner. */
export const clearing = `uniform float uCut;uniform vec3 uEye,uAim;varying vec3 vWhere;
float clear(){vec3 d=uAim-uEye,q=vWhere-uEye;float t=clamp(dot(q,d)/dot(d,d),0.,.93),r=mix(1.5,1.1,t);return mix(1.,smoothstep(r,r+1.4,length(q-d*t)),uCut);}`
/** Leaves out a share of the pixels, evenly spread. */
export const speck = 'float speck(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}'

export interface Look {
    /** Shared by all materials and shaders, so that a change of theme changes only these. */
    tint: Tints
    page: Color
    /** Of a rep and of a rest, and a paler form of each for what is behind the runner. */
    fast: Color
    jog: Color
    fastPale: Color
    jogPale: Color
    /** Which field is shown: 0 is soccer, 1 is football, and in between one gives way to the other. */
    kind: Shared<number>
    /** Where the camera and the runner are, and from 0 to 1 whether what stands between them opens up. */
    eye: Vector3
    aim: Vector3
    cut: Shared<number>
    /** Makes a material fade into the page far from the track. */
    fades: <T extends Material>(material: T) => T
    /** Remembers what has to be thrown away in the end. */
    keep: <T extends { dispose: () => void }>(thing: T) => T
    /** Reads the theme from the page. */
    read: () => void
    dispose: () => void
}

export function openLook(canvas: HTMLElement): Look {
    const tint = Object.fromEntries(Object.keys(colors).map(name => [name, { value: new Color() }])) as Tints,
        page = new Color(),
        fast = new Color(),
        jog = new Color(),
        fastPale = new Color(),
        jogPale = new Color(),
        /** The page as it is on the screen: it is mixed in after the picture has been turned into screen colors. */
        raw = { value: new Vector3() },
        things: { dispose: () => void }[] = []

    /** three.js knows no CSS variables, so the browser is asked what one stands for. */
    function readColor(name: string, color: Color) {
        const before = canvas.style.color
        canvas.style.color = `var(${name})`
        color.set(getComputedStyle(canvas).color)
        canvas.style.color = before
    }
    /** Mixed as screen colors, because mixing light turns orange over gray into pink. */
    function pale(color: Color, to: Color) {
        const a = color.clone().convertLinearToSRGB(),
            b = tint.track.value.clone().lerp(page, 0.5).convertLinearToSRGB()
        to.copy(b.lerp(a, 0.4)).convertSRGBToLinear()
    }
    return {
        tint,
        page,
        fast,
        jog,
        fastPale,
        jogPale,
        kind: { value: 0 },
        eye: new Vector3(),
        aim: new Vector3(0, 0, 1),
        cut: { value: 0 },
        fades(material) {
            const before = material.onBeforeCompile.bind(material),
                key = material.customProgramCacheKey()
            material.onBeforeCompile = (shader, renderer) => {
                before(shader, renderer)
                shader.uniforms.uPage = raw
                shader.vertexShader =
                    'varying vec2 vWorld;\n' +
                    shader.vertexShader.replace(
                        '#include <begin_vertex>',
                        `#include <begin_vertex>
vec4 far=vec4(position,1.);
#ifdef USE_INSTANCING
far=instanceMatrix*far;
#endif
vWorld=(modelMatrix*far).xz;`,
                    )
                shader.fragmentShader =
                    'uniform vec3 uPage;varying vec2 vWorld;\n' +
                    shader.fragmentShader.replace(
                        '#include <dithering_fragment>',
                        'gl_FragColor.rgb=mix(gl_FragColor.rgb,uPage,smoothstep(58.,112.,length(vec2(max(abs(vWorld.x)-42.2,0.),vWorld.y))));',
                    )
            }
            material.customProgramCacheKey = () => 'fades' + key
            return material
        },
        keep(thing) {
            things.push(thing)
            return thing
        },
        read() {
            const dark = getComputedStyle(canvas).colorScheme === 'dark'
            for (const name in colors) tint[name as Tone].value.set(colors[name as Tone][+dark]!)
            readColor('--canvas', page)
            readColor('--track-fast', fast)
            readColor('--track-rest', jog)
            pale(fast, fastPale)
            pale(jog, jogPale)
            const { r, g, b } = page.getRGB({ r: 0, g: 0, b: 0 }, SRGBColorSpace)
            raw.value.set(r, g, b)
        },
        dispose() {
            for (const thing of things) thing.dispose()
            things.length = 0
        },
    }
}
