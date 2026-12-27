/** Small pieces and words that the schedule's page and its forms share. */
import type { CSSProperties, ReactNode } from 'react'
import {
    Bike,
    CircleCheck,
    CircleDashed,
    CircleDotDashed,
    CirclePlus,
    CircleX,
    Dumbbell,
    Footprints,
    Moon,
    PersonStanding,
    WavesLadder,
    type LucideIcon,
} from 'lucide-react'
import { duration, pace, type Unit } from './metrics'
import type { Actual, PlannedWeek, PlanSport, Session } from './plan'
import { planSports } from './plan'
import { isPlanSport } from './scheduleDraft'
import { amount, length, minutesText, rangeText, stridesText, unitOf } from './scheduleUnits'
import { planned, type Block, type Day, type DayState, type Phase, type Week } from './scheduleWeeks'
import { formatDay } from './ui'

export const sportNames: Record<Session['sport'], readonly [string, LucideIcon]> = {
    run: ['Run', Footprints],
    ride: ['Ride', Bike],
    swim: ['Swim', WavesLadder],
    gym: ['Gym', Dumbbell],
    other: ['Other', PersonStanding],
}
export const states: Record<NonNullable<DayState>, readonly [string, LucideIcon]> = {
    done: ['Done', CircleCheck],
    short: ['Short of plan', CircleDotDashed],
    missed: ['Missed', CircleX],
    rest: ['Rest day', Moon],
    extra: ['Not in the plan', CirclePlus],
    ahead: ['To do', CircleDashed],
}

/** An icon for each activity of a day, and after three of them how many more. */
export const TileIcons = ({ sports }: { sports: Session['sport'][] }) => (
    <span className="tile-icons" aria-hidden="true">
        <span>
            {sports.slice(0, 3).map((sport, i) => {
                const Icon = sportNames[sport][1]
                return <Icon key={i} size={12} />
            })}
        </span>
        {sports.length > 3 && <span>+{sports.length - 3}</span>}
    </span>
)

export const Struck = ({ children }: { children: ReactNode }) => (
    <s>
        <span className="sr-only">Before it was cut: </span>
        {children}
    </s>
)

/** "Dec 21 – 27", and with both months when the week runs over. */
export function span(from: string, to: string) {
    return formatDay(from) + ' – ' + (from.slice(0, 7) === to.slice(0, 7) ? String(Number(to.slice(8))) : formatDay(to))
}
export const spoken = (day: string) => formatDay(day, { weekday: 'long', month: 'short', day: 'numeric' })
export const dated = (day: string) => formatDay(day, { month: 'short', day: 'numeric', year: 'numeric' })

/** A plan warms from evening blue to sunrise orange as its last week comes closer. `at` runs from 0 to 1. */
const sky = ['--z2', '--athlete-1', '--athlete-4', '--athlete-2'] as const
export function toneAt(at: number): CSSProperties {
    const step = Math.min(sky.length - 2, Math.floor(at * (sky.length - 1))),
        share = Math.round(100 * (at * (sky.length - 1) - step))
    return { '--tone': `color-mix(in oklab, var(${sky[step]}) ${100 - share}%, var(${sky[step + 1]}))` } as CSSProperties
}
/** Without phases every week has a color of its own. */
export const weekTone = (phases: Phase[], phase: Phase, week: Week) =>
    toneAt(phases.length === 1 && !phase.name ? (week.number - 1) / Math.max(1, phase.weeks.length - 1) : phase.at)

/** "9–13 mi Long run", or the time when there is no distance, and "+ 6 × 100 m strides after". */
export function sessionWords({ sport, distanceM, durationSec, type, strides }: Session, unit: Unit): string {
    const size = distanceM && isPlanSport(sport) ? rangeText(distanceM, sport, unit) : durationSec ? minutesText(durationSec) : ''
    const name = sport === 'run' && size ? '' : sport === 'other' && type ? '' : sportNames[sport][0].toLowerCase()
    return [size, name, type, strides && '+ ' + stridesText(strides)].filter(Boolean).join(' ')
}
export const dayWords = (sessions: Session[] | undefined, unit: Unit) =>
    !sessions ? 'nothing planned' : sessions.length ? sessions.map(item => sessionWords(item, unit)).join(', then ') : 'rest day'
