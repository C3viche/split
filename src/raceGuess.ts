import type { RaceSport } from './data'

type Known = [meters: number, name: string]
/** The usual lengths of races, by the names people give them. */
const usual: Record<RaceSport, Known[]> = {
    run: [
        [1500, '1500 m'],
        [1609.344, 'Mile'],
        [3000, '3K'],
        [5000, '5K'],
        [8000, '8K'],
        [10_000, '10K'],
        [15_000, '15K'],
        [16_093.44, '10 mile'],
        [20_000, '20K'],
        [21_097.5, 'Half marathon'],
        [25_000, '25K'],
        [30_000, '30K'],
        [42_195, 'Marathon'],
        [50_000, '50K'],
        [80_467.2, '50 mile'],
        [100_000, '100K'],
        [160_934.4, '100 mile'],
    ],
    ride: [
        [20_000, '20K ride'],
        [40_000, '40K ride'],
        [90_100, '90K ride'],
        [100_000, '100K ride'],
        [160_934.4, '100 mile ride'],
        [180_200, '180K ride'],
    ],
    swim: [
        [750, '750 m swim'],
        [1500, '1500 m swim'],
        [1900, '1.9K swim'],
        [3000, '3K swim'],
        [3800, '3.8K swim'],
        [5000, '5K swim'],
        [10_000, '10K swim'],
    ],
}
/**
 * How far a recording may be off its race. GPS cuts few corners and adds many, so it is mostly long.
 * Roads for riding are any length, so a ride has to come closer to count as a usual one.
 */
const short = 0.99
const long: Record<RaceSport, number> = { run: 1.03, ride: 1.015, swim: 1.03 }

/** What race a recorded distance was probably for. Near none of the usual ones it is the distance itself, without a name. */
export function raceGuess(recordedM: number | undefined, sport: RaceSport): { meters?: number; name: string } {
    // The longest race that can be stored.
    if (!recordedM || recordedM > 500_000) return { name: '' }
    const off = ([meters]: Known) => Math.abs(recordedM / meters - 1)
    const [known] = usual[sport]
        .filter(([meters]) => recordedM >= meters * short && recordedM <= meters * long[sport])
        .sort((a, b) => off(a) - off(b))
    return known ? { meters: known[0], name: known[1] } : { meters: Math.max(1, Math.round(recordedM)), name: '' }
}
