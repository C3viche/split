/**
 * The people around the track. There are three bodies, each drawn twice: a fine one near the camera and a plain one further off.
 * They follow the runner with their heads, and those who are near clap and wave while it is fast.
 */
import {
    BufferAttribute,
    BufferGeometry,
    DynamicDrawUsage,
    InstancedBufferAttribute,
    InstancedMesh,
    Matrix4,
    MeshBasicMaterial,
    MeshLambertMaterial,
    PlaneGeometry,
    Quaternion,
    Vector3,
    type Camera,
    type Scene,
} from 'three'
import { wornNo, wornOf } from './colors'
import { readFile } from './files'
import { smoothNormals } from './hands'
import { speck, type Look } from './look'
import { clamp } from './moves'
import type { Somebody } from './people'
import { firstOf, type P3 } from './poses'
import { frames, poseTable, steps, unfoldNormal, unit, type Body } from './poseTable'

/** Which color each place on a body has, in its first pose with the arms out: skin, hair, top, legs, shoes. */
const dress = [
    'if(ax>.115)z=ax>sleeve?0:2;else if(ax<.06&&(p.y>.846||length(vec2(ax,(p.y-.846)*1.25))<.044))z=p.y>.957||p.z<-.052&&p.y>.872||p.y>.918&&p.z<-.03?1:0;else if(p.y<.555)z=p.y<.055?4:3;',
    'if(ax>.115)z=ax>sleeve?0:2;else if(p.z<-.055&&p.y>.8&&ax<.05)z=1;else if(ax<.06&&(p.y>.838||length(vec2(ax,(p.y-.838)*1.2))<.046))z=p.y>.957||p.z<.004&&p.y>.9||p.z<-.022&&p.y>.86?1:0;else if(p.y<.565)z=p.y<.055?4:3;',
    'if(ax>.115)z=ax>.385?0:2;else if(p.y>.872)z=p.y>.95||p.z>.08&&p.y>.915||p.z<.01&&p.y>.925||p.z<-.02&&p.y>.888?1:0;else if(ax<.034&&p.z>.0&&p.y>.835)z=0;else if(p.y<.555)z=p.y<.055?4:3;',
]
const vertexHead = `
uniform highp isampler2D uMoves;uniform float uSeconds;attribute vec4 iTone,iLook,iLive;varying vec3 vRest;flat varying vec4 vTone;varying vec2 vCut;
${unfoldNormal}
vec2 round2(vec2 p,float a){float c=cos(a),s=sin(a);return vec2(c*p.x+s*p.y,c*p.y-s*p.x);}`
/** Four moments of the table, mixed: this one and the next, a little calmer and a little livelier. */
const move = `
vec3 posed=vec3(0.),objectNormal=vec3(0.);
{float beat=fract(uSeconds*iLook.w+iLook.z)*${frames}.,level=clamp(iLive.x,0.,1.)*${steps - 1}.;
int f0=int(beat),l0=min(int(level),${steps - 2}),a0=int(iLive.z+.5)*${steps * frames}+l0*${frames},a1=a0+${frames},f1=(f0+1)%${frames},n=textureSize(uMoves,0).x-1;
float ft=fract(beat),lt=level-float(l0);int rows[4]=int[4](a0+f0,a0+f1,a1+f0,a1+f1);float parts[4]=float[4]((1.-ft)*(1.-lt),ft*(1.-lt),(1.-ft)*lt,ft*lt);
vec2 neck=vec2(0.);
for(int i=0;i<4;i++){if(parts[i]<=0.)continue;ivec4 t=texelFetch(uMoves,ivec2(gl_VertexID,rows[i]),0);posed+=vec3(t.xyz)*parts[i];objectNormal+=unfold(t.w)*parts[i];neck+=vec2(texelFetch(uMoves,ivec2(n,rows[i]),0).xz)*parts[i];}
posed/=${unit}.;neck/=${unit}.;
// The head follows the runner, the shoulders a little.
float up=smoothstep(.5,.79,position.y),head=iLive.y*.7*smoothstep(.825,.875,position.y),chest=iLive.y*.35*iLook.y*up;
posed.xz=round2(round2(posed.xz-neck,head)+neck,chest);objectNormal.xz=round2(objectNormal.xz,head+chest);
// Nobody stands quite still.
float sway=sin(uSeconds*.9+iLook.z*40.)+.5*sin(uSeconds*1.7+iLook.z*90.);
posed.x+=sway*.006*up*iLook.y;posed.z+=sin(uSeconds*.7+iLook.z*70.)*.004*up;
posed.y+=sin(uSeconds*1.6+iLook.z*50.)*.0012*up;
vRest=position;vTone=iTone;vCut=vec2(iLook.x,iLive.w);}`
const paint = (body: number) => `
uniform vec3 uCloth[${wornOf.length}];varying vec3 vRest;flat varying vec4 vTone;varying vec2 vCut;
vec3 dress(){vec3 p=vRest;float ax=abs(p.x),sleeve=vCut.x;int z=2;${dress[body]!}
return uCloth[z==0?int(vTone.w+.5):z==1?int(vTone.z+.5):z==2?int(vTone.x+.5):z==3?int(vTone.y+.5):vTone.y<${wornNo('leg2')}.5?${wornNo('shoe1')}:${wornNo('shoe2')}];}
${speck}`

