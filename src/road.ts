/** What the top of Progress says: the race or the fitness, the weeks behind and ahead, and one week in words. */
import type { Block, Progress } from './analysis/progress'
import { duration, monday, shift, type Unit } from './metrics'
import { formatDay } from './ui'
import { averagedWeeks, change, hoursMinutes, inRange, metersIn, since, type Range } from './trends'

const daysTo = (day: string, today: string) => (Date.parse(day) - Date.parse(today)) / 86_400_000
const mileage = (meters: number, unit: Unit) => (meters / metersIn[unit]).toFixed(1) + ' ' + unit

/** The main race while it is still to come, today included. One without a date always is. */
export function raceAhead({ goal, today }: Pick<Progress, 'goal' | 'today'>) {
    return goal?.event && !(goal.date && goal.date < today) ? { ...goal, event: goal.event } : undefined
}

/** Whether there is any running to show. A rest of some weeks does not change what the page is about. */
const runs = ({ weeks }: Progress) => weeks.some(week => week.distanceM)

export interface Heading {
    big: string
    under: string
    /** Words rather than a number, which take more room. */
    name?: boolean
}

/** The large words at the top. `title` is what is left when nothing is known or shared. */
export function headingOf(progress: Progress, unit: Unit, title: string): Heading {
    const { today, weeks, days, building } = progress
    const race = raceAhead(progress)
    if (race && !race.date) return { big: race.event, under: 'No date yet', name: true }
    if (race) {
        const left = daysTo(race.date!, today)
        const day = formatDay(race.date!, { month: 'short', day: 'numeric', ...(left > 365 && { year: 'numeric' }) })
        return left === 0
            ? { big: 'Race day', under: `${race.event}, ${day}` }
            : { big: left === 1 ? '1 day' : left + ' days', under: `to the ${race.event.replace(/^the\s+/i, '')}, ${day}` }
    }

    const fitness = days.at(-1)?.fitness ?? null
    if (fitness !== null) {
        const moved = change(
            days.map(day => ({ day: day.day, value: day.fitness })),
            since,
        )
        const size = moved === undefined ? 0 : Math.round(Math.abs(moved))
        return {
            big: Math.round(fitness) + ' fitness',
            under: building
                ? 'Still building, under 42 days of history'
                : moved === undefined
                  ? 'Training load over 42 days'
                  : size
                    ? `${moved > 0 ? 'Up' : 'Down'} ${size} in ${since} weeks`
                    : `The same as ${since} weeks ago`,
        }
    }

    const full = weeks.filter(week => shift(week.week, 6) <= today).slice(-averagedWeeks)
    const total = (value: 'distanceM' | 'durationSec') => full.reduce((sum, week) => sum + (week[value] ?? 0), 0)
    const weeksText = `in the last ${full.length} full weeks`.replace('last 1 full weeks', 'last full week')
    if (total('distanceM')) return { big: Math.round(total('distanceM') / metersIn[unit]) + ' ' + unit, under: weeksText }
    if (total('durationSec')) return { big: hoursMinutes(total('durationSec')), under: 'of training ' + weeksText }
    return { big: title, under: '', name: true }
}

export interface Fact {
    label: string
    value: string
}

/** What stands beside the heading, each only when known. */
export function facts(progress: Progress, unit: Unit): Fact[] {
    const { weeks, today } = progress
    const race = raceAhead(progress)
    if (!race) {
        const last = weeks.findLast(week => shift(week.week, 6) <= today)?.distanceM
        return last ? [{ label: 'Last full week', value: mileage(last, unit) }] : []
    }
    const predicted = weeks.findLast(week => week.predictionSec !== null)
    return [
        ...(predicted
            ? [{ label: predicted === weeks.at(-1) ? 'On course for' : 'Last predicted', value: duration(predicted.predictionSec!) }]
            : []),
        ...(race.target ? [{ label: 'Target', value: race.target }] : []),
    ]
}

/** One week of the road. Its value is meters or seconds, and null when it is not known or still to come. */
export interface Slot {
    week: string
    value: number | null
    ahead: boolean
}

