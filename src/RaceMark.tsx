/** Says that one of the viewer's own workouts was a race: the one planned for its day, or one they name now. */
import { useContext, useRef, useState, type SubmitEvent } from 'react'
import { disciplineOf, profiles, raceDistance } from './analysis/sports'
import { SettingsConflict, update } from './client'
import { raceLimit, raceSports, type NormalizedActivity, type RaceSport } from './data'
import { distance, localDay, type Unit } from './metrics'
import { OwnRaces, raceIn } from './ownRaces'
import { lengthUnit, lengthUnits, raceBody, remeasured, shownLength, type LengthUnit, type RaceFields } from './RaceForm'
import { raceGuess } from './raceGuess'
import { fitting } from './races'
import './raceMark.css'

const farthestM = 500_000

/** What the form starts with. The workout has no title of its own, so a usual distance lends its name. */
export function guessed(item: NormalizedActivity, sport: RaceSport, preferred: Unit): RaceFields & { meters?: number } {
    const { meters, name } = raceGuess(item.distanceM, sport),
        unit = lengthUnit(meters, preferred)
    return { event: name, sport, length: meters ? shownLength(meters, unit) : '', unit, ...(meters ? { meters } : {}) }
}

/** What was pressed to get here is gone. The same function every time, so it runs once. */
const focusOnce = (link: HTMLAnchorElement | null) => link?.focus({ preventScroll: true })

export function RaceMark({ viewer, item, unit }: { viewer: string; item: NormalizedActivity; unit: Unit }) {
    const sport = raceSports.find(sport => sport === disciplineOf[item.sport])
    return sport ? <RaceQuestion key={item.id} viewer={viewer} item={item} sport={sport} unit={unit} /> : null
}

export function RaceQuestion({
    viewer,
    item,
    sport,
    unit,
    asked = false,
}: {
    viewer: string
    item: NormalizedActivity
    sport: RaceSport
    unit: Unit
    /** Whether its form is open from the start. */
    asked?: boolean
}) {
    const races = useContext(OwnRaces)
    const race = raceIn(races, item),
        planned = fitting(races, localDay(item), sport)
    const [open, setOpen] = useState(asked)
    const [sending, setSending] = useState(false)
    /** The races as they were when a change was saved. Until the page has the new ones, it is still busy. */
    const [saved, setSaved] = useState<typeof races>()
    const [problem, setProblem] = useState('')
    const [said, setSaid] = useState('')
    const busy = sending || saved === races
    /** What is pressed goes away with the change, so the focus moves on to what stands in its place. */
    const next = useRef<'mark' | 'undo' | null>(null)
    const follow = (which: 'mark' | 'undo') => (button: HTMLButtonElement | null) => {
        if (!button || next.current !== which) return
        next.current = null
        button.focus({ preventScroll: true })
    }

    async function send(path: string, body: object, done: string) {
        if (busy) return
        setSending(true)
        setProblem('')
        setSaid('')
        try {
            await update(viewer, `activities/${encodeURIComponent(item.id)}/race${path}`, body)
            next.current = path ? 'mark' : 'undo'
            setSaved(races)
            setSaid(done)
            setOpen(false)
            window.dispatchEvent(new Event('split-refresh'))
        } catch (error) {
            setProblem(
                error instanceof SettingsConflict
                    ? `You already have ${raceLimit} races, the most Split keeps. Remove one in Settings to add this one.`
                    : 'That could not be saved. Try again.',
            )
        }
        setSending(false)
    }
    function close() {
        next.current = 'mark'
        setOpen(false)
        setProblem('')
    }

    const meters = race && (race.raceDistanceM ?? raceDistance(race.event, race.sport)),
        shown = lengthUnit(meters, unit)
    return (
        <div className="race-mark" aria-busy={busy}>
            {race ? (
                <div className="race-line">
                    <span>Marked as a race</span>
                    {!!meters && (
                        <b>
                            {shownLength(meters, shown)} {shown}
                        </b>
                    )}
                    <button
                        ref={follow('undo')}
                        type="button"
                        className="soft-button"
                        aria-label="Undo, this was not a race"
                        aria-disabled={busy}
                        onClick={() => void send('/undo', {}, 'No longer marked as a race.')}
                    >
                        Undo
                    </button>
                </div>
            ) : open ? (
                races.length >= raceLimit ? (
                    <p className="race-full" role="alert">
                        You have {raceLimit} races, the most Split keeps.{' '}
                        <a href="#settings/goals" ref={focusOnce}>
                            Remove one in Settings
                        </a>{' '}
                        to add this one.
                    </p>
                ) : (
                    <RaceNaming
                        {...{ item, sport, unit, busy, close }}
                        save={body => void send('', body, `Marked as a race: ${body.event}.`)}
                    />
                )
            ) : (
                <div className="race-line race-ask">
                    {planned.map((race, i) => (
                        <button
                            key={race.id}
                            ref={i ? undefined : follow('mark')}
                            type="button"
                            className="soft-button"
                            aria-disabled={busy}
                            onClick={() => void send('', { race: race.id }, `Marked as a race: ${race.event}.`)}
                        >
                            This was {race.event}
                        </button>
                    ))}
                    <button
                        ref={planned.length ? undefined : follow('mark')}
                        type="button"
                        className={planned.length ? 'soft-button quiet' : 'soft-button'}
                        aria-disabled={busy}
                        onClick={() => {
                            if (!busy) setOpen(true)
                        }}
                    >
                        {planned.length ? 'Another race' : 'This was a race'}
                    </button>
                </div>
            )}
            {problem && (
                <p className="race-problem" role="alert">
                    {problem}
                </p>
            )}
            <p role="status" className="sr-only">
                {said}
            </p>
        </div>
    )
}

