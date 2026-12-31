/** The screen that the Workouts and Year pages share: the world behind, the words on it, and the days along the bottom. */
import { useState, type ReactNode, type RefObject } from 'react'
import { Globe, Minus, Pause, Plus, RotateCw } from 'lucide-react'
import type { Theme } from '../world/paint'
import { focusOn } from './focus'
import type { At } from './kept'
import { Picture, type Steering, type View } from './Picture'
import type { WorkoutRow } from './rows'
import { useRoom } from './useLog'
import { isTown, type MapState } from './useMap'

/** Says why some of the workouts are not on the map. */
export function offMap(rows: WorkoutRow[]): string {
    const count = rows.filter(row => !row.route).length
    return count ? ` ${count.toLocaleString('en-US')} had no route and ${count === 1 ? 'is' : 'are'} not on the map.` : ''
}

export function Stage({
    page,
    steering,
    label,
    theme,
    map,
    look,
    ready,
    narrow,
    covered,
    back,
    play,
    days,
    months,
    hint,
    children,
    over,
}: {
    page: RefObject<HTMLDivElement | null>
    steering: RefObject<Steering | null>
    /** What the picture is of. */
    label: string
    theme: Theme
    map: MapState
    /** Opens a place, or goes back to the globe. */
    look: (at: At | null) => void
    /** Whether there is anything to show yet. */
    ready: boolean
    /** Whether this is a phone. */
    narrow: boolean
    /** On a phone, whether the list lies over the map. */
    covered: boolean
    /** The way back, above the words. */
    back: ReactNode
    /** A button before the days. */
    play?: ReactNode
    days: ReactNode
    months: ReactNode
    hint: ReactNode
    /** The words. */
    children: ReactNode
    /** Windows. */
    over?: ReactNode
}) {
    const { words, dock, room } = useRoom(narrow)
    const [view, setView] = useState<View>({ open: false, turning: false })
    const [ground, setGround] = useState(true)
    const { at, towns, few } = map
    /** The names over the picture go away with the globe, so the focus moves on to the button that stands for the place. */
    function arrive(index: number) {
        const town = towns[index]
        if (!town) return
        look({ name: town.name, lat: town.lat, lng: town.lng })
        focusOn(page, '.wk-places [aria-pressed=true]', '.wk-globe')
    }
    return (
        <div ref={page} className="workouts" data-listed={covered || undefined}>
            <Picture
                label={label}
                theme={theme}
                steering={steering}
                goal={map.goal}
                fit={map.fit}
                spots={towns}
                stretches={map.stretches}
                picked={map.route}
                room={room}
                onSpot={arrive}
                onView={setView}
                onOut={() => look(null)}
                onGround={setGround}
            />
            {ready && (
                <div className="wk-places" role="group" aria-label="Where to look">
                    <button type="button" aria-pressed={!at} onClick={() => look(null)}>
                        World
                    </button>
                    {few.map(town => (
                        <button
                            key={`${town.name} ${town.lat} ${town.lng}`}
                            type="button"
                            aria-pressed={!!at && isTown(town, at)}
                            onClick={() => look({ name: town.name, lat: town.lat, lng: town.lng })}
                        >
                            {town.name}
                        </button>
                    ))}
                </div>
            )}
            <div className="wk-dock" ref={dock}>
                <div className="wk-row">
                    {play}
                    {days}
                    <div className="wk-end">
                        <button
                            type="button"
                            className="wk-globe"
                            data-open={view.open || undefined}
                            aria-label={view.open ? 'Back to the world' : view.turning ? 'Stop turning' : 'Turn the globe'}
                            onClick={() => (view.open ? look(null) : steering.current?.turn(!view.turning))}
                        >
                            {view.open ? (
                                <Globe aria-hidden="true" />
                            ) : view.turning ? (
                                <Pause aria-hidden="true" />
                            ) : (
                                <RotateCw aria-hidden="true" />
                            )}
                        </button>
                        <button type="button" aria-label="Zoom out" onClick={() => steering.current?.zoom(-1)}>
                            <Minus aria-hidden="true" />
                        </button>
                        <button type="button" aria-label="Zoom in" onClick={() => steering.current?.zoom(1)}>
                            <Plus aria-hidden="true" />
                        </button>
                    </div>
                </div>
                {months}
                <div className="wk-foot">
                    <p>{at && !ground ? 'No street map for this place. Routes are drawn on plain ground.' : hint}</p>
                    <p>
                        Map © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, heights from Terrain Tiles.
                    </p>
                </div>
            </div>
            <div className="wk-words" ref={words}>
                <div className="wk-back">{back}</div>
                {children}
            </div>
            {over}
        </div>
    )
}
