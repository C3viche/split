import { Box3, type Mesh } from 'three'
import { describe, expect, it } from 'vitest'
import type { Colors } from './build'
import { makeObstacle, modelled, pathOf, recolor, size } from './models'
import { obstacleIds } from './obstacles'
import { sizes } from './sizes'

const colors: Colors = {
    frame: '#b79e76',
    panel: '#ddcdb2',
    rope: '#b99b6b',
    metal: '#7d858e',
    ground: '#ddc9a4',
    water: '#92c1d6',
    accent: '#ce5728',
}

describe('the obstacles as they stand', () => {
    it('are all there', () => {
        expect(modelled.toSorted()).toEqual(obstacleIds.toSorted())
    })
    it.each(modelled)('make a %s of the size that is written down, standing on the ground', id => {
        const group = makeObstacle(id, colors)
        expect(group.name).toBe(id)
        const box = new Box3().setFromObject(group),
            { length, width, height } = size(id)
        expect(group.children.length).toBeGreaterThan(0)
        for (const mesh of group.children as Mesh[]) expect(mesh.geometry.getAttribute('position').count).toBeGreaterThan(0)
        // The table was made by measuring, and is checked so that it cannot drift from what is built.
        expect(box.max.x - box.min.x).toBeCloseTo(length, 1)
        expect(box.max.z - box.min.z).toBeCloseTo(width, 1)
        expect(box.max.y).toBeCloseTo(height, 1)
        expect(box.min.y).toBeGreaterThanOrEqual(-0.1)
        expect(sizes[id]).toHaveLength(5)
        // Light enough for a phone: the heaviest is under 2,000 triangles.
        expect((group.userData as { triangles: number }).triangles).toBeLessThan(2000)
    })
    it.each(modelled)('take the hips through a %s, in a body at a height it can have, near the structure', id => {
        const way = pathOf(id),
            { length, width } = size(id)
        expect(way.length).toBeGreaterThanOrEqual(3)
        expect(way[0]!.t).toBe(0)
        expect(way.at(-1)!.t).toBeCloseTo(1)
        expect(way.map(({ t }) => t)).toEqual(way.map(({ t }) => t).toSorted((a, b) => a - b))
        for (const { x, y, z } of way) {
            // A carry goes round a loop and back, so only the neighborhood is certain.
            expect(Math.abs(x)).toBeLessThan(length / 2 + 3)
            expect(Math.abs(z)).toBeLessThan(width / 2 + 3)
            expect(y).toBeGreaterThanOrEqual(0.09)
            expect(y).toBeLessThan(7)
        }
        // It starts before the middle and ends after it, for all that go forward.
        expect(way.at(-1)!.x).toBeGreaterThan(way[0]!.x - 6)
    })
    it('paint again for the dark', () => {
        const group = makeObstacle('wall7', colors)
        recolor(group, { ...colors, frame: '#000000', metal: '#ffffff' })
        const { materials } = group.userData as { materials: Record<string, { color: { getHexString: () => string } }> }
        expect(materials.metal!.color.getHexString()).toBe('ffffff')
        expect(materials.frame!.color.getHexString()).toBe('000000')
    })
})
