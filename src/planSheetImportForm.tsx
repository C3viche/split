/** Bringing a training log in from a spreadsheet: choose a file, look at what was found, then save. */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, FileSpreadsheet } from 'lucide-react'
import { loadShoes, SettingsConflict } from './client'
import { distance, monday, type Unit } from './metrics'
import type { Plan, Planners } from './plan'
import type { PlanFilesProps } from './PlanFiles'
import { spanText } from './planSheet'
import { readPlans, type Found, type FoundPlan } from './planSheetRead'
import { bringIn, changes, drafts, loadRange, ready, shoesIn, type Changes, type Draft, type Edit, type Saved } from './planSheetSave'
import { Modal, Segments } from './ui'
import { limits, readWorkbook, UnreadableFile, type Book } from './xlsxRead'

const count = (n: number, one: string, many = one + 's') => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`
const list = (items: (string | false | 0)[]) =>
    new Intl.ListFormat('en-US', { style: 'long', type: 'conjunction' }).format(items.filter(item => !!item) as string[])

/** What is on a tab, such as "204 planned days, 169 with training (1,575 mi)". */
export function contents({ days, weeks }: FoundPlan, unit: Unit) {
    const trained = days.filter(({ typed }) => typed.length),
        metres = trained.flatMap(({ typed }) => typed).reduce((sum, { distanceM }) => sum + distanceM, 0),
        length = Math.round(distance(metres, unit)).toLocaleString('en-US')
    return list([
        count(days.filter(({ plan }) => plan).length, 'planned day'),
        trained.length > 0 && `${count(trained.length, 'day')} of training (${length} ${unit})`,
        count(weeks.filter(({ plan }) => Object.keys(plan.goals).length).length, 'weekly goal'),
    ])
}

/** What saving would do to one plan, in a sentence or two. */
export function outcome({ block, joined, outside, days, weeks, logs }: Changes, replace: boolean) {
    const added = (part: Changes['days'] | Changes['weeks'] | Changes['logs']) =>
        part.write.filter(({ revision }) => revision === null).length
    const old = days.differ + logs.differ + weeks.differ,
        // Notes have no revision, so what is new about them is what does not replace anything.
        fresh = [added(days), added(weeks), logs.write.length - (replace ? logs.differ : 0)] as const
    const parts = [
        fresh[0] > 0 && count(fresh[0], 'planned day'),
        fresh[1] > 0 && count(fresh[1], 'week'),
        fresh[2] > 0 && `notes and training of ${count(fresh[2], 'day')}`,
    ].filter(part => part !== false)
    const names = list(joined.map(({ name }) => name))
    return [
        parts.length ? `Adds ${list(parts)}.` : old && replace ? '' : 'All of this is in Split already.',
        old > 0 &&
            (replace
                ? `Replaces ${count(old, 'day or week', 'days and weeks')} that ${old === 1 ? 'is' : 'are'} there already.`
                : `${count(old, 'day or week', 'days and weeks')} already in Split ${old === 1 ? 'stays' : 'stay'} as ${old === 1 ? 'it is' : 'they are'}.`),
        !block && parts.length > 0 && `The days go into ${names}, which keeps its name and dates.`,
        outside > 0 &&
            `${count(outside, 'day')} ${outside === 1 ? 'falls' : 'fall'} outside it and will show once a plan covers ${outside === 1 ? 'it' : 'them'}.`,
    ]
        .filter(Boolean)
        .join(' ')
}

/** What was saved, such as "Brought in 2 plans and 300 planned days." */
export function savedText({ plans, days, weeks, logs, shoes, noShoes }: Saved) {
    const parts = [
        plans > 0 && count(plans, 'plan'),
        days > 0 && count(days, 'planned day'),
        weeks > 0 && count(weeks, 'week'),
        logs > 0 && `notes and training of ${count(logs, 'day')}`,
        shoes > 0 && count(shoes, 'pair of shoes', 'pairs of shoes'),
    ]
    const text = parts.some(Boolean) ? `Brought in ${list(parts)}.` : 'Everything was in Split already, so nothing changed.'
    return text + (noShoes && logs ? ' Split could not take the shoes, so the runs are there without them.' : '')
}

function More({ summary, children }: { summary: string; children: ReactNode }) {
    return (
        <details>
            <summary>
                {summary}
                <ChevronDown size={15} aria-hidden="true" />
            </summary>
            {children}
        </details>
    )
}

export function PlanRow({
    draft,
    planners,
    unit,
    change,
    result,
    checked,
}: {
    draft: Draft
    planners: Planners
    unit: Unit
    /** What saving it would do, once that is known. */
    change: string
    result: (edit: Edit) => void
    /** Whether to point out what is missing. */
    checked: boolean
}) {
    const { plan, on, owner, name, start, end, training, shortened, problem } = draft
    const [viewer] = planners,
        helped = planners.filter(({ id, canEdit }) => canEdit && id !== viewer?.id)
    const ask = !!plan.person && (owner === null || owner !== viewer?.id || !training)
    const written = plan.days.some(({ log, typed }) => typed.length || Object.keys(log).length)
    const wrong = (field: string) => checked && problem?.field === field
    const why = useId(),
        about = (field: string) => (problem?.field === field ? why : undefined)
    const person = planners.find(({ id }) => id === owner)?.name,
        later = plan.days.filter(({ day }) => day > end).length
    return (
        <li>
            <label className="sheet-pick">
                <input type="checkbox" checked={on} onChange={event => result({ on: event.target.checked })} />
                <b>{plan.tabs[0]}</b>
                <small>{spanText(problem?.field === 'dates' ? plan : draft)}</small>
                <small>{contents(plan, unit)}</small>
            </label>
            {on && (
                <div className="sheet-more">
                    {(helped.length > 0 || ask) && (
                        <label>
                            Whose plan
                            <select
                                value={owner ?? ''}
                                aria-invalid={wrong('owner')}
                                aria-describedby={about('owner')}
                                onChange={event => result({ owner: event.target.value, training: undefined })}
                            >
                                {owner === null && <option value="">The tab says {plan.person}. Choose…</option>}
                                {viewer && <option value={viewer.id}>Mine</option>}
                                {helped.map(({ id, name }) => (
                                    <option key={id} value={id}>
                                        {name}
                                    </option>
                                ))}
                            </select>
                        </label>
                    )}
                    {written && owner === viewer?.id && (
                        <label className="sheet-check">
                            <input type="checkbox" checked={training} onChange={event => result({ training: event.target.checked })} />
                            Bring in the notes and training too, as mine
                        </label>
                    )}
                    {written && owner !== null && owner !== viewer?.id && (
                        <p className="quiet">Only the plan is brought in. The notes and training on this tab are left out.</p>
                    )}
                    {plan.planOnly && (
                        <p className="quiet">
                            This tab has a plan and no training, so its descriptions are part of it. Whoever sees the plan sees them.
                        </p>
                    )}
                    {plan.worded > 0 && (
                        <p className="quiet">
                            {count(plan.worded, 'goal')} {plan.worded === 1 ? 'has' : 'have'} words in the cell. They stay with the plan, so
                            whoever sees the plan sees them.
                        </p>
                    )}
                    {problem && (checked || problem.field === 'dates') && (
                        <p id={why} role="alert">
                            {problem.text}
                        </p>
                    )}
                    {!problem && change && <p className="quiet">{change}</p>}
                    {shortened && !problem && (
                        <p className="quiet">
                            It ends where {person && owner !== viewer?.id ? `${person}’s` : 'your'} next plan begins.
                            {later > 0 && ` ${count(later, 'day')} after that ${later === 1 ? 'is' : 'are'} left out.`}
                        </p>
                    )}
                    <More summary="Name and dates">
                        <div className="sheet-dates">
                            <label>
                                Name
                                <input
                                    value={name}
                                    maxLength={40}
                                    autoComplete="off"
                                    aria-invalid={wrong('name')}
                                    aria-describedby={about('name')}
                                    onChange={event => result({ name: event.target.value })}
                                />
                            </label>
                            <label>
                                First day
                                <input
                                    type="date"
                                    value={start}
                                    aria-invalid={wrong('dates')}
                                    aria-describedby={about('dates')}
                                    onChange={event => result({ start: event.target.value })}
                                />
                            </label>
                            <label>
                                Last day
                                <input
                                    type="date"
                                    value={end}
                                    aria-invalid={wrong('dates')}
                                    aria-describedby={about('dates')}
                                    onChange={event => result({ end: event.target.value })}
                                />
                            </label>
                        </div>
                    </More>
                    {plan.unsure.length > 0 && (
                        <More summary={count(plan.unsure.length, 'cell') + ' to check'}>
                            <ul className="sheet-cells" tabIndex={0} aria-label={'Cells to check on ' + plan.tabs[0]}>
                                {plan.unsure.map(({ cell, text, read }, i) => (
                                    <li key={i}>
                                        <code>{cell}</code>
                                        <span>
                                            “{text}” {read}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </More>
                    )}
                </div>
            )}
        </li>
    )
}

function Drop({ choose, busy, problem }: { choose: (file: File) => void; busy: boolean; problem: string }) {
    const [over, setOver] = useState(false)
    return (
        <>
            <p>
                Choose a training log with a date, a goal and a distance on each row. You see what was found before anything is saved, and
                the file stays on this device.
            </p>
            <label
                className="sheet-drop"
                data-over={over}
                onDragOver={event => {
                    event.preventDefault()
                    setOver(true)
                }}
                onDragLeave={() => setOver(false)}
                onDrop={event => {
                    event.preventDefault()
                    setOver(false)
                    const [file] = event.dataTransfer.files
                    if (file) choose(file)
                }}
            >
                <FileSpreadsheet size={26} strokeWidth={1.6} aria-hidden="true" />
                <b>{busy ? 'Reading the file…' : 'Choose an Excel file'}</b>
                <small>or drop it here, .xlsx up to 10&nbsp;MB</small>
                <input
                    type="file"
                    accept=".xlsx,.xlsm"
                    aria-label="Excel file"
                    onChange={event => {
                        const [file] = event.target.files ?? []
                        if (file) choose(file)
                        event.target.value = ''
                    }}
                />
            </label>
            <p role="alert" className="sheet-row">
                {problem}
            </p>
        </>
    )
}

type Known = Partial<Record<string, Plan | null>>

function Preview({
    book,
    file,
    other,
    done,
    ...props
}: PlanFilesProps & { book: Book; file: string; other: () => void; done: (saved: Saved) => void }) {
    const { viewer, planners, plan: shown, changed } = props
    const [unit, setUnit] = useState(props.unit)
    const [edits, setEdits] = useState<Edit[]>([])
    const [replace, setReplace] = useState(false)
    const [known, setKnown] = useState<Known>({})
    const [names, setNames] = useState<Map<string, string>>()
    const [attempt, setAttempt] = useState(0)
    const [checked, setChecked] = useState(false)
    const [busy, setBusy] = useState(false)
    const [message, setMessage] = useState('')
    const frame = useRef<HTMLDivElement>(null)
    const found: Found = useMemo(() => readPlans(book, unit, shown.today), [book, unit, shown.today])
    const plans = useMemo(() => drafts(found.plans, edits, planners), [found, edits, planners])
    const chosen = plans.filter(draft => draft.on),
        choices = chosen.filter(ready)

    // What is in Split already, for everyone a plan goes to. Dates may be changed to any others, so a little more is read.
    const owners = [...new Set(choices.map(({ owner }) => owner))].sort().join('\n')
    const from = choices.map(({ start }) => start).sort()[0],
        to = choices
            .map(({ end }) => end)
            .sort()
            .at(-1)
    useEffect(() => {
        if (!owners || !from || !to) return
        let active = true
        for (const owner of owners.split('\n'))
            loadRange(viewer, owner, monday(from), to)
                .then(plan => active && setKnown(known => ({ ...known, [owner]: plan })))
                .catch(() => active && setKnown(known => ({ ...known, [owner]: null })))
        return () => {
            active = false
        }
    }, [viewer, owners, from, to, attempt])
    const { today } = shown
    useEffect(() => {
        let active = true
        loadShoes(viewer, today, today)
            .then(({ shoes }) => active && setNames(new Map(shoes.map(({ id, name }) => [name.toLowerCase(), id]))))
            .catch(() => {})
        return () => {
            active = false
        }
    }, [viewer, today])

    const outcomes = new Map(
        choices.flatMap(choice => {
            const plan = known[choice.owner]
            return plan ? [[choice as Draft, changes(choice, plan, replace, name => names?.get(name.toLowerCase()))] as const] : []
        }),
    )
    const differ = [...outcomes.values()].reduce((sum, { days, weeks, logs }) => sum + days.differ + weeks.differ + logs.differ, 0)
    const unread = choices.some(({ owner }) => known[owner] === null)
    const shoes = shoesIn(choices),
        fresh = shoes.filter(({ name }) => !names?.has(name.toLowerCase())).length

    const save = async () => {
        if (busy) return
        if (!chosen.length) return setMessage('Choose at least one plan.')
        if (choices.length < chosen.length) {
            setChecked(true)
            setMessage('One of the plans still needs something from you.')
            // After the page has marked the field that needs it.
            requestAnimationFrame(() => {
                const field = frame.current?.querySelector<HTMLElement>('[aria-invalid=true]')
                const closed = field?.closest('details')
                if (closed) closed.open = true
                field?.focus()
            })
            return
        }
        setBusy(true)
        setMessage('')
        const saved: Saved = { plans: 0, days: 0, weeks: 0, logs: 0, shoes: 0, noShoes: false }
        try {
            await bringIn(viewer, choices, replace, saved)
            changed()
            done(saved)
        } catch (error) {
            const some = saved.plans + saved.days + saved.weeks + saved.logs + saved.shoes > 0
            setMessage(
                (error instanceof SettingsConflict
                    ? 'Somebody changed one of these plans while you were looking, so saving stopped. '
                    : 'Saving stopped before the end. ') +
                    (some ? savedText(saved) + ' ' : 'Nothing was saved. ') +
                    'Look at the list again and bring it in once more. Nothing is added twice.',
            )
            setBusy(false)
            // What was saved is now part of what is there.
            setAttempt(attempt + 1)
            if (some) changed()
        }
    }

    return (
        <div ref={frame}>
            <div className="sheet-row">
                <span className="sheet-file">{file}</span>
                <button type="button" className="text-btn" onClick={other} disabled={busy}>
                    Choose another file
                </button>
            </div>
            {!found.plans.length && <p role="alert">No training log was found in this file, so there is nothing to bring in.</p>}
            {found.unitOpen && (
                <div className="sheet-row">
                    <span>Distances in this file are</span>
                    <Segments
                        label="Distances in this file are"
                        options={[
                            ['mi', 'Miles'],
                            ['km', 'Kilometers'],
                        ]}
                        selected={unit}
                        select={setUnit}
                    />
                </div>
            )}
            {found.plans.length > 0 && (
                <ul className="sheet-plans" aria-label="Plans in this file">
                    {plans.map((draft, i) => {
                        const change = outcomes.get(draft)
                        return (
                            <PlanRow
                                key={i}
                                {...{ draft, planners, unit, checked }}
                                change={change ? outcome(change, replace) : ''}
                                result={edit => {
                                    setMessage('')
                                    setEdits(edits => plans.map((_, at) => ({ ...edits[at], ...(at === i ? edit : {}) })))
                                }}
                            />
                        )
                    })}
                </ul>
            )}
            {shoes.length > 0 && (
                <More summary={`${count(shoes.length, 'pair', 'pairs')} of shoes${names ? `, ${fresh} new to Split` : ''}`}>
                    <ul className="sheet-cells sheet-shoes" tabIndex={0} aria-label="Shoes in this file">
                        {shoes.map(({ name, distanceM }) => (
                            <li key={name}>
                                <span>{name}</span>
                                <span>
                                    {Math.round(distance(distanceM, unit)).toLocaleString('en-US')} {unit}
                                </span>
                            </li>
                        ))}
                    </ul>
                    {fresh > 0 && <small>New pairs you have not worn for three months go with the retired ones.</small>}
                </More>
            )}
            {found.left.length > 0 && (
                <More summary={count(found.left.length, 'tab') + ' left out'}>
                    <ul className="sheet-cells sheet-tabs">
                        {found.left.map(({ tab, why }) => (
                            <li key={tab}>
                                <code>{tab}</code>
                                <span>{why}</span>
                            </li>
                        ))}
                    </ul>
                </More>
            )}
            {(differ > 0 || replace) && (
                <label className="sheet-check">
                    <input type="checkbox" checked={replace} onChange={event => setReplace(event.target.checked)} />
                    Replace days and weeks that are in Split already with what this file says
                </label>
            )}
            {unread && (
                <div className="sheet-row">
                    <p role="alert">Split could not check what is there already.</p>
                    <button type="button" className="text-btn" onClick={() => setAttempt(attempt + 1)}>
                        Try again
                    </button>
                </div>
            )}
            {found.plans.length > 0 && (
                <div className="sheet-foot">
                    <p role="alert">{message}</p>
                    <button type="button" className="primary" aria-disabled={busy} onClick={() => void save()}>
                        {busy ? 'Saving…' : chosen.length ? `Bring in ${count(chosen.length, 'plan')}` : 'Bring in'}
                    </button>
                </div>
            )}
        </div>
    )
}

export function ImportForm({ close, ...props }: PlanFilesProps & { close: () => void }) {
    // The page reads again once this closes. A first plan changes the page so much that it would take this along.
    const stored = useRef(false)
    const leave = () => {
        close()
        if (stored.current) props.changed()
    }
    const [read, setRead] = useState<{ book: Book; file: string }>()
    const [saved, setSaved] = useState<Saved>()
    const [busy, setBusy] = useState(false)
    const [problem, setProblem] = useState('')
    const choose = async (file: File) => {
        setBusy(true)
        setProblem('')
        try {
            if (file.size > limits.file) throw new UnreadableFile('This file is too large for a training log.')
            setRead({ book: readWorkbook(new Uint8Array(await file.arrayBuffer())), file: file.name })
        } catch (error) {
            setProblem(error instanceof UnreadableFile ? error.message : 'This file could not be opened. Try again.')
        } finally {
            setBusy(false)
        }
    }
    return (
        <Modal title={saved ? 'Your log is in Split' : 'Bring in a spreadsheet'} close={leave}>
            <div className="sheet sheet-in">
                {saved ? (
                    <>
                        <p role="status">{savedText(saved)}</p>
                        <div className="sheet-foot">
                            <p />
                            <button type="button" className="primary" autoFocus onClick={leave}>
                                Done
                            </button>
                        </div>
                    </>
                ) : read ? (
                    <Preview
                        key={read.file}
                        {...props}
                        {...read}
                        changed={() => void (stored.current = true)}
                        other={() => setRead(undefined)}
                        done={setSaved}
                    />
                ) : (
                    <Drop choose={file => void choose(file)} busy={busy} problem={problem} />
                )}
            </div>
        </Modal>
    )
}
