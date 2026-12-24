import type { Athlete } from './data'
import type { Unit } from './metrics'
import { OverviewCard } from './progressCards'
import { useSeries, type Loader } from './series'

const cards = [['mileage', 'Mileage history'], ['fitness', 'Fitness, fatigue and form']] as const

/** Two of the viewer's own charts from Progress. One request, which the rest of the overview does not wait for. */
export function OverviewTrends({viewer, unit, load, open}: {
    viewer: Athlete, unit: Unit, load: Loader
    /** Opens the Progress page. */
    open: () => void
}) {
    const {progress, failed, retry} = useSeries(load, viewer.id, viewer.id, undefined, 'run')
    const more = <button type="button" className="text-btn tile-more" onClick={open}>See all trends</button>
    return cards.map(([card, title], first) => <div key={card} className={'tile tile-' + card}>
        {progress ? <OverviewCard card={card} progress={progress} unit={unit} name={viewer.name} more={more}/>
            : <section className="card" aria-label={title}>
                <div className="card-head"><h2 className="micro">{title}</h2></div>
                {failed ? <p className="card-empty" role={first ? undefined : 'alert'}>Couldn’t load your trends.{' '}
                    <button type="button" className="text-btn" onClick={retry}>Try again</button></p>
                    : <div className="tile-ghost skeleton" role={first ? undefined : 'status'}>
                        {!first && <span className="sr-only">Loading trends…</span>}<span/><span/><span/></div>}
            </section>}
    </div>)
}
