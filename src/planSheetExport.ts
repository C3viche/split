/** Plans as an Excel workbook: a tab for each plan, with blocks of eight weeks side by side. Loaded only when used. */
import { monday, shift, type Unit } from './metrics'
import { planSports, type Plan, type PlannedDay, type PlanSport, type Range } from './plan'
import { amountIn, goalText, labels, rangeText, sessionText, sheetUnit, sportNames, type SheetUnit } from './planSheet'
import type { ShoeRack } from './shoeData'
import { address, columnName, put, serial, writeWorkbook, type Cell, type Look, type Sheet } from './xlsxWrite'

const weeksPerBlock = 8
const headerRow = 4,
    firstRow = headerRow + 1,
    lastRow = firstRow + weeksPerBlock * 7 - 1

const ink = '17181B',
    quiet = '5D626B',
    line = 'D5D8DC',
    tint = 'EAF5E6'
const base: Look = { align: 'center' }
const whole = '0',
    decimal = '0.0#'

type Column =
    | 'week'
    | 'date'
    | 'day'
    | 'distance'
    | 'time'
    | 'pace'
    | 'hr'
    | 'rest'
    | 'chest'
    | 'gym'
    | 'shoes'
    | 'type'
    | 'also'
    | 'note'
    | 'goal'
    | 'week goal'
const widths: Record<Column, number> = {
    ...{ week: 17, date: 11, day: 12, distance: 11, time: 10, pace: 10, hr: 7, rest: 8, chest: 11, gym: 12 },
    ...{ shoes: 20, type: 34, also: 22, note: 44, goal: 13, 'week goal': 18 },
}
const paceTitle = (sport: PlanSport, unit: SheetUnit) =>
    sport === 'run' ? 'Pace' : sport === 'ride' ? `Speed\n(${unit === 'mi' ? 'mph' : 'km/h'})` : `Pace\n(100 ${unit})`

const titles = (sport: PlanSport, unit: SheetUnit): Record<Column, string> => ({
    ...{ week: 'WEEK', date: 'Date', day: 'Day', distance: `Distance\n(${unit})`, time: 'Time\nminutes', pace: paceTitle(sport, unit) },
    ...{ hr: 'HR', rest: 'Rest\nHR', chest: 'Chest HR\nMonitor?', gym: 'Gym', shoes: 'Shoes', type: 'Run Type', also: 'Also' },
    ...{ note: 'Description', goal: 'GOAL MILEAGE', 'week goal': 'WEEK GOAL' },
    ...(sport === 'run' ? {} : { type: 'Workout', goal: 'GOAL' }),
})

/** A number shown with as many decimals as it needs, up to two. */
const amount = (value: number, look: Look = base): Cell => ({ value, look: { ...look, format: Number.isInteger(value) ? whole : decimal } })

/**
 * A goal, after the one it replaced struck through. One distance is a number that can be added up, and as exact as it can
 * be, so that 9 miles in a sheet of kilometers is 9 miles again.
 */
function goal(now: string, was: string, only: Range | undefined, unit: SheetUnit, look: Look): Cell {
    if (was && was !== now) return { runs: [{ text: was, struck: true }, ...(now ? [{ text: ' ' + now }] : [])], look }
    return only && only.min === only.max ? amount(amountIn(only.min, unit), look) : { value: now, look }
}

const total = (numbers: number[]) => numbers.reduce((sum, n) => sum + n, 0)

interface Page {
    plan: Plan
    block: Plan['blocks'][number]
    sport: PlanSport
    unit: SheetUnit
    /** The tab that carries what belongs to the day and not to a sport: rest days, notes, the gym. */
    main: boolean
    shoes: Map<string, string[]>
}

