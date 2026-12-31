/** The part of the Privacy settings about the start and finish of routes. It saves itself, apart from the choices for groups. */
import { useId, useState, type KeyboardEvent } from 'react'
import type { Unit } from './metrics'
import { endsLength, endsLimits, endsRadius, unitName, type RouteEnds } from './routeEnds'
import './hiddenEnds.css'

/** The made-up run of the picture, in its own units, and how long it is meant to be. */
const loop = 'M128 108V66H196L214 34H232L228 92L236 150H180V108H128'
const loopM = 9000
const home = { x: 128, y: 108 }

/** What others see of a route. The streets and the run are made up. */
export function EndsPicture({ hide, radiusM }: RouteEnds) {
    const share = hide ? Math.min(45, (radiusM / loopM) * 100) : 0
    const streets = [24, 76, 128, 180].map(x => `M${x} 0V200`).concat([24, 66, 108, 150, 188].map(y => `M0 ${y}H226`))
    return (
        <svg className="ends-picture" viewBox="0 0 320 200" role="img" aria-label={hide ? 'A route without its ends' : 'A whole route'}>
            <rect className="land" width="320" height="200" />
            <path className="streets" d={streets.join('')} />
            <path className="green" d="M196 0H236L240 96L250 150L268 200H226L214 150L210 90Z" />
            <path className="water" d="M236 0H320V200H268L250 150L240 96Z" />
            <path className="route" d={loop} pathLength="100" strokeDasharray={`0 ${share} ${100 - 2 * share} 100`} />
            <circle className={hide ? 'home hidden' : 'home'} cx={home.x} cy={home.y} r="4.5" />
        </svg>
    )
}

export function RouteEndsSection({
    ends,
    unit,
    busy = false,
    save,
}: {
    ends: RouteEnds
    unit: Unit
    busy?: boolean
    /** Answers whether it was saved. */
    save: (ends: RouteEnds) => Promise<boolean>
}) {
    const [typed, setTyped] = useState<string>()
    const [message, setMessage] = useState('')
    const id = useId()
    const shown = typed ?? String(endsLength(ends.radiusM, unit))
    const radiusM = endsRadius(shown, unit, ends.radiusM)
    const { min, max } = endsLimits(unit)
    async function store(next: RouteEnds) {
        setMessage('')
        if (await save(next)) {
            setTyped(undefined)
            setMessage('Saved.')
        }
    }
    function commit() {
        if (!busy && radiusM !== undefined && radiusM !== ends.radiusM) void store({ ...ends, radiusM })
    }
    function press(event: KeyboardEvent) {
        if (event.key === 'Enter') commit()
    }
    return (
        <section className="route-ends">
            <div className="ends-head">
                <div>
                    <h3 id={id + 'name'}>Hide the start and finish of routes</h3>
                    <small id={id + 'about'}>In the route maps that others see. Your own maps always show the whole route.</small>
                </div>
                {/* Not disabled while it saves, or it would lose the focus. */}
                <button
                    type="button"
                    role="switch"
                    className="ends-switch"
                    aria-checked={ends.hide}
                    aria-labelledby={id + 'name'}
                    aria-describedby={id + 'about'}
                    aria-disabled={busy}
                    onClick={() => {
                        if (!busy) void store({ hide: !ends.hide, radiusM: radiusM ?? ends.radiusM })
                    }}
                >
                    <i />
                </button>
            </div>
            {ends.hide ? (
                <>
                    <div className="ends-length">
                        <label htmlFor={id + 'length'}>Hide the first and last</label>
                        <input
                            id={id + 'length'}
                            inputMode="decimal"
                            autoComplete="off"
                            value={shown}
                            aria-invalid={radiusM === undefined}
                            aria-describedby={radiusM === undefined ? id + 'limits' : undefined}
                            onChange={event => {
                                setTyped(event.target.value)
                                setMessage('')
                            }}
                            onBlur={commit}
                            onKeyDown={press}
                        />
                        <span>{unitName(unit)}</span>
                    </div>
                    {radiusM === undefined && (
                        <p id={id + 'limits'} className="ends-wrong">
                            Choose between {min} and {max} {unitName(unit)}.
                        </p>
                    )}
                </>
            ) : (
                <p>Others see whole routes in the maps you share, with their start and finish. That can show where you live.</p>
            )}
            <EndsPicture hide={ends.hide} radiusM={radiusM ?? ends.radiusM} />
            <p role="status">{message}</p>
        </section>
    )
}
