import type { Discipline } from '../analysis/sports'
import type { Position } from '../analysis/route'

/** Part of the drawn network of routes, along which the same number of workouts passed. */
export interface Stretch {
    points: Position[]
    /** How many different workouts passed here. */
    times: number
    /** The discipline that passed most often. */
    discipline: Discipline
    /** Whose path this is, when the map shows more than one person. Counts from 0 in the order of the names. */
    who?: number
}
