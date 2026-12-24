import { createContext, useContext, type ReactNode } from 'react'
import type { Athlete } from './data'
import { cardNames } from './layout'
import type { Unit } from './metrics'
import { OverviewCard } from './progressCards'
import { useSeries, type Loader } from './series'

const Series = createContext<ReturnType<typeof useSeries> | null>(null)
/** One request for both charts, which the rest of the overview does not wait for. Nothing is asked for when both are hidden. */
export function Trends({viewer, load, children}: {viewer: string, load: Loader | undefined, children: ReactNode}) {
    return <Series value={useSeries(load, viewer, viewer, undefined, 'run')}>{children}</Series>
}

/** One of the viewer's own charts from Progress. */
export function TrendCard({card, viewer, unit, open, quiet}: {
    card: 'mileage' | 'fitness', viewer: Athlete, unit: Unit
    /** The other chart is shown too, and says for both that they are loading or failed. */
    quiet?: boolean
    /** Opens the Progress page. */
    open: () => void
}) {
    const {progress, failed, retry} = useContext(Series)!
    const more = <button type="button" className="text-btn tile-more" onClick={open}>See all trends</button>
    const title = cardNames[card]
    return progress ? <OverviewCard card={card} progress={progress} unit={unit} name={viewer.name} more={more}/>
        : <section className="card" aria-label={title}>
            <div className="card-head"><h2 className="micro">{title}</h2></div>
            {failed ? <p className="card-empty" role={quiet ? undefined : 'alert'}>Couldn’t load your trends.{' '}
                <button type="button" className="text-btn" onClick={retry}>Try again</button></p>
                : <div className="tile-ghost skeleton" role={quiet ? undefined : 'status'}>
                    {!quiet && <span className="sr-only">Loading trends…</span>}<span/><span/><span/></div>}
        </section>
}
