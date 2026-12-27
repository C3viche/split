/** The viewer's shoes and how far each pair has gone. */
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Plus, TriangleAlert } from 'lucide-react'
import { loadShoes, update } from './client'
import { useFresh } from './Goals'
import { distance, shift, type Unit } from './metrics'
import { ShoeArt } from './ShoeArt'
import type { Shoe, ShoeRack } from './shoeData'
import { ShoeForm, UsualForm } from './ShoeForm'
import { labelKey, labelList } from './shoeLabels'
import { limitText, typedLength, wearOf } from './shoeWear'
import { formatDay } from './ui'
import './shoeRack.css'

export interface ShoesProps {
    viewer: string
    unit: Unit
    today: string
    changed: () => void
}
/** What the rack lets one do with a pair. `add` has none. */
export type ShoeAct = (action: 'add' | 'usual' | 'edit' | 'back', shoe?: Shoe) => void

const tones = [3, 2, 0, 4, 1, 5].map(i => `var(--athlete-${i})`)
const dayText = (day: string, today: string) =>
    day === today
        ? 'today'
        : formatDay(day, { month: 'short', day: 'numeric', ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }) })

/** Pairs that change places slide to their new ones, so that the eye can follow the usual pair to the front. */
function useGlide(order: string) {
    const list = useRef<HTMLUListElement>(null)
    const places = useRef(new Map<Element, { x: number; y: number }>())
    useLayoutEffect(() => {
        const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
        const now = new Map(
            [...(list.current?.children ?? [])].map(item => [
                item,
                { x: (item as HTMLElement).offsetLeft, y: (item as HTMLElement).offsetTop },
            ]),
        )
        for (const [item, { x, y }] of now) {
            const before = places.current.get(item)
            if (calm || !before || (before.x === x && before.y === y)) continue
            item.animate([{ translate: `${before.x - x}px ${before.y - y}px` }, { translate: '0 0' }], {
                duration: 420,
                easing: 'cubic-bezier(.2,.8,.2,1)',
            })
        }
        places.current = now
    }, [order])
    return list
}

function Pair({
    shoe,
    tone,
    last,
    unit,
    today,
    act,
}: {
    shoe: Shoe
    tone: string
    last?: string
    unit: Unit
    today: string
    act: ShoeAct
}) {
    const { share, state } = wearOf(shoe)
    const warning = limitText(shoe, unit)
    return (
        <li data-usual={shoe.usual} data-state={state}>
            <div className="shoe-stand">
                <ShoeArt tone={tone} share={share} />
            </div>
            <h3>{shoe.name}</h3>
            {shoe.labels.length > 0 && <p className="shoe-for">{shoe.labels.join(', ')}</p>}
            <p className="shoe-far">
                <b>
                    {distance(shoe.distanceM, unit).toFixed(1)} {unit}
                </b>
                {shoe.limitM !== null && ` of ${typedLength(shoe.limitM, unit)}`}
            </p>
            {warning && (
                <p className="shoe-left">
                    <TriangleAlert size={15} aria-hidden="true" />
                    {warning}
                </p>
            )}
            <small>
                {shoe.runs ? `${shoe.runs} ${shoe.runs === 1 ? 'run' : 'runs'}` : 'No runs counted yet'}
                {last && `, last ${dayText(last, today)}`}
            </small>
            {shoe.usualFor.length > 0 && (
                <p className="shoe-usual">
                    Your usual pair for {labelList(shoe.usualFor)}.{shoe.usual && ' Every run without another pair counts for it.'}
                </p>
            )}
            <div className="shoe-acts">
                {shoe.usualFor.length < shoe.labels.length && (
                    <button
                        type="button"
                        className="text-btn"
                        aria-label={`Make ${shoe.name} the usual pair`}
                        onClick={() => act('usual', shoe)}
                    >
                        Make usual
                    </button>
                )}
                <button type="button" className="text-btn" aria-label={'Change ' + shoe.name} onClick={() => act('edit', shoe)}>
                    Change
                </button>
            </div>
        </li>
    )
}

/** What is said while no pair is usual for Training, and how to change that. */
function noUsualText(live: Shoe[]) {
    if (!live.length) return 'All your pairs are retired, so new runs count for none. Add a pair, or bring one back.'
    const others = live.some(shoe => shoe.usualFor.length)
    const none = others
        ? 'You have no usual pair for Training, so runs count only where another pair is usual for their kind.'
        : 'You have no usual pair, so new runs count for none.'
    if (!live.some(shoe => shoe.labels.some(label => labelKey(label) === 'training')))
        return none + ' Give a pair the label Training first, then choose it with “Make usual”.'
    return `${none} Choose one ${others ? '' : 'for Training '}with “Make usual”.`
}

