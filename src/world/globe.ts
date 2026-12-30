/** The pale model of the earth, with a shaded spot at every place and its name beside it. */
import {
    Color,
    LinearFilter,
    LinearMipmapLinearFilter,
    Matrix3,
    Mesh,
    PerspectiveCamera,
    Quaternion,
    RedFormat,
    RepeatWrapping,
    Scene,
    ShaderMaterial,
    SphereGeometry,
    TextureLoader,
    Vector3,
    Vector4,
    type Texture,
    type WebGLRenderer,
} from 'three'
import type { Position } from '../analysis/route'
import { placeTags } from './names'
import { globeColors, paints, type GlobeColor, type Theme } from './paint'
import type { Room, Size, Spot } from './plane'

const files = import.meta.glob<string>('./files/*.webp', { eager: true, query: '?url&no-inline', import: 'default' })

/** So many places are shaded. Those with the most workouts come first. */
const mostSpots = 32
const radians = Math.PI / 180
const sight = 28
/** Globe radii that the farthest mountains stand out. */
const relief = 0.028

const vertexShader = `
uniform sampler2D heights;
varying vec3 at;
varying vec3 eye;
void main() {
    at = normalize(position);
    vec2 uv = vec2(atan(at.x, at.z) / 6.2831853 + .5, asin(at.y) / 3.14159265 + .5);
    float h = texture2D(heights, uv).r;
    vec4 seen = modelViewMatrix * vec4(at * (1. + h * h * ${relief}), 1.);
    eye = -seen.xyz;
    gl_Position = projectionMatrix * seen;
}`
const fragmentShader = `
varying vec3 at;
varying vec3 eye;
uniform sampler2D mask, heights, ocean;
uniform mat3 turned;
uniform vec3 land, high, water, deep, line, coast;
uniform vec3 heat[4];
uniform vec4 spots[${mostSpots}];
uniform int count;
uniform float day;
const vec3 sun = normalize(vec3(-.45, .62, .64));
float meters(vec2 uv) { float h = texture2D(heights, uv).r; return h * h * 6500.; }
void main() {
    vec3 n = normalize(at);
    vec2 uv = vec2(atan(n.x, n.z) / 6.2831853 + .5, asin(clamp(n.y, -1., 1.)) / 3.14159265 + .5);
    // The picture's edge is the date line, where the step from one pixel to the next would be the whole world.
    vec2 stepX = dFdx(uv), stepY = dFdy(uv);
    stepX.x -= floor(stepX.x + .5);
    stepY.x -= floor(stepY.x + .5);

    float shore = texture2D(mask, uv).r;
    float soft = max(fwidth(shore), .06);
    float dry = smoothstep(.5 - soft, .5 + soft, shore);
    // The light falls on hills and waves that are only painted.
    vec2 texel = vec2(1. / 2048., 1. / 1024.);
    float rise = meters(uv + vec2(texel.x, 0.)) - meters(uv - vec2(texel.x, 0.));
    float climb = meters(uv + vec2(0., texel.y)) - meters(uv - vec2(0., texel.y));
    vec3 east = normalize(vec3(n.z, 0., -n.x)), north = cross(n, east);
    vec3 bent = normalize(n - (east * rise / (39100. * max(.15, sqrt(1. - n.y * n.y))) + north * climb / 39100.) * 15. * dry);
    float wave = texture2DGradEXT(ocean, uv, stepX, stepY).r;
    float next = texture2DGradEXT(ocean, uv + vec2(0., .004), stepX, stepY).r;
    bent = normalize(bent + north * (wave - next) * .9 * (1. - dry));
    vec3 facing = normalize(turned * n);
    float lit = dot(normalize(turned * bent), sun);

    float h = meters(uv);
    vec3 color = mix(mix(deep, water, smoothstep(.35, .75, wave)), mix(land, high, smoothstep(200., 3600., h)), dry);
    float k = h / 900.;
    float contour = (1. - smoothstep(0., 1.4, abs(fract(k + .5) - .5) / max(fwidth(k), 1e-4))) * step(.5, k) * dry;
    color = mix(color, line, contour * .35);

    float amount = 0.;
    for (int i = 0; i < ${mostSpots}; i++) {
        if (i >= count) break;
        if (spots[i].w > 0.) amount = max(amount, 1. - distance(n, spots[i].xyz) / spots[i].w);
    }
    float level = amount * 3.2;
    float blur = fwidth(level) * .7;
    if (level > 0.) {
        vec3 hot = mix(heat[0], heat[1], smoothstep(1. - blur, 1. + blur, level));
        hot = mix(hot, heat[2], smoothstep(2. - blur, 2. + blur, level));
        hot = mix(hot, heat[3], smoothstep(3. - blur, 3. + blur, level));
        color = mix(color, hot, smoothstep(0., blur * 2. + 1e-5, level) * mix(.45, .92, dry));
    }
    color = mix(color, coast, (1. - smoothstep(0., .42, abs(shore - .5))) * .75);

    color *= mix(.52 + .62 * max(lit, 0.), .80 + .23 * lit, day);
    color *= mix(1., .97 + .05 * dot(facing, sun), day);
    float rim = pow(1. - max(dot(facing, normalize(eye)), 0.), 3.);
    color = mix(color, mix(vec3(0.), coast, day), rim * mix(.55, .30, day));
    gl_FragColor = vec4(color, 1.);
    #include <colorspace_fragment>
}`

