/** How a person moves on the track, as plain sums: which movement, how long a stride, how far into a bend they lean. */
import { bendR } from './oval'

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))
/** The share of the way to go in a moment, the same at any frame rate. */
export const soon = (rate: number, seconds: number) => 1 - Math.exp(-rate * seconds)
export const smooth = (t: number) => t * t * (3 - 2 * t)
/** Numbers that look like chance and are the same every time. */
export function dice(seed: number) {
    return () => (seed = (seed * 16807) % 2147483647) / 2147483647
}

/** How fast each movement goes by itself, how far one cycle carries, and where in it the left foot lands. Measured on the clips. */
export const gaits = {
    walk: { speed: 1.42 },
    jog: { speed: 2.36, length: 1.89, step: 0.425 },
    run: { speed: 5, length: 3.17, step: 0.375 },
} as const
export type Doing = 'run' | 'walk' | 'idle'
/** How much of each there is in the pose. Together they make one. */
export type Weights = Record<Doing, number>

/** `pull` is their speed on the page. A stopped rest is walked up and down, until it is nearly over. */
export function doing({ pull, moving, stand, walk }: { pull: number; moving: boolean; stand: boolean; walk: { on: boolean } }): Doing {
    // The few steps it takes to stop are still a run.
    if (pull > 3 || (moving && !stand)) return 'run'
    return stand && moving && walk.on ? 'walk' : 'idle'
}
/** Moves the weights toward what they do now. They start to run sooner than they come to rest. */
export function blend(weights: Weights, now: Doing, seconds: number, still: boolean) {
    const share = still ? 1 : soon(now === 'run' ? 9 : 3.6, seconds)
    weights.run += (+(now === 'run') - weights.run) * share
    weights.walk += (+(now === 'walk') - weights.walk) * share
    weights.idle += (+(now === 'idle') - weights.idle) * share
}
/** Between the jog (0) and the run (1), which are one movement in between. */
export const hardness = (speed: number) => clamp((speed - gaits.jog.speed) / (gaits.run.speed - gaits.jog.speed), 0, 1)
/** Metres that one cycle of the legs covers. */
export const strideAt = (hard: number) => lerp(gaits.jog.length, gaits.run.length, hard)
/** Loosely closed to run, half open to stand, nearly open on the head. */
export const gripFor = ({ run, idle, walk }: Weights) => run * 0.95 + idle * 0.6 + walk * 0.2

/**
 * Radians to the inside, as far as the speed asks for on a bend of this curve (1 / radius). After a jump in time someone catches
 * up far faster than anyone runs. That must not tip them over, so no more than 7 m/s counts.
 */
export const leanFor = (speed: number, curve: number) => Math.atan((clamp(speed, 0, 7) ** 2 * curve) / 9.8)
export const mostLean = leanFor(Infinity, 1 / bendR)
