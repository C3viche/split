import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { courses } from '../data'
import { landmarks } from './catalog'
import type { CourseFile } from './model'
import { terrainOf } from './terrain'

const build = (id: string) =>
    terrainOf(
        JSON.parse(readFileSync(`src/course/files/courses/${id}.json`, 'utf8')) as CourseFile,
        landmarks.filter(mark => mark.course === id),
    )

describe('the shape of a course', () => {
    const london = build('london')
    it('keeps two passes over one street apart', () => {
        for (const id of courses) {
            const { road } = id === 'london' ? london : build(id)
            const way = (i: number) => {
                const a = road[Math.max(0, i - 3)]!,
                    b = road[Math.min(road.length - 1, i + 3)]!
                return Math.atan2(b.z - a.z, b.x - a.x)
            }
            // Points that run along another pass of the road and lie on it. Where they part or turn round, a few do.
            const touching = road.filter((point, i) =>
                road.some((other, j) => Math.abs(i - j) > 12 && point.distanceTo(other) < 0.9 && Math.abs(Math.cos(way(i) - way(j))) > 0.8),
            )
            expect(touching.length / road.length, id).toBeLessThan(0.02)
        }
    })
    it('carries the road over a famous bridge, straight and level', () => {
        const [span] = london.spans
        expect(span?.mark.file).toBe('tower-bridge')
        const heights = london.road.slice(span!.from, span!.to + 1).map(point => point.y)
        expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(1e-6)
        // It crosses the river, and the river is still there underneath.
        const middle = london.road[Math.round((span!.from + span!.to) / 2)]!
        expect(london.groundAt(middle.x, middle.z)!.y).toBeLessThan(middle.y - 0.4)
    })
    it('looks from where no hill hides the runner, and turns slowly', () => {
        for (const id of ['bigsur', 'jungfrau']) {
            const { at, bearing, groundAt } = build(id)
            let hidden = 0
            for (let k = 0; k <= 200; k++) {
                const place = k / 200,
                    point = at(place),
                    angle = bearing(place)
                if (k) expect(Math.abs(angle - bearing((k - 1) / 200))).toBeLessThan(0.4)
                const blocked = [0.25, 0.5, 0.75].some(t => {
                    const spot = groundAt(point.x + Math.sin(angle) * 18.4 * t, point.z + Math.cos(angle) * 18.4 * t)
                    return spot && spot.y > point.y + 1 + 7.4 * t
                })
                if (blocked) hidden++
            }
            // The camera rises over what is left.
            expect(hidden / 201, id).toBeLessThan(0.12)
        }
    })
})
