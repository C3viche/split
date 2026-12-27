import { expect, it } from 'vitest'
import { raceGuess } from './raceGuess'

it('takes a recording that is a little long for the race it was', () => {
    for (const [recorded, meters, name] of [
        [5000, 5000, '5K'],
        [5060, 5000, '5K'],
        [4970, 5000, '5K'],
        [10110, 10000, '10K'],
        [21370, 21097.5, 'Half marathon'],
        [42830, 42195, 'Marathon'],
        [1625, 1609.344, 'Mile'],
        [16280, 16093.44, '10 mile'],
    ] as const)
        expect(raceGuess(recorded, 'run')).toEqual({ meters, name })
    expect(raceGuess(40300, 'ride')).toEqual({ meters: 40000, name: '40K ride' })
    expect(raceGuess(3880, 'swim')).toEqual({ meters: 3800, name: '3.8K swim' })
})

it('keeps the recorded distance when it is near no usual one, and then has no name for it', () => {
    expect(raceGuess(7321.4, 'run')).toEqual({ meters: 7321, name: '' })
    // Too short for a 10K, and too long.
    expect(raceGuess(9800, 'run')).toEqual({ meters: 9800, name: '' })
    expect(raceGuess(10400, 'run')).toEqual({ meters: 10400, name: '' })
    // Roads are any length, so a ride has to come closer.
    expect(raceGuess(41000, 'ride')).toEqual({ meters: 41000, name: '' })
    for (const none of [undefined, 0]) expect(raceGuess(none, 'run')).toEqual({ name: '' })
    // Longer than a race can be stored.
    expect(raceGuess(600_000, 'ride')).toEqual({ name: '' })
})
