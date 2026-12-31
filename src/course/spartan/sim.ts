/** The race as time: running, the obstacles, and a penalty loop for each one that is missed. See NOTES in the sketch for the sources. */
import { obstacleFacts, type ObstacleId } from './obstacles'

/** What a member says they would do on race day. An obstacle with no answer is not sure, and says so. */
export type Answer = 'clears' | 'misses'
export type Answers = Partial<Record<ObstacleId, Answer>>

export interface Stop {
    id: ObstacleId
    /** Metres from the start. */
    m: number
}
export interface Leg extends Stop {
    /** When the runner gets to it, in seconds from the start of the race. */
    at: number
    seconds: number
    outcome: Answer | 'unknown'
}
export interface Input {
    lengthM: number
    /** The grade, rise over run, around a place along the course. */
    slopeAt: (m: number) => number
    stops: Stop[]
    /** Seconds a kilometer takes on flat ground. */
    flatPace: number
    answers?: Answers
    /** Seconds one penalty loop takes. Without it, 200 m at the flat pace. */
    loopSeconds?: number
    /** Scales every obstacle's time. */
    factor?: number
}
export interface Race {
    /** Seconds from the start to a place on the course, with only the running counted. */
    runAt: (m: number) => number
    runSeconds: number
    obstacleSeconds: number
    loops: number
    loopSeconds: number
    /** Obstacles with no answer. They add nothing to the total. */
    unsure: number
    total: number
    /** The total if every one of the obstacles that is not sure were missed. */
    worst: number
    legs: Leg[]
}

/** Minetti et al. 2002, J Appl Physiol 93:1039: energy cost of running in J/(kg*m) at a grade, valid from -0.45 to 0.45. */
const cost = (grade: number) => {
    const g = Math.max(-0.45, Math.min(0.45, grade))
    return 155.4 * g ** 5 - 30.4 * g ** 4 - 43.3 * g ** 3 + 46.3 * g ** 2 + 19.5 * g + 3.6
}
const flatCost = 3.6
const step = 5

function runProfile(lengthM: number, slopeAt: Input['slopeAt'], flatPace: number) {
    const n = Math.max(1, Math.ceil(lengthM / step)),
        ds = lengthM / n,
        cumulative = [0]
    for (let k = 0; k < n; k++) cumulative.push(cumulative[k]! + (flatPace * (cost(slopeAt((k + 0.5) * ds)) / flatCost) * ds) / 1000)
    const at = (m: number) => {
        const x = Math.max(0, Math.min(lengthM, m)) / ds,
            k = Math.min(n - 1, Math.floor(x))
        return cumulative[k]! + (cumulative[k + 1]! - cumulative[k]!) * (x - k)
    }
    return { total: cumulative[n]!, at }
}

export function simulate({ lengthM, slopeAt, stops, flatPace, answers = {}, loopSeconds, factor = 1 }: Input): Race {
    const run = runProfile(lengthM, slopeAt, flatPace),
        loop = loopSeconds ?? 0.2 * flatPace
    let obstacleSeconds = 0,
        loops = 0,
        unsure = 0,
        delay = 0
    const legs: Leg[] = stops
        .toSorted((a, b) => a.m - b.m)
        .map(stop => {
            const { rule, seconds: base } = obstacleFacts[stop.id],
                seconds = base * factor,
                answer = answers[stop.id]
            // Failing a mandatory obstacle is disqualification, not a penalty: it is always counted as finished.
            const outcome: Leg['outcome'] = rule === 'must' ? 'clears' : (answer ?? 'unknown')
            const leg: Leg = { ...stop, at: run.at(stop.m) + delay, seconds, outcome }
            // The time is spent even when it is missed, and then the loop comes on top.
            delay += seconds
            obstacleSeconds += seconds
            if (outcome === 'misses') {
                loops++
                delay += loop
            } else if (outcome === 'unknown') unsure++
            return leg
        })
    const total = run.total + obstacleSeconds + loops * loop
    return {
        runAt: run.at,
        runSeconds: run.total,
        obstacleSeconds,
        loops,
        loopSeconds: loop,
        unsure,
        total,
        worst: total + unsure * loop,
        legs,
    }
}
