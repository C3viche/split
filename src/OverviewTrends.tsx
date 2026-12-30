import { createContext, useContext, type ReactNode } from 'react'
import { useArranged } from './arrangement'
import type { Athlete } from './data'
import { cardNames, type Layout } from './layout'
import type { Unit } from './metrics'
import { OverviewCard } from './progressCards'
import type { useSeries } from './series'

const Series = createContext<(ReturnType<typeof useSeries> & { both: boolean }) | null>(null)
/** Whether anything on the overview shows the viewer's Progress. Both charts and Today share one request. */
export const needsSeries = (cards: Layout) => cards.some(({ id, off }) => !off && (id === 'today' || id === 'mileage' || id === 'fitness'))
/** Hands the charts the series that Today reads as well. */
export function Trends({ series, children }: { series: ReturnType<typeof useSeries>; children: ReactNode }) {
    const { cards } = useArranged(),
        shown = cards.filter(card => !card.off && (card.id === 'mileage' || card.id === 'fitness')).length
    return <Series value={{ ...series, both: shown === 2 }}>{children}</Series>
}

/** One of the viewer's own charts from Progress. */
export function TrendCard({
    card,
    viewer,
    unit,
    open,
}: {
    card: 'mileage' | 'fitness'
    viewer: Athlete
    unit: Unit
    /** Opens the Progress page. */
    open: () => void
}) {
    const { progress, failed, retry, both } = useContext(Series)!
    // One of them says for both that they are loading or failed.
    const quiet = both && card === 'fitness'
    const more = (
        <button type="button" className="text-btn tile-more" onClick={open}>
            See all trends
        </button>
    )
    const title = cardNames[card]
    return progress ? (
        <OverviewCard card={card} progress={progress} unit={unit} name={viewer.name} more={more} />
    ) : (
        <section className="card" aria-label={title}>
            <div className="card-head">
                <h2 className="micro">{title}</h2>
            </div>
            {failed ? (
                <p className="card-empty" role={quiet ? undefined : 'alert'}>
                    Couldn’t load your trends.{' '}
                    <button type="button" className="text-btn" onClick={retry}>
                        Try again
                    </button>
                </p>
            ) : (
                <div className="tile-ghost skeleton" role={quiet ? undefined : 'status'}>
                    {!quiet && <span className="sr-only">Loading trends…</span>}
                    <span />
                    <span />
                    <span />
                </div>
            )}
        </section>
    )
}
