/** The land, the track with its lanes and the plan on it, and the grass in the middle. */
import {
    BufferGeometry,
    CanvasTexture,
    CircleGeometry,
    DoubleSide,
    Float32BufferAttribute,
    Mesh,
    MeshLambertMaterial,
    PlaneGeometry,
    Shape,
    ShapeGeometry,
    Vector2,
    type IUniform,
    type Material,
    type Scene,
} from 'three'
import { lights } from './colors'
import type { Look } from './look'
import { bendR, inner, isBend, laneM, outer, spot, straightM, wrap } from './oval'
import { fieldCode } from './field'
import { soon } from './moves'
import { lapM, type Shot } from './types'

const glsl = (value: number) => value.toFixed(4)
/** Colors, lines and the highlighter, worked out for every pixel, so all of it stays sharp from any height. */
const trackCode = `
uniform vec3 uTrack,uEdge,uLine,uFast,uJog,uFastPale,uJogPale;uniform float uStart,uRep,uRest,uPitch,uRun,uAt,uLeft,uNext,uNow,uOn,uStand,uSee;varying vec2 vLane;
const float LAP=${glsl(lapM)},LANE=${glsl(laneM)},INNER=${glsl(inner)},OUTER=${glsl(outer)},BEND=${glsl(bendR)};
float seg(float d,float a,float b,float w){return smoothstep(a-w,a+w,d)*(1.-smoothstep(b-w,b+w,d));}
float stripe(float d,float wide,float px){float w=max(wide,px*.95);return (1.-smoothstep(w*.5-px*.5,w*.5+px*.5,abs(d)))*min(1.,wide/(px*.95)+.35);}
vec3 paint(){
 float s=vLane.x,o=vLane.y,ps=max(fwidth(s),1e-4),po=max(fwidth(o),1e-4);
 float inside=smoothstep(INNER-po,INNER,o)*(1.-smoothstep(OUTER,OUTER+po,o));
 vec3 c=mix(uEdge,uTrack,inside);
 // While planning: a spiral that moves out by one turn each lap, so that a long rep never covers itself.
 float rel=mod(s-uStart,LAP),slide=smoothstep(.95,1.,rel/LAP),k=floor((o-INNER)/uPitch-slide);
 float d=rel+LAP*k,into=(o-INNER)/uPitch-slide-k,gap=.07,e=po/uPitch;
 float body=smoothstep(gap-e,gap+e,into)*(1.-smoothstep(1.-gap-e,1.-gap+e,into))*step(0.,k)*inside;
 float a=min(ps*.7,1.5);
 vec3 plan=c;plan=mix(plan,uJog,step(.5,uRest)*body*seg(d,uRep+min(.9,uRest*.5),uRep+uRest,a));plan=mix(plan,uFast,body*seg(d,0.,uRep,a));
 // While running: what is left of this part, then the start of the next one, in lane 1. Behind them it fades.
 float ahead=mod(s-uAt,LAP),behind=LAP-ahead,own=smoothstep(INNER+.06-po,INNER+.06+po,o)*(1.-smoothstep(LANE+INNER-.06-po,LANE+INNER-.06+po,o));
 vec3 now=mix(uJog,uFast,uNow),then=mix(uFast,uJog,uNow);
 vec3 run=mix(c,mix(uJogPale,uFastPale,max(uNow,uStand)),own*(1.-smoothstep(0.,45.,behind))*uOn);
 run=mix(run,then,own*step(uLeft,ahead)*(1.-smoothstep(uLeft+uNext-a,uLeft+uNext+a,ahead))*(1.-smoothstep(60.,220.,ahead))*uSee);
 run=mix(run,now,own*(1.-smoothstep(uLeft-a,uLeft+a,ahead))*(1.-smoothstep(170.,300.,ahead)));
 c=mix(plan,run,uRun);
 // Lines. The other lanes are measured .2 m from their edge, which sets how far their starts lie ahead.
 float n=(o-INNER)/LANE,line=0.;
 line=max(line,stripe((n-floor(n+.5))*LANE,.05,po)*step(-.3,n)*step(n,8.3));
 float r=floor(n)<.5?BEND:BEND-.1+LANE*floor(n),m=ps*max(1.,(BEND+o)/BEND);
 float early=BEND*6.28318*(r-BEND)/r;
 line=max(line,inside*stripe(min(s,LAP-s),.05,m)*1.);
 line=max(line,inside*.8*stripe(s-early,.05,m)*step(.5,n));
 line=max(line,inside*.8*stripe(s-200.-early*.5,.05,m));
 line=max(line,inside*.6*stripe(s-100.,.05,m));line=max(line,inside*.6*stripe(s-390.66,.05,m));
 return mix(c,uLine,clamp(line,0.,1.));}`

/** Swaps the plain color of a material for a painted one. */
function painted<T extends Material>(material: T, code: string, uniforms: Record<string, IUniform>): T {
    material.onBeforeCompile = shader => {
        Object.assign(shader.uniforms, uniforms)
        shader.vertexShader =
            'attribute vec2 lane;varying vec2 vLane;\n' +
            shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvLane=lane;')
        shader.fragmentShader = code + '\n' + shader.fragmentShader.replace('#include <color_fragment>', 'diffuseColor.rgb=paint();')
    }
    material.customProgramCacheKey = () => code
    return material
}

