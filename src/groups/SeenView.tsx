/** A member's own training as a group sees it. The server cut it down, so this only draws what came. */
import { distance, duration, pace, type Unit } from '../metrics'
import { formatDay, sportInfo } from '../ui'
import { unpackLine } from '../workouts/line'
import type { Heat } from '../workouts/friends'
import type { Seen } from './sharing'

const metres = (meters: number, unit: Unit) => distance(meters, unit).toFixed(1) + ' ' + unit
const hours = (seconds: number) => `${Math.floor(seconds / 3600)} h ${String(Math.round((seconds % 3600) / 60)).padStart(2, '0')}`

/** The route as a line that fits the box, with no street map behind it. */
function Route({ route }: { route: NonNullable<Seen['route']> }) {
    const points = route.flat()
    const lats = points.map(point => point.lat),
        lngs = points.map(point => point.lng)
    const [south, north, west, east] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)]
    // Longitude degrees are shorter away from the equator.
    const squeeze = Math.cos((((south + north) / 2) * Math.PI) / 180)
    const width = Math.max((east - west) * squeeze, 1e-6),
        height = Math.max(north - south, 1e-6)
    const scale = 180 / Math.max(width, height)
    const at = ({ lat, lng }: { lat: number; lng: number }) =>
        `${(10 + (lng - west) * squeeze * scale).toFixed(1)} ${(10 + (north - lat) * scale).toFixed(1)}`
    return (
        <svg viewBox={`0 0 ${20 + width * scale} ${20 + height * scale}`} role="img" aria-label="Route of the latest workout">
            {route.map((part, i) => (
                <path key={i} d={'M' + part.map(at).join('L')} />
            ))}
        </svg>
    )
}

/** Every street of the heatmap in a box, the busier ones darker. No street map behind it, as for a route. */
function HeatPicture({ heat }: { heat: Heat }) {
    const levels = heat.levels.map(text => (text ? unpackLine(text) : []))
    const points = levels.flat(2)
    if (!points.length) return null
    const lats = points.map(point => point.lat),
        lngs = points.map(point => point.lng)
    const [south, north, west, east] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)]
    const squeeze = Math.cos((((south + north) / 2) * Math.PI) / 180)
    const width = Math.max((east - west) * squeeze, 1e-6),
        height = Math.max(north - south, 1e-6)
    const scale = 180 / Math.max(width, height)
    const at = ({ lat, lng }: { lat: number; lng: number }) =>
        `${(10 + (lng - west) * squeeze * scale).toFixed(1)} ${(10 + (north - lat) * scale).toFixed(1)}`
    return (
        <svg viewBox={`0 0 ${20 + width * scale} ${20 + height * scale}`} role="img" aria-label="Heatmap of the last 12 months">
            {levels.map((parts, level) => (
                <path key={level} data-level={level} d={parts.map(part => 'M' + part.map(at).join('L')).join('')} />
            ))}
        </svg>
    )
}

export function SeenView({ seen, name, group, unit }: { seen: Seen; name: string; group: string; unit: Unit }) {
    const { workout, week, figures, goal, route, heat, tomorrow } = seen
    const numbers: [string, string][] = [
        ...(figures.vo2max ? [[String(Math.round(figures.vo2max)), 'VO2max'] as [string, string]] : []),
        ...(figures.lt2SecPerKm ? [[`${pace(figures.lt2SecPerKm, unit)} /${unit}`, 'LT2 pace'] as [string, string]] : []),
        ...(figures.lt1SecPerKm ? [[`${pace(figures.lt1SecPerKm, unit)} /${unit}`, 'LT1 pace'] as [string, string]] : []),
        ...(figures.predictionSec ? [[duration(figures.predictionSec), 'Predicted finish'] as [string, string]] : []),
        ...(figures.fitness !== undefined ? [[String(Math.round(figures.fitness)), 'Fitness'] as [string, string]] : []),
        ...(figures.restingHr ? [[`${Math.round(figures.restingHr)} bpm`, 'Resting'] as [string, string]] : []),
        ...(figures.hrvMs ? [[`${Math.round(figures.hrvMs)} ms`, 'HRV'] as [string, string]] : []),
        ...(figures.sleepSec ? [[hours(figures.sleepSec), 'Sleep'] as [string, string]] : []),
    ]
    return (
        <div className="seen">
            <p className="seen-title">What {group} sees</p>
            <div className="seen-me">
                <b>{name}</b>
                <small>{seen.open ? 'Shares training' : 'Keeps their training private'}</small>
            </div>
            {workout && (
                <div>
                    <small>
                        {formatDay(workout.day)}, {sportInfo[workout.sport][0].toLowerCase()}
                    </small>
                    <p className="seen-big">
                        {workout.distanceM !== undefined ? metres(workout.distanceM, unit) : duration(workout.durationSec)}
                        <span>
                            {workout.paceSecPerKm !== undefined && `${pace(workout.paceSecPerKm, unit)} /${unit}`}
                            {workout.avgHr !== undefined && `, ${Math.round(workout.avgHr)} bpm`}
                        </span>
                    </p>
                </div>
            )}
            {route && (
                <div className="seen-map">
                    <Route route={route} />
                </div>
            )}
            {heat && (
                <div className="seen-map seen-heat">
                    <HeatPicture heat={heat} />
                    <small>The last 12 months, every street, the ones around your home too.</small>
                </div>
            )}
            {week && (
                <div>
                    <small>This week</small>
                    <p className="seen-big">
                        {week.distanceM !== null ? metres(week.distanceM, unit) : '—'}
                        <span>{hours(week.durationSec)}</span>
                    </p>
                </div>
            )}
            {numbers.length > 0 && (
                <div className="seen-nums">
                    {numbers.map(([value, label]) => (
                        <span key={label}>
                            <b>{value}</b>
                            <small>{label}</small>
                        </span>
                    ))}
                </div>
            )}
            {goal && (goal.event || goal.weeklyDistanceM !== undefined) && (
                <div>
                    <small>{goal.event ? 'Next race' : 'Weekly goal'}</small>
                    <b>
                        {goal.event ? goal.event + (goal.date ? ', ' + formatDay(goal.date) : '') : metres(goal.weeklyDistanceM ?? 0, unit)}
                    </b>
                </div>
            )}
            {tomorrow !== undefined && (
                <div>
                    <small>Planned tomorrow</small>
                    <b>{tomorrow?.length ? tomorrow.map(session => session.type ?? session.sport).join(', ') : 'Nothing planned'}</b>
                </div>
            )}
            {!seen.open && <p className="seen-empty">Nothing of your training is shared, so they see only your name.</p>}
        </div>
    )
}
