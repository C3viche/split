/** Where the trees grow. */
import { dice } from './moves'
import { spot } from './oval'
import { lapM } from './types'

export const treeKinds = ['oak', 'birch', 'pine'] as const
export type TreeKind = (typeof treeKinds)[number]
export interface Tree {
    kind: TreeKind
    x: number
    z: number
    turn: number
    /** Metres. */
    tall: number
    /** Close enough to the track to be drawn finely and to cast a shadow. */
    near: boolean
}
const heights: Record<TreeKind, [number, number]> = { oak: [8, 11], birch: [10, 13], pine: [12, 16] }

/** Whether something else stands there: a stand, the pavilion or a mast. */
export const builtOver = (x: number, z: number) =>
    (x > -60 && x < 57 && z > 0 && z < 73) ||
    (Math.abs(x) < 22 && z < 0 && z > -64) ||
    (Math.abs(Math.abs(x) - 56) < 6 && Math.abs(Math.abs(z) - 56) < 6)

/** Loose groups, each mostly of one kind, with a single tree here and there. The same every time. */
export function placeTrees(): Tree[] {
    const chance = dice(11),
        trees: Tree[] = []
    const plant = (kind: TreeKind, x: number, z: number, out: number) => {
        // Close to the track a pine would only show its trunk.
        if (kind === 'pine' && out < 36) kind = chance() < 0.6 ? 'oak' : 'birch'
        const apart = kind === 'oak' ? 7.5 : 4.6
        if (builtOver(x, z) || trees.some(tree => Math.hypot(tree.x - x, tree.z - z) < apart)) return
        const [low, high] = heights[kind]
        trees.push({ kind, x, z, turn: chance() * 2 * Math.PI, tall: low + chance() * (high - low), near: out < 42 })
    }
    for (let n = 0; n < 260 && trees.length < 128; n++) {
        const at = ((n * 0.618034) % 1) * lapM,
            out = 26 + chance() ** 1.4 * 46,
            share = chance(),
            own: TreeKind = share < 0.4 ? 'oak' : share < 0.68 ? 'birch' : 'pine',
            size = 1 + Math.floor(chance() * 5)
        for (let i = 0; i < size; i++) {
            const far = i ? 3 + chance() * 10 : 0,
                way = chance() * 2 * Math.PI,
                wide = Math.max(25, out + Math.cos(way) * far),
                { x, z } = spot(at + Math.sin(way) * far * 0.7, wide)
            plant(chance() < 0.8 ? own : treeKinds[Math.floor(chance() * 3)]!, x, z, wide)
        }
    }
    return trees
}
