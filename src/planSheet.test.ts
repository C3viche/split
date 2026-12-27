import { describe, expect, it } from 'vitest'
import { shift } from './metrics'
import type { DayLog, Plan, PlannedDay, PlannedWeek } from './plan'
import { sessionText } from './planSheet'
import { planWorkbook } from './planSheetExport'
import { readGoals, readPlans, type FoundPlan } from './planSheetRead'
import type { ShoeRack } from './shoeData'
import { must } from './testing'
import { readWorkbook, type ReadCell } from './xlsxRead'
import { put, serial, writeWorkbook, type Cell, type Sheet } from './xlsxWrite'

const mi = (from: number, to = from) => ({ min: from * 1609.344, max: to * 1609.344 })
const today = '2030-02-20'
const read = (bytes: Uint8Array, unit: 'mi' | 'km' = 'mi', on = today) => readPlans(readWorkbook(bytes), unit, on)
const dayOf = (plan: FoundPlan, day: string) =>
    must(
        plan.days.find(found => found.day === day),
        day,
    )
const weekOf = (plan: FoundPlan, week: string) =>
    must(
        plan.weeks.find(found => found.week === week),
        week,
    ).plan

/** A log kept by hand: two blocks of eight weeks, the second without a column for the strap. */
const heads = ['WEEK', 'Day', 'Day', 'Distance\n(km or mi)', 'Time\nminutes', 'Pace', 'HR', 'Rest\nHR', 'Chest HR Monitor?', 'Gym', 'Shoes']
const names = [...heads, 'Run Type', 'Description', 'GOAL MILEAGE']
const start = '2030-01-07'
function byHand(
    edit: (set: (day: string, column: string, cell: Cell | string | number) => void) => void,
    name = 'Spring race',
    person = 'Mia Lee',
) {
    const sheet: Sheet = { name, cells: new Map(), widths: {} }
    put(sheet, 1, 11, { value: 'NAME' })
    put(sheet, 2, 11, { value: person })
    const blocks = [
        { left: 2, names },
        { left: 18, names: names.filter(title => !title.startsWith('Chest')) },
    ]
    for (const [b, block] of blocks.entries()) {
        for (const [i, value] of block.names.entries()) put(sheet, 4, block.left + i, { value })
        for (let i = 0; i < 56; i++) {
            const day = serial(shift(start, b * 56 + i))
            put(sheet, 5 + i, block.left + 1, { value: day, look: { format: 'm/d/yy' } })
            put(sheet, 5 + i, block.left + 2, { value: 0, look: { format: 'dddd' } })
        }
        put(sheet, 61, block.left + 3, { formula: 'SUM(E5:E60)', value: 99 })
    }
    put(sheet, 65, 13, { value: 'TARGET HR' })
    edit((day, column, cell) => {
        const index = (Date.parse(day) - Date.parse(start)) / 86_400_000,
            block = must(blocks[Math.floor(index / 56)])
        const at = column === 'WEEK GOAL' ? block.names.length : block.names.findIndex(title => title.startsWith(column))
        if (at < 0) throw Error(column)
        put(sheet, 5 + (index % 56), block.left + at, typeof cell === 'object' ? cell : { value: cell })
    })
    return writeWorkbook([sheet])
}
const struck = (was: string, now: string): Cell => ({ runs: [{ text: was, struck: true }, { text: ' ' }, { text: now }] })

describe('goals in words', () => {
    it.each([
        ['9', [[9, 9]]],
        ['7.27', [[7.27, 7.27]]],
        ['8 to 11', [[8, 11]]],
        ['8-11', [[8, 11]]],
        ['13 – 9 miles', [[9, 13]]],
        ['~20', [[20, 20]]],
        ['82*', [[82, 82]]],
        ['REST', []],
        ['0', []],
    ])('reads %s', (text, expected) => {
        expect(readGoals(text, 'mi')).toEqual(expected.map(([from, to]) => ({ distanceM: mi(must(from), to) })))
    })

    it('reads two runs in a day, a time, another unit and what follows', () => {
        expect(readGoals('12 + 4 evening', 'mi')).toEqual([{ distanceM: mi(12) }, { distanceM: mi(4), words: 'evening' }])
        expect(readGoals('45 min', 'mi')).toEqual([{ durationSec: 2700 }])
        expect(readGoals('10 km', 'mi')).toEqual([{ distanceM: { min: 10000, max: 10000 } }])
        expect(readGoals('12, last 2 + strides', 'mi')).toEqual([{ distanceM: mi(12), words: 'last 2 + strides' }])
    })

    it.each(['??', '6x100m', 'long run', '-5', '9999999', '1e3', ''])('does not take %s for a goal', text => {
        expect(readGoals(text, 'mi')).toBeNull()
    })
})