function planTab({ plan, block, sport, unit, main, shoes }: Page): Sheet {
    const sheet: Sheet = {
        name: block.name + (main ? '' : ' ' + sportNames[sport].toLowerCase()),
        cells: new Map(),
        widths: { 1: 3 },
        frozen: 4,
    }
    const within = (day: string) => day >= block.start && day <= block.end
    const days = new Map(plan.days.filter(({ day }) => within(day)).map(day => [day.day, day])),
        weeks = new Map(plan.weeks.map(week => [week.week, week])),
        logs = new Map(plan.logs?.map(log => [log.day, log])),
        done = new Map(plan.actual?.filter(item => item.sport === sport).map(item => [item.day, item]))
    const others = ({ sessions }: PlannedDay) => sessions.filter(session => session.sport === 'other'),
        gymPlan = (day: PlannedDay | undefined) =>
            day?.sessions
                .filter(session => session.sport === 'gym')
                .map(session => sessionText(session) || 'Gym')
                .join(' + ') ?? ''
    // The gym column says what was done, and what is planned while that is still to come.
    const gym = (day: string) => logs.get(day)?.gym ?? (day > plan.today ? gymPlan(days.get(day)) : '')
    const also = (day: string) => {
        const planned = days.get(day),
            missing = gymPlan(planned)
        return [
            ...(planned ? others(planned) : []).map(session => sessionText(session) || goalText([session], unit) || 'Other'),
            ...(missing && missing !== gym(day) ? [missing === 'Gym' ? missing : 'Gym: ' + missing] : []),
        ].join(' + ')
    }
    const columns: Column[] = [
        ...(['week', 'date', 'day', 'distance', 'time', 'pace', 'hr'] as const),
        ...(main ? (['rest', 'chest', 'gym'] as const) : []),
        ...(sport === 'run' && shoes.size ? (['shoes'] as const) : []),
        'type',
        ...(main && [...days.keys()].some(also) ? (['also'] as const) : []),
        ...(main ? (['note'] as const) : []),
        ...(['goal', 'week goal'] as const),
    ]
    const names = titles(sport, unit)
    const first = monday(block.start),
        count = Math.ceil((Date.parse(block.end) - Date.parse(first) + 86_400_000) / 604_800_000)

    // The top: names in the first row, and the value of each under it.
    const heading: Look = { bold: true, size: 9, ink: quiet }
    const top = (column: number, label: string, cell: Cell) => {
        put(sheet, 1, column, { value: label, look: heading })
        put(sheet, 2, column, { ...cell, look: { bold: true, size: 13, ...cell.look } })
    }
    top(2, labels.plan, { value: block.name })
    top(5, labels.first, { value: serial(block.start), look: { format: 'm/d/yy', size: 11 } })
    top(6, labels.last, { value: serial(block.end), look: { format: 'm/d/yy', size: 11 } })
    top(8, labels.sport, { value: sportNames[sport], look: { size: 11 } })
    top(2 + columns.indexOf('type'), labels.name, { value: plan.athlete.name })

    const stride = columns.length + 1
    let phase = '',
        phases = 0
    for (let part = 0; part * weeksPerBlock < count; part++) {
        const left = 2 + part * stride
        const at = (column: Column) => left + columns.indexOf(column)
        const range = (column: Column, from = firstRow, to = lastRow) => {
            const name = columnName(at(column))
            return `${name}${from}:${name}${to}`
        }
        for (const [i, column] of columns.entries()) {
            sheet.widths[left + i] = widths[column]
            put(sheet, headerRow, left + i, {
                value: names[column],
                look: { bold: true, size: 10, ink: 'FFFFFF', fill: ink, align: 'center', wrap: true },
            })
        }
        sheet.widths[left + columns.length] = 4
        const sums = { distance: [] as number[], time: [] as number[], hr: [] as number[], rest: [] as number[] }

        for (let w = 0; w < weeksPerBlock && part * weeksPerBlock + w < count; w++) {
            const number = part * weeksPerBlock + w,
                start = shift(first, number * 7),
                week = weeks.get(start),
                top = firstRow + w * 7
            const miles: number[] = []
            for (let d = 0; d < 7; d++) {
                const row = top + d,
                    day = shift(start, d),
                    planned = days.get(day),
                    log = main ? logs.get(day) : undefined,
                    actual = within(day) ? done.get(day) : undefined
                const edge = d ? {} : { top: line }
                const set = (column: Column, cell: Cell) =>
                    put(sheet, row, at(column), { ...cell, look: { ...base, ...cell.look, ...edge } })
                for (const column of columns) set(column, column === 'goal' || column === 'week goal' ? { look: { fill: tint } } : {})
                set('date', { value: serial(day), look: { format: 'm/d/yy', ...(within(day) ? {} : { ink: line }) } })
                set('day', {
                    value: new Date(day).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' }),
                    look: { ink: within(day) ? quiet : line },
                })

                // Recorded training is as exact as a watch. Typed training stays what was typed.
                const distance = actual?.distanceM ? amountIn(actual.distanceM, unit, actual.logged ? 6 : 2) : 0,
                    time = actual?.durationSec ? Number((actual.durationSec / 60).toFixed(2)) : 0
                if (distance) set('distance', amount(distance))
                if (time) set('time', amount(time))
                if (actual?.avgHr) set('hr', { value: actual.avgHr })
                const e = address(row, at('distance')),
                    f = address(row, at('time'))
                const worked =
                    sport === 'ride'
                        ? ([`ROUND(${e}/(${f}/60),1)`, Math.round((distance / (time / 60)) * 10) / 10, '0.0'] as const)
                        : ([
                              `TIME(0,0,ROUND(${sport === 'swim' ? 6000 : 60}*${f}/${e},0))`,
                              Math.round(((sport === 'swim' ? 6000 : 60) * time) / distance) / 86400,
                              'm:ss',
                          ] as const)
                set('pace', {
                    formula: `IFERROR(IF(${f}>0,${worked[0]},""),"")`,
                    value: distance && time ? worked[1] : '',
                    look: { format: worked[2] },
                })
                miles.push(distance)
                sums.distance.push(distance)
                sums.time.push(time)
                if (actual?.avgHr) sums.hr.push(actual.avgHr)

                if (!within(day)) continue
                const own = planned?.sessions.filter(session => session.sport === sport) ?? [],
                    before = planned?.was?.filter(session => session.sport === sport) ?? []
                set('type', { value: own.map(sessionText).filter(Boolean).join(' + '), look: { align: 'left' } })
                const rest = main && planned && !planned.sessions.length
                const now = goalText(own, unit) || (rest ? 'REST' : '')
                set(
                    'goal',
                    goal(now, goalText(before, unit), own.length === 1 ? own[0]?.distanceM : undefined, unit, {
                        ...base,
                        fill: tint,
                        bold: !rest,
                    }),
                )
                if (main) {
                    if (log?.restingHr) {
                        set('rest', { value: log.restingHr })
                        sums.rest.push(log.restingHr)
                    }
                    if (log?.chestStrap !== undefined) set('chest', { value: log.chestStrap ? 'yes' : 'no' })
                    if (gym(day)) set('gym', { value: gym(day) })
                    set('note', { value: log?.note ?? '', look: { align: 'left' } })
                    if (columns.includes('also')) set('also', { value: also(day), look: { align: 'left' } })
                }
                if (columns.includes('shoes')) set('shoes', { value: shoes.get(day)?.join(', ') ?? '' })
            }

            const label = (row: number, cell: Cell) =>
                put(sheet, row, at('week'), { ...cell, look: { ...base, ...cell.look, ...(row === top ? { top: line } : {}) } })
            if (week?.phase && week.phase !== phase) {
                label(top, { value: `MESOCYCLE ${++phases}:`, look: { size: 9, ink: quiet } })
                label(top + 1, { value: week.phase, look: { bold: true, wrap: true, size: 9 } })
            }
            phase = week?.phase ?? ''
            label(top + 3, { value: number + 1, look: { bold: true, size: 16 } })

            const side = (row: number, cell: Cell) =>
                put(sheet, row, at('week goal'), { ...cell, look: { ...base, fill: tint, ...cell.look } })
            if (week?.down) side(top + 1, { value: 'DOWN WEEK', look: { bold: true, size: 9 } })
            if (week?.note && main) side(top + 2, { value: week.note, look: { size: 9 } })
            const text = (goal: Range | undefined) => (goal ? rangeText(goal, unit) : '')
            if (week) {
                const [now, was] = [week.goals[sport], week.was?.[sport]]
                side(top + 3, goal(text(now), text(was), now, unit, { ...base, fill: tint, bold: true, size: 16 }))
            }
            const sum = `SUM(${range('distance', top, top + 6)})`,
                ran = total(miles)
            side(top + 6, {
                formula: `IF(${sum}>0,"Done "&ROUND(${sum},1),"")`,
                value: ran > 0 ? 'Done ' + Math.round(ran * 10) / 10 : '',
                look: { size: 9, ink: quiet },
            })
        }

        const sumLook: Look = { ...base, bold: true, top: ink }
        const average = (column: 'hr' | 'rest', name: string) => {
            put(sheet, lastRow + 1, at(column), {
                formula: `IFERROR(ROUND(AVERAGE(${range(column)}),0),"")`,
                value: sums[column].length ? Math.round(total(sums[column]) / sums[column].length) : '',
                look: { ...sumLook, format: whole },
            })
            put(sheet, lastRow + 2, at(column), { value: name, look: { ...base, size: 9, ink: quiet, wrap: true } })
        }
        for (const [column, name] of [
            ['distance', { mi: 'miles', km: 'km', m: 'metres', yd: 'yards' }[unit]],
            ['time', 'minutes'],
        ] as const) {
            put(sheet, lastRow + 1, at(column), {
                formula: `SUM(${range(column)})`,
                value: total(sums[column]),
                look: { ...sumLook, format: decimal },
            })
            put(sheet, lastRow + 2, at(column), { value: name, look: { ...base, size: 9, ink: quiet } })
        }
        average('hr', 'avg active HR')
        if (main) average('rest', 'avg resting HR')
    }
    // Not every program lets a long name run on over the empty cells next to it.
    sheet.merged = ['B2:D2']
    sheet.heights = { 1: 16, 2: 22, [headerRow]: 34 }
    return sheet
}