export const goalWords = (goals: PlannedWeek['goals'], unit: Unit) =>
    planSports.flatMap(sport => (goals[sport] ? [rangeText(goals[sport], sport, unit) + ' ' + sport] : [])).join(', ') || 'no goal'

/** Someone else's day may have training they typed in, which stays with them, so all that can be said is that none was recorded. */
export const stateName = (state: NonNullable<DayState>, own: boolean) =>
    state === 'missed' && !own ? 'Nothing recorded' : states[state][0]

/** What is left of a day that is not all done: "3 mi short" or "Gym not done", or "3 mi to go" while it lasts. */
export function stateWords({ state, plan, done, log, day }: Day, unit: Unit, today: string, own: boolean): string {
    if (!state) return ''
    const lifted = !!log?.gym || done.some(({ strength }) => strength)
    // Begun today and not all of it yet.
    if (state !== 'short' && !(state === 'ahead' && (done.length || lifted))) return stateName(state, own)
    for (const sport of planSports) {
        const range = planned(plan?.sessions ?? [], sport),
            left = range && range.min - (done.find(item => item.sport === sport)?.distanceM ?? 0)
        if (range && left && left > range.min * 0.1)
            return `${length(left, sport, unit, sport === 'swim' ? 0 : 1)} ${day === today ? 'to go' : 'short'}`
    }
    if (own && !lifted && plan?.sessions.some(({ sport }) => sport === 'gym')) return day === today ? 'Gym to go' : 'Gym not done'
    return stateName(state, own)
}

/** How fast it was: pace for runs, speed for rides, and time for a hundred of either in the water. */
function speedText({ sport, distanceM, durationSec }: Actual, unit: Unit): string {
    if (!distanceM || !durationSec) return ''
    const perKm = (1000 * durationSec) / distanceM
    if (sport === 'run') return `${pace(perKm, unit)} /${unit}`
    if (sport === 'ride') return `${amount((3600 * distanceM) / durationSec, 'ride', unit, 1)} ${unit === 'mi' ? 'mph' : 'km/h'}`
    return sport === 'swim' ? `${duration((perKm / 10) * (unit === 'mi' ? 0.9144 : 1))} /100 ${unitOf('swim', unit)}` : ''
}
/** "9.2 mi", then its time, pace and heart rate. */
export function doneWords(item: Actual, unit: Unit): [string, string[]] {
    const { sport, distanceM, durationSec, avgHr } = item
    const far = sport !== 'other' && distanceM > 0 ? length(distanceM, sport, unit, sport === 'swim' ? 0 : 1) : ''
    const time = durationSec ? (far ? duration(durationSec) : minutesText(durationSec)) : ''
    return [
        far || (item.strength ? 'Strength' : sportNames[sport][0]),
        // Each keeps to one line, and the line breaks between them.
        [time, speedText(item, unit), avgHr ? avgHr + ' bpm' : '', item.count > 1 ? item.count + ' workouts' : '']
            .filter(Boolean)
            .map(part => part.replaceAll(' ', '\u00a0')),
    ]
}
export const doneText = (meters: number, sport: PlanSport, unit: Unit) => amount(meters, sport, unit, sport === 'swim' ? 0 : 1)

/** "Week 9 of 16, 41 days to go." */
export function progressWords(block: Block, weeks: Week[], today: string): string {
    const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)
    const count = (n: number) => n + (n === 1 ? ' day' : ' days')
    const all = weeks.length + (weeks.length === 1 ? ' week' : ' weeks')
    if (today < block.start) return `${all}, starting in ${count(days(today, block.start))}`
    if (today > block.end) return `${all}, finished ${dated(block.end)}`
    const left = days(today, block.end),
        now = weeks.find(week => week.when === 'now')
    return `Week ${now?.number ?? 1} of ${weeks.length}, ${left ? count(left) + ' to go' : 'last day'}`
}