describe('a log kept by hand', () => {
    const found = read(
        byHand(set => {
            set('2030-01-07', 'WEEK', 'MESOCYCLE 1:')
            set('2030-01-08', 'WEEK', 'BASE + ENDURANCE')
            set('2030-01-10', 'WEEK', 1)
            set('2030-01-10', 'WEEK GOAL', '30-34')
            for (const [column, value] of Object.entries({ Distance: 7.27, Time: 58.3, HR: 138, Rest: 45, Chest: 'no', Gym: 'push' }))
                set('2030-01-07', column, value)
            set('2030-01-07', 'Shoes', 'Blue pair')
            set('2030-01-07', 'Run Type', 'Easy, 6x20 sec hills')
            set('2030-01-07', 'Description', '=felt good')
            set('2030-01-07', 'GOAL', 7)
            set('2030-01-08', 'GOAL', 'REST')
            set('2030-01-08', 'Distance', 'REST')
            set('2030-01-09', 'GOAL', '12 + 4 evening')
            set('2030-01-09', 'Run Type', 'Endurance')
            set('2030-01-10', 'GOAL', struck('10', '5'))
            set('2030-01-11', 'GOAL', { value: 6, look: { strike: true } })
            set('2030-01-12', 'GOAL', '??')
            set('2030-01-13', 'Run Type', 'Ride (25 min)')
            set('2030-01-13', 'Time', 30)
            set('2030-01-13', 'Chest', '?')
            set('2030-01-14', 'WEEK GOAL', 'DOWN WEEK')
            set('2030-01-15', 'WEEK GOAL', 'Trip')
            set('2030-01-17', 'WEEK GOAL', struck('60', '40'))
            // The date of the 16th was typed over.
            set('2030-01-16', 'Day', '`')
            set('2030-01-16', 'GOAL', 4)
            // The next block, and a day that is still to come.
            set('2030-01-24', 'WEEK GOAL', 0)
            set('2030-03-05', 'GOAL', '8 to 11')
            set('2030-03-05', 'Gym', 'legs')
        }),
    )
    const plan = must(found.plans[0])

    it('is trimmed to the days that have something', () => {
        expect(found.plans).toHaveLength(1)
        expect(found.unitOpen).toBe(true)
        expect([plan.name, plan.person, plan.start, plan.end, plan.planOnly]).toEqual([
            'Spring race',
            'Mia Lee',
            start,
            '2030-03-05',
            false,
        ])
        expect(plan.days).toHaveLength(10)
    })

    it('has what was planned, done and written on a day', () => {
        expect(dayOf(plan, '2030-01-07')).toEqual({
            day: '2030-01-07',
            plan: { sessions: [{ sport: 'run', distanceM: mi(7), type: 'Easy', detail: '6x20 sec hills' }] },
            log: { note: '=felt good', gym: 'push', chestStrap: false, restingHr: 45 },
            typed: [{ sport: 'run', distanceM: 7.27 * 1609.344, durationSec: 3498, avgHr: 138, shoe: 'Blue pair' }],
        })
    })

    it('has rest days, two runs, cut goals and goals called off', () => {
        const planOf = (day: string) => dayOf(plan, day).plan
        expect(planOf('2030-01-08')).toEqual({ sessions: [] })
        expect(planOf('2030-01-09')?.sessions).toEqual([
            { sport: 'run', distanceM: mi(12), type: 'Endurance' },
            { sport: 'run', distanceM: mi(4), detail: 'evening' },
        ])
        expect(planOf('2030-01-10')).toEqual({ sessions: [{ sport: 'run', distanceM: mi(5) }], was: [{ sport: 'run', distanceM: mi(10) }] })
        expect(planOf('2030-01-11')).toEqual({ sessions: [], was: [{ sport: 'run', distanceM: mi(6) }] })
        expect(planOf('2030-03-05')?.sessions).toEqual([
            { sport: 'run', distanceM: mi(8, 11) },
            { sport: 'gym', type: 'legs' },
        ])
    })

    it('keeps what it does not understand, and says so', () => {
        expect(dayOf(plan, '2030-01-12').plan?.sessions).toEqual([{ sport: 'run', type: '??' }])
        expect(dayOf(plan, '2030-01-13')).toMatchObject({
            plan: null,
            typed: [],
            log: { note: 'Ride (25 min)\nTime: 30 min\nChest strap: ?' },
        })
        expect(plan.unsure.map(({ cell, text }) => cell + ' ' + text)).toEqual(['C14 `', 'O9 6', 'O10 ??', 'J11 ?', 'P13 Trip', 'P22 0'])
    })

    it('has its weeks, with the phase until the next one', () => {
        expect(weekOf(plan, '2030-01-07')).toEqual({ goals: { run: mi(30, 34) }, phase: 'Base + endurance' })
        expect(weekOf(plan, '2030-01-14')).toEqual({
            ...{ goals: { run: mi(40) }, was: { run: mi(60) }, down: true, phase: 'Base + endurance' },
        })
        // Beside training, a remark is nobody else's business.
        expect(plan.days.filter(({ log }) => log.note?.includes('Trip'))).toHaveLength(1)
        expect(plan.worded).toBe(2)
        expect(weekOf(plan, '2030-01-21')).toEqual({ goals: {}, phase: 'Base + endurance', note: 'Rest week' })
        expect(weekOf(plan, '2030-03-04')).toEqual({ goals: {}, phase: 'Base + endurance' })
    })
})