function shoeTab({ shoes }: ShoeRack, unit: Unit): Sheet {
    const sheet: Sheet = { name: 'Shoes', cells: new Map(), widths: { 1: 3, 2: 32, 3: 15, 4: 10, 5: 14, 6: 14, 7: 14, 8: 14 }, frozen: 4 }
    put(sheet, 2, 2, { value: 'Shoes', look: { bold: true, size: 13 } })
    const heads = ['Pair', `Before Split\n(${unit})`, 'Runs', `Total\n(${unit})`, `Limit\n(${unit})`, `Left\n(${unit})`, 'Put away']
    for (const [i, value] of heads.entries())
        put(sheet, headerRow, 2 + i, { value, look: { bold: true, ink: 'FFFFFF', fill: ink, align: i ? 'center' : 'left', wrap: true } })
    for (const [i, { name, startM, limitM, distanceM, runs, retired }] of shoes.entries()) {
        const row = firstRow + i,
            worn = amountIn(distanceM, unit, 2),
            limit = limitM === null ? null : amountIn(limitM, unit, 2)
        const cells: Cell[] = [
            { value: name, look: { bold: true } },
            amount(amountIn(startM, unit, 2)),
            { value: runs },
            amount(worn),
            limit === null ? {} : amount(limit),
            {
                formula: `IF(F${row}="","",ROUND(F${row}-E${row},2))`,
                value: limit === null ? '' : Number((limit - worn).toFixed(2)),
                look: { ...base, format: decimal },
            },
            retired ? { value: serial(retired), look: { ...base, format: 'm/d/yy' } } : {},
        ]
        for (const [c, cell] of cells.entries()) put(sheet, row, 2 + c, { ...cell, look: cell.look ?? base })
    }
    sheet.heights = { [headerRow]: 34 }
    return sheet
}