/** Metres round lane 1 at which the edge gets a corner: many in the bends, few on the straights. */
function corners() {
    const steps: number[] = [],
        bend = Math.PI * bendR
    for (let at = 0; at < lapM - 0.01; at += isBend(at + 0.01) ? bend / 90 : straightM / 6) steps.push(at)
    return steps
}
/** The track as a strip, with places along and across it at every corner. */
function strip(steps: number[]) {
    const place: number[] = [],
        lane: number[] = [],
        faces: number[] = [],
        outs = [inner - 0.55, inner, 4.5, outer, 12.4]
    // The last corners lie on the first, one lap on.
    ;[...steps, lapM].forEach((at, i) =>
        outs.forEach((out, j) => {
            const { x, z } = spot(at, out)
            place.push(x, 0, z)
            lane.push(at, out)
            if (!i || !j) return
            const a = (i - 1) * outs.length + j,
                b = i * outs.length + j
            faces.push(a - 1, a, b, a - 1, b, b - 1)
        }),
    )
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(place, 3))
    geometry.setAttribute(
        'normal',
        new Float32BufferAttribute(
            place.map((_, i) => +(i % 3 === 1)),
            3,
        ),
    )
    geometry.setAttribute('lane', new Float32BufferAttribute(lane, 2))
    geometry.setIndex(faces)
    return geometry
}
function middle(steps: number[]) {
    const rim = steps.map(at => {
        const { x, z } = spot(at, inner - 0.5)
        return new Vector2(x, -z)
    })
    const geometry = new ShapeGeometry(new Shape(rim)).rotateX(-Math.PI / 2),
        at = geometry.getAttribute('position')
    const lane = Array.from({ length: at.count }, (_, i) => [at.getX(i), at.getZ(i)]).flat()
    geometry.setAttribute('lane', new Float32BufferAttribute(lane, 2))
    return geometry
}

/** The numbers of the lanes, to be read by whoever runs over them. */
function numbers({ keep, tint }: Look) {
    const sheet = document.createElement('canvas'),
        pen = sheet.getContext('2d')
    sheet.width = 1024
    sheet.height = 160
    if (pen) {
        pen.font = "600 120px 'Inter Variable',Inter,-apple-system,'Segoe UI',sans-serif"
        pen.textAlign = 'center'
        pen.textBaseline = 'middle'
        pen.fillStyle = lights.chalk
        for (let i = 0; i < 8; i++) pen.fillText(String(i + 1), 64 + i * 128, 86)
    }
    const map = keep(new CanvasTexture(sheet)),
        paint = keep(new MeshLambertMaterial({ map, transparent: true, depthWrite: false }))
    map.anisotropy = 8
    paint.color = tint.line.value
    const mesh = new Mesh(keep(new PlaneGeometry(8 * laneM, 1.52)), paint),
        { x, z } = spot(-2.2, inner + 4 * laneM)
    mesh.rotation.set(-Math.PI / 2, 0, -Math.PI / 2)
    mesh.position.set(x, 0.012, z)
    return mesh
}

export interface Ground {
    /** `t` is how much of the running view there is, already eased. */
    update: (shot: Shot, t: number, seconds: number, still: boolean) => void
}
export function openGround(scene: Scene, look: Look): Ground {
    const { tint, keep, fades, kind } = look
    const plan = {
        uStart: { value: 0 },
        uRep: { value: 0 },
        uRest: { value: 0 },
        uPitch: { value: laneM },
        uRun: { value: 0 },
        uAt: { value: 0 },
        uLeft: { value: 0 },
        uNext: { value: 0 },
        uNow: { value: 0 },
        uOn: { value: 0 },
        uStand: { value: 0 },
        uSee: { value: 0 },
    }
    const lay = (geometry: BufferGeometry, material: Material, y: number) => {
        const mesh = new Mesh(keep(geometry), keep(material))
        mesh.position.y = y
        mesh.receiveShadow = true
        scene.add(mesh)
    }
    const land = fades(new MeshLambertMaterial())
    land.color = tint.land.value
    lay(new CircleGeometry(400, 48).rotateX(-Math.PI / 2), land, -0.06)

    const steps = corners()
    const track = painted(new MeshLambertMaterial({ side: DoubleSide }), trackCode, {
        ...plan,
        uTrack: tint.track,
        uEdge: tint.edge,
        uLine: tint.line,
        uFast: { value: look.fast },
        uJog: { value: look.jog },
        uFastPale: { value: look.fastPale },
        uJogPale: { value: look.jogPale },
    })
    lay(strip(steps), track, 0)
    const grass = painted(new MeshLambertMaterial(), fieldCode, {
        uField: tint.field,
        uStripe: tint.stripe,
        uTrack: tint.edge,
        uLine: tint.line,
        uKind: kind,
    })
    lay(middle(steps), grass, -0.01)
    scene.add(numbers(look))

    return {
        update(shot, t, seconds, still) {
            const { moving, stand } = shot
            plan.uStart.value = wrap(shot.startM)
            plan.uRep.value = shot.repM
            plan.uRest.value = shot.restM
            plan.uPitch.value = shot.pitch
            plan.uRun.value = t
            plan.uAt.value = wrap(shot.at)
            plan.uLeft.value = shot.left
            plan.uNext.value = shot.nextM
            plan.uNow.value = +shot.fast
            plan.uStand.value = +stand
            const see = moving ? 1 : 0.0001,
                on = moving && !stand ? 1 : 0.0001
            plan.uSee.value += (see - plan.uSee.value) * (still ? 1 : soon(3, seconds))
            plan.uOn.value += (on - plan.uOn.value) * (still ? 1 : soon(stand ? 1.2 : 3, seconds))
        },
    }
}
