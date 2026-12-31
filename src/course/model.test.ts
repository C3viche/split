import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { courses, runners } from '../data'
import { raceDistance } from '../analysis/sports'
import { must } from '../testing'
import { athleteFile, courseList, figureNames, fileOf, kits, landmarks, runnerNames } from './catalog'
import {
    blockFor,
    lengthOf,
    courseNamed,
    friendOn,
    fuelAt,
    fuelSums,
    gelsEvery,
    marathonM,
    pacing,
    placeOf,
    playback,
    predictionAtStart,
    predictionBy,
    stretchOf,
    weekNumber,
    weeksIn,
    weekStart,
    dayAt,
    type CourseFile,
} from './model'

const read = (id: string) => JSON.parse(readFileSync(`src/course/files/courses/${id}.json`, 'utf8')) as CourseFile
const flat = pacing({ ele: Array.from({ length: 101 }, () => 10), lengthM: marathonM, sport: 'run' })
const usual = blockFor('2027-04-19', 'run', [])
const week = (week: string, predictionSec: number | null) => ({ week, predictionSec }) as Parameters<typeof predictionBy>[0][number]

describe('the training block', () => {
    it('moves the runner with the calendar, from the start to the finish', () => {
        const at = (today: string) => placeOf(usual, weeksIn(usual, today))
        expect(at('2026-12-28')).toBe(0)
        expect(at('2027-02-22')).toBe(0.5)
        expect(at('2027-04-19')).toBe(1)
        // Before the block the runner waits, and after the race they stay at the finish.
        expect(at('2026-06-01')).toBe(0)
        expect(at('2027-06-01')).toBe(1)
    })
    it('counts its weeks from one', () => {
        expect([0, 0.9, 1, 15.9, 16].map(weeks => weekNumber(usual, weeks))).toEqual([1, 1, 2, 16, 16])
        expect(weekStart(usual, 1)).toBe('2026-12-28')
        expect(dayAt(usual, 16)).toBe('2027-04-19')
    })
    it('is the training plan that leads up to the race, however long that is', () => {
        const before = { start: '2026-08-03', end: '2026-10-11' },
            plan = { start: '2026-12-28', end: '2027-05-02' }
        const block = blockFor('2027-05-02', 'run', [before, plan])
        expect(block).toMatchObject({ start: '2026-12-28', count: 18 })
        expect(placeOf(block, weeksIn(block, '2026-12-28'))).toBe(0)
        expect(placeOf(block, weeksIn(block, '2027-05-02'))).toBe(1)
        // As the schedule counts them, from Monday to Sunday.
        const number = (day: string) => weekNumber(block, weeksIn(block, day))
        expect(['2026-12-28', '2027-01-03', '2027-01-04', '2027-04-26', '2027-05-02'].map(number)).toEqual([1, 1, 2, 18, 18])
        expect(weekStart(block, 18)).toBe('2027-04-26')
    })
    it('counts the first days of a plan that starts in the middle of a week as its first week', () => {
        const block = blockFor('2027-05-02', 'run', [{ start: '2027-04-15', end: '2027-05-02' }])
        expect(block.count).toBe(3)
        expect(weekNumber(block, weeksIn(block, '2027-04-18'))).toBe(1)
        expect(weekNumber(block, weeksIn(block, '2027-04-19'))).toBe(2)
    })
    it('is 16 weeks without a plan for the race', () => {
        const sixteen = blockFor('2027-05-02', 'run', [])
        expect(sixteen).toMatchObject({ start: '2027-01-10', count: 16 })
        for (const other of [
            { start: '2026-08-03', end: '2026-10-11' },
            { start: '2027-05-03', end: '2027-08-01' },
            { start: '2027-05-02', end: '2027-05-30' },
            { start: '2026-12-28', end: '2027-05-02', sport: 'ride' as const },
        ])
            expect(blockFor('2027-05-02', 'run', [other])).toEqual(sixteen)
        // One that ends some days early still leads up to it, and so does one that goes on after it.
        expect(blockFor('2027-05-02', 'run', [{ start: '2026-12-28', end: '2027-04-28', sport: 'run' }]).start).toBe('2026-12-28')
        expect(blockFor('2027-05-02', 'run', [{ start: '2026-12-28', end: '2027-06-13' }]).start).toBe('2026-12-28')
        expect(lengthOf(sixteen)).toBe(16)
    })
})