/** The bodies as they are in their file: how many corners, the bones, and which triangles the fine and the plain one have. */
async function loadBodies() {
    const buffer = await (await readFile('people.bin')).arrayBuffer(),
        size = new DataView(buffer).getUint32(0, true)
    // Written by the same script as the rest of the file.
    const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, size))) as {
        bodies: { count: number; near: number; far: number; rest: P3[] }[]
    }
    let at = 4 + size
    const shorts = (count: number) => {
        const part = new Int16Array(buffer, at, count)
        at += Math.ceil(part.byteLength / 4) * 4
        return part
    }
    const faces = (count: number) => {
        const part = shorts(count)
        return new BufferAttribute(new Uint16Array(part.buffer, part.byteOffset, count), 1)
    }
    const bytes = (count: number) => {
        const part = new Uint8Array(buffer, at, count)
        at += Math.ceil(count / 4) * 4
        return part
    }
    return head.bodies.map(({ count, near, far, rest }) => {
        const place = Float32Array.from(shorts(count * 3), value => value / unit),
            bones = bytes(count * 4),
            weights = bytes(count * 4),
            fine = faces(near),
            plain = faces(far),
            position = new BufferAttribute(place, 3)
        const normal = smoothNormals(new BufferGeometry().setAttribute('position', position).setIndex(fine))
        const body: Body = { count, place, normal, bones, weights, rest }
        return { body, position, fine, plain }
    })
}

/** Someone in the crowd, and what they are up to. */
interface Fan extends Somebody {
    matrix: Matrix4
    pair: number
    /** From calm to cheering, and how far the head is turned. */
    mood: number
    look: number
    seen: number
    /** Drawn as the fine body, and where in its list. */
    fine: boolean
    slot: number
    /** When they next clap without a reason, and until when. */
    wait: number
    until: number
}
interface Drawn {
    mesh: InstancedMesh
    tone: InstancedBufferAttribute
    looks: InstancedBufferAttribute
    live: InstancedBufferAttribute
}
export interface Crowd {
    /** `cheer` goes from 0 to 1. */
    update: (seconds: number, still: boolean, cheer: number, runner: Vector3, camera: Camera) => void
    /** How many of them have come, from 0 to 1. */
    size: (share: number) => void
}

