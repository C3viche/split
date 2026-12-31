/** The types of athlete.js, which is kept as it was made. What the runner does at an obstacle is decided there, from nothing but what is passed in. */
import type { Group, Material, Matrix4, Object3D } from 'three'
import type { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

/** The parts of three.js that it uses. */
export interface Three {
    Box3: unknown
    BoxGeometry: unknown
    CapsuleGeometry: unknown
    CylinderGeometry: unknown
    Group: unknown
    IcosahedronGeometry: unknown
    Matrix4: unknown
    Mesh: unknown
    MeshStandardMaterial: unknown
    Quaternion: unknown
    TorusGeometry: unknown
    Vector3: unknown
}
/** The obstacles' shapes: where the hips go, and how large each is. */
export interface Obstacles {
    path: (id: string) => { t: number; x: number; y: number; z: number; pose: string }[]
    _sizes: Record<string, number[]>
    size: (id: string) => { length: number; width: number; height: number }
    /** A shape of the obstacle, to push the body out of it. Its materials are in `userData.materials`. */
    makeObstacle: (three: unknown, id: string, colors: Record<string, number>) => Group
}
/** The clips, read from clips.glb. */
export interface Clips {
    clips: Record<string, { duration: number }>
}
export interface Athlete {
    /** Put this in the scene. */
    frame: Group
    body: Object3D
    bones: Record<string, Object3D>
    props: Group
    /** Made for what is carried, pulled or thrown, which may be painted. */
    material?: (kind: string) => Material
}
export function setup(three: Three, loader: typeof GLTFLoader, obstacles: Obstacles): void
export function loadClips(buffer: ArrayBuffer): Promise<Clips>
/** `scene` is a runner of its own: the body is taken into the athlete's frame. */
export function makeAthlete(clips: Clips, scene: Object3D): Athlete
export interface Running {
    /** The ground under the runner, in world space (or in the frame, if one is given). */
    at: { x: number; y: number; z: number }
    yaw: number
    /** Meters a second on the course. */
    speed?: number
    /** Race seconds for each real second. */
    rate?: number
    /** Meters run, so that the feet do not slide. */
    distance?: number
    /** Real seconds spent playing. */
    wall?: number
    moving?: boolean
    tired?: number
    frame?: Matrix4 | null
}
export function placeRunning(athlete: Athlete, running: Running): void
export interface AtObstacle {
    duration?: number
    rate?: number
    wall?: number
    moving?: boolean
    frame?: Matrix4
    exit?: { x: number; z: number }
    tired?: number
}
export function placeAtObstacle(
    athlete: Athlete,
    id: string,
    along: number,
    result: 'clears' | 'misses',
    clock: number,
    options?: AtObstacle,
): void
