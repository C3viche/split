import { useId, type CSSProperties, type ReactNode } from 'react'
import { MethodLink, type Explained } from './MethodLink'

const badges: Record<string, string> = {
    EST: 'Estimated from your workouts',
    DEVICE: 'Reported by your device',
}

export function MetricCard({
    label,
    value,
    badge,
    sentence,
    empty = 'No data yet.',
    actions,
    children,
    method,
}: {
    label: string
    value: string | null
    badge?: string
    sentence?: string
    empty?: string
    actions?: ReactNode
    children?: ReactNode
    /** How the number is made. Null says that nothing here is calculated, or that it is not shared. */
    method: Explained
}) {
    const id = useId()
    return (
        <section className="card" aria-labelledby={id}>
            <div className="card-head">
                <h2 id={id} className="micro">
                    {label}
                </h2>
                {badge && (
                    <span className="badge" title={badges[badge]}>
                        {badge}
                    </span>
                )}
                {actions && <div className="card-actions">{actions}</div>}
            </div>
            {value === null ? (
                <p className="card-empty">{empty}</p>
            ) : (
                <>
                    <p className="card-value">{value}</p>
                    {sentence && <p className="card-sentence">{sentence}</p>}
                    {children}
                </>
            )}
            {method && <MethodLink {...method} about={label} />}
        </section>
    )
}

type Band = { from: number; to: number; color: string; label: string }
type Marker = { at: number; label: string; color: string }

const tone = (color: string, style: CSSProperties) => ({ ...style, '--tone': color }) as CSSProperties

/** A horizontal scale with shaded bands and labelled dots. Every colour has a text label beside it. */
export function RangeStrip({ min, max, bands, markers }: { min: number; max: number; bands: Band[]; markers: Marker[] }) {
    const place = (at: number) => (max > min ? Math.max(0, Math.min(100, ((at - min) / (max - min)) * 100)) : 50)
    // Labels alternate above and below the strip, so neighbouring markers such as LT1 and LT2 do not collide.
    const ordered = [...markers].sort((a, b) => a.at - b.at)
    const labels = (side: number) => {
        const row = ordered.filter((_, i) => i % 2 === side)
        return (
            row.length > 0 && (
                <div className="range-labels">
                    {row.map(marker => {
                        const at = place(marker.at)
                        return (
                            <span key={marker.label} style={tone(marker.color, { left: at + '%', transform: `translateX(-${at}%)` })}>
                                <i aria-hidden="true" />
                                {marker.label}
                            </span>
                        )
                    })}
                </div>
            )
        )
    }
    return (
        <div className="range">
            {labels(0)}
            <div className="range-track" aria-hidden="true">
                {bands.map(band => (
                    <span
                        key={band.label}
                        className="range-band"
                        style={tone(band.color, { left: place(band.from) + '%', width: place(band.to) - place(band.from) + '%' })}
                    />
                ))}
                {ordered.map(marker => (
                    <span key={marker.label} className="range-dot" style={tone(marker.color, { left: place(marker.at) + '%' })} />
                ))}
            </div>
            {labels(1)}
            {bands.length > 0 && (
                <ul className="range-key">
                    {bands.map(band => (
                        <li key={band.label} style={tone(band.color, {})}>
                            <i aria-hidden="true" />
                            {band.label}
                        </li>
                    ))}
                </ul>
            )}
        </div>
    )
}
