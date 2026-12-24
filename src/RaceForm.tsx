import { useState, type SubmitEvent } from 'react'
import { raceDistance } from './analysis/sports'
import { SettingsConflict, update } from './client'
import { raceLimit } from './data'
import { distance, type Unit } from './metrics'
import type { Race } from './races'
import { Modal } from './ui'
import { formText } from './formText'

export type LengthUnit = Unit | 'm'
const metersIn = (unit: LengthUnit) => (unit === 'm' ? 1 : 1 / distance(1, unit))
/** A race distance as the field shows it. */
export const shownLength = (meters: number, unit: LengthUnit) =>
    String(Number((meters / metersIn(unit)).toFixed({ m: 0, km: 3, mi: 2 }[unit])))
/** Track distances are named in metres, whatever unit the rest is in. */
export const lengthUnit = (meters: number | undefined, unit: Unit): LengthUnit => (meters && meters < 3000 ? 'm' : unit)

export interface RaceFields {
    event: string
    length: string
    unit: LengthUnit
}
/** The race after its name changes. A distance typed by hand is kept. */
export function renamed(race: RaceFields, event: string, preferred: Unit): RaceFields {
    const before = raceDistance(race.event),
        meters = raceDistance(event)
    if (race.length !== '' && race.length !== (before ? shownLength(before, race.unit) : '')) return { ...race, event }
    if (!meters) return { ...race, event, length: '' }
    const unit = meters < 3000 ? 'm' : race.unit === 'm' ? preferred : race.unit
    return { event, length: shownLength(meters, unit), unit }
}
/** The exact distance behind what the field shows: 26.22 mi beside "Marathon" is 42,195 m. */
function exactLength({ event, length, unit }: RaceFields, stored?: number) {
    return [stored, raceDistance(event)].find(meters => meters && shownLength(meters, unit) === length)
}
/** The race in another unit. Only a known distance is converted, because a typed one may be meant in the new unit. */
export function remeasured(race: RaceFields, unit: LengthUnit, stored?: number): RaceFields {
    const meters = exactLength(race, stored)
    return { ...race, unit, length: meters ? shownLength(meters, unit) : race.length }
}

const lengthUnits = { mi: 'miles', km: 'kilometres', m: 'metres' } as const

/** The race as the server takes it. Saving replaces the whole race, so every part is sent. */
export function raceBody({ date, target, ...fields }: RaceFields & Record<'date' | 'target', string>, stored?: number) {
    const { event, length } = fields
    return {
        event: event.trim(),
        ...(date ? { date } : {}),
        ...(target.trim() ? { target: target.trim() } : {}),
        ...(length ? { raceDistanceM: exactLength(fields, stored) ?? Number(length) * metersIn(fields.unit) } : {}),
    }
}

/** Adds a race, or changes one. */
export function RaceForm({
    viewer,
    unit,
    race: known,
    close,
    back,
    saved,
}: {
    viewer: string
    unit: Unit
    race?: Race
    close: () => void
    back?: () => void
    saved: () => void
}) {
    const [race, setRace] = useState<RaceFields>(() => {
        const event = known?.event ?? '',
            meters = known?.raceDistanceM ?? raceDistance(event),
            shown = lengthUnit(meters, unit)
        return { event, length: meters ? shownLength(meters, shown) : '', unit: shown }
    })
    const [problem, setProblem] = useState('')
    const [busy, setBusy] = useState(false)
    async function submit(event: SubmitEvent<HTMLFormElement>) {
        event.preventDefault()
        const data = new FormData(event.currentTarget),
            read = (name: string) => formText(data.get(name))
        const body = raceBody({ ...race, date: read('date'), target: read('target') }, known?.raceDistanceM)
        if (!body.event) return setProblem('Give the race a name.')
        setBusy(true)
        setProblem('')
        try {
            await (known
                ? update(viewer, 'races/' + known.id, { race: body })
                : update(viewer, 'races', { race: body, main: data.has('main') }))
            saved()
        } catch (error) {
            setProblem(
                error instanceof SettingsConflict
                    ? `You already have ${raceLimit} races. Remove one in Settings to add another.`
                    : 'Could not save the race. Check it, then try again.',
            )
            setBusy(false)
        }
    }
    return (
        <Modal title={known ? 'Edit race' : 'Add a race'} close={close}>
            <form className="settings-form goal-form" onSubmit={event => void submit(event)} onChange={() => setProblem('')}>
                <label>
                    Race
                    <input
                        name="event"
                        required
                        maxLength={60}
                        autoComplete="off"
                        value={race.event}
                        onChange={event => setRace(renamed(race, event.target.value, unit))}
                    />
                </label>
                <div className="goal-pair">
                    <label>
                        Date (optional)
                        <input name="date" type="date" defaultValue={known?.date ?? ''} />
                    </label>
                    <label>
                        Target (optional)
                        <input
                            name="target"
                            maxLength={30}
                            autoComplete="off"
                            placeholder="Finish time or place"
                            defaultValue={known?.target ?? ''}
                        />
                    </label>
                </div>
                <div className="measured">
                    <label>
                        Race distance (optional)
                        <input
                            name="distance"
                            type="number"
                            min="0"
                            max={500_000 / metersIn(race.unit)}
                            step="any"
                            inputMode="decimal"
                            value={race.length}
                            onChange={event => setRace({ ...race, length: event.target.value })}
                        />
                    </label>
                    <select
                        aria-label="Race distance unit"
                        value={race.unit}
                        onChange={event => setRace(remeasured(race, event.target.value as LengthUnit, known?.raceDistanceM))}
                    >
                        {Object.entries(lengthUnits).map(([value, name]) => (
                            <option key={value} value={value}>
                                {name}
                            </option>
                        ))}
                    </select>
                </div>
                <small>Used to predict your finish time. Filled in for common race names; leave it blank for obstacle races.</small>
                {!known && (
                    <>
                        <label className="row">
                            <input name="main" type="checkbox" />
                            Make this my main race
                        </label>
                        <small>
                            Your main race has the countdown on the overview. If you have no other race coming up, this one is it anyway.
                        </small>
                    </>
                )}
                <small>People you share your goals with can see it.</small>
                {problem && <p role="alert">{problem}</p>}
                <button className="primary" disabled={busy}>
                    {known ? 'Save race' : 'Add race'}
                </button>
                {back && (
                    <button type="button" onClick={back}>
                        Back
                    </button>
                )}
            </form>
        </Modal>
    )
}
