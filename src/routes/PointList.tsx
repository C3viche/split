/** The points of a route as a list, for anyone who places and moves them without a pointer, and to see what each stretch is. */
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Locate, Trash2 } from 'lucide-react'
import type { Unit } from '../metrics'
import { amount, unitOf } from '../scheduleUnits'
import type { Drawn, Point } from './draft'

const stretchWords = {
    waiting: 'Finding the way…',
    off: 'Straight: no street near',
    none: 'Straight: no way found',
    nomap: 'Straight: no map',
    far: 'Straight: too far',
}

export function PointList({
    points,
    selected,
    unit,
    line,
    select,
    remove,
    nudge,
    toggle,
    show,
}: {
    points: Point[]
    selected: number | null
    unit: Unit
    line: Drawn
    select: (index: number | null) => void
    remove: (index: number) => void
    nudge: (index: number, dx: number, dy: number) => void
    toggle: (index: number, snap: boolean) => void
    show: (index: number) => void
}) {
    if (!points.length) return null
    let along = 0
    const total = points.length
    return (
        <section className="re-points" aria-label="Points">
            <h2 className="micro">Points</h2>
            <ol>
                {points.map((point, i) => {
                    const stretch = line.stretches[i - 1]
                    along += stretch?.meters ?? 0
                    const name = i === 0 ? 'Start' : i === total - 1 ? 'Finish' : `Point ${i + 1}`
                    const open = selected === i
                    return (
                        <li key={i} data-open={open || undefined}>
                            <button type="button" className="re-row" aria-expanded={open} onClick={() => select(open ? null : i)}>
                                <span className="re-badge" aria-hidden="true">
                                    {i + 1}
                                </span>
                                <span className="re-rowname">{name}</span>
                                <span className="re-rowkm">
                                    {amount(along, 'run', unit)} {unitOf('run', unit)}
                                </span>
                            </button>
                            {open && (
                                <div className="re-edit">
                                    <div className="re-nudge" role="group" aria-label={`Move ${name}`}>
                                        <button type="button" aria-label="Move left" onClick={() => nudge(i, -1, 0)}>
                                            <ArrowLeft size={18} aria-hidden="true" />
                                        </button>
                                        <button type="button" aria-label="Move up" onClick={() => nudge(i, 0, -1)}>
                                            <ArrowUp size={18} aria-hidden="true" />
                                        </button>
                                        <button type="button" aria-label="Move down" onClick={() => nudge(i, 0, 1)}>
                                            <ArrowDown size={18} aria-hidden="true" />
                                        </button>
                                        <button type="button" aria-label="Move right" onClick={() => nudge(i, 1, 0)}>
                                            <ArrowRight size={18} aria-hidden="true" />
                                        </button>
                                        <button type="button" aria-label={`Show ${name} on the map`} onClick={() => show(i)}>
                                            <Locate size={18} aria-hidden="true" />
                                        </button>
                                    </div>
                                    {i > 0 && (
                                        <label className="re-check">
                                            <input
                                                type="checkbox"
                                                checked={point.snap}
                                                onChange={event => toggle(i, event.target.checked)}
                                            />
                                            Follow streets and trails to here
                                        </label>
                                    )}
                                    {stretch?.note && point.snap && <p className="re-why">{stretchWords[stretch.note]}.</p>}
                                    <button type="button" className="soft-button" onClick={() => remove(i)}>
                                        <Trash2 size={16} aria-hidden="true" /> Remove {name.toLowerCase()}
                                    </button>
                                </div>
                            )}
                        </li>
                    )
                })}
            </ol>
        </section>
    )
}
