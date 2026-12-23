import { z } from 'zod'
import { categories, DashboardDataSchema, defaultCategories, PointSchema, type Category, type DashboardData,
    type Settings } from '../src/data'
import { localDay, monday, summarize } from '../src/metrics'

type Point = z.infer<typeof PointSchema>
type Zone = Point & { radiusM: number }
type Policy = Pick<Settings,'visibility'|'shareRoutes'|'privacyZoneRadiusM'> & { athleteId: string, shareHealthMetrics: boolean }

/** The stored choice, or what the list starts with for someone who has not made one. */
export function chosenCategories(stored: string | null, sharedHealth: boolean): Category[] {
    if (stored === null) return sharedHealth ? [...categories] : defaultCategories
    const ticked = JSON.parse(stored) as string[]
    return categories.filter(c => ticked.includes(c))
}

/** The one health switch of the deployed Worker, on only when everything it showed is ticked. */
export function healthSwitch(ticked: Category[]) {
    return (['restingHr','hrvSleep','vo2max'] as const).every(c => ticked.includes(c))
}

function inside(point: Point, center: Zone) {
    const rad = Math.PI / 180
    const a = Math.sin((point.lat-center.lat)*rad/2)**2 +
        Math.cos(point.lat*rad)*Math.cos(center.lat*rad)*Math.sin((point.lng-center.lng)*rad/2)**2
    return 12742000 * Math.asin(Math.sqrt(Math.min(1,a))) <= center.radiusM
}

export function trimRoute(points: Point[], zones: Zone[], radiusM = 300) {
    const route = z.array(PointSchema).parse(points)
    const excluded = z.array(PointSchema.extend({radiusM:z.number().positive()})).parse(zones)
    z.number().positive().parse(radiusM)
    if (!route.length) return []
    excluded.push({...route[0],radiusM},{...route[route.length-1],radiusM})
    return route.filter(p => !excluded.some(zone => inside(p,zone)))
}

export function project(input: DashboardData, viewerId: string, policies: Policy[], today: string) {
    // Strip unknown fields before considering a record for sharing.
    const data = DashboardDataSchema.parse(input)
    const memberships = data.groups.filter(g => g.athleteIds.includes(viewerId))
    const peers = new Set(memberships.flatMap(g => g.athleteIds))
    const visible = policies.filter(p => peers.has(p.athleteId) && p.athleteId !== viewerId && p.visibility !== 'private')
    const ids = new Set([viewerId,...visible.map(p => p.athleteId)])
    const detailed = new Map(visible.filter(p => p.visibility === 'group').map(p => [p.athleteId,p]))
    const summaries = visible.filter(p => p.visibility === 'summary_only').map(({athleteId}) => ({
        athleteId, ...summarize(data.activities.filter(a => a.athleteId === athleteId &&
            localDay(a) >= monday(today) && localDay(a) <= today)),
    }))
    const activities = data.activities.flatMap(a => {
        if (a.athleteId === viewerId) return [a]
        const policy = detailed.get(a.athleteId)
        if (!policy) return []
        const {route,...activity} = a
        return route && policy.shareRoutes
            ? [{...activity,route:trimRoute(route,[],policy.privacyZoneRadiusM)}] : [activity]
    })
    return DashboardDataSchema.parse({
        viewerId, activities, summaries,
        groups: memberships.map(g => ({...g,athleteIds:g.athleteIds.filter(id => ids.has(id))})),
        athletes: data.athletes.filter(a => ids.has(a.id)).map(a =>
            a.id === viewerId || detailed.has(a.id) ? a
                : {id:a.id,name:a.name,colorIndex:a.colorIndex,...('photo' in a ? {photo:a.photo} : {})}),
        goals: data.goals.filter(g => ids.has(g.athleteId)),
        dailyMetrics: data.dailyMetrics?.filter(d => d.athleteId === viewerId || detailed.get(d.athleteId)?.shareHealthMetrics),
    })
}

// Keep breaks at each excluded point, including intermediate returns home.
export function segments(points:Point[],radiusM:number) {
    if(!points.length) return []
    const ends=[points[0],points[points.length-1]].map(p=>({...p,radiusM}))
    const result:Point[][]=[]
    let part:Point[]=[]
    for(const point of points) {
        if(ends.some(end=>inside(point,end))) part=[]
        else {
            part.push(point)
            if(part.length===2) result.push(part)
        }
    }
    return result
}
