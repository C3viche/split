import { describe, it, expect } from 'vitest'
import { accessOf, seenKinds, trimRoute, project } from './privacy'
import { MockAdapter } from '../src/mock'
import { must } from '../src/testing'

const today = '2026-12-21'
const data = await new MockAdapter().load(today)
const base = { shareRoutes: false, shareHealthMetrics: false, privacyZoneRadiusM: 300, hideEnds: true }
const point = (lng: number) => ({ lat: 0, lng })

describe('route privacy', () => {
    it('trims both ends and every return to a custom zone without mutation', () => {
        const input = [0, 0.001, 0.01, 0.02, 0.03, 0.02, 0.04, 0.049, 0.05].map(point)
        expect(trimRoute(input, [{ ...point(0.02), radiusM: 100 }])).toEqual([0.01, 0.03, 0.04].map(point))
        expect(input).toHaveLength(9)
    })
    it('handles short, empty, single and out-and-back routes', () => {
        for (const route of [[], [0], [0, 0.001, 0.002]]) expect(trimRoute(route.map(point), [])).toEqual([])
        expect(trimRoute([0, 0.001, 0.01, 0.001, 0].map(point), [])).toEqual([point(0.01)])
    })
    it('handles antimeridian, configured radii, and rejects invalid input', () => {
        expect(trimRoute([179.999, -179.999, 0, 179.999].map(point), [])).toEqual([point(0)])
        expect(trimRoute([0, 0.01, 0].map(point), [], 1200)).toEqual([])
        expect(() => trimRoute([point(NaN)], [])).toThrow()
        expect(() => trimRoute([point(0)], [], -1)).toThrow()
        expect(() => trimRoute([point(0)], [{ lat: 91, lng: 0, radiusM: 1 }])).toThrow()
    })
})

describe('server projection', () => {
    const sample = {
        ...data,
        dailyMetrics: [{ athleteId: 'eli', date: today, restingHr: 42, hrvMs: 74, sleepSec: 20000 }],
        activities: data.activities.map(a => ({ ...a, route: [0, 0.01, 0.02].map((lng, i) => ({ ...point(lng), t: i })) })),
    }
    const group = { ...base, athleteId: 'eli', visibility: 'group' as const }
    it('drops private and missing settings everywhere, while owner retains details', () => {
        const result = project(sample, 'mia', [{ ...group, visibility: 'private' }], today)
        expect(result.athletes.map(a => a.id)).toEqual(['mia'])
        expect(result.activities.length).toBeGreaterThan(0)
        expect(JSON.stringify(result)).not.toContain('eli')
        expect(result.groups.every(g => g.athleteIds.length === 1)).toBe(true)
    })
    it('limits summary to weekly totals and goals', () => {
        const result = project(
            sample,
            'mia',
            [{ ...group, visibility: 'summary_only', shareRoutes: true, shareHealthMetrics: true }],
            today,
        )
        expect(result.activities.every(a => a.athleteId === 'mia')).toBe(true)
        expect(result.goals.some(a => a.athleteId === 'eli')).toBe(true)
        expect(result.athletes.find(a => a.id === 'eli')).toEqual({ id: 'eli', name: 'Eli Brooks', colorIndex: 1 })
        expect(must(result.summaries?.[0]).athleteId).toBe('eli')
        expect(result.dailyMetrics).toEqual([])
    })
    it('filters group membership, health and trimmed routes independently', () => {
        const result = project(sample, 'dev', [group], today)
        expect(result.groups.some(g => g.id === 'road')).toBe(false)
        expect(result.dailyMetrics).toEqual([])
        expect(result.activities.find(a => a.athleteId === 'eli')?.route).toBeUndefined()
        const shared = project(sample, 'dev', [{ ...group, shareRoutes: true, shareHealthMetrics: true }], today)
        expect(shared.dailyMetrics).toEqual(sample.dailyMetrics)
        expect(shared.activities.find(a => a.athleteId === 'eli')?.route).toEqual([point(0.01)])
        expect(project({ ...sample, groups: [] }, 'dev', [group], today).athletes).toHaveLength(1)
    })
})

describe('a heatmap', () => {
    const policy = { ...base, athleteId: 'zoe', visibility: 'private' as const, shareHeat: true }
    it('is seen at every level, and is no workout, whole or in part', () => {
        for (const visibility of ['private', 'summary_only', 'group'] as const) {
            const access = accessOf({ ...policy, visibility }, 'mia')
            expect(access.heat).toBe(true)
            expect(access.routes).toBe(false)
        }
        expect(accessOf({ ...policy, visibility: 'private' }, 'mia').shown.size).toBe(0)
    })
    it('is not seen unless it is chosen, and is always its owner’s', () => {
        expect(accessOf({ ...policy, shareHeat: false }, 'mia').heat).toBe(false)
        expect(accessOf({ ...policy, shareHeat: undefined }, 'mia').heat).toBe(false)
        expect(accessOf({ ...policy, shareHeat: false }, 'zoe').heat).toBe(true)
    })
    it('is named among what a group sees, with or without totals', () => {
        expect(seenKinds(policy)).toEqual(['heatmap'])
        expect(seenKinds({ ...policy, visibility: 'summary_only' })).toEqual(['mileage', 'goal', 'heatmap'])
        expect(seenKinds({ ...policy, shareHeat: false })).toEqual([])
    })
})
