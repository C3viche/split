import { ArrowRight, FlaskConical } from 'lucide-react'
import { useEffect, useState, type ComponentProps, type CSSProperties, type ReactNode } from 'react'
import { ProgressArranged, useArranged } from './arrangement'
import { profiles, type Discipline } from './analysis/sports'
import { loadProgress } from './client'
import type { Athlete } from './data'
import { GroupSection, type Member } from './Group'
import { MemberGoals } from './Goals'
import type { Unit } from './metrics'
import { compareLimit, toggleSlot, usePeers } from './peers'
import { PickedDay, pickedDay } from './pickedDay'
import { RaceRoad } from './RaceRoad'
import { useSeries, withOlder, type Loader } from './series'
import { ProgressWithLab, type LabLoader } from './labCards'
import type { Peer } from './progressCards'
import type { Range } from './trends'
import { Avatar, color, formatDay, Segments, useRemembered } from './ui'
import './progress.css'

const ranges = [
    ['1M', '1M'],
    ['6M', '6M'],
    ['1Y', '1Y'],
    ['3Y', '3Y'],
    ['All', 'All'],
] as const
/** Sports with estimates of their own are worth switching to. */
const estimated = (Object.keys(profiles) as Discipline[]).filter(d => profiles[d].vo2max || profiles[d].thresholdSpeed)

const noSlots: (string | null)[] = Array.from({ length: compareLimit }, () => null)

/** The sports this athlete has distance in, when there is more than one worth choosing between. */
function useSports(load: Loader | undefined, viewer: string, athlete: string, group: string | undefined): Discipline[] {
    const [found, setFound] = useState<{ key: string; sports: Discipline[] }>()
    const key = JSON.stringify([viewer, athlete, group])
    useEffect(() => {
        if (!load || estimated.length < 2) return
        let active = true
        void Promise.all(
            estimated.map(sport =>
                load(viewer, athlete, group, sport).then(
                    // A member may hold mileage back and still have estimates for a sport.
                    progress =>
                        progress.weeks.some(week => week.distanceM || week.threshold || week.lt1 || week.predictionSec) ? [sport] : [],
                    () => [],
                ),
            ),
        ).then(sports => {
            if (active) setFound({ key, sports: sports.flat() })
        })
        return () => {
            active = false
        }
    }, [load, viewer, athlete, group, key])
    return found?.key === key && found.sports.length > 1 ? found.sports : []
}

function Loading() {
    return (
        <div role="status">
            <span className="sr-only">Loading trends…</span>
            <div className="open-grid" aria-hidden="true">
                {[4, 2, 4, 2].map((wide, i) => (
                    <div key={i} className="open-cell skeleton" style={{ '--wide': wide, '--pair': 1 } as CSSProperties}>
                        <span />
                        <span />
                        <span />
                    </div>
                ))}
            </div>
        </div>
    )
}

/** Who the page is about cannot change while its cards are being arranged. */
function WhileStill({ children, ...rest }: ComponentProps<'div'>) {
    return (
        <div {...rest} inert={!!useArranged().editing}>
            {children}
        </div>
    )
}

