import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { courses, runners } from '../data'
import { must } from '../testing'
import { courseList, fileOf, houses, landmarks, runnerNames } from './catalog'
import {
    blockWeeks,
    courseNamed,
    friendOn,
    fuelAt,
    fuelSums,
    gelsEvery,
    marathonM,
    pacing,
    placeOf,
    predictionAtStart,
    predictionBy,
    weekNumber,
    weeksIn,
    weekStart,
    type CourseFile,
} from './model'

const read = (id: string) => JSON.parse(readFileSync(`src/course/files/courses/${id}.json`, 'utf8')) as CourseFile
const flat = pacing({ ele: Array.from({ length: 101 }, () => 10), lengthM: marathonM })
const week = (week: string, predictionSec: number | null) => ({ week, predictionSec }) as Parameters<typeof predictionBy>[0][number]

describe('the training block', () => {
    it('moves the runner with the calendar, from the start to the finish', () => {
        expect(placeOf(weeksIn('2027-04-19', '2026-12-28'))).toBe(0)
        expect(placeOf(weeksIn('2027-04-19', '2027-02-22'))).toBe(0.5)
        expect(placeOf(weeksIn('2027-04-19', '2027-04-19'))).toBe(1)
        // Before the block the runner waits, and after the race they stay at the finish.
        expect(placeOf(weeksIn('2027-04-19', '2026-06-01'))).toBe(0)
        expect(placeOf(weeksIn('2027-04-19', '2027-06-01'))).toBe(1)
    })
    it('counts its weeks from one', () => {
        expect([0, 0.9, 1, 15.9, 16].map(weekNumber)).toEqual([1, 1, 2, 16, 16])
        expect(weekStart('2027-04-19', 0)).toBe('2026-12-28')
        expect(weekStart('2027-04-19', blockWeeks)).toBe('2027-04-19')
    })
})

describe('the course of a race', () => {
    it('follows its name', () => {
        expect(courseNamed({ event: '131st Boston Marathon' })).toBe('boston')
        expect(courseNamed({ event: 'TCS New York City Marathon' })).toBe('newyork')
        expect(courseNamed({ event: 'TCS London Marathon' })).toBe('london')
        expect(courseNamed({ event: 'Big Sur International Marathon', raceDistanceM: 42195 })).toBe('bigsur')
    })
    it('is not guessed for another race in the same city', () => {
        expect(courseNamed({ event: 'Boston Half Marathon' })).toBeUndefined()
        expect(courseNamed({ event: 'Boston 5K', raceDistanceM: 5000 })).toBeUndefined()
        expect(courseNamed({ event: 'Berlin Marathon' })).toBeUndefined()
        expect(courseNamed({})).toBeUndefined()
    })
})

describe('pacing', () => {
    it('is even on the flat and slower uphill, over the same time', () => {
        expect(flat.timeAt(0.25)).toBeCloseTo(0.25)
        const climb = pacing({ ele: Array.from({ length: 101 }, (_, i) => Math.max(0, i - 50) * 30), lengthM: marathonM })
        expect(climb.timeAt(0.5)).toBeLessThan(0.45)
        expect([climb.timeAt(0), climb.timeAt(1)]).toEqual([0, 1])
        for (const place of [0, 0.1, 0.5, 0.77, 1]) expect(climb.placeAt(climb.timeAt(place))).toBeCloseTo(place)
    })
})

describe('fuel', () => {
    it('adds up to grams an hour and the longest gap', () => {
        const plan = gelsEvery(40, 4 * 3600, flat)
        expect(plan.map(({ at }) => at)).toEqual([0.1667, 0.3333, 0.5, 0.6667, 0.8333])
        expect(fuelSums(plan, 4 * 3600, flat)).toEqual({ grams: 200, perHour: 50, gapMin: 40 })
        expect(fuelSums([fuelAt('drink', 0.75), fuelAt('chews', 0.25)], 4 * 3600, flat)).toEqual({ grams: 55, perHour: 14, gapMin: 120 })
        expect(fuelSums([], 4 * 3600, flat)).toEqual({ grams: 0, perHour: 0, gapMin: 240 })
    })
    it('gives no rate without a finish time, and leaves out a gel just before the finish', () => {
        expect(fuelSums([fuelAt('gel', 0.5)], null, flat)).toEqual({ grams: 40, perHour: null, gapMin: null })
        expect(gelsEvery(30, 65 * 60, flat)).toHaveLength(1)
    })
})

describe('predictions', () => {
    const weeks = [week('2026-12-21', 14000), week('2026-12-28', null), week('2027-01-04', 13800), week('2027-01-11', 13500)]
    it('are the latest by a day, and the first in the block', () => {
        expect(predictionBy(weeks, '2027-01-10')).toBe(13800)
        expect(predictionBy(weeks, '2026-12-01')).toBeNull()
        expect(predictionAtStart(weeks, '2027-04-19')).toBe(13800)
        expect(predictionAtStart(weeks, '2027-06-30')).toBeNull()
    })
    it('are converted for a friend with another race, and left out for one without', () => {
        const goal = { event: 'Town 10K', date: '2027-03-01', raceDistanceM: 10000, targetSec: null, runner: 4 }
        const friend = friendOn({ goal, weeks: [week('2027-01-04', 2400)], today: '2027-01-11' }, marathonM)
        expect(friend.runner).toBe(4)
        expect(friend.weeks).toBe(9)
        // Slower by the mile than over 10K.
        expect(must(friend.finishSec ?? undefined)).toBeGreaterThan(2400 * 4.2195)
        expect(friendOn({ goal: null, weeks: [week('2027-01-04', null)], today: '2027-01-11' }, marathonM)).toEqual({
            weeks: null,
            finishSec: null,
            runner: undefined,
        })
    })
})

describe('the files', () => {
    it.each(courses)('have a whole course of %s', id => {
        const course = read(id)
        const points = course.ele.length
        expect(course.id).toBe(id)
        expect(course.road).toHaveLength(points * 2)
        expect(course.land).toHaveLength(course.w * course.h)
        expect(course.kind).toHaveLength(course.w * course.h)
        const steps = Array.from({ length: points - 1 }, (_, i) =>
            Math.hypot(course.road[2 * i + 2]! - course.road[2 * i]!, course.road[2 * i + 3]! - course.road[2 * i + 1]!),
        )
        // The road has no jumps, and is as long as the race.
        expect(Math.max(...steps)).toBeLessThan(90)
        expect(Math.abs(steps.reduce((a, b) => a + b) / marathonM - 1)).toBeLessThan(0.05)
        expect(courseList.find(outline => outline.id === id)?.name).toBe(course.name)
    })
    it('have every runner, landmark and house', () => {
        expect(runnerNames).toHaveLength(runners)
        for (let i = 1; i <= runners; i++) for (const end of ['glb', 'jpg']) expect(fileOf(`runners/${i}.${end}`)).toBeTruthy()
        for (const file of [...landmarks.map(mark => mark.file), ...Object.values(houses)])
            expect(fileOf(`landmarks/${file}.glb`)).toBeTruthy()
    })
})