/** The rack as it is given, so that it can be checked without a server. */
export function Rack({
    rack,
    unit,
    today,
    act,
    children,
}: {
    rack: ShoeRack
    unit: Unit
    today: string
    act: ShoeAct
    children?: ReactNode
}) {
    const { shoes, worn } = rack
    // A pair keeps its color when others come and go around it.
    const toneOf = new Map(shoes.map((shoe, i) => [shoe.id, tones[i % tones.length]!]))
    const last = new Map(worn.map(({ shoe, day }) => [shoe, day]))
    /** The pair most runs count for comes first, then those that are usual for something. */
    const rank = (shoe: Shoe) => (shoe.usual ? 2 : shoe.usualFor.length ? 1 : 0)
    const live = shoes.filter(shoe => !shoe.retired).sort((a, b) => rank(b) - rank(a))
    const retired = shoes.filter(shoe => shoe.retired).sort((a, b) => b.retired!.localeCompare(a.retired!))
    const list = useGlide(live.map(shoe => shoe.id).join())
    if (!shoes.length)
        return (
            <section className="shoes" aria-label="Shoes">
                <h2>Shoes</h2>
                <div className="shoe-first">
                    <div className="shoe-stand">
                        <ShoeArt tone={tones[0]!} share={0} />
                    </div>
                    <p>Put your shoes on the rack, and every run adds its miles to the pair you wore.</p>
                    <button type="button" className="shoe-add" onClick={() => act('add')}>
                        Add your first pair
                    </button>
                </div>
                {children}
            </section>
        )
    return (
        <section className="shoes" aria-label="Shoes">
            <div className="between">
                <h2>Shoes</h2>
                <button type="button" className="text-btn" onClick={() => act('add')}>
                    <Plus size={15} aria-hidden="true" />
                    Add a pair
                </button>
            </div>
            {children}
            {!live.some(shoe => shoe.usual) && <p className="shoe-none">{noUsualText(live)}</p>}
            {live.length > 0 && (
                <ul ref={list} className="shoe-rack">
                    {live.map(shoe => (
                        <Pair key={shoe.id} shoe={shoe} tone={toneOf.get(shoe.id)!} last={last.get(shoe.id)} {...{ unit, today, act }} />
                    ))}
                </ul>
            )}
            {retired.length > 0 && (
                <details className="shoe-retired">
                    <summary>Retired pairs ({retired.length})</summary>
                    <ul>
                        {retired.map(shoe => (
                            <li key={shoe.id}>
                                <ShoeArt tone={toneOf.get(shoe.id)!} share={wearOf(shoe).share} />
                                <div>
                                    <b>{shoe.name}</b>
                                    <small>
                                        {distance(shoe.distanceM, unit).toFixed(1)} {unit}, last day {dayText(shoe.retired!, today)}
                                    </small>
                                </div>
                                <button
                                    type="button"
                                    className="text-btn"
                                    aria-label={`Bring ${shoe.name} back`}
                                    onClick={() => act('back', shoe)}
                                >
                                    Bring back
                                </button>
                            </li>
                        ))}
                    </ul>
                </details>
            )}
        </section>
    )
}

export function Shoes({ viewer, unit, today, changed }: ShoesProps) {
    const { data: rack, failed, reload } = useFresh(useCallback(() => loadShoes(viewer, shift(today, -365), today), [viewer, today]))
    const [open, setOpen] = useState<{ action: 'add' | 'usual' | 'edit'; shoe?: Shoe }>()
    const [message, setMessage] = useState('')
    /** A pair just brought back. Whether it is the usual one again shows once the rack is read. */
    const [back, setBack] = useState<string>()
    const status = useRef<HTMLParagraphElement>(null)
    const returned = rack?.shoes.find(shoe => shoe.id === back && !shoe.retired)

    async function done(text: string) {
        setOpen(undefined)
        setMessage(text)
        await reload()
        changed()
        // The button that began it may be gone with the change. Then the keyboard goes on from what is said about it.
        requestAnimationFrame(() => {
            if (document.activeElement === document.body) status.current?.focus({ preventScroll: true })
        })
    }
    const act: ShoeAct = (action, shoe) => {
        setBack(undefined)
        setMessage('')
        if (action !== 'back') return setOpen({ action, shoe })
        update(viewer, `shoes/${shoe!.id}/retire`, { day: null }).then(
            () => {
                setBack(shoe!.id)
                void done('')
            },
            () => setMessage(`${shoe!.name} could not be brought back. Try again.`),
        )
    }
    if (!rack)
        return (
            <section className="shoes" aria-label="Shoes" aria-busy={!failed}>
                <h2>Shoes</h2>
                <div className="shoe-wait">
                    {failed && (
                        <p role="alert">
                            Your shoes could not be loaded.
                            <button type="button" className="text-btn" onClick={() => void reload()}>
                                Try again
                            </button>
                        </p>
                    )}
                </div>
            </section>
        )
    const dialog = { viewer, unit, today, close: () => setOpen(undefined), done: (text: string) => void done(text) }
    return (
        <Rack rack={rack} unit={unit} today={today} act={act}>
            <p ref={status} className="shoe-message" role="status" tabIndex={-1}>
                {returned
                    ? returned.usualFor.length
                        ? `${returned.name} is back as your usual pair for ${labelList(returned.usualFor)}. Runs since you retired it count for it again.`
                        : `${returned.name} is back on the rack.`
                    : message}
            </p>
            {open &&
                (open.action === 'usual' ? (
                    <UsualForm shoe={open.shoe!} {...dialog} />
                ) : (
                    <ShoeForm shoe={open.shoe} shoes={rack.shoes} {...dialog} />
                ))}
        </Rack>
    )
}