describe('other sheets', () => {
    it('reads descriptions and the gym as the plan where nothing else is', () => {
        const bytes = byHand(set => {
            set('2030-01-07', 'GOAL', 10)
            set('2030-01-07', 'Description', 'Long run')
            set('2030-01-08', 'Gym', 'Circuit')
            set('2030-01-08', 'Description', 'Legs')
            set('2030-01-09', 'Description', 'Garden work')
        })
        const plan = must(read(bytes).plans[0])
        expect(plan.planOnly).toBe(true)
        expect(plan.days.map(day => day.plan?.sessions)).toEqual([
            [{ sport: 'run', distanceM: mi(10), type: 'Long run' }],
            [{ sport: 'gym', type: 'Circuit', detail: 'Legs' }],
            [{ sport: 'other', type: 'Garden work' }],
        ])
        expect(plan.days.every(({ log, typed }) => !Object.keys(log).length && !typed.length)).toBe(true)
    })

    it('keeps descriptions private beside a plan with run types, trained or not', () => {
        const bytes = byHand(set => {
            for (const day of ['2030-01-07', '2030-03-05']) {
                set(day, 'GOAL', 10)
                set(day, 'Run Type', 'Recovery')
                set(day, 'Description', 'Skipped, too tired')
                set(day, 'Gym', 'push')
            }
        })
        const plan = must(read(bytes).plans[0])
        const run = { sport: 'run', distanceM: mi(10), type: 'Recovery' }
        expect(plan.planOnly).toBe(false)
        // The first day is over, so the gym was done. The second is still to come.
        expect(plan.days.map(({ plan, log }) => [plan?.sessions, log])).toEqual([
            [[run], { note: 'Skipped, too tired', gym: 'push' }],
            [[run, { sport: 'gym', type: 'push' }], { note: 'Skipped, too tired' }],
        ])
    })

    it('reads a goal Excel turned into a date', () => {
        const plan = must(
            read(byHand(set => set('2030-01-07', 'GOAL', { value: serial('2030-08-11'), look: { format: 'd-mmm' } }))).plans[0],
        )
        expect(dayOf(plan, '2030-01-07').plan?.sessions[0]?.distanceM).toEqual(mi(8, 11))
        expect(plan.unsure).toHaveLength(1)
    })

    it('is quick with a cell that is mostly spaces', () => {
        const started = performance.now()
        read(byHand(set => set('2030-01-07', 'GOAL', '9' + ' '.repeat(9000) + 'x\ny')))
        expect(performance.now() - started).toBeLessThan(1000)
    })

    it('says why nothing was found', () => {
        const other: Sheet = { name: 'Budget', cells: new Map(), widths: {} }
        put(other, 1, 1, { value: 'Rent' })
        expect(read(writeWorkbook([other]))).toEqual({
            ...{ plans: [], unitOpen: false },
            left: [{ tab: 'Budget', why: 'It is not laid out as a training log.' }],
        })
        expect(read(byHand(() => {})).left).toEqual([{ tab: 'Spring race', why: 'It has dates and nothing on them.' }])
    })

    it('never gives Split text it would refuse', () => {
        const long = '🐟\u202e' + 'word '.repeat(700)
        const plan = must(
            read(
                byHand(set => {
                    set('2030-01-07', 'Distance', 5)
                    set('2030-01-07', 'GOAL', 5)
                    for (const column of ['Description', 'Gym', 'Shoes', 'Run Type']) set('2030-01-07', column, long)
                }, 'x'.repeat(31)),
            ).plans[0],
        )
        const { log, typed, plan: planned } = dayOf(plan, '2030-01-07')
        expect(log.note?.startsWith('🐟word')).toBe(true)
        expect(
            [log.note, log.gym, typed[0]?.shoe, planned?.sessions[0]?.type, planned?.sessions[0]?.detail].map(
                text => (text ?? '').length <= 2000,
            ),
        ).not.toContain(false)
        expect(plan.unsure.map(({ read }) => read)).toContain('shortened to 2,000 characters')
    })
})

