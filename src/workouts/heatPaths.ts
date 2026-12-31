/** The people whose paths are on the Workouts map: the viewer, and each member who shares a map with the group. */
import type { Stretch } from './stretch'
import { heatTimes, type Heat, type MapPerson } from './friends'
import { unpackLine } from './line'

export interface Person extends Omit<MapPerson, 'maps'> {
    /** What they share: the viewer's own are always whole. */
    maps: MapPerson['maps'] | 'own'
}

/** The paths of a heatmap. Every piece is as busy as the class it came in, which is all that was sent of how often. */
export function stretchesOfHeat(heat: Heat, who: number): Stretch[] {
    return heat.levels.flatMap((text, level) =>
        text ? unpackLine(text).map((points): Stretch => ({ points, times: heatTimes[level]!, discipline: 'run', who })) : [],
    )
}

/** Where people are, to the nearest town. The heatmaps of friends cover the world, and only the open town is drawn. */
export function nearStretches(stretches: Stretch[], at: { lat: number; lng: number }, reachM: number): Stretch[] {
    const east = Math.cos((at.lat * Math.PI) / 180)
    return stretches.filter(({ points }) => {
        const first = points[0]
        return !!first && 111_320 * Math.hypot(first.lat - at.lat, (((first.lng - at.lng + 540) % 360) - 180) * east) < reachM
    })
}
