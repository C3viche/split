/** Where things stand around the track, in metres, for whoever builds them and whoever sits in them. */
import { bendR, spot, straightM, turned } from './oval'

/** The main stand along the home straight: rows of steps behind a walk that lies `deck` above the ground. */
export const main = { x0: -28, x1: 42, front: 53.6, deck: 1.15, walk: 1.3, rows: 12, deep: 0.8 } as const
const floors = [main.deck as number]
for (let i = 1; i <= main.rows; i++) floors.push(floors[i - 1]! + 0.33 + i * 0.008)
/** The height of a row, and where it begins. */
export const mainY = (row: number) => floors[row + 1]!
export const mainZ = (row: number) => main.front + main.walk + row * main.deep

/** The small open one on the other side. */
export const back = { x0: -15, x1: 15, front: -52.6, rows: 6 } as const
export const backY = (row: number) => 0.35 + row * 0.3
export const backZ = (row: number) => back.front - row * 0.74

/** The club pavilion beside the main stand: two storeys behind glass, a balcony in front and a roof that reaches forward over it. */
export const club = { x0: -53.5, x1: -31.5, front: 57, back: 64.5, balcony: 54.9, tip: 54, floor: 3.4, top: 6.7 } as const

/** Metres outside lane 1 at which the fence stands. */
export const fenceOut = 13.1

/**
 * A place `out` metres outside lane 1, `t` of the way round (0 to 1) from the finish line, and the angle that points outward.
 * Out there the bends are longer, so even steps of `t` are even steps along that line.
 */
export function ring(t: number, out: number) {
    const r = bendR + out,
        bend = Math.PI * r,
        inner = Math.PI * bendR,
        all = 2 * (bend + straightM)
    let left = (t - Math.floor(t)) * all,
        at = 0
    for (const [long, short] of [
        [bend, inner],
        [straightM, straightM],
        [bend, inner],
        [straightM, straightM],
    ] as const) {
        at += Math.min(1, left / long) * short
        left -= long
        if (left <= 0) break
    }
    return { ...spot(at, out), a: turned(at) }
}
export const ringM = (out: number) => 2 * Math.PI * (bendR + out) + 2 * straightM
