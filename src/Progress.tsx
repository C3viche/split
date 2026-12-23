import { useCallback, useEffect, useState } from 'react'
import type { Progress as ProgressData } from './analysis/progress'
import { profiles, type Discipline } from './analysis/sports'
import { loadProgress } from './client'
import type { Athlete } from './data'
import { GroupSection, type Member } from './Group'
import type { Unit } from './metrics'
import { compareLimit, toggleSlot, usePeers } from './peers'
import { ProgressCards, type Peer } from './progressCards'
import type { Range } from './trends'
import { Avatar, color, formatDay, Segments } from './ui'
import './progress.css'

type Loader = typeof loadProgress

const ranges = [['1M', '1M'], ['6M', '6M'], ['1Y', '1Y'], ['3Y', '3Y']] as const
/** Sports with estimates of their own are worth switching to. */
const estimated = (Object.keys(profiles) as Discipline[]).filter(d => profiles[d].vo2max || profiles[d].thresholdSpeed)

const blocksKey = 'split.blocks'
const noSlots: (string | null)[] = Array(compareLimit).fill(null)

/** Whether to draw training blocks, remembered in this browser. */
function useBlocks() {
    const [on, setOn] = useState(() => {
        try { return localStorage.getItem(blocksKey) !== 'off' } catch { return true }
    })
    const toggle = () => {
        setOn(!on)
        try { localStorage.setItem(blocksKey, on ? 'off' : 'on') } catch { /* Private browsing: this visit only. */ }
    }
    return [on, toggle] as const
}

/** Loads one athlete's series and keeps it fresh. Another athlete's data is never shown in its place. */
function useSeries(load: Loader | undefined, viewer: string, athlete: string, group: string | undefined, sport: Discipline) {
    const [result, setResult] = useState<{key: string, progress?: ProgressData}>()
    const [attempt, setAttempt] = useState(0)
    const key = JSON.stringify([viewer, athlete, group, sport])
    useEffect(() => {
        if (!load) return
        let latest = 0
        let active = true
        const refresh = () => {
            const request = ++latest
            const settle = (progress?: ProgressData) => {
                if (active && request === latest) setResult({key, progress})
            }
            // A failed refresh drops the data: access may have been withdrawn.
            load(viewer, athlete, group, sport).then(settle, () => settle())
        }
        refresh()
        window.addEventListener('focus', refresh)
        window.addEventListener('split-refresh', refresh)
        return () => {
            active = false
            window.removeEventListener('focus', refresh)
            window.removeEventListener('split-refresh', refresh)
        }
    }, [load, viewer, athlete, group, sport, key, attempt])
    const current = result?.key === key ? result : undefined
    const retry = useCallback(() => {
        setResult(undefined)
        setAttempt(n => n + 1)
    }, [])
    return {progress: current?.progress, failed: !!current && !current.progress, retry}
}

/** The sports this athlete has distance in, when there is more than one worth choosing between. */
function useSports(load: Loader | undefined, viewer: string, athlete: string, group: string | undefined): Discipline[] {
    const [found, setFound] = useState<{key: string, sports: Discipline[]}>()
    const key = JSON.stringify([viewer, athlete, group])
    useEffect(() => {
        if (!load || estimated.length < 2) return
        let active = true
        void Promise.all(estimated.map(sport => load(viewer, athlete, group, sport).then(
            // A member may hold mileage back and still have estimates for a sport.
            progress => progress.weeks.some(week => week.distanceM || week.threshold || week.lt1 || week.predictionSec)
                ? [sport] : [], () => [],
        ))).then(sports => { if (active) setFound({key, sports: sports.flat()}) })
        return () => { active = false }
    }, [load, viewer, athlete, group, key])
    return found?.key === key && found.sports.length > 1 ? found.sports : []
}

function Loading() {
    return <div role="status">
        <span className="sr-only">Loading trends…</span>
        <div className="card-grid progress-grid primary-grid" aria-hidden="true">
            {[true, true, false, false].map((wide, i) => <div key={i} className={wide ? 'card wide skeleton' : 'card skeleton'}>
                <span/><span/><span/>
            </div>)}
        </div>
    </div>
}