export function Progress({
    viewer,
    group,
    athletes,
    unit,
    demo,
    loader,
    labLoader,
    edit,
    back,
}: {
    viewer: string
    group?: string
    /** The viewer first, then group members who share whole workouts. */
    athletes: Athlete[]
    unit: Unit
    demo: boolean
    /** Where the series come from. Demo mode has no server, so it needs one passed in. */
    loader?: Loader
    /** The same for cards added from the Lab. */
    labLoader?: LabLoader
    /** Starts arranging the cards. It is offered on the viewer's own page. */
    edit?: ReactNode
    /** The way back, which sits on the colored top. */
    back?: ReactNode
}) {
    const [chosen, setChosen] = useState(viewer)
    const [sport, setSport] = useState<Discipline>('run')
    const [{ range, before }, setRange] = useState<{ range: Range; before: Range }>({ range: '6M', before: '6M' })
    const [blocksOn, toggleBlocks] = useRemembered('split.blocks')
    // A group change or withdrawn access falls back to the viewer.
    const athlete = athletes.find(person => person.id === chosen) ?? athletes.find(person => person.id === viewer)
    const athleteId = athlete?.id ?? viewer
    const own = athleteId === viewer
    const load = loader ?? (demo ? undefined : loadProgress)
    const sports = useSports(load, viewer, athleteId, group)
    // Many years take longer, so they wait until they are asked for, and the usual ones are shown meanwhile.
    const all = range === 'All'
    const usual = useSeries(load, viewer, athleteId, group, sport)
    const past = useSeries(all ? load : undefined, viewer, athleteId, group, sport, true)
    const { failed, retry } = usual
    const { progress, older } = withOlder(usual, past, all)
    // The page is redrawn once, when the older years are in, and not also for what there is of them already.
    const drawn = older === 'loading' ? before : range
    const firstName = athlete?.name.split(' ')[0]

    // The group is compared on the viewer's own page, and asked for once their own trends are in.
    const others = athletes.filter(person => person.id !== viewer)
    const { entries, retry: retryPeers } = usePeers(load, viewer, group, sport, own && progress ? others.map(person => person.id) : [])
    // Only listed athletes are read back, so a peer's data goes with them.
    const members: Member[] =
        own && athlete && progress
            ? [
                  { person: athlete, state: progress },
                  ...others.map(person => ({ person, state: entries.get(person.id) ?? ('loading' as const) })),
              ]
            : []
    const [selection, setSelection] = useState({ scope: '', slots: noSlots })
    const scope = JSON.stringify([viewer, group])
    const loaded = new Map(
        members.slice(1).flatMap(({ person, state }) => (typeof state === 'object' ? [[person.id, { person, progress: state }]] : [])),
    )
    // A choice made in another group, or of someone no longer shared, does not count.
    const held = (chosen: typeof selection) =>
        (chosen.scope === scope ? chosen.slots : noSlots).map(id => (id && loaded.has(id) ? id : null))
    const slots = held(selection)
    const { entries: pasts } = usePeers(all ? load : undefined, viewer, group, sport, all ? slots.filter(id => id !== null) : [], true)
    const peers: Peer[] = slots.flatMap((id, slot) => {
        const peer = id && loaded.get(id)
        if (!peer) return []
        const past = pasts.get(id)
        return [{ ...peer, ...(typeof past === 'object' && { progress: past }), slot }]
    })

    const [picked] = useState(() => pickedDay())
    const title = own ? 'My progress' : firstName + '’s progress'
    const blocks = { on: blocksOn, toggle: toggleBlocks }
    const shade = (athlete?.colorIndex ?? 0) % 6

    return (
        <ProgressArranged>
            <PickedDay value={picked}>
                <div
                    className="progress-page"
                    style={{ '--field': `var(--field-${shade})`, '--mine': `var(--athlete-${shade})` } as CSSProperties}
                >
                    <div className="field">
                        <div className="wrap field-row">
                            {back}
                            {progress && (
                                <p className="date" role="status">
                                    {older === 'loading' ? (
                                        'Loading older years…'
                                    ) : older === 'failed' ? (
                                        <>
                                            Older years didn’t load.{' '}
                                            <button type="button" className="text-btn" onClick={past.retry}>
                                                Try again
                                            </button>
                                        </>
                                    ) : (
                                        `${profiles[sport].label} · through ${formatDay(progress.today, { month: 'short', day: 'numeric', year: 'numeric' })}`
                                    )}
                                </p>
                            )}
                        </div>
                    </div>
                    {/* It keeps the color while it is pinned, and so says whose page this is. */}
                    <div className="progress-tools field">
                        <div className="wrap">
                            {athletes.length > 1 && (
                                <WhileStill className="keys" role="group" aria-label="Athlete">
                                    {athletes.map(person => (
                                        <button
                                            key={person.id}
                                            type="button"
                                            aria-pressed={person.id === athleteId}
                                            style={{ '--tone': color(person) } as CSSProperties}
                                            onClick={() => {
                                                picked.pick(null, '')
                                                setChosen(person.id)
                                            }}
                                        >
                                            <Avatar person={person} />
                                            <span>{person.id === viewer ? 'Me' : person.name.split(' ')[0]}</span>
                                        </button>
                                    ))}
                                </WhileStill>
                            )}
                            <div className="progress-scope">
                                {sports.length > 0 && (
                                    <Segments
                                        label="Sport"
                                        options={sports.map(d => [d, profiles[d].label] as const)}
                                        selected={sport}
                                        select={setSport}
                                    />
                                )}
                                <Segments
                                    label="Date range"
                                    options={ranges}
                                    selected={range}
                                    select={next => next !== range && setRange({ range: next, before: range })}
                                />
                                {own && progress && progress.earliest !== null && edit}
                            </div>
                        </div>
                    </div>
                    <RaceRoad
                        title={title}
                        progress={progress}
                        failed={failed || !load}
                        unit={unit}
                        own={own}
                        range={drawn}
                        blocks={blocks}
                        roadless={!own && !!athlete?.hidden?.includes('mileage')}
                    />
                    <div className="wrap progress-body">
                        {!load ? (
                            <p className="progress-message">Trends need your own workouts, so the demo does not include them.</p>
                        ) : failed ? (
                            <div className="progress-message" role="alert">
                                <p>Couldn’t load {own ? 'your' : firstName + '’s'} trends. Check your connection, then try again.</p>
                                <button type="button" className="text-btn" onClick={retry}>
                                    Try again
                                </button>
                            </div>
                        ) : !progress ? (
                            <Loading />
                        ) : (
                            <>
                                {progress.earliest === null && (
                                    <p className="progress-message">
                                        {own
                                            ? 'No workouts yet. Connect a watch or upload a file from the overview, and your trends start here.'
                                            : progress.hidden.length
                                              ? `No trends from ${firstName} to show yet.`
                                              : `${firstName} has no workouts yet.`}
                                    </p>
                                )}
                                {!own && !demo && (
                                    <MemberGoals
                                        viewer={viewer}
                                        athlete={athleteId}
                                        name={firstName ?? 'This athlete'}
                                        group={group}
                                        unit={unit}
                                        today={progress.today}
                                    />
                                )}
                                {own && progress.earliest !== null && (
                                    <p className="lab-link">
                                        <a href="#lab">
                                            <FlaskConical size={17} aria-hidden="true" />
                                            See all stats in the Lab
                                            <ArrowRight size={16} aria-hidden="true" />
                                        </a>
                                    </p>
                                )}
                                <ProgressWithLab
                                    viewer={viewer}
                                    load={labLoader}
                                    key={athleteId + sport}
                                    progress={progress}
                                    unit={unit}
                                    own={own}
                                    name={athlete?.name ?? 'This athlete'}
                                    range={drawn}
                                    blocksOn={blocksOn}
                                    toggleBlocks={toggleBlocks}
                                    peers={peers}
                                    group={
                                        own && (
                                            <GroupSection
                                                members={members}
                                                unit={unit}
                                                slots={slots}
                                                retry={retryPeers}
                                                toggle={id => setSelection(last => ({ scope, slots: toggleSlot(held(last), id) }))}
                                            />
                                        )
                                    }
                                />
                            </>
                        )}
                    </div>
                </div>
            </PickedDay>
        </ProgressArranged>
    )
}
