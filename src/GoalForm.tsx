import { useState, type SubmitEvent } from 'react'
import { z } from 'zod'
import { parseTarget } from './analysis/estimates'
import { timedName } from './analysis/targets'
import { SettingsConflict, update } from './client'
import {
    GroupTargetNameSchema,
    maxRunMps,
    TargetSchema,
    timedDistances,
    targetLimit,
    type Measure,
    type Target,
    type TargetMode,
} from './data'
import { distance, duration, shift, type Unit } from './metrics'
import { RaceForm } from './RaceForm'
import { formatDay, Modal } from './ui'
import { formText } from './formText'

type Kind = Target['kind']
const kinds: Record<Kind, { name: string; example: (unit: Unit) => string; measures: Measure[] }> = {
    habit: {
        name: 'Every week',
        example: unit => (unit === 'mi' ? '20 miles a week for 8 weeks' : '30 km a week for 8 weeks'),
        measures: ['distance', 'runs', 'time'],
    },
    milestone: {
        name: 'A total',
        example: unit => (unit === 'mi' ? '1,000 miles this year' : '1,500 km this year'),
        measures: ['distance', 'runs', 'time', 'climb'],
    },
    speed: { name: 'A time', example: unit => (unit === 'mi' ? 'Break 6:00 in the mile' : 'Break 20:00 in the 5K'), measures: [] },
    single: {
        name: 'One big run',
        example: unit => (unit === 'mi' ? 'Run 13.1 miles at once' : 'Run 21.1 km at once'),
        measures: ['distance', 'time', 'climb'],
    },
}
const measureName = (measure: Measure, unit: Unit) =>
    ({ distance: `Distance (${unit})`, runs: 'Number of runs', time: 'Hours', climb: `Climbing (${unit === 'mi' ? 'ft' : 'm'})` })[measure]

/** A time as typed. Ten miles in "1:45" is an hour and 45 minutes, because nobody runs them in 105 seconds. */
function readTime(text: string, distanceM: number) {
    const seconds = parseTarget(text, distanceM)
    return seconds && distanceM / seconds > maxRunMps ? seconds * 60 : seconds
}

/** The goal as typed, or nothing when a part is missing or cannot be read. */
export function readTarget(fields: Record<string, string>, unit: Unit): Target | undefined {
    const { kind, measure, amount = '', start, end, name } = fields
    const shared = { kind, start, ...(end && kind !== 'habit' ? { end } : {}), ...(name?.trim() ? { name: name.trim() } : {}) }
    const distanceM = Number(fields.timed)
    const scale = { distance: 1 / distance(1, unit), runs: 1, time: 3600, climb: unit === 'mi' ? 0.3048 : 1 }[measure as Measure]
    const target = TargetSchema.safeParse(
        kind === 'speed'
            ? { ...shared, distanceM, seconds: readTime(fields.time ?? '', distanceM) }
            : {
                  ...shared,
                  measure,
                  amount: amount.trim() ? Number(amount) * scale : undefined,
                  ...(kind === 'habit' ? { weeks: Number(fields.weeks) } : {}),
              },
    ).data
    return target && !(end && start && end < start) ? target : undefined
}

const answer = z.object({ id: z.string().optional(), met: z.object({ day: z.iso.date(), value: z.number().nullable() }).optional() })

/** What joining shows. Joining and making a goal say it before anything is sent. */
export function Consent({ group, creating }: { group: string; creating?: boolean }) {
    return (
        <p className="goal-consent">
            {creating && 'You join by adding it. '}People in {group} will see your name, and how far you are on this goal.
        </p>
    )
}

/** A time and one big run cannot be added up. */
const pools = (kind: Kind) => kind === 'habit' || kind === 'milestone'

export function Mode({ kind, mode, choose }: { kind: Kind; mode: TargetMode; choose: (mode: TargetMode) => void }) {
    if (!pools(kind)) return <p className="goal-each">Each person does it.</p>
    return (
        <fieldset className="goal-mode">
            <legend>How</legend>
            {(
                [
                    ['together', 'Together', 'everyone’s runs add up'],
                    ['everyone', 'Everyone', 'each person does it'],
                ] as const
            ).map(([value, name, how]) => (
                <label key={value}>
                    <input type="radio" name="mode" value={value} checked={mode === value} onChange={() => choose(value)} />
                    <span>
                        <b>{name}:</b> {how}
                    </span>
                </label>
            ))}
        </fieldset>
    )
}