export function Progress({viewer, group, athletes, unit, demo, loader}: {
    viewer: string
    group?: string
    /** The viewer first, then group members who share whole workouts. */
    athletes: Athlete[]
    unit: Unit
    demo: boolean
    /** Where the series come from. Demo mode has no server, so it needs one passed in. */
    loader?: Loader
}) {
    const [chosen, setChosen] = useState(viewer)
    const [sport, setSport] = useState<Discipline>('run')
    const [range, setRange] = useState<Range>('6M')
    const [blocksOn, toggleBlocks] = useBlocks()
    // A group change or withdrawn access falls back to the viewer.
    const athlete = athletes.find(person => person.id === chosen) ?? athletes.find(person => person.id === viewer)
    const athleteId = athlete?.id ?? viewer
    const own = athleteId === viewer
    const load = loader ?? (demo ? undefined : loadProgress)
    const sports = useSports(load, viewer, athleteId, group)
    const {progress, failed, retry} = useSeries(load, viewer, athleteId, group, sport)
    const firstName = athlete?.name.split(' ')[0]

    // The group is compared on the viewer's own page, and asked for once their own trends are in.
    const others = athletes.filter(person => person.id !== viewer)
    const {entries, retry: retryPeers} = usePeers(load, viewer, group, sport,
        own && progress ? others.map(person => person.id) : [])
    // Only listed athletes are read back, so a peer's data goes with them.
    const members: Member[] = own && athlete && progress ? [{person: athlete, state: progress},
        ...others.map(person => ({person, state: entries.get(person.id) ?? 'loading' as const}))] : []
    const [selection, setSelection] = useState({scope: '', slots: noSlots})
    const scope = JSON.stringify([viewer, group])
    const loaded = new Map(members.slice(1).flatMap(({person, state}) =>
        typeof state === 'object' ? [[person.id, {person, progress: state}]] : []))
    // A choice made in another group, or of someone no longer shared, does not count.
    const held = (chosen: typeof selection) => (chosen.scope === scope ? chosen.slots : noSlots)
        .map(id => id && loaded.has(id) ? id : null)
    const slots = held(selection)
    const peers: Peer[] = slots.flatMap((id, slot) => id ? [{...loaded.get(id)!, slot}] : [])

    return <div className="progress-page">
        <div className="progress-title">
            <h1>{own ? 'My progress' : firstName + '’s progress'}</h1>
            <p className="date">
                {profiles[sport].label}{progress && ` · through ${formatDay(progress.today, {month: 'short', day: 'numeric', year: 'numeric'})}`}
            </p>
        </div>
        <div className="progress-tools">
            {athletes.length > 1 && <div className="keys" role="group" aria-label="Athlete">
                {athletes.map(person => <button key={person.id} type="button" aria-pressed={person.id === athleteId}
                    style={{color: person.id === athleteId ? color(person) : undefined}} onClick={() => setChosen(person.id)}>
                    <Avatar person={person}/><span>{person.id === viewer ? 'Me' : person.name.split(' ')[0]}</span>
                </button>)}
            </div>}
            <div className="progress-scope">
                {sports.length > 0 && <Segments label="Sport" options={sports.map(d => [d, profiles[d].label] as const)}
                    selected={sport} select={setSport}/>}
                <Segments label="Date range" options={ranges} selected={range} select={setRange}/>
            </div>
        </div>
        {!load ? <p className="progress-message">Trends need your own workouts, so the demo does not include them.</p>
            : failed ? <div className="progress-message" role="alert">
                <p>Couldn’t load {own ? 'your' : firstName + '’s'} trends. Check your connection, then try again.</p>
                <button type="button" className="text-btn" onClick={retry}>Try again</button>
            </div>
                : !progress ? <Loading/>
                    : <>
                        {progress.earliest === null && <p className="progress-message">
                            {own ? 'No workouts yet. Connect a watch or upload a file from the overview, and your trends start here.'
                                : progress.hidden.length ? `No trends from ${firstName} to show yet.`
                                    : `${firstName} has no workouts yet.`}
                        </p>}
                        <ProgressCards key={athleteId + sport} progress={progress} unit={unit} own={own}
                            name={athlete?.name ?? 'This athlete'} range={range} blocksOn={blocksOn} toggleBlocks={toggleBlocks}
                            peers={peers} group={own && <GroupSection members={members} unit={unit} slots={slots}
                                retry={retryPeers}
                                toggle={id => setSelection(last => ({scope, slots: toggleSlot(held(last), id)}))}/>}/>
                    </>}
    </div>
}
