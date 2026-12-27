/**
 * The shape of a standard 400 m track, without drawing it. Places are metres after the finish line, counterclockwise, and
 * metres out from where lane 1 is measured. The middle of the track is 0, 0, and the finish line is at the right end of the
 * straight nearest to the viewer.
 */
import { lapM } from './types'

/** A straight, and the bend where lane 1 is measured, 0.30 m from its inner edge. */
export const straightM = 84.39
export const bendR = 36.8
export const laneM = 1.22
/** The inner edge of lane 1 and the outer edge of lane 8. */
export const inner = -0.3
export const outer = inner + 8 * laneM
const bendM = Math.PI * bendR

export const wrap = (at: number) => ((at % lapM) + lapM) % lapM
/** The shortest way round from one place to another, -200 to 200. */
export const around = (from: number, to: number) => wrap(to - from + lapM / 2) - lapM / 2

/** How far someone has turned since the finish line, in radians. It goes on growing past a lap. */
export function turned(at: number): number {
    const laps = Math.floor(at / lapM),
        along = at - laps * lapM
    const angle =
        along < bendM
            ? along / bendR
            : along < bendM + straightM
              ? Math.PI
              : along < 2 * bendM + straightM
                ? Math.PI + (along - bendM - straightM) / bendR
                : 2 * Math.PI
    return laps * 2 * Math.PI + angle
}
export const isBend = (at: number) => {
    const along = wrap(at)
    return along < bendM || (along >= bendM + straightM && along < 2 * bendM + straightM)
}

export function spot(at: number, out = 0): { x: number; z: number } {
    const along = wrap(at),
        angle = turned(along),
        r = bendR + out
    const x =
        along < bendM
            ? straightM / 2
            : along < bendM + straightM
              ? straightM / 2 - (along - bendM)
              : along < 2 * bendM + straightM
                ? -straightM / 2
                : -straightM / 2 + (along - 2 * bendM - straightM)
    return { x: x + Math.sin(angle) * r, z: Math.cos(angle) * r }
}
/** The other way round: which place on the track is nearest. */
export function nearest(x: number, z: number): { at: number; out: number } {
    const half = straightM / 2
    if (x > half) {
        const angle = Math.atan2(x - half, z)
        return { at: bendR * angle, out: Math.hypot(x - half, z) - bendR }
    }
    if (x < -half) return { at: bendM + straightM + bendR * Math.atan2(-x - half, -z), out: Math.hypot(x + half, z) - bendR }
    return z > 0 ? { at: 2 * bendM + straightM + x + half, out: z - bendR } : { at: bendM + half - x, out: -z - bendR }
}
