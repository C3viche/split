/** The poses of the crowd, as numbers. Height is 1, the face looks along +z, the left hand is at +x. */

export type P3 = [number, number, number]
type Two<T> = [left: T, right: T]
export interface Pose {
    hip: P3
    feet: Two<P3>
    knee: P3
    hands: Two<P3>
    /** Which way the elbows point. */
    elbow: Two<P3>
    palm?: Two<P3 | undefined>
    /** How far the shoulders are raised. */
    lift?: number | Two<number>
    /** The hips and the back forward, and the back to the side and round, in radians. */
    tip?: number
    bend?: number
    roll?: number
    turn?: number
}
/** At rest, and what they do when they cheer, by the time in its cycle from 0 to 1. */
export type Habit = [rest: Pose, cheer: (t: number) => Pose]
export type Kind = 'stand' | 'rail' | 'sit'

const mirror = ([x, y, z]: P3): P3 => [-x, y, z]
const both = (p: P3): Two<P3> => [p, mirror(p)]
const wave = (t: number) => Math.sin(t * 2 * Math.PI)
type Loose = Pick<Pose, 'hands' | 'elbow'> & Partial<Pose>
const stand = (more: Loose): Pose => ({
    hip: [0.008, -0.004, 0],
    feet: [
        [0.062, 0.071, -0.035],
        [-0.058, 0.071, -0.02],
    ],
    knee: [0, 0, 1],
    ...more,
})
const sit = (more: Loose): Pose => ({
    hip: [0, -0.2, 0],
    tip: -0.12,
    bend: 0.14,
    feet: [
        [0.065, 0.071, 0.225],
        [-0.06, 0.071, 0.24],
    ],
    knee: [0, 1, 0.6],
    ...more,
})
/** Hands that meet at this height and distance, four times in a cycle. */
const claps = (y: number, z: number, more: (hands: Loose, open: number) => Pose) => (t: number) => {
    const open = (0.5 - 0.5 * Math.cos(t * 8 * Math.PI)) ** 0.7
    return more(
        {
            hands: [
                [0.012 + 0.062 * open, y + 0.012 * open, z],
                [-0.012 - 0.062 * open, y - 0.012 * open, z],
            ],
            elbow: both([1, -0.9, -0.3]),
            palm: both([-0.25, 0.75, 0.6]),
            lift: 0.05,
        },
        open,
    )
}
/** Both arms up, swaying. */
const arms = (t: number, x: number, y: number, z: number, by: number): Two<P3> => [
    [x + by * wave(2 * t), y, z],
    [-x + by * wave(2 * t), y, z],
]

