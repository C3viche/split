/** What to take and where: a shelf to pick from, even plans, and what it all comes to. */
import { useRef, useState } from 'react'
import type { Fuel, RaceSport } from '../data'
import { fuelLimit } from '../data'
import { fileOf } from './catalog'
import { fuelAt, fuelKinds, gelsEvery, type fuelSums, type Pacing } from './model'
import type { Placed } from './stage'
import { clockText, fuelWords } from './words'

const kinds = Object.keys(fuelKinds) as Fuel['kind'][]

/** The plan being made. `changed` gets every new version, in the order of the course. */
export function useFuel(saved: Fuel[], changed: (fuel: Fuel[]) => void) {
    const next = useRef(saved.length)
    const [items, setItems] = useState<Placed[]>(() => saved.map((fuel, id) => ({ ...fuel, id })))
    const [picked, setPicked] = useState<number | null>(null)
    const [armed, setArmed] = useState<Fuel['kind']>()
    function change(list: Placed[]) {
        setItems(list)
        changed(list.map(({ kind, at }) => ({ kind, at })).sort((a, b) => a.at - b.at))
    }
    return {
        items,
        picked,
        /** The kind that the next tap puts down. */
        armed,
        full: items.length >= fuelLimit,
        pick(id: number | null) {
            setPicked(id)
            setArmed(undefined)
        },
        arm(kind: Fuel['kind']) {
            setPicked(null)
            setArmed(armed === kind ? undefined : kind)
        },
        place(at: number) {
            if (!armed || items.length >= fuelLimit) return
            const id = next.current++
            change([...items, { ...fuelAt(armed, at), id }])
            setArmed(undefined)
            setPicked(id)
        },
        move(id: number, at: number) {
            change(items.map(item => (item.id === id ? { ...fuelAt(item.kind, at), id } : item)))
        },
        remove(id: number) {
            change(items.filter(item => item.id !== id))
            setPicked(null)
        },
        replace(fuel: Fuel[]) {
            change(fuel.map(item => ({ ...item, id: next.current++ })))
            setPicked(null)
            setArmed(undefined)
        },
    }
}
export type FuelPlan = ReturnType<typeof useFuel>

export function FuelShelf({ plan, finishSec, pace }: { plan: FuelPlan; finishSec: number | null; pace?: Pacing }) {
    const even = (minutes: number) => (finishSec && pace ? gelsEvery(minutes, finishSec, pace).slice(0, fuelLimit) : [])
    const same = (fuel: Fuel[]) =>
        fuel.length > 0 &&
        fuel.length === plan.items.length &&
        fuel.every(({ at }, i) => plan.items[i]?.at === at && plan.items[i].kind === 'gel')
    return (
        <>
            <div className="course-shelf" role="group" aria-label="Pick something, then tap the hills">
                {kinds.map(kind => (
                    <button
                        key={kind}
                        type="button"
                        className="course-pick"
                        aria-pressed={plan.armed === kind}
                        disabled={plan.full}
                        onClick={() => plan.arm(kind)}
                    >
                        <img src={fileOf(`fuel/${kind}.png`)} alt="" />
                        {fuelKinds[kind].name} <span>{fuelKinds[kind].carbs} g</span>
                    </button>
                ))}
            </div>
            <div className="course-presets" role="group" aria-label="A gel at even times">
                {[40, 30].map(minutes => {
                    const fuel = even(minutes)
                    return (
                        fuel.length > 0 && (
                            <button
                                key={minutes}
                                type="button"
                                className="course-pick"
                                aria-pressed={same(fuel)}
                                onClick={() => plan.replace(fuel)}
                            >
                                Every {minutes} min
                            </button>
                        )
                    )
                })}
                {plan.items.length > 0 && (
                    <button type="button" onClick={() => plan.replace([])}>
                        Clear
                    </button>
                )}
            </div>
        </>
    )
}

export function FuelSums({ sums, sport }: { sums: ReturnType<typeof fuelSums>; sport: RaceSport }) {
    const { many, rate, advice } = fuelWords(sums, sport)
    return (
        <div className="course-sums" data-many={many || undefined}>
            <b>{rate}</b>
            <p>{advice}</p>
        </div>
    )
}

export function PickedFuel({
    plan,
    racing,
    finishSec,
    pace,
    spot,
    flat,
}: {
    plan: FuelPlan
    racing: boolean
    /** There are no hills to speak of. */
    flat: boolean
    finishSec: number | null
    pace?: Pacing
    spot: (place: number) => string
}) {
    const item = plan.items.find(item => item.id === plan.picked)
    if (!item)
        return (
            <p className="course-hint">
                {plan.armed
                    ? 'Tap the hills or the road to place it.'
                    : `Drag along the ${flat ? 'line' : 'hills'} to move through the ${racing ? 'race' : 'block'}.`}
            </p>
        )
    return (
        <p className="course-hint">
            {fuelKinds[item.kind].name} at {spot(item.at)}
            {finishSec && pace ? `, ${clockText(pace.timeAt(item.at) * finishSec)} into the race` : ''}
            <button type="button" onClick={() => plan.remove(item.id)}>
                Remove
            </button>
        </p>
    )
}