export interface Road {
    measure: 'distance' | 'time'
    slots: Slot[]
    /** Which slot is this week. */
    now: number
    /** The weekly goal in meters. */
    goal: number | null
    /** The race at the end. A broken road leaves out some of the weeks before it. */
    flag: { label: string; broken: boolean } | null
}

/** At most this much of the width is still to come. */
const aheadShare = 0.4
/** The fewest weeks behind, so that someone's first week is not a wall. */
const fewest = 5

/** The weeks to draw, or null when there is nothing to draw or it is not shared. */
export function roadOf(progress: Progress, range: Range): Road | null {
    const { weeks, today, goal, hidden } = progress
    if (!weeks.length || hidden.includes('mileage')) return null
    const running = runs(progress),
        value = running ? 'distanceM' : 'durationSec'
    const behind: Slot[] = inRange(weeks, week => week.week, today, range, 7).map(week => ({
        week: week.week,
        value: week[value],
        ahead: false,
    }))
    while (behind.length < fewest)
        behind.unshift({ week: shift(behind[0]?.week ?? shift(monday(today), 7), -7), value: null, ahead: false })

    const date = raceAhead(progress)?.date,
        thisWeek = behind.at(-1)!.week
    const left = date ? daysTo(monday(date), thisWeek) / 7 : 0
    const room = Math.floor((behind.length * aheadShare) / (1 - aheadShare))
    const broken = left > room
    const ahead = Array.from({ length: Math.min(left, room) }, (_, i) => i + 1).map((week, i, all) => ({
        week: shift(thisWeek, 7 * (broken && i === all.length - 1 ? left : week)),
        value: null,
        ahead: true,
    }))
    return {
        measure: running ? 'distance' : 'time',
        slots: [...behind, ...ahead],
        now: behind.length - 1,
        goal: running ? (goal?.weeklyDistanceM ?? null) : null,
        flag: date
            ? { broken, label: formatDay(date, { month: 'short', day: 'numeric', ...(daysTo(date, today) > 365 && { year: 'numeric' }) }) }
            : null,
    }
}

const blockIn = (blocks: Block[], week: string) => blocks.find(block => block.start <= shift(week, 6) && block.end >= week)

/** One week of the road in words. Whatever is not known or not shared is left out. */
export function weekSentence(progress: Progress, unit: Unit, week: string, blocksOn = false): string {
    const { weeks, days, today, blocks } = progress
    const race = raceAhead(progress),
        end = shift(week, 6),
        last = end < today ? end : today
    const block = blocksOn ? blockIn(blocks, week)?.name : undefined
    const left = race?.date ? daysTo(monday(race.date), week) / 7 : 0
    const year = week.slice(0, 4) !== today.slice(0, 4) && week < today
    const name =
        (week > today && !left
            ? 'Race week'
            : end >= today && week <= today
              ? 'This week so far'
              : 'Week of ' + formatDay(week, { month: 'short', day: 'numeric', ...(year && { year: 'numeric' }) })) +
        (block ? ', ' + block : '')
    if (week > today)
        return left ? `${name}. ${left} ${left === 1 ? 'week' : 'weeks'} to go.` : `${name}. ${race!.event}, ${formatDay(race!.date!)}.`

    const running = runs(progress)
    const row = weeks.find(item => item.week === week)
    const amount = running ? row?.distanceM : row?.durationSec
    const fitness = days.findLast(day => day.day <= last)
    const said = [
        amount == null
            ? running
                ? 'no distance recorded'
                : 'no training recorded'
            : !amount
              ? (running ? 'no running' : 'no training') + (end >= today ? ' yet' : '')
              : running
                ? mileage(amount, unit)
                : hoursMinutes(amount) + ' of training',
        // Days start later than weeks for someone who shares less of one of them.
        ...(fitness && fitness.day >= week && fitness.fitness !== null ? ['fitness ' + Math.round(fitness.fitness)] : []),
        ...(race && row && row.predictionSec !== null ? ['on course for ' + duration(row.predictionSec)] : []),
    ].join(', ')
    return `${name}. ${said.charAt(0).toUpperCase()}${said.slice(1)}.`
}
