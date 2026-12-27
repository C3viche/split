import { readFileSync } from 'node:fs'
import { BoxGeometry, PropertyBinding, SphereGeometry } from 'three'
import { describe, expect, it } from 'vitest'
import { fingerAt, fingerBend, smoothNormals } from './hands'
import { foldNormal } from './poseTable'

const read = (file: string) => readFileSync(new URL(file, import.meta.url))
interface Model {
    nodes: { name: string }[]
    animations: { name: string; channels: { target: { node: number; path: string } }[] }[]
}
/** What a runner's own run moves. The first part of a .glb is JSON. */
function movedBy(runner: number) {
    const file = read(`../course/files/runners/${runner}.glb`),
        { nodes, animations } = JSON.parse(file.toString('utf8', 20, 20 + file.readUInt32LE(12))) as Model
    return new Set(
        animations
            .find(({ name }) => name === 'run')
            ?.channels.map(({ target }) => PropertyBinding.sanitizeNodeName(nodes[target.node]!.name)),
    )
}

describe('the jog and the walk', () => {
    const { clips } = JSON.parse(read('files/gaits.json').toString()) as { clips: { name: string; tracks: { name: string }[] }[] }
    it('are both there', () => expect(clips.map(({ name }) => name).sort()).toEqual(['jog', 'walk']))
    // The front of the face hangs on a bone of its own that lies differently in each model. Setting it bends the face.
    it.each([1, 2, 3, 4, 5, 6, 7, 8])('move nothing in runner %i that their own run leaves alone', runner => {
        const own = movedBy(runner)
        expect(own.size).toBeGreaterThan(15)
        for (const { tracks } of clips) for (const { name } of tracks) expect(own).toContain(name.split('.')[0])
    })
})

describe('a hand that closes', () => {
    it('bends each finger further toward its tip', () => {
        const bends = [0, 0.3, 0.6, 1].map(part => fingerBend(part))
        expect(bends).toEqual([...bends].sort((a, b) => a - b))
        // More than a right angle, and less than all the way round into the palm.
        expect(bends[3]).toBeGreaterThan(Math.PI / 2)
        expect(bends[3]).toBeLessThan(Math.PI)
    })
    it('brings the tip back toward the wrist and into the palm', () => {
        const middle = fingerAt(0.45, 1),
            tip = fingerAt(1, 1)
        expect(tip.into).toBeGreaterThan(0.3)
        expect(tip.along).toBeLessThan(middle.along + 0.1)
        expect(Math.hypot(tip.along, tip.into)).toBeLessThan(0.9)
    })
    it('leaves the root of the finger where it is', () => {
        expect(fingerAt(0, 1)).toEqual({ along: 0, into: 0 })
    })
})

describe('smooth shading', () => {
    it('gives corners in the same place one normal', () => {
        const box = new BoxGeometry(1, 1, 1),
            normals = smoothNormals(box),
            at = box.getAttribute('position')
        for (let i = 0; i < at.count; i++) {
            const [x = 0, y = 0, z = 0] = normals.slice(i * 3)
            expect(x * at.getX(i) + y * at.getY(i) + z * at.getZ(i)).toBeGreaterThan(0.6)
            expect(Math.hypot(x, y, z)).toBeCloseTo(1)
        }
    })
    it('folds a normal into two bytes and back', () => {
        const at = new SphereGeometry(1, 16, 12).getAttribute('position')
        for (let i = 0; i < at.count; i++) {
            const folded = foldNormal(at.getX(i), at.getY(i), at.getZ(i))
            expect(Math.abs(folded)).toBeLessThan(32768)
            // As the shader does it.
            const a = (folded >> 8) / 127,
                b = ((folded << 24) >> 24) / 127,
                z = 1 - Math.abs(a) - Math.abs(b),
                t = Math.max(-z, 0),
                n = [a + (a >= 0 ? -t : t), b + (b >= 0 ? -t : t), z] as const,
                long = Math.hypot(...n)
            expect((n[0] * at.getX(i) + n[1] * at.getY(i) + n[2] * at.getZ(i)) / long).toBeGreaterThan(0.998)
        }
    })
})