const stamp = { revision: 1, editor: null }
const planned: Record<string, PlannedDay> = {
    '2030-01-09': { sessions: [{ sport: 'run', distanceM: mi(9), type: 'Endurance', detail: 'hilly' }] },
    '2030-01-10': { sessions: [] },
    '2030-01-11': { sessions: [{ sport: 'run', distanceM: mi(8, 11) }], was: [{ sport: 'run', distanceM: mi(15) }] },
    '2030-01-12': {
        sessions: [
            { sport: 'run', distanceM: mi(12), type: 'Long' },
            { sport: 'run', distanceM: mi(4), type: 'Easy' },
        ],
    },
    '2030-01-13': {
        sessions: [
            { sport: 'ride', distanceM: mi(40), type: 'Hills' },
            { sport: 'swim', distanceM: { min: 1500, max: 1500 } },
        ],
    },
    '2030-01-14': {
        sessions: [
            { sport: 'run', durationSec: 2700 },
            { sport: 'other', type: 'Yoga' },
            { sport: 'gym', type: 'Push' },
        ],
    },
    '2030-03-06': {
        sessions: [
            { sport: 'run', distanceM: mi(7.27) },
            { sport: 'gym', type: 'Legs', detail: 'light' },
        ],
    },
}
const weeks: Record<string, PlannedWeek> = {
    '2030-01-07': { goals: { run: mi(60, 64), ride: mi(40) }, was: { run: mi(70) }, phase: 'Endurance' },
    '2030-01-14': { goals: { run: mi(40) }, phase: 'Endurance', down: true, note: 'Trip' },
}
const logs: Record<string, DayLog> = {
    '2030-01-09': {
        note: '=1+1 & <b>',
        gym: 'Pull',
        restingHr: 47,
        chestStrap: true,
        logged: [{ sport: 'run', distanceM: 7.27 * 1609.344 }],
    },
}
const plan: Plan = {
    athlete: { id: 'mia', name: 'Mia Lee' },
    ...{ own: true, canEdit: true, today, from: '2030-01-01', to: '2030-12-31' },
    blocks: [
        { id: 'a', name: 'City: marathon', start: '2030-01-09', end: '2030-03-10' },
        { id: 'b', name: 'Next', start: '2030-03-11', end: '2030-04-07' },
    ],
    days: Object.entries(planned).map(([day, value]) => ({ day, ...value, ...stamp })),
    weeks: Object.entries(weeks).map(([week, value]) => ({ week, ...value, ...stamp })),
    actual: [
        {
            day: '2030-01-09',
            sport: 'run',
            strength: false,
            count: 1,
            distanceM: 7.27 * 1609.344,
            durationSec: 3498,
            avgHr: 138,
            logged: true,
        },
        { day: '2030-01-12', sport: 'run', strength: false, count: 2, distanceM: 29000.4, durationSec: 9000, avgHr: 151, logged: false },
        { day: '2030-01-13', sport: 'swim', strength: false, count: 1, distanceM: 1500, durationSec: 1800, avgHr: null, logged: false },
    ],
    logs: Object.entries(logs).map(([day, value]) => ({ day, ...value })),
}
const pair = '00000000-0000-4000-8000-000000000001'
const rack: ShoeRack = {
    shoes: [
        {
            ...{ id: pair, name: 'Blue pair', startM: 160934.4, limitM: 804672, retired: null, usual: true, distanceM: 321868.8, runs: 20 },
            ...{ labels: ['Training'], usualFor: ['Training'] },
        },
    ],
    worn: [{ day: '2030-01-09', activity: null, shoe: pair, distanceM: 1 }],
}

