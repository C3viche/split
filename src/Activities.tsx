import {workout} from './client'
import { useEffect, useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { SportSchema, type Athlete, type Lap, type NormalizedActivity } from './data'
import { distance, duration, isRun, localDay, pace, type Unit } from './metrics'
import { Avatar, formatDay, gain, lengthText, Modal, sportInfo, SportLabel } from './ui'

const pageSize = 10
const sources = { garmin: 'Garmin', coros: 'COROS', gpx_upload: 'GPX upload', fit_upload: 'FIT upload', mock: 'Sample data' }

function averagePace(item: NormalizedActivity, unit: Unit) {
    if (item.sport === 'strength') return null
    const seconds = item.avgPaceSecPerKm ?? (item.distanceM ? item.durationSec * 1000 / item.distanceM : null)
    return seconds == null ? null : pace(seconds, unit) + ' /' + unit
}

function Splits({ laps, unit }: { laps: Lap[], unit: Unit }) {
    const showHr = laps.some(lap => lap.avgHr != null)
    return <table className="w-full text-right text-sm tabular-nums">
        <caption className="pb-3 text-left font-semibold">Lap splits</caption>
        <thead className="text-[var(--muted)]">
            <tr>
                <th className="text-left">Lap</th><th>Distance</th><th>Time</th><th>Pace /{unit}</th>
                {showHr && <th>Avg HR</th>}
            </tr>
        </thead>
        <tbody>
            {laps.map((lap, index) => <tr key={index} className="border-b border-[var(--line)]">
                <td className="py-2 text-left">{index + 1}</td>
                <td>{unit === 'km' ? lap.distanceM + ' m' : distance(lap.distanceM, unit).toFixed(2) + ' mi'}</td>
                <td>{duration(lap.durationSec)}</td>
                <td>{lap.distanceM ? pace(lap.durationSec * 1000 / lap.distanceM, unit) : '—'}</td>
                {showHr && <td>{lap.avgHr ?? '—'}</td>}
            </tr>)}
        </tbody>
    </table>
}

export function Workout({ item, person, unit, close }: {
    item: NormalizedActivity, person: Athlete, unit: Unit, close: () => void
}) {
    const day = formatDay(localDay(item), { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
    const time = new Date(Date.parse(item.startTimeUtc) + item.tzOffsetMinutes * 60_000).toISOString().slice(11, 16)
    const fields: [string, string | null][] = [
        ['Duration', duration(item.durationSec)],
        ['Distance', item.distanceM == null || item.sport === 'strength' ? null : lengthText(item.distanceM, unit)],
        ['Average pace', averagePace(item, unit)],
        ['Elevation gain', item.elevationGainM == null ? null : gain(item.elevationGainM, unit)],
        ['Elevation loss', item.elevationLossM == null ? null : gain(item.elevationLossM, unit)],
        ['Average heart rate', item.avgHr == null ? null : item.avgHr + ' bpm'],
        ['Max heart rate', item.maxHr == null ? null : item.maxHr + ' bpm'],
        ['Cadence', item.avgCadence == null ? null : item.avgCadence + (isRun(item.sport) ? ' spm' : ' rpm')],
    ]
    return <Modal title={sportInfo[item.sport][0]} close={close}>
        <div className="my-5 flex items-center gap-3">
            <Avatar person={person} />
            <div>
                <p className="font-medium">{person.name} · {sources[item.source]}</p>
                <p className="text-sm text-[var(--muted)]">{day} · {time} local</p>
            </div>
        </div>
        <dl className="mb-5 grid grid-cols-2 gap-4 border-y border-[var(--line)] py-5">
            {fields.map(([label, value]) => value != null && <div key={label}>
                <dt className="text-sm text-[var(--muted)]">{label}</dt>
                <dd className="font-semibold tabular-nums">{value}</dd>
            </div>)}
        </dl>
        {item.laps && item.laps.length > 0 && <Splits laps={item.laps} unit={unit} />}
    </Modal>
}

export function Activities({ viewer, athletes, items, unit, group, demo }: {
    viewer:string, group?:string, demo?:boolean,
    athletes: Athlete[], items: NormalizedActivity[], unit: Unit
}) {
    const [athlete, setAthlete] = useState('')
    const [sport, setSport] = useState('')
    const [limit, setLimit] = useState(pageSize)
    const [selectedId, setSelected] = useState<string | null>(null)
    const selected = items.find(item => item.id === selectedId)
    const [detail,setDetail]=useState<NormalizedActivity>()
    useEffect(()=>{
        if(!selectedId||demo)return
        let active=true
        workout(viewer,selectedId,group).then(x=>{if(active)setDetail(x)}).catch(()=>{if(active)setSelected(null)})
        return ()=>{active=false}
    },[viewer,selectedId,group,demo,items])
    const opener = useRef<HTMLButtonElement>(null)
    const body = useRef<HTMLTableSectionElement>(null)
    const roster = new Map(athletes.map(person => [person.id, person]))
    const matches = items.filter(item => (!athlete || athlete === item.athleteId) && (!sport || sport === item.sport))

    function filters(nextAthlete: string, nextSport: string) {
        setAthlete(nextAthlete)
        setSport(nextSport)
        setLimit(pageSize)
    }

    function showMore() {
        setLimit(limit + pageSize)
        requestAnimationFrame(() => body.current?.rows[limit]?.querySelector('button')?.focus())
    }

    function close() {
        setDetail(undefined)
        setSelected(null)
        requestAnimationFrame(() => opener.current?.focus({ preventScroll: true }))
    }

    return <section aria-labelledby="activities-title">
        <div className="between mb-4 flex-wrap gap-3">
            <h2 id="activities-title">Recent activities</h2>
            <div className="flex w-full gap-2 sm:w-auto">
                {athletes.length > 1 && <select aria-label="Filter by athlete" className="min-w-0 flex-1 sm:flex-none"
                    value={athlete} onChange={e => filters(e.target.value, sport)}>
                    <option value="">All athletes</option>
                    {athletes.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
                </select>}
                <select aria-label="Filter by sport" className="min-w-0 flex-1 sm:flex-none"
                    value={sport} onChange={e => filters(athlete, e.target.value)}>
                    <option value="">All sports</option>
                    {SportSchema.options.map(key => <option key={key} value={key}>{sportInfo[key][0]}</option>)}
                </select>
            </div>
        </div>
        {matches.length === 0 ? <div className="empty">
            {athlete || sport ? <>No activities match your filters.
                <button className="text-btn" onClick={() => filters('', '')}>Clear filters</button>
            </> : 'No activities in this period.'}
        </div> : <table className="block w-full text-left text-sm tabular-nums md:table">
            <thead className="hidden text-[var(--muted)] md:table-header-group">
                <tr className="[&>th]:pb-2 [&>th]:font-medium">
                    <th>Activity</th><th>Athlete</th><th>Date</th>
                    <th className="text-right">Distance</th><th className="text-right">Duration</th>
                    <th className="text-right">Avg. pace</th><th aria-label="Open activity" />
                </tr>
            </thead>
            <tbody ref={body} className="block md:table-row-group">
                {matches.slice(0, limit).map(item => {
                    const person = roster.get(item.athleteId)!
                    const day = formatDay(localDay(item))
                    return <tr key={item.id} className="relative grid grid-cols-6 items-center gap-y-2 border-t border-[var(--line)] py-3 hover:bg-[var(--soft)] md:table-row">
                        <td className="col-span-3 font-medium md:py-4">
                            <button aria-haspopup="dialog" aria-label={`${sportInfo[item.sport][0]} · ${person.name} · ${day}`}
                                className="after:absolute after:inset-0" onClick={event => {
                                    opener.current = event.currentTarget
                                    setSelected(item.id)
                                }}>
                                <SportLabel sport={item.sport} />
                            </button>
                            <span className="block pl-[26px] text-[var(--muted)] md:hidden">{day}</span>
                        </td>
                        <td className="col-span-3">
                            <span className="flex items-center justify-end gap-2 md:justify-start">
                                <Avatar person={person} />{person.name}
                            </span>
                        </td>
                        <td className="hidden text-[var(--muted)] md:table-cell">{day}</td>
                        <td className="col-span-2 md:text-right">{item.sport === 'strength' ? '—' : lengthText(item.distanceM, unit)}</td>
                        <td className="col-span-2 text-center md:text-right">{duration(item.durationSec)}</td>
                        <td className="col-span-2 text-right">{averagePace(item, unit) ?? '—'}</td>
                        <td className="hidden w-9 text-[var(--muted)] md:table-cell"><ChevronRight size={16} className="ml-auto" /></td>
                    </tr>
                })}
            </tbody>
        </table>}
        {matches.length > limit && <div className="mt-4 text-center">
            <button className="text-btn" onClick={showMore}>Show more activities</button>
        </div>}
        {selected && <Workout item={detail?.id===selected.id?detail:selected} person={roster.get(selected.athleteId)!} unit={unit} close={close} />}
    </section>
}