function RaceNaming({
    item,
    sport,
    unit,
    busy,
    save,
    close,
}: {
    item: NormalizedActivity
    sport: RaceSport
    unit: Unit
    busy: boolean
    save: (body: { event: string; raceDistanceM?: number }) => void
    close: () => void
}) {
    const [{ meters, ...first }] = useState(() => guessed(item, sport, unit))
    const [race, setRace] = useState<RaceFields>(first)
    const [wrong, setWrong] = useState<'name' | 'distance'>()
    const name = useRef<HTMLInputElement>(null),
        length = useRef<HTMLInputElement>(null)
    function submit(event: SubmitEvent<HTMLFormElement>) {
        event.preventDefault()
        const { event: called, raceDistanceM } = raceBody({ ...race, date: '', target: '' }, meters)
        const unread = !!length.current?.validity.badInput
        if (!called) {
            setWrong('name')
            return name.current?.focus()
        }
        if (unread || (race.length !== '' && !(raceDistanceM && raceDistanceM > 0 && raceDistanceM <= farthestM))) {
            setWrong('distance')
            return length.current?.focus()
        }
        save({ event: called, ...(raceDistanceM ? { raceDistanceM } : {}) })
    }
    const counts = !item.treadmill && sport !== 'ride' && profiles[sport].effortSports.includes(item.sport)
    return (
        <form
            className="race-name"
            aria-label="This was a race"
            noValidate
            onSubmit={submit}
            onKeyDown={event => {
                if (event.key !== 'Escape') return
                // Closes the form and not the workout around it.
                event.preventDefault()
                event.stopPropagation()
                close()
            }}
        >
            <label>
                Race
                <input
                    ref={name}
                    name="event"
                    maxLength={60}
                    autoComplete="off"
                    autoFocus
                    onFocus={event => event.target.select()}
                    aria-invalid={wrong === 'name'}
                    aria-describedby={wrong === 'name' ? 'race-name-wrong' : undefined}
                    value={race.event}
                    onChange={event => {
                        setWrong(undefined)
                        setRace({ ...race, event: event.target.value })
                    }}
                />
            </label>
            <div className="race-far">
                <label>
                    Distance
                    <input
                        ref={length}
                        name="distance"
                        type="number"
                        min="0"
                        step="any"
                        inputMode="decimal"
                        aria-invalid={wrong === 'distance'}
                        aria-describedby={wrong === 'distance' ? 'race-name-wrong' : undefined}
                        value={race.length}
                        onChange={event => {
                            setWrong(undefined)
                            setRace({ ...race, length: event.target.value })
                        }}
                    />
                </label>
                <select
                    aria-label="Distance unit"
                    value={race.unit}
                    onChange={event => setRace(remeasured(race, event.target.value as LengthUnit, meters))}
                >
                    {Object.entries(lengthUnits).map(([value, name]) => (
                        <option key={value} value={value}>
                            {name}
                        </option>
                    ))}
                </select>
            </div>
            {wrong && (
                <p id="race-name-wrong" className="race-problem" role="alert">
                    {wrong === 'name'
                        ? 'Give the race a name.'
                        : `Give a distance of up to ${Math.floor(distance(farthestM, unit))} ${lengthUnits[unit]}, or leave it blank.`}
                </p>
            )}
            <p className="race-note">
                Only you see it.{counts && ' Its fastest stretches count for your fitness estimates, whatever your heart rate was.'}
            </p>
            <div className="race-end">
                <button className="soft-button strong" aria-disabled={busy}>
                    {busy ? 'Saving…' : 'Mark as a race'}
                </button>
                <button type="button" className="soft-button" onClick={close}>
                    Cancel
                </button>
            </div>
        </form>
    )
}
