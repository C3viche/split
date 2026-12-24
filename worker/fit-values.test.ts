import { Encoder } from '@garmin/fitsdk'
import { describe, expect, it } from 'vitest'
import { firsts, must } from '../src/testing'
import { decodeFit } from './files'

// A FIT recording counts seconds from 1989-12-31 00:00:00 UTC, and marks a field it has no value for
// with the largest number its type holds (0xFF, 0xFFFF, 0x7FFFFFFF). Those marks are never readings.
const epochMs = Date.UTC(1989, 11, 31)
const start = 1_000_000_000

const write = (encoder: Encoder, message: object) => encoder.writeMesg(message as Parameters<Encoder['writeMesg']>[0])

function recording(records: object[], session: object = {}) {
    const encoder = new Encoder()
    for (const record of records) write(encoder, { mesgNum: 20, ...record })
    write(encoder, {
        mesgNum: 18,
        timestamp: start + 60,
        startTime: start,
        sport: 'running',
        totalTimerTime: 60,
        totalDistance: 200,
        ...session,
    })
    return decodeFit(encoder.close(), 'w', 'UTC')
}

describe('FIT time', () => {
    it('counts seconds from 31 December 1989', () => {
        expect(epochMs).toBe(631_065_600_000)
        // A billion seconds after the FIT epoch is 8 September 2021, 01:46:40 UTC.
        const [item] = firsts(recording([]), 1)
        expect(item.startTimeUtc).toBe('2021-09-08T01:46:40.000Z')
        expect(Date.parse(item.startTimeUtc)).toBe(epochMs + start * 1000)
    })

    it('gives each sample its seconds since the start, and drops a sample outside the workout', () => {
        const [item] = firsts(
            recording([
                { timestamp: start - 5, heartRate: 100 },
                { timestamp: start, heartRate: 110 },
                { timestamp: start + 30, heartRate: 120 },
                { timestamp: start + 61, heartRate: 130 },
            ]),
            1,
        )
        expect(item.streams?.map(sample => [sample.elapsedSec, sample.hr])).toEqual([
            [0, 110],
            [30, 120],
        ])
    })
})

describe('FIT values that are marked as missing', () => {
    it('leaves out a heart rate, power and cadence of the largest value, and reads zero heart rate as none', () => {
        const [item] = firsts(
            recording([
                { timestamp: start, heartRate: 0xff, power: 0xffff, cadence: 0xff },
                { timestamp: start + 1, heartRate: 0, power: 250, cadence: 80 },
                { timestamp: start + 2, heartRate: 150, power: 0xffff },
            ]),
            1,
        )
        const [first, second, third] = [must(item.streams?.[0]), must(item.streams?.[1]), must(item.streams?.[2])]
        expect(first.hr).toBeUndefined()
        expect(first.powerW).toBeUndefined()
        expect(first.cadence).toBeUndefined()
        expect(second.hr).toBeUndefined()
        expect(second.powerW).toBe(250)
        expect(second.cadence).toBe(160)
        expect(third.hr).toBe(150)
        expect(third.powerW).toBeUndefined()
    })

    it('leaves out a position of the largest value, and keeps the route to the points that have both', () => {
        const north = Math.round((40 * 2 ** 31) / 180),
            east = Math.round((-105 * 2 ** 31) / 180)
        const [item] = firsts(
            recording([
                { timestamp: start, positionLat: 0x7fffffff, positionLong: 0x7fffffff },
                { timestamp: start + 1, positionLat: north, positionLong: 0x7fffffff },
                { timestamp: start + 2, positionLat: north, positionLong: east },
            ]),
            1,
        )
        expect(item.route).toHaveLength(1)
        expect(item.route?.[0]).toMatchObject({ lat: 40, lng: -105, t: 2 })
    })

    // The encoder takes the scaled value: a distance of 0xFFFFFFFF hundredths of a meter is the mark.
    const marks = { totalDistance: 0xffffffff / 100, totalAscent: 0xffff, avgSpeed: 0xffff / 1000 }

    it('leaves out a session distance, ascent and pace that were never recorded', () => {
        const [item] = firsts(
            recording([{ timestamp: start, heartRate: 150 }], { sport: 'training', subSport: 'strengthTraining', ...marks }),
            1,
        )
        expect(item.sport).toBe('strength')
        expect(item.distanceM).toBeUndefined()
        expect(item.elevationGainM).toBeUndefined()
        expect(item.avgPaceSecPerKm).toBeUndefined()
    })

    it('refuses a run whose distance is the mark, rather than storing 42,949 km', () => {
        expect(() => recording([{ timestamp: start, heartRate: 150 }], marks)).toThrow()
    })
})
