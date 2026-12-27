/** Who has come to watch: where each of them is, what they wear and what they are like. The same people every time. */
import { wornNo, type Worn } from './colors'
import { dice } from './moves'
import { poses, type Kind } from './poses'
import { back, backY, backZ, fenceOut, main, mainY, mainZ, ring } from './stands'

export interface Somebody {
    kind: Kind
    x: number
    y: number
    z: number
    /** Which way they face. */
    turn: number
    /** Which of the three bodies, and which of the poses of their kind. */
    body: number
    pose: number
    broad: number
    tall: number
    /** The colors of the top, the legs, the hair or cap, and the skin. */
    tones: [number, number, number, number]
    sleeve: number
    /** Where in the movement they are, and how many cycles a second. */
    phase: number
    rate: number
    luck: number
    /** How much it takes to make them cheer, and whether they clap without a reason now and then. */
    shy: number
    eager: boolean
    /** From 0 to 1 and spread evenly: a thinner crowd is those below a number. */
    rank: number
}
type Chance = () => number

function somebody(chance: Chance, kind: Kind, x: number, y: number, z: number, turn: number): Omit<Somebody, 'rank'> {
    const pick = (list: Worn[]) => wornNo(list[Math.floor(chance() * list.length)]!)
    const body = Math.min(2, Math.floor(chance() * 2.7)),
        young = chance() < 0.08
    const skin = pick(['skin1', 'skin1', 'skin2', 'skin2', 'skin3', 'skin4']),
        hair = skin >= wornNo('skin3') ? wornNo('hair1') : pick(['hair1', 'hair1', 'hair2', 'hair2', 'hair3', 'hair4'])
    // The third body has a cap.
    const cap = body === 2 ? pick(['wear1', 'wear7', 'wear4', 'wear6', 'wear2']) : hair
    return {
        kind,
        x,
        y,
        z,
        turn,
        body,
        pose: Math.floor(chance() * poses[kind].length),
        broad: 0.96 + chance() * 0.14,
        tall: (young ? 1.38 : body === 1 ? 1.65 : 1.76) + (chance() - 0.5) * 0.15,
        tones: [
            pick(['wear1', 'wear1', 'wear2', 'wear3', 'wear4', 'wear4', 'wear5', 'wear6', 'wear7', 'wear7', 'wear8']),
            pick(['leg1', 'leg1', 'leg2', 'leg3', 'leg4', 'leg4']),
            cap,
            skin,
        ],
        sleeve: chance() < 0.45 ? 0.36 : 0.235,
        phase: chance(),
        rate: 0.5 + chance() * 0.14,
        luck: chance(),
        shy: chance() * 0.75 + 0.05,
        eager: chance() < 0.4,
    }
}

const hill = (x: number, middle: number, wide: number) => Math.exp(-(((x - middle) / wide) ** 2))

export function placePeople(): Somebody[] {
    const chance = dice(20260),
        people: Omit<Somebody, 'rank'>[] = []

    // The main stand: in twos and threes, more of them near the finish and in the middle rows.
    for (let row = 0; row < main.rows; row++)
        for (let block = 0; block < 7; block++) {
            const x0 = main.x0 + block * 10 + 1.11
            let seat = 0
            while (seat < 16) {
                if (chance() >= 0.05 + 0.27 * hill(x0 + seat * 0.5188, 37, 27) * hill(row, 3.5, 4.5)) {
                    seat++
                    continue
                }
                const group = 1 + Math.floor(chance() ** 1.3 * 3.6)
                for (let i = 0; i < group && seat < 16; i++, seat++) {
                    const x = x0 + seat * 0.5188 + (chance() - 0.5) * 0.06
                    people.push(somebody(chance, 'sit', x, mainY(row), mainZ(row) + 0.55, Math.PI + (chance() - 0.5) * 0.3))
                }
                seat += 1 + Math.floor(chance() * 2)
            }
        }

    // The small one, where they sit wherever they like, often beside someone.
    for (let row = 0; row < back.rows; row++) {
        let taken = -9
        for (let seat = 0; seat < 48; seat++) {
            if (chance() >= 0.05 && !(taken === seat - 1 && chance() < 0.62)) continue
            const x = back.x0 + 0.6 + seat * 0.6
            if (x >= back.x1 - 0.5) continue
            people.push(somebody(chance, 'sit', x, backY(row) + 0.03, backZ(row) - 0.5, (chance() - 0.5) * 0.5))
            taken = seat
        }
    }

    // Along the fence, most of them leaning on it, many near the finish and some in the bends.
    const spots: number[] = []
    for (let i = 0; i < 400; i++) {
        const t = i / 400,
            { x, z } = ring(t, fenceOut + 0.42)
        let share = 0.016 + 0.62 * (z > 0 ? hill(x, 38, 16) : 0)
        if (z < -40 && Math.abs(x) < 40) share = 0.03
        if (Math.abs(x) > 60) share = 0.035
        if (chance() < share) spots.push(t)
    }
    for (const t of spots) {
        const at = ring(t + (chance() - 0.5) * 0.0006, fenceOut + 0.4),
            leans = chance() < 0.72,
            behind = leans ? 0 : 0.35 + chance() * 1.1
        const x = at.x + Math.sin(at.a) * behind,
            z = at.z + Math.cos(at.a) * behind
        if (people.some(one => one.kind !== 'sit' && Math.hypot(one.x - x, one.z - z) < 0.58)) continue
        people.push(somebody(chance, leans ? 'rail' : 'stand', x, 0, z, at.a + Math.PI + (chance() - 0.5) * (leans ? 0.25 : 1)))
    }
    return people.map((one, i) => ({ ...one, rank: (i * 0.618034) % 1 }))
}