export async function openCrowd(scene: Scene, look: Look, people: Somebody[], gone: () => boolean): Promise<Crowd | undefined> {
    const { keep, fades, tint } = look
    const loaded = await loadBodies()
    if (gone()) return
    const clock = { value: 0 },
        cloth = { value: wornOf.map(name => tint[name].value) },
        up = new Vector3(0, 1, 0)
    const fans = people.map((one): Fan => {
        const matrix = new Matrix4().compose(
            new Vector3(one.x, one.y, one.z),
            new Quaternion().setFromAxisAngle(up, one.turn),
            new Vector3(one.tall * one.broad, one.tall, one.tall * one.broad),
        )
        const { luck } = one
        return {
            ...one,
            matrix,
            pair: firstOf[one.kind] + one.pose,
            mood: 0,
            look: 0,
            seen: 1,
            fine: false,
            slot: 0,
            wait: 3 + luck * 25,
            until: 0,
        }
    })

    const bodies = loaded.map(({ body, position, fine, plain }, i) => {
        const mine = fans.filter(fan => fan.body === i),
            table = { value: keep(poseTable(body)) },
            material = keep(new MeshLambertMaterial())
        material.onBeforeCompile = shader => {
            Object.assign(shader.uniforms, { uMoves: table, uSeconds: clock, uCloth: cloth })
            shader.vertexShader =
                vertexHead +
                '\n' +
                shader.vertexShader
                    .replace('#include <beginnormal_vertex>', move)
                    .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed=posed;')
            shader.fragmentShader =
                paint(i) +
                '\n' +
                shader.fragmentShader.replace(
                    '#include <color_fragment>',
                    'if(vCut.y<.99&&speck(gl_FragCoord.xy)>vCut.y)discard;diffuseColor.rgb=dress();',
                )
        }
        material.customProgramCacheKey = () => 'crowd' + i
        fades(material)
        const make = (faces: BufferAttribute): Drawn => {
            const geometry = keep(new BufferGeometry())
            geometry.setAttribute('position', position)
            geometry.setIndex(faces)
            const mesh = keep(new InstancedMesh(geometry, material, mine.length))
            mesh.frustumCulled = false
            mesh.count = 0
            mesh.receiveShadow = true
            mesh.instanceMatrix.setUsage(DynamicDrawUsage)
            const add = (name: string) => {
                const attribute = new InstancedBufferAttribute(new Float32Array(mine.length * 4), 4)
                attribute.setUsage(DynamicDrawUsage)
                geometry.setAttribute(name, attribute)
                return attribute
            }
            scene.add(mesh)
            return { mesh, tone: add('iTone'), looks: add('iLook'), live: add('iLive') }
        }
        const drawn = [make(plain), make(fine)] as const
        return { mine, drawn }
    })
    const shade = shadeOf(scene, look, fans)

    let past = 0,
        sorted = false,
        share = 1
    return {
        size(next) {
            if (next === share) return
            share = next
            sorted = false
            shade(share)
        },
        update(now, still, cheer, runner, camera) {
            const seconds = clamp(now - past, 0, 0.1)
            past = now
            clock.value = still ? 0 : now
            const eye = camera.position,
                near = eye.distanceTo(runner) < 110,
                dx = runner.x - eye.x,
                dy = runner.y + 1 - eye.y,
                dz = runner.z - eye.z,
                dd = dx * dx + dy * dy + dz * dz,
                view = camera.matrixWorld.elements
            let again = !sorted
            for (const fan of fans) {
                if (fan.rank >= share) continue
                const { luck } = fan
                // Now and then somebody claps or waves for no reason.
                if (!still && now > fan.wait) {
                    fan.until = now + 2 + luck * 3
                    fan.wait = now + 14 + ((luck * 7919 + now) % 1) * 40
                }
                const x = runner.x - fan.x,
                    z = runner.z - fan.z,
                    heat = cheer * (0.12 + Math.max(0, 1 - Math.max(0, Math.hypot(x, z) - 9) / 34)) * 1.35
                let mood = 0,
                    turn = 0
                if (!still) {
                    if (now < fan.until && fan.eager) mood = 0.9
                    if (heat > fan.shy) mood = Math.max(mood, Math.min(1, 0.55 + heat - fan.shy))
                    turn = Math.atan2(x, z) - fan.turn
                    turn -= 2 * Math.PI * Math.round(turn / (2 * Math.PI))
                    // Whoever would have to look behind them does not.
                    if (Math.abs(turn) > 1.9) turn *= 0.4
                    turn = clamp(turn, -1.05, 1.05)
                }
                fan.mood += (mood - fan.mood) * (still ? 1 : 1 - Math.exp(-seconds * (2.2 + 2 * luck)))
                fan.look += (turn - fan.look) * (still ? 1 : 1 - Math.exp(-seconds * (3 + 3 * luck)))
                const ex = fan.x - eye.x,
                    ey = fan.y - eye.y,
                    ez = fan.z - eye.z,
                    off = Math.hypot(ex, ey, ez)
                // Whoever would stand between the camera and the runner steps out of the picture.
                fan.seen = 1
                if (near) {
                    const t = clamp((ex * dx + (ey + 0.9) * dy + ez * dz) / dd, 0, 0.94),
                        gap = Math.hypot(ex - dx * t, ey + 0.9 - dy * t, ez - dz * t)
                    fan.seen = clamp((gap - 1.3) / 1.2, 0, 1)
                }
                // Fine only for who is near and in the picture. It takes a bit more to change back.
                const ahead = -(ex * view[8] + ey * view[9] + ez * view[10]),
                    fine = near && off < (fan.fine ? 37 : 34) && ahead > off * (fan.fine ? 0.74 : 0.78)
                if (fine !== fan.fine) {
                    fan.fine = fine
                    again = true
                }
            }
            for (const { mine, drawn } of bodies) {
                if (again) for (const { mesh } of drawn) mesh.count = 0
                for (const fan of mine) {
                    if (fan.rank >= share) continue
                    const { mesh, tone, looks, live } = drawn[fan.fine ? 1 : 0]
                    if (again) {
                        const slot = (fan.slot = mesh.count++),
                            { tones } = fan
                        mesh.setMatrixAt(slot, fan.matrix)
                        tone.setXYZW(slot, tones[0], tones[1], tones[2], tones[3])
                        looks.setXYZW(slot, fan.sleeve, fan.kind === 'rail' ? 0.3 : 1, fan.phase, fan.rate)
                    }
                    live.setXYZW(fan.slot, fan.mood * fan.mood * (3 - 2 * fan.mood), fan.look, fan.pair, fan.seen)
                }
                for (const { mesh, tone, looks, live } of drawn) {
                    mesh.visible = mesh.count > 0
                    live.needsUpdate = true
                    if (again) mesh.instanceMatrix.needsUpdate = tone.needsUpdate = looks.needsUpdate = true
                }
            }
            sorted = true
        },
    }
}

