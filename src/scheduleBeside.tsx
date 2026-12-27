/** A friend's plan under one's own in the calendar. Only what they planned: what they did is on their own plan. */
import { useCallback, useState, type CSSProperties } from 'react'
import { ChevronDown, Moon, UsersRound } from 'lucide-react'
import { loadPlan } from './client'
import { useFresh } from './Goals'
import { shortName } from './Group'
import type { Unit } from './metrics'
import type { Plan, Planners, PlanSport } from './plan'
import { brief, Planned } from './scheduleLog'
import { isPlanSport } from './scheduleDraft'
import { sessionWords, sportNames } from './scheduleParts'
import { minutesText, rangeText, stridesText } from './scheduleUnits'
import { currentBlock, type StoredDay } from './scheduleWeeks'
import { color, formatDay } from './ui'

export interface Beside {
    /** As short as it can be among the others. */
    name: string
    /** The color they have in the list of plans. */
    tone: string
    main: PlanSport
    /** What they planned for a day in one of their plans. */
    on: (day: string) => StoredDay | undefined
}

const toneOf = (planners: Planners, id: string) =>
    color({
        id,
        name: '',
        colorIndex:
            6 +
            Math.max(
                0,
                planners.findIndex(person => person.id === id),
            ),
    })
const nameOf = (planners: Planners, name: string) =>
    shortName(
        name,
        planners.map(person => person.name),
    )

export function besideOf({ athlete, blocks, days, today }: Plan, planners: Planners): Beside {
    const inside = days.filter(({ day }) => blocks.some(({ start, end }) => day >= start && day <= end))
    const byDay = new Map(inside.map(item => [item.day, item]))
    return {
        name: nameOf(planners, athlete.name),
        tone: toneOf(planners, athlete.id),
        main: currentBlock(blocks, today)?.sport ?? 'run',
        on: day => byDay.get(day),
    }
}

/** Why there is nothing to see under one's own days, or nothing to say. */
export function besideNote({
    name,
    failed,
    beside,
    days,
    month,
}: {
    name: string
    failed: boolean
    beside: Beside | undefined
    /** Those on the page. */
    days: string[]
    month: string
}) {
    if (failed) return `${name}’s plan can’t be opened right now.`
    if (!beside || days.some(day => beside.on(day))) return ''
    return `${name} has nothing planned in ${formatDay(month + '-01', { month: 'long' })}.`
}

const key = 'split-schedule-beside'
/** The friend whose plan is shown, remembered on this device. Nothing is read while `on` is false. */
export function useBeside(viewer: string, planners: Planners, on: boolean, { from, to }: { from: string; to: string }) {
    const [stored, setStored] = useState(() => {
        try {
            return localStorage.getItem(key) ?? ''
        } catch {
            return ''
        }
    })
    // Someone who no longer shares is no choice any more.
    const person = planners.find(({ id }) => id === stored && id !== viewer),
        chosen = on ? person?.id : undefined
    const { data, failed } = useFresh(
        useCallback(async () => (chosen ? loadPlan(viewer, chosen, from, to) : undefined), [viewer, chosen, from, to]),
    )
    function choose(id: string) {
        setStored(id)
        try {
            localStorage.setItem(key, id)
        } catch {
            /* Private browsing: this visit only. */
        }
    }
    return {
        ...{ chosen, choose },
        name: person ? nameOf(planners, person.name) : '',
        failed: !!chosen && failed,
        beside: chosen && data ? besideOf(data, planners) : undefined,
    }
}

/** Whose plan to show under one's own. The browser's own list lies over the words and works with keys and fingers. */
export function BesidePicker({
    viewer,
    planners,
    chosen,
    choose,
}: {
    viewer: string
    planners: Planners
    chosen?: string
    choose: (id: string) => void
}) {
    const others = planners.filter(({ id }) => id !== viewer),
        person = others.find(({ id }) => id === chosen)
    if (!others.length) return null
    return (
        <div className="soft-button beside-pick">
            <span aria-hidden="true">
                {person ? <i style={{ background: toneOf(planners, person.id) }} /> : <UsersRound size={16} />}
                {person ? 'With ' + nameOf(planners, person.name) : 'Show with mine'}
                <ChevronDown size={16} />
            </span>
            <select aria-label="Show someone’s plan with mine" value={person?.id ?? ''} onChange={event => choose(event.target.value)}>
                <option value="">Nobody</option>
                {others.map(({ id, name }) => (
                    <option key={id} value={id}>
                        {name}
                    </option>
                ))}
            </select>
        </div>
    )
}

const toned = (tone: string) => ({ '--who': tone }) as CSSProperties

/** Their day in words, for a screen reader. */
export const besideSaid = ({ name, on }: Beside, day: string, unit: Unit) => {
    const sessions = on(day)?.sessions
    return sessions ? `. ${name}: ${sessions.map(item => sessionWords(item, unit)).join(' and ') || 'rest day'}` : ''
}

/** Their day where a day has room for words. */
export function BesideDay({ beside, day, unit }: { beside: Beside; day: string; unit: Unit }) {
    const plan = beside.on(day)
    if (!plan) return null
    return (
        <div className="beside" style={toned(beside.tone)}>
            <span className="sr-only">{beside.name}: </span>
            {plan.sessions.map(({ sport, distanceM, durationSec, type, strides }, i) => {
                const [name, Icon] = sportNames[sport]
                const size = distanceM && isPlanSport(sport) ? rangeText(distanceM, sport, unit) : durationSec && minutesText(durationSec)
                return (
                    <p key={i}>
                        <Icon size={13} {...(size ? { role: 'img', 'aria-label': name } : { 'aria-hidden': true })} /> <b>{size || name}</b>{' '}
                        {[type, strides && '+ ' + stridesText(strides)].filter(Boolean).join(' ')}
                    </p>
                )
            })}
            {!plan.sessions.length && (
                <p>
                    <Moon size={13} aria-hidden="true" /> Rest
                </p>
            )}
        </div>
    )
}

/** Their day on a small tile. */
export function BesideTile({ beside, day, unit }: { beside: Beside; day: string; unit: Unit }) {
    const plan = beside.on(day)
    if (!plan) return null
    const { text, sport, all } = brief({ day, plan, done: [], state: undefined, outside: false }, beside.main, unit),
        Icon = !sport ? Moon : sport !== beside.main || !text ? sportNames[sport][1] : undefined
    return (
        <span className="beside-tile" style={toned(beside.tone)} aria-hidden="true">
            {Icon ? <Icon size={12} /> : <b>{text}</b>} {all.length > 1 && <small>+{all.length - 1}</small>}
        </span>
    )
}

/** All of their day, below one's own that is open. */
export function BesideOpen({ beside, day, unit }: { beside: Beside; day: string; unit: Unit }) {
    return (
        <section className="beside-open" style={toned(beside.tone)} aria-label={beside.name + '’s plan for the day'}>
            <h4>
                <i aria-hidden="true" />
                {beside.name}
            </h4>
            <Planned day={{ day, plan: beside.on(day), done: [], state: undefined, outside: false }} unit={unit} />
        </section>
    )
}
