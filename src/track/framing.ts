/** The camera: above the whole track, or beside the runner, and anywhere between. */
import { MathUtils, PerspectiveCamera, Plane, Raycaster, Vector2, Vector3 } from 'three'
import { clamp, lerp, soon } from './moves'
import { nearest, spot, turned } from './oval'
import { lapM, type Box, type Point, type Shot, type Stage } from './types'

const angle = 30,
    half = Math.tan(MathUtils.degToRad(angle / 2)),
    /** How far from straight up it looks down at the whole track. */
    tilt = 0.36
/** The view from above: from which side, how far away, and how far it is moved on the page to its free part. */
interface Above {
    az: number
    far: number
    x: number
    y: number
}
const origin = new Vector3()
function seat(camera: PerspectiveCamera, target: Vector3, az: number, pol: number, far: number) {
    const { x, y, z } = target,
        flat = far * Math.sin(pol)
    camera.position.set(x + flat * Math.sin(az), y + far * Math.cos(pol), z + flat * Math.cos(az))
    camera.lookAt(target)
}
const rim = Array.from({ length: lapM / 10 }, (_, i) => {
    const { x, z } = spot(i * 10, 10.5)
    return new Vector3(x, 0, z)
})

export interface Framing extends Pick<Stage, 'fit' | 'onPage' | 'under'> {
    camera: PerspectiveCamera
    /** What it looks at. */
    aim: Vector3
    /** Moves it for a frame. `t` is how much of the running view there is, already eased. Gives how far away it is. */
    move: (shot: Shot, t: number, along: number, out: number, seconds: number, still: boolean) => number
    /** How many times their size the runner is drawn, so that they are not a speck from high up. */
    grow: (far: number, tall: number) => number
}
export function openFraming(still: () => boolean): Framing {
    const camera = new PerspectiveCamera(angle, 1, 1, 2000),
        probe = new PerspectiveCamera(angle, 1, 1, 5000),
        aim = new Vector3(),
        above: Above = { az: 0, far: 400, x: 0, y: 0 },
        v = new Vector3()
    let width = 1,
        height = 1,
        free: Box = { left: 0, top: 0, right: 1, bottom: 1 },
        goal: Above | undefined,
        /** Whole turns between the two views, so that it takes the short way round. */
        latched: number | undefined,
        shownFar = 14,
        shownPol = 1.2

    /** As close as the whole track fits into the free part of the page, seen from this side. */
    function look(az: number, space: Box, pad: Point): Above {
        const wide = Math.max(60, space.right - space.left - 2 * pad.x),
            high = Math.max(60, space.bottom - space.top - 2 * pad.y)
        let near = 120,
            far = 4000,
            left = 0,
            right = 0,
            top = 0,
            bottom = 0
        for (let i = 0; i < 26; i++) {
            const middle = Math.sqrt(near * far)
            seat(probe, origin, az, tilt, middle)
            probe.updateMatrixWorld()
            left = top = Infinity
            right = bottom = -Infinity
            for (const point of rim) {
                v.copy(point).project(probe)
                left = Math.min(left, (v.x * width) / 2)
                right = Math.max(right, (v.x * width) / 2)
                top = Math.min(top, (-v.y * height) / 2)
                bottom = Math.max(bottom, (-v.y * height) / 2)
            }
            if (right - left > wide || bottom - top > high) near = middle
            else far = middle
        }
        return {
            az,
            far,
            x: (left + right) / 2 - (space.left + space.right - width) / 2,
            y: (top + bottom) / 2 - (space.top + space.bottom - height) / 2,
        }
    }

    const ray = new Raycaster(),
        ground = new Plane(new Vector3(0, 1, 0), 0),
        hit = new Vector3(),
        finger = new Vector2()
    return {
        camera,
        aim,
        fit(size, space, pad, beside) {
            width = Math.max(1, size.width)
            height = Math.max(1, size.height)
            free = beside
            camera.aspect = probe.aspect = width / height
            probe.updateProjectionMatrix()
            // Lying or upright, whichever is larger.
            const lying = look(0, space, pad),
                upright = look(-Math.PI / 2, space, pad),
                first = !goal
            goal = upright.far < lying.far ? upright : lying
            if (first || still()) Object.assign(above, goal)
        },
        move(shot, t, along, out, seconds, quiet) {
            // When the room for it changes, the track moves there and does not jump.
            if (goal) {
                const share = quiet ? 1 : soon(9, seconds)
                above.az += (goal.az - above.az) * share
                above.far += (goal.far - above.far) * share
                above.x += (goal.x - above.x) * share
                above.y += (goal.y - above.y) * share
            }
            const share = quiet ? 1 : soon(4, seconds)
            shownFar *= (shot.far / shownFar) ** share
            shownPol += (shot.pol - shownPol) * share
            // Behind them, a little to the inside, so the stands and trees go by.
            const beside = (width < height ? -1.95 : -2.1) + turned(shot.at) + shot.yaw
            if (latched === undefined || shot.view === 0 || shot.view === 1)
                latched = Math.round((beside - above.az) / (2 * Math.PI)) * 2 * Math.PI
            const far = above.far * (shownFar / above.far) ** t
            // It stays with half of the way they wander, so they walk about in the picture.
            const { x, z } = spot(shot.at + along * 0.5, out)
            aim.set(x * t, 1.05 * t, z * t)
            seat(camera, aim, lerp(above.az + latched, beside, t), lerp(tilt, shownPol, t), far)
            camera.near = Math.max(0.3, far * 0.06)
            camera.far = far * 2 + 700
            // This also brings the camera's own numbers up to date.
            camera.setViewOffset(
                width,
                height,
                lerp(above.x, ((width - free.left - free.right) / 2) * shot.aside, t),
                lerp(above.y, (height - free.top - free.bottom) / 2, t),
                width,
                height,
            )
            camera.updateMatrixWorld()
            return far
        },
        grow: (far, tall) => clamp((((far * half * 2) / height) * tall) / 1.8, 1, 9),
        onPage(at, out) {
            const { x, z } = spot(at, out)
            v.set(x, 0, z).project(camera)
            return { x: ((v.x + 1) / 2) * width, y: ((1 - v.y) / 2) * height }
        },
        under(x, y) {
            ray.setFromCamera(finger.set((x / width) * 2 - 1, 1 - (y / height) * 2), camera)
            if (!ray.ray.intersectPlane(ground, hit)) return undefined
            return { ...nearest(hit.x, hit.z), scale: height / 2 / half / (goal ?? above).far }
        },
    }
}