describe('an exported plan', () => {
    const bytes = planWorkbook(plan, plan.blocks, 'mi', rack)
    const book = readWorkbook(bytes),
        tab = (name: string) =>
            must(
                book.sheets.find(sheet => sheet.name === name),
                name,
            ).cells

    it('has a tab for each plan, sport and the shoes', () => {
        expect(book.sheets.map(({ name }) => name)).toEqual([
            'City  marathon',
            'City  marathon bike',
            'City  marathon swim',
            'Next',
            'Shoes',
        ])
        expect([...must(tab('Shoes').get(5)).values()].map(({ value }) => value)).toEqual(['Blue pair', 100, 20, 200, 500, 300])
    })

    it('comes back as it was', () => {
        const [first, next] = read(bytes, 'km').plans
        const back = must(first)
        expect([back.name, back.person, back.start, back.end]).toEqual(['City: marathon', 'Mia Lee', '2030-01-09', '2030-03-10'])
        for (const [day, value] of Object.entries(planned)) {
            const { sessions, was } = must(dayOf(back, day).plan ?? undefined, day)
            const plain = (list: PlannedDay['sessions']) =>
                list.map(({ distanceM, ...rest }) => ({
                    ...rest,
                    metres: distanceM && [distanceM.min.toFixed(1), distanceM.max.toFixed(1)],
                }))
            expect(new Set(plain(sessions)), day).toEqual(new Set(plain(value.sessions)))
            expect(plain(was ?? []), day).toEqual(plain(value.was ?? []))
        }
        expect(Object.fromEntries(back.weeks.map(({ week, plan }) => [week, plan]))).toMatchObject(weeks)
        const { log, typed } = dayOf(back, '2030-01-09')
        const { logged, ...written } = must(logs['2030-01-09'])
        expect(log).toEqual(written)
        expect(typed[0]).toEqual({ ...logged?.[0], durationSec: 3498, avgHr: 138, shoe: 'Blue pair' })
        expect(must(next).name).toBe('Next')
        expect(back.unsure).toEqual([])
    })

    it('has strides after the workout, and gives them back as text', () => {
        const strides = { count: 6, when: 'after', distanceM: 100 } as const
        expect(sessionText({ sport: 'run', distanceM: mi(6), type: 'Easy', detail: 'Flat', strides })).toBe(
            'Easy, Flat, 6 × 100 m strides after',
        )
        expect(sessionText({ sport: 'run', distanceM: mi(6), durationSec: 2700, strides })).toBe('6 × 100 m strides after, 45 min')
        const sessions: PlannedDay['sessions'] = [
            { sport: 'run', distanceM: mi(6), type: 'Easy', strides },
            { sport: 'run', distanceM: mi(4), type: 'Recovery' },
        ]
        const [first] = read(planWorkbook({ ...plan, days: [{ day: '2030-01-10', sessions, ...stamp }] }, plan.blocks, 'mi', null)).plans
        expect(dayOf(must(first), '2030-01-10').plan?.sessions).toMatchObject([
            { sport: 'run', type: 'Easy', detail: '6 × 100 m strides after' },
            { sport: 'run', type: 'Recovery' },
        ])
    })

    it('shows distances as they were set', () => {
        const values = (cells: ReturnType<typeof tab>) =>
            [...cells.values()].flatMap(row => [...row.values()].map((cell: ReadCell) => cell.value))
        const shown = values(tab('City  marathon'))
        for (const value of [9, 7.27, '15 8 to 11', '12 + 4', '45 min', 'REST', 'Done 25.3', '70 60 to 64']) expect(shown).toContain(value)
        expect(values(tab('City  marathon swim'))).toContain(1640.419948)
    })

    it('keeps a goal set in miles exact in kilometers', () => {
        const [first] = read(planWorkbook(plan, plan.blocks, 'km', null)).plans
        for (const [day, miles] of [
            ['2030-01-09', 9],
            ['2030-03-06', 7.27],
        ] as const) {
            const { min = 0 } = must(dayOf(must(first), day).plan?.sessions[0]).distanceM ?? {}
            expect(Number((min / 1609.344).toFixed(4))).toBe(miles)
        }
    })

    it('of a friend holds only what they share', () => {
        const friend: Plan = { ...plan, own: false, canEdit: false, actual: null, logs: null }
        const sheets = readWorkbook(planWorkbook(friend, friend.blocks.slice(0, 1), 'mi', rack)).sheets
        const text = JSON.stringify(sheets.map(({ cells }) => [...cells.values()].map(row => [...row.values()].map(({ value }) => value))))
        expect(sheets.map(({ name }) => name)).toEqual(['City  marathon', 'City  marathon bike', 'City  marathon swim'])
        for (const hidden of ['=1+1', 'Blue pair', 'Pull', '3498', '138']) expect(text).not.toContain(hidden)
        expect(text).toContain('Mia Lee')
    })
})
