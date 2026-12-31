/** What a group sees of a member's map: nothing, a heatmap, or a heatmap and routes. It does not depend on the level. */
import { useId } from 'react'
import { distance, type Unit } from '../metrics'
import type { Sharing } from '../data'

type Choice = 'none' | 'heatmap' | 'routes' | 'before'

/** The choice that a list of maps stands for. Route maps alone are how it was before heatmaps, and stay until they are changed. */
export function choiceOf(maps: Sharing['maps']): Choice {
    return maps.includes('routes') ? (maps.includes('heatmap') ? 'routes' : 'before') : maps.includes('heatmap') ? 'heatmap' : 'none'
}
const mapsOf: Record<Choice, Sharing['maps']> = { none: [], heatmap: ['heatmap'], routes: ['heatmap', 'routes'], before: ['routes'] }

const words: Record<Choice, [label: string, note: string]> = {
    none: ['Nothing', 'They see no map of yours.'],
    heatmap: ['Heatmap', 'Every street you went along in the last 12 months, with how often. No single workout, date or time.'],
    routes: ['Heatmap and routes', 'Also the route of each workout you share, with its date.'],
    before: ['Route maps only', 'The routes you shared before heatmaps. Choose another to change it.'],
}

export function MapChoice({
    draft,
    before,
    hidden,
    unit,
    group,
    change,
}: {
    draft: Sharing
    /** The choice as it was saved: route maps alone stay a choice while they are what is saved. */
    before: Sharing['maps']
    hidden: number | null
    unit: Unit
    group: string
    change: (maps: Sharing['maps']) => void
}) {
    const name = useId()
    const now = choiceOf(draft.maps)
    // A route needs the workout that it is the route of.
    const routesOk = draft.visibility === 'group' && draft.categories.includes('workouts')
    const offered: Choice[] = ['none', 'heatmap', 'routes', ...(choiceOf(before) === 'before' ? (['before'] as const) : [])]
    return (
        <fieldset className="grp-maps">
            <legend>Maps</legend>
            {offered.map(choice => {
                const blocked = choice === 'routes' && !routesOk
                return (
                    <label key={choice} className={blocked ? 'choice dim' : 'choice'}>
                        <input
                            type="radio"
                            name={name}
                            checked={now === choice}
                            disabled={blocked}
                            onChange={() => change(mapsOf[choice])}
                        />
                        <span>
                            <b>{words[choice][0]}</b>
                            <small>{blocked ? 'Needs full workouts, with Workouts ticked.' : words[choice][1]}</small>
                        </span>
                    </label>
                )
            })}
            {now !== 'none' && now !== 'before' && (
                <p className="grp-under grp-warn">
                    The heatmap shows every street you went along, the ones around your home too. Hiding the start and finish of routes does
                    not change that. If you mind, share nothing, or only routes.
                </p>
            )}
            {(now === 'routes' || now === 'before') && routesOk && (
                <p className="grp-under">
                    {hidden === 0
                        ? 'The start and finish of each route are shown whole. '
                        : hidden === null
                          ? 'The start and finish of each route are hidden. '
                          : `The first and last ${distance(hidden, unit).toFixed(2)} ${unit === 'mi' ? 'miles' : 'kilometers'} of each route are hidden. `}
                    <a href="#settings/privacy">Change in Privacy</a>
                </p>
            )}
            <span className="sr-only">{group}</span>
        </fieldset>
    )
}
