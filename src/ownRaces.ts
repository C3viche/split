import { createContext } from 'react'
import type { NormalizedActivity } from './data'
import type { Race } from './races'
import { sportInfo } from './ui'

/** The viewer's own races, past ones included. They say which of their workouts were one. */
export const OwnRaces = createContext<Race[]>([])

export const raceIn = (races: Race[], { id }: Pick<NormalizedActivity, 'id'>) => races.find(race => race.activity === id)

/** What a workout is called: its sport, or the race that it was. */
export function kindOf(item: Pick<NormalizedActivity, 'id' | 'sport'>, races: Race[]) {
    const race = raceIn(races, item)
    return race ? 'Race · ' + race.event : sportInfo[item.sport][0]
}
