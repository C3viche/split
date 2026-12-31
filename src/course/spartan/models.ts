/** The 28 obstacles as they stand: their shapes, their sizes, and where the hips of whoever runs them go. */
import { Group, type MeshStandardMaterial } from 'three'
import { kit, type ColorKey, type Colors, type Model, type Pose } from './build'
import type { ObstacleId } from './obstacles'
import { ground } from './models-ground'
import { overhead } from './models-overhead'
import { sizes } from './sizes'
import { walls } from './models-walls'

const models: Partial<Record<ObstacleId, Model>> = { ...overhead, ...walls, ...ground }
/** The obstacles that have a shape. All of them, once the last is added. */
export const modelled = Object.keys(models) as ObstacleId[]
const modelOf = (id: ObstacleId) => {
    const model = models[id]
    if (!model) throw new Error('No model of ' + id)
    return model
}

/** Meters: length along the run, width across it, and height. */
export function size(id: ObstacleId) {
    const [length, width, height] = sizes[id]
    return { length, width, height }
}

/** One point of the way through an obstacle, with the share of the way that has gone by (0 to 1, by distance). */
export interface Waypoint {
    t: number
    x: number
    y: number
    z: number
    pose: Pose
}
/** Where the hips go, from the run-in to the run-out, in the obstacle's own frame (centered, going toward +x). */
export function pathOf(id: ObstacleId): Waypoint[] {
    const [, , , offX, offZ] = sizes[id]
    const points = modelOf(id)
        .path()
        .map(([x, y, z, pose]) => ({ x: x - offX, y, z: z - offZ, pose }))
    const along = [0]
    points.forEach((point, i) => {
        const before = points[i - 1]
        if (before) along.push(along[i - 1]! + Math.hypot(point.x - before.x, point.y - before.y, point.z - before.z))
    })
    const total = along.at(-1) || 1
    return points.map((point, i) => ({ ...point, t: along[i]! / total }))
}

/** A new group of shapes, a mesh for each color, centered and standing on y = 0. Its materials are in `userData.materials`. */
export function makeObstacle(id: ObstacleId, colors: Colors): Group {
    const [, , , offX, offZ] = sizes[id],
        b = kit()
    modelOf(id).build(b)
    const group = b.build(colors, [offX, offZ])
    group.name = id
    return group
}

/** Paints it again, for light or dark. */
export function recolor(group: Group, colors: Colors) {
    const { materials } = group.userData as { materials: Partial<Record<ColorKey, MeshStandardMaterial>> }
    for (const [key, material] of Object.entries(materials)) material.color.set(colors[key as ColorKey])
}