export function GoalForm({
    viewer,
    unit,
    today,
    group,
    added,
    raceSaved,
    close,
}: {
    viewer: string
    unit: Unit
    today: string
    added: (id?: string) => void
    close: () => void
    /** Offers a race too. Races are kept beside the other goals, not among them. */
    raceSaved?: () => void
    /** Whose goal it is, when it is not the viewer's alone. */
    group?: { id: string; name: string }
}) {
    const [kind, setKind] = useState<Kind>()
    const [racing, setRacing] = useState(false)
    const [mode, setMode] = useState<TargetMode>('together')
    const [measure, setMeasure] = useState<Measure>('distance')
    const [dates, setDates] = useState({ start: today, end: '' })
    const [met, setMet] = useState<{ target: Target; day: string; value: number | null }>()
    const [problem, setProblem] = useState('')
    const [busy, setBusy] = useState(false)
    const year = Number(today.slice(0, 4))

    async function save(target: Target) {
        setBusy(true)
        setProblem('')
        try {
            const result = answer.parse(
                await (group
                    ? update(viewer, 'group-targets', { group: group.id, mode: pools(target.kind) ? mode : 'everyone', target })
                    : update(viewer, 'targets', target)),
            )
            if (result.met) return setMet({ target, ...result.met })
            added(result.id)
        } catch (error) {
            setProblem(
                error instanceof SettingsConflict
                    ? `${group ? group.name + ' already has' : 'You already have'} ${targetLimit} unfinished goals. Delete one to add another.`
                    : 'Could not save the goal. It can start up to three years back or a year ahead, and it cannot end before today.',
            )
        } finally {
            setBusy(false)
        }
    }
    function submit(event: SubmitEvent<HTMLFormElement>) {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        const target = readTarget(Object.fromEntries([...data].map(([key, value]) => [key, formText(value)])), unit)
        if (group && target?.name && !GroupTargetNameSchema.safeParse(target.name).success) setProblem('Use plain characters in the name.')
        else if (target) void save(target)
        else
            setProblem(
                kind === 'speed'
                    ? 'Enter a time such as 6:00 or 1:45:00, and check the dates.'
                    : 'Enter an amount above zero, and check the dates.',
            )
    }
    function choose(next: Kind) {
        setKind(next)
        setMeasure('distance')
        setProblem('')
    }

    if (met) {
        const { target, day, value } = met
        // A run of today would meet it again at once.
        const from = day >= today ? shift(today, 1) : today
        const over = target.kind !== 'habit' && !!target.end && target.end < from
        return (
            <Modal title="Already done" close={close}>
                <div className="settings-form goal-form">
                    <p>
                        You did this on {formatDay(day, { month: 'short', day: 'numeric', year: 'numeric' })}
                        {target.kind === 'speed' && value !== null && `, in ${duration(value)}`}.
                    </p>
                    <p>To make it a goal, count only new runs, or aim for more.</p>
                    {problem && <p role="alert">{problem}</p>}
                    {!over && (
                        <button type="button" className="primary" disabled={busy} onClick={() => void save({ ...target, start: from })}>
                            Count from {from === today ? 'today' : 'tomorrow'}
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={() => {
                            setMet(undefined)
                            setProblem('')
                        }}
                    >
                        Change the goal
                    </button>
                </div>
            </Modal>
        )
    }
    if (racing && raceSaved) return <RaceForm viewer={viewer} unit={unit} close={close} back={() => setRacing(false)} saved={raceSaved} />
    if (!kind)
        return (
            <Modal title={group ? 'Add a group goal' : 'Add a goal'} close={close}>
                <div className="goal-kinds">
                    {raceSaved && (
                        <button type="button" onClick={() => setRacing(true)}>
                            <b>A race</b>
                            <small>A marathon in 3:30 on April 11</small>
                        </button>
                    )}
                    {(Object.keys(kinds) as Kind[]).map(value => (
                        <button key={value} type="button" onClick={() => choose(value)}>
                            <b>{kinds[value].name}</b>
                            <small>{kinds[value].example(unit)}</small>
                        </button>
                    ))}
                </div>
            </Modal>
        )
    const { name, measures } = kinds[kind]
    // Nobody can have been expected in a week before anyone had joined.
    const held = !!group && kind === 'habit' && mode === 'everyone'
    return (
        <Modal title={name} close={close}>
            <form className="settings-form goal-form" onSubmit={submit} onChange={() => setProblem('')}>
                <input type="hidden" name="kind" value={kind} />
                {group && <Mode kind={kind} mode={mode} choose={setMode} />}
                {kind === 'speed' ? (
                    <div className="goal-pair">
                        <label>
                            Distance
                            <select name="timed" defaultValue={unit === 'mi' ? 1609.344 : 5000}>
                                {timedDistances.map(meters => (
                                    <option key={meters} value={meters}>
                                        {timedName(meters)}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <label>
                            Time
                            <input name="time" required maxLength={8} autoComplete="off" placeholder={unit === 'mi' ? '6:00' : '20:00'} />
                        </label>
                    </div>
                ) : (
                    <>
                        <label>
                            Count
                            <select name="measure" value={measure} onChange={event => setMeasure(event.target.value as Measure)}>
                                {measures.map(value => (
                                    <option key={value} value={value}>
                                        {{ distance: 'Distance', runs: 'Runs', time: 'Time', climb: 'Climbing' }[value]}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <div className="goal-pair">
                            <label>
                                {measureName(measure, unit)}
                                {kind === 'habit' && ' a week'}
                                <input
                                    key={measure}
                                    name="amount"
                                    type="number"
                                    required
                                    min={measure === 'runs' ? 1 : 0.1}
                                    step={measure === 'runs' ? 1 : 'any'}
                                    inputMode="decimal"
                                />
                            </label>
                            {kind === 'habit' && (
                                <label>
                                    Weeks in a row
                                    <input name="weeks" type="number" required min={2} max={52} defaultValue={8} />
                                </label>
                            )}
                        </div>
                    </>
                )}
                <div className="goal-pair">
                    <label>
                        Count from
                        <input
                            name="start"
                            type="date"
                            required
                            min={held ? today : undefined}
                            value={dates.start}
                            onChange={event => setDates({ ...dates, start: event.target.value })}
                        />
                    </label>
                    {kind !== 'habit' && (
                        <label>
                            Last day (optional)
                            <input
                                name="end"
                                type="date"
                                min={today}
                                value={dates.end}
                                onChange={event => setDates({ ...dates, end: event.target.value })}
                            />
                        </label>
                    )}
                </div>
                {kind === 'milestone' && (
                    <div>
                        {[year, year + 1].map(value => (
                            <button key={value} type="button" onClick={() => setDates({ start: value + '-01-01', end: value + '-12-31' })}>
                                All of {value}
                            </button>
                        ))}
                    </div>
                )}
                <small>
                    {kind === 'habit'
                        ? 'Weeks run Monday to Sunday, and the first full week counts first. ' +
                          (held
                              ? 'If one of you misses a week, the streak starts over for all. Whoever joins later counts from their next full week.'
                              : 'Miss one and the streak starts over.')
                        : kind === 'speed'
                          ? 'Timed over the fastest stretch of any outdoor run. The clock keeps running through stops.'
                          : 'Only runs count, on a treadmill or outdoors.'}
                    {!group && ' People you share your goals with can see this one.'}
                </small>
                <label>
                    Name (optional)
                    <input name="name" maxLength={40} autoComplete="off" />
                </label>
                {group && <Consent group={group.name} creating />}
                {problem && <p role="alert">{problem}</p>}
                <button className="primary" disabled={busy}>
                    {busy ? 'Adding…' : 'Add goal'}
                </button>
                <button type="button" onClick={() => setKind(undefined)}>
                    Back
                </button>
            </form>
        </Modal>
    )
}
