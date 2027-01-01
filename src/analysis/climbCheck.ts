/**
 * Whether the climb that a watch recorded can be believed, given the climb of the ground under the route. Pure, no I/O.
 * A wrong correction is worse than a missed one, so the thresholds are wide: the ground comes in pixels of 30 m, which miss small
 * rises (a flat course of 40 m reads 1 to 50 m), and a bridge or a cliff can make it wrong. When in doubt, it only suggests.
 */
import type { Sport } from '../data'
import type { Ground } from './groundClimb'

/** Raised when the method changes, so that every workout is judged again. */
export const climbMethod = 1

/** On foot or by bike, outdoors. The others climb by stairs, lifts or nothing. */
export const checkedSports: readonly Sport[] = ['road_run', 'trail_run', 'hiking', 'walking', 'cycling']

/** The route must be this much of the distance to say anything, and this much to correct by itself. */
export const leastShare = 0.85,
    wholeShare = 0.95
/** A line is a little shorter than the distance it was made from, and never much longer. */
export const mostShare = 1.25
/** More of the route than this without a height says nothing. */
export const mostMissing = 0.05

/** Far too high: more than three times what the ground gives, and 150 m more. */
export const fixTimes = 3,
    fixExtraM = 150
/** Quite high: the recorded climb is suggested to be replaced from here. */
export const suggestTimes = 2,
    suggestExtraM = 80
/** Far too low: less than this share of what the ground gives, and short by at least 150 m. Never done by itself. */
export const lowShare = 0.4,
    lowExtraM = 150
/** The ground is sure of itself while a move of 20 m to each side changes the climb by less than this. */
export const sureSpreadM = 30,
    sureSpreadShare = 0.5

export interface Evidence {
    sport: Sport
    treadmill?: boolean
    /** What the watch recorded. */
    recordedM: number | undefined
    distanceM: number | undefined
    ground: Ground
    /** Bridges of the route that are too big to judge by the ground. */
    bigBridges: number
}
export type Judgement = { verdict: 'fine' | 'unknown' } | { verdict: 'fix' | 'suggest'; climbM: number; why: 'high' | 'low' }

const fine: Judgement = { verdict: 'fine' },
    unknown: Judgement = { verdict: 'unknown' }

/** Whether a workout is one that can be judged at all, before its route is looked at. */
export const canJudge = ({ sport, treadmill, recordedM, distanceM }: Pick<Evidence, 'sport' | 'treadmill' | 'recordedM' | 'distanceM'>) =>
    checkedSports.includes(sport) && !treadmill && recordedM !== undefined && !!distanceM && distanceM >= 1000

export function judgeClimb({ ground, bigBridges, recordedM, distanceM, ...workout }: Evidence): Judgement {
    if (!canJudge({ recordedM, distanceM, ...workout }) || recordedM === undefined || !distanceM) return unknown
    const share = ground.lengthM / distanceM
    if (share < leastShare || share > mostShare || ground.missingM > mostMissing * ground.lengthM) return unknown
    const sure = ground.spreadM <= Math.max(sureSpreadM, sureSpreadShare * ground.climbM)
    // The ground read to either side, the widest way each time.
    const high = ground.climbM + ground.spreadM,
        low = Math.max(0, ground.climbM - ground.spreadM)
    const climbM = Math.round(ground.climbM)
    if (recordedM > suggestTimes * high + suggestExtraM) {
        const far = recordedM > fixTimes * high + fixExtraM
        return { verdict: far && sure && !bigBridges && share >= wholeShare ? 'fix' : 'suggest', climbM, why: 'high' }
    }
    // A grid misses small rises, so a low climb is no proof, and a bridge may hide one that the ground does not show.
    if (recordedM < lowShare * low && low - recordedM >= lowExtraM && sure && !bigBridges) return { verdict: 'suggest', climbM, why: 'low' }
    return fine
}