const on = ({ lat, lng }: Position) =>
    new Vector3(
        Math.cos(lat * radians) * Math.sin(lng * radians),
        Math.sin(lat * radians),
        Math.cos(lat * radians) * Math.cos(lng * radians),
    )

interface Mark {
    key: string
    at: Vector3
    tag: HTMLButtonElement
    index: number
    count: number
    text: string
    /** How far it reaches now and in the end, in globe radii. */
    reach: number
    goal: number
    width: number
    side?: number
}

/** Where the globe is turned to, and how far away it is. 1 fills the room there is. */
export interface Turned extends Position {
    far: number
}

export interface Globe {
    paint: (theme: Theme) => void
    spots: (list: Spot[]) => void
    /** Lets the spots grow a share of the way to their size. Answers whether they are still growing. */
    grow: (share: number) => boolean
    draw: (renderer: WebGLRenderer, turned: Turned, size: Size, room: Room) => void
    hide: () => void
    dispose: () => void
}

/** Rejects when a picture of it cannot be loaded. */
export async function makeGlobe(labels: HTMLElement, onSpot: (index: number) => void): Promise<Globe> {
    const loader = new TextureLoader()
    const load = async (name: string, small: boolean) => {
        const texture = await loader.loadAsync(files['./files/' + name + '.webp']!)
        texture.wrapS = RepeatWrapping
        texture.anisotropy = 8
        // One number for each pixel. That takes a quarter of the memory of a picture in color.
        texture.format = RedFormat
        texture.generateMipmaps = small
        texture.minFilter = small ? LinearMipmapLinearFilter : LinearFilter
        return texture
    }
    const loaded = await Promise.allSettled([load('land', false), load('heights', false), load('ocean', true)])
    const textures = loaded.flatMap(result => (result.status === 'fulfilled' ? [result.value] : []))
    const failed = loaded.find(result => result.status === 'rejected')
    if (failed) {
        for (const texture of textures) texture.dispose()
        throw Error('The globe could not be loaded', { cause: failed.reason })
    }
    const [mask, heights, ocean] = textures as [Texture, Texture, Texture]

    const tones = Object.fromEntries(globeColors.map(name => [name, { value: new Color() }])) as Record<GlobeColor, { value: Color }>
    const uniforms = {
        ...tones,
        mask: { value: mask },
        heights: { value: heights },
        ocean: { value: ocean },
        turned: { value: new Matrix3() },
        day: { value: 1 },
        heat: { value: [0, 1, 2, 3].map(() => new Color()) },
        spots: { value: Array.from({ length: mostSpots }, () => new Vector4()) },
        count: { value: 0 },
    }
    const scene = new Scene(),
        camera = new PerspectiveCamera(sight, 1, 0.01, 30),
        ball = new Mesh(new SphereGeometry(1, 384, 192), new ShaderMaterial({ uniforms, vertexShader, fragmentShader }))
    scene.add(ball)

    let marks: Mark[] = [],
        shown = true
    const spin = new Quaternion(),
        point = new Vector3(),
        up = new Vector3(0, 1, 0),
        side = new Vector3(1, 0, 0)

    function makeMark(key: string, spot: Spot): Mark {
        const tag = document.createElement('button')
        tag.type = 'button'
        tag.className = 'world-spot'
        tag.hidden = true
        tag.append(document.createElement('b'), ' ', document.createElement('span'))
        tag.firstChild!.textContent = spot.name
        const mark: Mark = { key, at: on(spot), tag, index: 0, count: 0, text: '', reach: 0, goal: 0, width: 0 }
        tag.addEventListener('click', () => onSpot(mark.index))
        labels.append(tag)
        return mark
    }

    return {
        paint(theme) {
            const paint = paints[theme]
            for (const name of globeColors) tones[name].value.set(paint.globe[name])
            uniforms.heat.value.forEach((color, i) => color.set(paint.heat[i]!))
            uniforms.day.value = +(theme === 'light')
        },
        spots(list) {
            const most = Math.max(1, ...list.map(({ count }) => count)),
                found = new Map(list.map((spot, index) => [[spot.name, spot.lat, spot.lng].join(' '), { spot, index }]))
            // One that is no longer there shrinks away before it is forgotten.
            for (const mark of marks)
                if (!found.has(mark.key)) {
                    mark.goal = mark.count = 0
                    mark.tag.hidden = true
                }
            for (const [key, { spot, index }] of found) {
                let mark = marks.find(mark => mark.key === key)
                if (!mark) marks.push((mark = makeMark(key, spot)))
                mark.index = index
                mark.goal = spot.count ? 0.022 + 0.062 * Math.sqrt(spot.count / most) : 0
                const text = spot.count.toLocaleString('en-US')
                mark.count = spot.count
                if (text === mark.text) continue
                mark.text = text
                mark.width = 0
                mark.tag.lastChild!.textContent = text
                mark.tag.setAttribute('aria-label', `${spot.name}, ${text} ${spot.count === 1 ? 'workout' : 'workouts'}. Open the map`)
            }
            const order = marks.map(mark => mark.tag)
            marks.sort((a, b) => b.count - a.count)
            // Moving one that has the focus would take the focus away, so they are moved only when their order changes.
            if (marks.some((mark, i) => mark.tag !== order[i] && mark.count > 0) && !labels.contains(document.activeElement))
                for (const { tag } of marks) labels.append(tag)
        },
        grow(share) {
            let growing = false
            for (const mark of marks) {
                if (mark.reach === mark.goal) continue
                mark.reach += (mark.goal - mark.reach) * share
                if (Math.abs(mark.goal - mark.reach) < 1e-4) mark.reach = mark.goal
                growing = true
            }
            const gone = marks.filter(mark => !mark.goal && !mark.reach)
            for (const { tag } of gone) tag.remove()
            if (gone.length) marks = marks.filter(mark => !gone.includes(mark))
            return growing
        },
        draw(renderer, { lat, lng, far }, size, room) {
            const { width, height } = size,
                focus = height / 2 / Math.tan((sight / 2) * radians)
            const open = 0.98 * Math.max(80, Math.min(width - room.left - room.right, height - room.top - room.bottom)),
                away = ((2 * focus) / open) * far
            camera.aspect = width / height
            camera.setViewOffset(width, height, (room.right - room.left) / 2, (room.bottom - room.top) / 2, width, height)
            camera.position.z = away
            camera.updateMatrixWorld()
            ball.quaternion.setFromAxisAngle(side, lat * radians).multiply(spin.setFromAxisAngle(up, -lng * radians))
            ball.updateMatrixWorld()
            uniforms.turned.value.setFromMatrix4(ball.matrixWorld)

            shown = true
            const smaller = Math.min(1, Math.sqrt(far))
            uniforms.count.value = Math.min(mostSpots, marks.length)
            const tags = marks.flatMap((mark, i) => {
                if (i < mostSpots) uniforms.spots.value[i]!.set(mark.at.x, mark.at.y, mark.at.z, mark.reach * smaller)
                point.copy(mark.at).applyMatrix4(ball.matrixWorld)
                // Near the edge it is seen from the side, and beyond it not at all.
                if (point.z < 0.16 || !mark.count) {
                    mark.tag.hidden = true
                    mark.side = undefined
                    return []
                }
                if (mark.tag.hidden) mark.tag.hidden = false
                if (!mark.width) mark.width = mark.tag.offsetWidth
                const reach = ((mark.reach * focus) / (away - 0.95)) * smaller
                point.project(camera)
                return [
                    { mark, x: ((point.x + 1) * width) / 2, y: ((1 - point.y) * height) / 2, reach, width: mark.width, side: mark.side },
                ]
            })
            placeTags(tags, size, room).forEach((place, i) => {
                const { mark } = tags[i]!
                mark.side = place?.side
                // One without room is hidden as well, so that no name lies over another.
                if (place) mark.tag.style.transform = `translate(${place.left.toFixed(1)}px,${place.y.toFixed(1)}px)`
                else mark.tag.hidden = true
            })
            renderer.render(scene, camera)
        },
        hide() {
            if (shown) for (const { tag } of marks) tag.hidden = true
            shown = false
        },
        dispose() {
            for (const { tag } of marks) tag.remove()
            for (const texture of textures) texture.dispose()
            ball.geometry.dispose()
            ball.material.dispose()
        },
    }
}
