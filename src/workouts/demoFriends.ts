/** The made-up friends of the demo: one who shares routes and one who shares only a heatmap. Fetched only there. */
import type { NormalizedActivity } from '../data'
import { localDay, shift } from '../metrics'
import { mockWorkouts } from '../mock'
import { chance, paths, places, routeOf, rowOf, type Made } from './demo'
import type { FriendsMap, Heat } from './friends'
import { heatOf } from './heatmap'
import { packLine } from './line'
import type { WorkoutList } from './rows'
import { yearIn } from './days'

type Path = keyof typeof paths
const at = (luck: number, ...of: [Path, number][]): Path => {
    let left = luck * of.reduce((sum, [, share]) => sum + share, 0)
    for (const [path, share] of of) {
        if (left < share) return path
        left -= share
    }
    return of[0]![0]
}

/** A made-up friend's run on the day of one of the viewer's, a little shorter or longer and a little later in the day. */
function friendRun(
    who: string,
    base: NormalizedActivity,
    today: string,
    rest: { share: number; pick: (luck: number) => Path },
): Made | null {
    const day = localDay(base)
    if (day > today || chance(who + ' ' + day) > rest.share) return null
    const luck = chance(who + ' path ' + day)
    const scale = 0.85 + 0.3 * chance(who + ' size ' + day)
    return {
        workout: {
            ...base,
            id: `${who}-${base.id}`,
            athleteId: who,
            distanceM: base.distanceM === undefined ? undefined : Math.round(base.distanceM * scale),
            durationSec: Math.round(base.durationSec * scale * 1.06),
            elevationGainM: undefined,
            elevationLossM: undefined,
            avgHr: base.avgHr === undefined ? undefined : base.avgHr + 4,
            startTimeUtc: new Date(Date.parse(base.startTimeUtc) + Math.round(chance(who + ' hour ' + day) * 3) * 3_600_000).toISOString(),
        },
        path: rest.pick(luck),
    }
}

export interface DemoFriends {
    map: FriendsMap
    heat: (athlete: string) => Heat
    list: (athlete: string) => WorkoutList
    lines: (athlete: string, year: number) => Record<string, string>
}
let made: { today: string; friends: DemoFriends } | undefined
export function demoFriends(today: string): DemoFriends {
    if (made?.today === today) return made.friends
    const runs = mockWorkouts(today).filter(run => run.sport === 'road_run' || run.sport === 'trail_run')
    const eli = runs.flatMap(
        base => friendRun('eli', base, today, { share: 0.6, pick: luck => at(luck, ['lake', 5], ['north', 3], ['park', 2]) }) ?? [],
    )
    const zoe = runs.flatMap(
        base => friendRun('zoe', base, today, { share: 0.45, pick: luck => at(luck, ['west', 4], ['park', 3], ['north', 1]) }) ?? [],
    )
    const start = shift(today, -364)
    const friends: DemoFriends = {
        map: {
            mine: 7,
            people: [
                { id: 'eli', name: 'Eli', colorIndex: 6, maps: 'routes' },
                { id: 'zoe', name: 'Zoe', colorIndex: 8, maps: 'heat' },
            ],
        },
        // A heatmap hides nothing, so it is made from whole routes.
        heat: () => heatOf(zoe.filter(run => localDay(run.workout) > start).flatMap(run => packLine(routeOf(run, 0)) ?? [])),
        list: () => ({ today, rows: eli.map(rowOf), places, waiting: 0 }),
        lines: (_, year) =>
            Object.fromEntries(
                eli
                    .filter(run => yearIn(localDay(run.workout)) === year)
                    .flatMap(run => {
                        const line = packLine(routeOf(run))
                        return line ? [[run.workout.id, line]] : []
                    }),
            ),
    }
    made = { today, friends }
    return friends
}