/** The chosen plans of one athlete. It holds what the plan API gave the viewer and nothing more. */
export function planWorkbook(plan: Plan, blocks: Plan['blocks'], unit: Unit, rack: ShoeRack | null) {
    const pairs = new Map(rack?.shoes.map(({ id, name }) => [id, name])),
        shoes = new Map<string, string[]>()
    for (const { day, shoe } of rack?.worn ?? []) {
        const name = pairs.get(shoe),
            known = shoes.get(day) ?? []
        if (name && !known.includes(name)) shoes.set(day, [...known, name])
    }
    const sheets = blocks.flatMap(block => {
        const within = ({ day }: { day: string }) => day >= block.start && day <= block.end
        const used = new Set<string>([
            ...plan.days.filter(within).flatMap(day => [...day.sessions, ...(day.was ?? [])].map(({ sport }) => sport)),
            ...(plan.actual ?? []).filter(within).map(({ sport }) => sport),
            ...plan.weeks
                .filter(({ week }) => week <= block.end && shift(week, 6) >= block.start)
                .flatMap(({ goals, was }) => Object.keys({ ...goals, ...was })),
        ])
        const sports = planSports.filter(sport => used.has(sport))
        return (sports.length ? sports : (['run'] as const)).map((sport, i) =>
            planTab({ plan, block, sport, unit: sheetUnit(sport, unit), main: !i, shoes: plan.own ? shoes : new Map<string, string[]>() }),
        )
    })
    if (plan.own && rack?.shoes.length) sheets.push(shoeTab(rack, unit))
    return writeWorkbook(sheets)
}