describe('the course of a race', () => {
    it('follows its name', () => {
        expect(courseNamed({ event: '131st Boston Marathon' })).toBe('boston')
        expect(courseNamed({ event: 'TCS New York City Marathon' })).toBe('newyork')
        expect(courseNamed({ event: 'TCS London Marathon' })).toBe('london')
        expect(courseNamed({ event: 'BMW Berlin Marathon' })).toBe('berlin')
        expect(courseNamed({ event: 'Bank of America Chicago Marathon' })).toBe('chicago')
        expect(courseNamed({ event: 'Tokyo Marathon' })).toBe('tokyo')
        expect(courseNamed({ event: 'TCS Sydney Marathon' })).toBe('sydney')
        expect(courseNamed({ event: 'Sanlam Cape Town Marathon' })).toBe('capetown')
        expect(courseNamed({ event: 'Big Sur International Marathon', raceDistanceM: 42195 })).toBe('bigsur')
    })
    it('leads an obstacle race to the course it is run on, whatever its length', () => {
        for (const event of ['SoCal Spartan Super', 'Spartan Super, Lake Perris', 'spartan super socal 2027'])
            expect(courseNamed({ event, raceDistanceM: 10_000 }), event).toBe('socalsuper')
        // Another race of that weekend is on other ground.
        for (const event of ['SoCal Spartan Sprint', 'SoCal Super Bowl 10K', 'Spartan Super Utah'])
            expect(courseNamed({ event, raceDistanceM: 10_000 }), event).toBeUndefined()
    })
    it('allows for close spellings and a sponsor in front', () => {
        for (const event of [
            'Pittsburgh Marathon',
            "DICK'S Sporting Goods Pittsburgh Marathon",
            '2027 pittsburg marathon',
            'Marathon of Pittsburgh',
        ])
            expect(courseNamed({ event }), event).toBe('pittsburgh')
        for (const event of [
            'Jersey City Marathon',
            'New Jersey City Marathon',
            'The Jersey-City Marathon 2027',
            'Sponsor JERSEY CITY MARATHON',
        ])
            expect(courseNamed({ event }), event).toBe('jerseycity')
    })
    it('has every course once, under a name that opens it', () => {
        expect(new Set(courseList.map(course => course.name)).size).toBe(courseList.length)
        for (const event of ['Pittsburgh Marathon', 'Jersey City Marathon'])
            expect(courseList.filter(course => course.name === event).map(course => course.id)).toEqual([courseNamed({ event })])
    })
    it('is not guessed for another race in the same city', () => {
        expect(courseNamed({ event: 'Boston Half Marathon' })).toBeUndefined()
        expect(courseNamed({ event: 'Boston 5K', raceDistanceM: 5000 })).toBeUndefined()
        expect(courseNamed({ event: 'Paris Marathon' })).toBeUndefined()
        expect(courseNamed({ event: 'Pittsburgh Half Marathon' })).toBeUndefined()
        expect(courseNamed({ event: 'Jersey City Half Marathon' })).toBeUndefined()
        expect(courseNamed({ event: 'New Jersey Marathon' })).toBeUndefined()
        expect(courseNamed({})).toBeUndefined()
    })
})

describe('a race shorter than the course', () => {
    const boston = read('boston')
    const length = ({ road }: CourseFile) =>
        Array.from({ length: road.length / 2 - 1 }, (_, i) =>
            Math.hypot(road[2 * i + 2]! - road[2 * i]!, road[2 * i + 3]! - road[2 * i + 1]!),
        ).reduce((a, b) => a + b)
    it('is run on the last stretch, so that it ends at the same finish', () => {
        const ten = stretchOf(boston, 10000)
        expect(ten.lengthM).toBe(10000)
        expect(ten.road.slice(-2)).toEqual(boston.road.slice(-2))
        expect(ten.ele.at(-1)).toBe(boston.ele.at(-1))
        expect(ten.road).toHaveLength(ten.ele.length * 2)
        expect(Math.abs(length(ten) / 10000 - 1)).toBeLessThan(0.03)
        // The hills and places along it are those of the stretch.
        expect(ten.climbM).toBeLessThan(boston.climbM / 2)
        expect(ten.places.map(([name]) => name)).toContain('Boston')
        expect(ten.places.map(([name]) => name)).not.toContain('Hopkinton')
        for (const [, at] of ten.places) expect(at >= 0 && at <= 1).toBe(true)
        // The land by the part that is left out is gone.
        const cells = (land: number[]) => land.filter(height => height >= 0).length
        expect(cells(ten.land)).toBeLessThan(cells(boston.land) / 2)
    })
    it('is the whole course for a race as long, or longer', () => {
        expect(stretchOf(boston, marathonM)).toBe(boston)
        expect(stretchOf(boston, 42000)).toBe(boston)
        expect(stretchOf(boston, 100000)).toBe(boston)
    })
})

describe('the course of a ride or a swim', () => {
    it('goes by its name and its sport', () => {
        expect(courseNamed({ event: 'Ironman Kona', sport: 'swim' })).toBe('konaswim')
        expect(courseNamed({ event: 'Ironman Kona', sport: 'ride' })).toBe('konabike')
        expect(courseNamed({ event: 'Ironman Kona' })).toBeUndefined()
        expect(courseNamed({ event: 'Sharkfest Alcatraz', sport: 'swim', raceDistanceM: 2000 })).toBe('alcatraz')
        expect(courseNamed({ event: 'London Marathon', sport: 'ride' })).toBeUndefined()
    })
    it('is as long as the form fills in for its name', () => {
        for (const { id, name, sport, lengthM } of courseList) expect(raceDistance(name, sport) ?? lengthM, id).toBe(lengthM)
    })
    it('takes a rider much longer up than down, and a swimmer the same everywhere', () => {
        const ele = Array.from({ length: 101 }, (_, i) => (i < 50 ? i : 100 - i) * 8),
            shape = { ele, lengthM: 10_000 }
        const over = (sport: 'run' | 'ride' | 'swim') => pacing({ ...shape, sport }).timeAt(0.5)
        expect(over('swim')).toBeCloseTo(0.5)
        expect(over('ride')).toBeGreaterThan(over('run'))
        expect(over('ride')).toBeGreaterThan(0.75)
    })
})

