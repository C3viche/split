/** "How this is calculated": an icon in the corner of a chart's card, and the dialog it opens. */
import { createElement, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { Info } from 'lucide-react'
import { formulaSets, unsetFormulas } from './analysis/formulas'
import { formulasLink } from './Formulas'
import {
    methods,
    nobody,
    references,
    spoken,
    zoneBeats,
    zoneTable,
    type Method,
    type MethodId,
    type Reference,
    type Row,
    type Step,
    type Subject,
    type Symbol,
    type Term,
} from './methods'
import { zoneNames } from './trends'
import { Modal } from './ui'
import './methods.css'

/** What a card explains, or null where nothing is calculated. */
export type Explained = { id: MethodId; subject: Subject } | null

// React's types have no MathML, but its DOM renderer does.
const math = (tag: string, props: object | null, ...children: ReactNode[]) => createElement(tag, props, ...children)

function symbolMath({ id, sub }: Symbol) {
    // Words such as "form" and "HR" stand upright, single letters slant.
    const name = math('mi', null, id)
    return sub ? math('msub', null, name, /^\d+$/.test(sub) ? math('mn', null, sub) : math('mtext', null, sub)) : name
}

function termMath(term: Term, first: boolean): ReactNode {
    if (typeof term === 'number') return math('mn', null, String(term).replace('-', '−'))
    if (typeof term === 'string') return math('mo', '()'.includes(term) || term === 'Σ' ? null : { form: first ? 'prefix' : 'infix' }, term)
    if ('over' in term) return math('mfrac', null, ...term.over.map(group))
    if ('power' in term) return math('msup', null, ...term.power.map(group))
    return symbolMath(term)
}
const group = (row: Row) => math('mrow', null, ...row.map((term, i) => termMath(term, i === 0)))

/** Cut before each outer operator, so that a long equation wraps on a phone instead of running off it. */
function pieces(row: Row): Row[] {
    const result: Term[][] = [[]]
    let depth = 0
    row.forEach((term, i) => {
        if (term === '(') depth++
        if (term === ')') depth--
        if (i && !depth && ['=', '+', '−', '±', '≥'].includes(term as string)) result.push([])
        result.at(-1)!.push(term)
    })
    return result
}

export function Equation({ row }: { row: Row }) {
    return (
        <p className="equation">
            <span className="sr-only">{spoken(row)}</span>
            <span aria-hidden="true">
                {pieces(row).map((piece, i) => (
                    <span key={i}>
                        {math('math', { displaystyle: 'true' }, ...piece.map((term, j) => termMath(term, i === 0 && j === 0)))}
                    </span>
                ))}
            </span>
        </p>
    )
}

function Zones({ subject: { maxHr, restingHr } }: { subject: Subject }) {
    const heart = maxHr !== null && restingHr !== null && maxHr > restingHr ? { max: maxHr, rest: restingHr } : null
    const share = (value: number) => Math.round(value * 100)
    return (
        <table className="method-zones">
            <thead>
                <tr>
                    <th scope="col">Zone</th>
                    <th scope="col">Share of reserve</th>
                    <th scope="col">Pfitzinger’s range</th>
                    {heart && <th scope="col">bpm</th>}
                </tr>
            </thead>
            <tbody>
                {zoneTable.map((zone, i) => (
                    <tr key={zoneNames[i]}>
                        <th scope="row">{zoneNames[i]}</th>
                        <td>
                            {!zone.from
                                ? `below ${share(zone.to!)}%`
                                : zone.to === undefined
                                  ? `${share(zone.from)}% and up`
                                  : `${share(zone.from)}–${share(zone.to)}%`}
                        </td>
                        <td>{zone.published}</td>
                        {heart && <td>{zoneBeats(zone, heart)}</td>}
                    </tr>
                ))}
            </tbody>
        </table>
    )
}

const setNames = { women: 'women', men: 'men' } as const

/** The athlete sees the version in use. Anyone else sees both, and not which one applies. */
function Versions({ versions, subject }: { versions: NonNullable<Step['versions']>; subject: Subject }) {
    if (!subject.own)
        return (
            <>
                {formulaSets.map(set => (
                    <div key={set} className="method-version">
                        <p>
                            <b>Published for {setNames[set]}</b>
                        </p>
                        {versions[set].map((row, i) => (
                            <Equation key={i} row={row} />
                        ))}
                    </div>
                ))}
            </>
        )
    const used = subject.formulas ?? unsetFormulas
    return (
        <>
            {versions[used].map((row, i) => (
                <Equation key={i} row={row} />
            ))}
            <p className="method-used">
                <b>In use: the numbers published for {setNames[used]}.</b>{' '}
                {subject.formulas === null && 'Split uses them until you choose. '}
                <a href={formulasLink}>{subject.formulas === null ? 'Choose formulas' : 'Change formulas'}</a>
            </p>
        </>
    )
}

function StepView({ step, subject }: { step: Step; subject: Subject }) {
    const numbers = step.numbers?.(subject)
    return (
        <section className="method-step">
            <h3>{step.title}</h3>
            {step.text && <p>{step.text}</p>}
            {step.equations?.map((row, i) => (
                <Equation key={i} row={row} />
            ))}
            {step.versions && <Versions versions={step.versions} subject={subject} />}
            {step.where && (
                <dl className="method-where">
                    {step.where.map(([symbol, meaning]) => (
                        <div key={spoken([symbol])}>
                            <dt>
                                <span className="sr-only">{spoken([symbol])}</span>
                                <span aria-hidden="true">{math('math', null, symbolMath(symbol))}</span>
                            </dt>
                            <dd>{meaning}</dd>
                        </div>
                    ))}
                </dl>
            )}
            {step.zones && <Zones subject={subject} />}
            {numbers && (
                <p className="method-used">
                    <b>Used here:</b> {numbers}.
                </p>
            )}
            {step.ownRule && (
                <p className="method-own">
                    <b>Split’s own rule:</b> {step.ownRule}
                </p>
            )}
        </section>
    )
}

export function MethodBody({ id, subject }: { id: MethodId; subject: Subject }) {
    const method: Method = methods[id]
    return (
        <div className="method">
            <p className="method-lead">{method.summary}</p>
            {method.steps.map(step => (
                <StepView key={step.title} step={step} subject={subject} />
            ))}
            <section className="method-step">
                <h3>What it uses</h3>
                <p>{method.data}</p>
            </section>
            <section className="method-step">
                <h3>Limits</h3>
                <p>{method.limits}</p>
            </section>
            {method.differs && (
                <section className="method-step">
                    <h3>Where Split differs from the sources</h3>
                    <ul className="method-list">
                        {method.differs.map(text => (
                            <li key={text}>{text}</li>
                        ))}
                    </ul>
                </section>
            )}
            <section className="method-step">
                <h3>Sources</h3>
                {!method.sources.length && <p>None. This is plain arithmetic, and the choices in it are Split’s own.</p>}
                {method.sources.length > 0 && (
                    <ul className="method-list">
                        {method.sources.map(([ref, credit]) => {
                            const { authors, year, title, where, url, note }: Reference = references[ref]
                            return (
                                <li key={ref}>
                                    <b>{credit}</b> {authors}
                                    {year ? ` (${year})` : ''}.{' '}
                                    {url ? (
                                        <a href={url} rel="noreferrer">
                                            {title}
                                        </a>
                                    ) : (
                                        title
                                    )}
                                    {title.endsWith('.') ? '' : '.'} {where}.{note && <span className="method-note"> {note}</span>}
                                </li>
                            )
                        })}
                    </ul>
                )}
            </section>
        </div>
    )
}

/** The icon at the foot of a chart. `about` names the chart for a screen reader, which hears many of these. */
export function MethodLink({ id, about, subject = nobody }: { id: MethodId; about: string; subject?: Subject }) {
    const [open, setOpen] = useState(false)
    const link = useRef<HTMLButtonElement>(null)
    const close = () => {
        flushSync(() => setOpen(false))
        link.current?.focus()
    }
    return (
        <>
            <button
                ref={link}
                type="button"
                className="method-link"
                aria-haspopup="dialog"
                title="How this is calculated"
                onClick={() => setOpen(true)}
            >
                <Info size={16} aria-hidden="true" />
                <span className="sr-only">How this is calculated: {about}</span>
            </button>
            {open && (
                <Modal title={methods[id].title} close={close}>
                    <MethodBody id={id} subject={subject} />
                </Modal>
            )}
        </>
    )
}