/** Soft shadows under whoever stands, in place of real ones. Gives a function that is told how many people have come. */
function shadeOf(scene: Scene, { keep, fades, tint }: Look, fans: Fan[]) {
    const material = keep(new MeshBasicMaterial({ transparent: true, depthWrite: false }))
    material.onBeforeCompile = shader => {
        shader.vertexShader =
            'varying vec2 vAt;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvAt=position.xz*2.;')
        shader.fragmentShader =
            'varying vec2 vAt;\n' +
            shader.fragmentShader.replace(
                '#include <color_fragment>',
                'float d=length(vec2(max(abs(vAt.x)-.35,0.)/.65,vAt.y));diffuseColor.a=.34*pow(max(0.,1.-d),1.4)*(1.-.45*(vAt.x*.5+.5));',
            )
    }
    material.customProgramCacheKey = () => 'feet'
    fades(material)
    material.color = tint.shade.value
    const standing = fans.filter(({ kind }) => kind !== 'sit'),
        mesh = keep(new InstancedMesh(keep(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2)), material, standing.length)),
        // Away from the sun.
        turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.atan2(0.28, 0.42)),
        size = new Vector3(1.55, 1, 0.62),
        matrix = new Matrix4()
    mesh.renderOrder = 0.5
    mesh.frustumCulled = false
    scene.add(mesh)
    const fill = (share: number) => {
        mesh.count = 0
        for (const { rank, x, z } of standing)
            if (rank < share) mesh.setMatrixAt(mesh.count++, matrix.compose(new Vector3(x + 0.42, 0.02, z - 0.28), turn, size))
        mesh.instanceMatrix.needsUpdate = true
    }
    fill(1)
    return fill
}
