/** The track as a 3D picture: the plan drawn on it, the runner, the stadium and its people. It draws what it is told and changes nothing else. */
import { DirectionalLight, HemisphereLight, PCFShadowMap, PMREMGenerator, Scene, Vector3, WebGLRenderer } from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { lights } from './colors'
import { openCrowd, type Crowd } from './crowd'
import { openFraming } from './framing'
import { openGround } from './ground'
import { openLook } from './look'
import { clamp, smooth, soon } from './moves'
import { placePeople } from './people'
import { openRunner } from './runner'
import { openCoach, openTrees } from './scenery'
import { openStadium } from './stadium'
import type { OpenStage, Stage } from './types'

/** What is given up, step by step, where frames come late: first pixels, then finer shadows, then a part of the crowd. */
const levels = [
    { pixels: 1, shadow: 2048, crowd: 1 },
    { pixels: 0.75, shadow: 2048, crowd: 1 },
    { pixels: 0.65, shadow: 1024, crowd: 1 },
    { pixels: 0.5, shadow: 1024, crowd: 0.45 },
] as const
/** Where the sun stands, seen from the ground. */
const sunward = new Vector3(-0.42, 0.866, 0.28).normalize()

export const openStage = ((canvas, still, number): Stage => {
    // Throws where there is no WebGL.
    const renderer = new WebGLRenderer({ canvas, antialias: true })
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = PCFShadowMap
    const scene = new Scene(),
        look = openLook(canvas),
        framing = openFraming(still),
        { camera, aim } = framing,
        // Flat ground in the sun comes out in exactly the color it was given.
        sky = new HemisphereLight(lights.sky, lights.bounce, 1.9),
        sun = new DirectionalLight(lights.sun, 1.43),
        light = sun.shadow.camera
    scene.background = look.page
    sun.castShadow = true
    sun.shadow.mapSize.set(levels[0].shadow, levels[0].shadow)
    sun.shadow.normalBias = 0.05
    sun.shadow.radius = 1.5
    light.near = 20
    light.far = 400
    scene.add(sky, sun, sun.target)
    const maker = new PMREMGenerator(renderer),
        lamps = new RoomEnvironment(),
        room = maker.fromScene(lamps, 0.04)
    lamps.dispose()
    maker.dispose()

    let disposed = false,
        crowd: Crowd | undefined,
        level = 0,
        time = 0,
        cheer = 0,
        reach = 0,
        size = { width: 1, height: 1 }
    const gone = () => disposed
    look.read()
    const ground = openGround(scene, look),
        stadium = openStadium(scene, look),
        runner = openRunner(look, room.texture, number, gone),
        { position } = runner.group
    scene.add(runner.group)
    const people = openCrowd(scene, look, placePeople(), gone).then(made => {
        crowd = made
        made?.size(levels[level]!.crowd)
    })
    function pixels() {
        renderer.setPixelRatio(Math.min(devicePixelRatio, 2) * levels[level]!.pixels)
        renderer.setSize(size.width, size.height, false)
    }

    return {
        // Whatever does not load is only left out.
        ready: Promise.allSettled([runner.ready, people, openTrees(scene, look, gone), openCoach(scene, look, room.texture, gone)]),
        fit(next, above, pad, beside) {
            size = next
            pixels()
            framing.fit(next, above, pad, beside)
        },
        theme: look.read,
        field: stadium.field,
        onPage: framing.onPage,
        under: framing.under,
        lean: runner.lean,
        quality(next) {
            const to = clamp(Math.round(next), 0, levels.length - 1)
            if (to === level) return
            level = to
            if (sun.shadow.mapSize.x !== levels[to]!.shadow) {
                sun.shadow.mapSize.setScalar(levels[to]!.shadow)
                // A map keeps the size it was made with.
                sun.shadow.map?.dispose()
                sun.shadow.map = null
            }
            crowd?.size(levels[to]!.crowd)
            pixels()
        },
        draw(shot, seconds) {
            if (disposed) return
            const quiet = still(),
                t = smooth(shot.view)
            ground.update(shot, t, seconds, quiet)
            const out = runner.place(shot, t, seconds, quiet),
                far = framing.move(shot, t, runner.pace.along, out, seconds, quiet)
            runner.pose(shot, framing.grow(far, shot.tall), seconds, quiet)
            // Close up the shadow only has to reach what is near.
            const wanted = clamp(far * 0.7, 24, 118)
            sun.target.position.copy(aim)
            sun.position.copy(aim).addScaledVector(sunward, 200)
            if (Math.abs(reach - wanted) > wanted * 0.02) {
                reach = wanted
                light.left = light.bottom = -reach
                light.right = light.top = reach
                light.updateProjectionMatrix()
                sun.shadow.bias = -0.00002 * reach
            }
            look.eye.copy(camera.position)
            look.aim.set(position.x, 1, position.z)
            look.cut.value = 1 - clamp((camera.position.distanceTo(position) - 80) / 40, 0, 1)
            // The crowd cheers in the fast parts.
            time += seconds
            cheer += (+(shot.moving && shot.fast && shot.view > 0.5) - cheer) * soon(1.5, seconds)
            stadium.update(seconds, quiet)
            crowd?.update(time, quiet, cheer, position, camera)
            renderer.render(scene, camera)
        },
        dispose() {
            if (disposed) return
            disposed = true
            scene.clear()
            look.dispose()
            room.dispose()
            sun.dispose()
            renderer.dispose()
            // A browser allows only a few at a time, and this page can be opened many times.
            renderer.forceContextLoss()
        },
    }
}) satisfies OpenStage