export const poses: Record<Kind, Habit[]> = {
    stand: [
        [
            stand({ hands: both([0.155, 0.462, -0.01]), elbow: both([0.35, 0, -1]) }),
            claps(0.735, 0.15, (hands, open) => stand({ ...hands, hip: [0.004, -0.004 - 0.004 * open, 0] })),
        ],
        [
            stand({
                hip: [-0.012, -0.006, 0],
                hands: both([0.122, 0.505, 0.035]),
                elbow: both([0.9, 0, -0.7]),
                palm: both([-0.3, -0.9, 0.35]),
            }),
            t => {
                const [left, right] = arms(t, 0.19, 1.09, 0.03, 0.045)
                right[1] = 1.085
                return stand({
                    hip: [0.01 * wave(t), -0.002, 0],
                    hands: [left, right],
                    elbow: both([1, 0, -0.2]),
                    lift: 0.35,
                    bend: -0.05,
                    roll: 0.03 * wave(2 * t),
                })
            },
        ],
        [
            stand({
                hip: [0.014, -0.006, 0],
                hands: [
                    [0.028, 0.52, 0.085],
                    [-0.02, 0.51, 0.095],
                ],
                elbow: both([1, 0, -0.3]),
                palm: both([-0.75, -0.6, 0.2]),
            }),
            claps(0.7, 0.16, (hands, open) => stand({ ...hands, bend: 0.06, hip: [0.012, -0.004 - 0.004 * open, 0] })),
        ],
        [
            stand({
                hands: [
                    [0.155, 0.462, 0],
                    [-0.05, 0.68, 0.12],
                ],
                elbow: [
                    [0.35, 0, -1],
                    [-0.6, -1, 0],
                ],
                palm: [undefined, [0.75, 0.55, 0.2]],
            }),
            t =>
                stand({
                    hands: [
                        [0.155, 0.47, 0],
                        [-0.17 - 0.06 * wave(2 * t), 1.085, 0.05],
                    ],
                    elbow: [
                        [0.35, 0, -1],
                        [-1, 0, 0],
                    ],
                    lift: [0, 0.35],
                    roll: 0.04,
                }),
        ],
    ],
    /** Leaning on the fence. */
    rail: [
        [
            stand({
                hip: [0, -0.012, -0.075],
                tip: 0.14,
                bend: 0.42,
                hands: [
                    [-0.02, 0.632, 0.195],
                    [0.02, 0.645, 0.205],
                ],
                elbow: both([1, -0.55, -0.2]),
                palm: both([-1, 0, 0.25]),
            }),
            t =>
                stand({
                    hip: [0, -0.008, -0.03],
                    tip: 0.06,
                    bend: 0.12,
                    hands: [
                        [0.09, 0.632, 0.2],
                        [-0.16, 1.03 + 0.055 * wave(4 * t), 0.09],
                    ],
                    elbow: [
                        [1, -0.4, -0.4],
                        [-1, -0.2, 0.2],
                    ],
                    palm: [
                        [-0.5, -0.2, 1],
                        [0, 1, 0],
                    ],
                    lift: [0, 0.3],
                    turn: 0.12,
                }),
        ],
        [
            stand({
                hip: [0, -0.004, -0.03],
                bend: 0.16,
                hands: both([0.13, 0.632, 0.2]),
                elbow: both([0.9, -0.3, -0.9]),
                palm: both([-0.35, -0.2, 1]),
            }),
            claps(0.72, 0.17, (hands, open) => stand({ ...hands, bend: 0.1, hip: [0, -0.004 - 0.004 * open, -0.01] })),
        ],
        [
            stand({
                hip: [0.01, -0.004, -0.04],
                bend: 0.2,
                hands: [
                    [0.06, 0.632, 0.2],
                    [-0.1, 0.632, 0.2],
                ],
                elbow: both([0.9, -0.5, -0.7]),
                palm: both([-0.8, -0.1, 0.7]),
            }),
            t =>
                stand({
                    hip: [0.01 * wave(t), -0.002, 0],
                    hands: arms(t, 0.18, 1.09, 0.03, 0.04),
                    elbow: both([1, 0, -0.2]),
                    lift: 0.35,
                    bend: -0.04,
                }),
        ],
    ],
    sit: [
        [
            sit({ hands: both([0.066, 0.352, 0.15]), elbow: both([1, 0, -0.6]), palm: both([-0.3, -0.15, 1]) }),
            claps(0.53, 0.17, (hands, open) => sit({ ...hands, bend: 0.16 + 0.01 * open })),
        ],
        [
            sit({
                tip: 0.12,
                bend: 0.62,
                hands: [
                    [0.012, 0.4, 0.27],
                    [-0.014, 0.41, 0.265],
                ],
                elbow: both([1, -0.6, 0]),
                palm: both([-0.6, 0.5, 0.6]),
            }),
            claps(0.52, 0.2, (hands, open) => sit({ ...hands, tip: 0, bend: 0.25 + 0.01 * open })),
        ],
        [
            sit({
                tip: -0.2,
                bend: 0.12,
                hands: [
                    [0.02, 0.36, 0.105],
                    [-0.02, 0.35, 0.115],
                ],
                elbow: both([1, 0, -0.3]),
                palm: both([-0.8, -0.1, 0.5]),
            }),
            t => sit({ hands: arms(t, 0.17, 0.885, 0.04, 0.04), elbow: both([1, 0, 0]), lift: 0.35, bend: 0.02 }),
        ],
        [
            sit({
                tip: -0.2,
                bend: 0.16,
                roll: -0.05,
                hands: [
                    [0.24, 0.45, -0.07],
                    [-0.06, 0.352, 0.15],
                ],
                elbow: [
                    [0.3, -1, -0.4],
                    [-1, 0, -0.6],
                ],
                palm: [undefined, [0.3, -0.15, 1]],
            }),
            t =>
                sit({
                    hands: [
                        [0.05, 0.355, 0.14],
                        [-0.16 - 0.05 * wave(2 * t), 0.885, 0.07],
                    ],
                    elbow: [
                        [1, 0, -0.6],
                        [-1, 0, 0],
                    ],
                    lift: [0, 0.35],
                    roll: 0.05,
                }),
        ],
    ],
}
/** All of them in one row, and where each kind begins in it. */
export const habits: Habit[] = [...poses.stand, ...poses.rail, ...poses.sit]
export const firstOf: Record<Kind, number> = { stand: 0, rail: poses.stand.length, sit: poses.stand.length + poses.rail.length }