describe('pacing', () => {
    it('is even on the flat and slower uphill, over the same time', () => {
        expect(flat.timeAt(0.25)).toBeCloseTo(0.25)
        const climb = pacing({ ele: Array.from({ length: 101 }, (_, i) => Math.max(0, i - 50) * 30), lengthM: marathonM, sport: 'run' })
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
        expect(predictionAtStart(weeks, usual)).toBe(13800)
        expect(predictionAtStart(weeks, blockFor('2027-06-30', 'run', []))).toBeNull()
    })
    it('are converted for a friend with another race, and left out for one without', () => {
        const goal = { event: 'Town 10K', date: '2027-03-01', raceDistanceM: 10000, targetSec: null, runner: 4 }
        const friend = friendOn({ goal, weeks: [week('2027-01-04', 2400)], today: '2027-01-11', blocks: [] }, marathonM, 'run')
        expect(friend.runner).toBe(4)
        expect(friend.weeks).toBe(9)
        // A friend's own plan counts for them.
        const blocks = [{ id: 'b', name: 'Town 10K', start: '2027-01-04', end: '2027-03-01' }]
        const planned = friendOn({ goal, weeks: [], today: '2027-01-11', blocks }, marathonM, 'run')
        expect([planned.weeks, planned.block && lengthOf(planned.block)]).toEqual([1, 8])
        // Slower by the mile than over 10K.
        expect(must(friend.finishSec ?? undefined)).toBeGreaterThan(2400 * 4.2195)
        expect(friendOn({ goal: null, weeks: [week('2027-01-04', null)], today: '2027-01-11', blocks: [] }, marathonM, 'run')).toEqual({
            block: null,
            weeks: null,
            finishSec: null,
            runner: undefined,
            figure: undefined,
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
        const long = steps.reduce((a, b) => a + b)
        expect(Math.max(...steps)).toBeLessThan((long / steps.length) * 2.5)
        // Alcatraz is sold as 1.5 miles, but the way from the ferry to the beach is about 1.9 on the map.
        const apart = id === 'alcatraz' ? 0.3 : 0.05
        expect(Math.abs(long / course.lengthM - 1)).toBeLessThan(apart)
        if (course.sport === 'run' && !course.obstacles) expect(course.lengthM).toBe(marathonM)
        expect(courseList.find(outline => outline.id === id)?.name).toBe(course.name)
    })
    it('place the obstacles of an obstacle race in running order, on the line', () => {
        const { obstacles = [], lineLengthM = 0 } = read('socalsuper')
        expect(obstacles).toHaveLength(28)
        expect(obstacles.map(({ m }) => m)).toEqual(obstacles.map(({ m }) => m).toSorted((a, b) => a - b))
        for (const { m } of obstacles) expect(m).toBeLessThan(lineLengthM)
        expect(courseList.filter(({ obstacles }) => obstacles).map(({ id }) => id)).toEqual(['socalsuper'])
    })
    it('have every runner and landmark, and all that stands beside a road', () => {
        expect(runnerNames).toHaveLength(runners)
        for (let i = 1; i <= runners; i++) for (const end of ['glb', 'jpg']) expect(fileOf(`runners/${i}.${end}`)).toBeTruthy()
        for (const sport of ['ride', 'swim'] as const)
            for (const i of figureNames.keys())
                for (const end of ['.glb', '.jpg']) expect(fileOf(athleteFile(sport, i + 1) + end)).toBeTruthy()
        for (const { file } of landmarks) expect(fileOf(`landmarks/${file}.glb`)).toBeTruthy()
        const file = readFileSync('src/course/files/objects.glb'),
            { nodes } = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)).toString()) as { nodes: { name: string }[] }
        const names = nodes.map(node => node.name)
        for (const { homes, towers, trees } of Object.values(kits))
            expect(names).toEqual(expect.arrayContaining([...homes, ...towers, ...trees]))
    })
})

describe('playing', () => {
    it('shows a marathon in about 40 seconds, and a short race in no less than 20', () => {
        expect((3.2 * 3600) / playback.raceRate(3.2 * 3600)).toBeCloseTo(38.4)
        expect(1500 / playback.raceRate(1500)).toBeCloseTo(20)
    })
    it('moves legs a little faster or slower, never at the pace of a cartoon', () => {
        // The clip of the run has two steps in 0.63 seconds.
        const steps = playback.speeds.map(speed => (120 / 0.63) * playback.tempo(speed))
        expect(playback.tempo(1)).toBe(1)
        expect(steps[0]).toBeGreaterThan(160)
        expect(steps.at(-1)).toBeLessThan(225)
        expect(steps).toEqual(steps.toSorted((a, b) => a - b))
    })
})
