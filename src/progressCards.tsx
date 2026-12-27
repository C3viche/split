/** The Progress page's cards. They all draw with the chart in progressChart.tsx. */
import { useState, type ReactNode } from 'react'
import { Layers, X } from 'lucide-react'
import { useArranged } from './arrangement'
import { CardGrid } from './CardGrid'
import type { Progress, Week } from './analysis/progress'
import { profiles } from './analysis/sports'
import { MetricCard, RangeStrip } from './cards'
import { metric } from './chartTheme'
import type { Athlete, Category } from './data'
import { change as changeCard, progressBoard, type LabCard, type ProgressCard } from './layout'
import { distance, duration, shift, type Unit } from './metrics'
import { color, formatDay, gain, lengthText, Segments } from './ui'
import { maxHrLink } from './MaxHr'
import { MethodLink, type Explained } from './MethodLink'
import { methodFor, subjectOf, type Estimate, type MethodId, type Subject } from './methods'
import { shortName, Swatch } from './Group'
import { cycle, one, tone, TimeChart, type Mark } from './progressChart'
import {
    blockSpans,
    change,
    changeSentence,
    hoursMinutes,
    hourTick,
    inRange,
    metersIn,
    needsYear,
    lacksMax,
    noEstimate,
    noThreshold,
    paceScale,
    predictionChange,
    rollingAverage,
    since,
    thresholdChange,
    volumeChange,
    vo2Change,
    weekPoints,
    zoneNames,
    type Range,
    type TrendPoint,
} from './trends'

/** A group member drawn beside the viewer. */
export interface Peer {
    person: Athlete
    progress: Progress
    slot: number
}

interface Context {
    progress: Progress
    unit: Unit
    own: boolean
    /** The athlete's numbers that a card's method may show. */
    subject: Subject
    name: string
    range: Range
    weeks: Week[]
    /** The weeks and days in the chosen range. */
    shownWeeks: Week[]
    shownDays: Progress['days']
    peers: (Peer & { short: string })[]
}

/** Each chosen peer's line over the viewer's weeks. Weeks they have nothing for stay blank. */
function peerMarks(context: Context, series: (progress: Progress) => TrendPoint[], format: Mark<Week>['format']): Mark<Week>[] {
    return context.peers.map(({ person, progress, slot, short }) => {
        const values = new Map(series(progress).map(point => [point.day, point.value]))
        return { name: short, kind: 'line', color: color(person), peer: slot, value: (week: Week) => values.get(week.week) ?? null, format }
    })
}

const dayName = (context: Context, day: string) =>
    formatDay(day, { month: 'short', day: 'numeric', ...(needsYear(context.range) ? { year: 'numeric' as const } : {}) })
const weekName = (context: Context, week: string) =>
    shift(week, 6) >= context.progress.today ? 'This week so far' : 'Week of ' + dayName(context, week)

/** The same week inside a sentence. */
const pastWeek = (context: Context, week: string) => weekName(context, week).replace(/^W/, 'w')

/** The last item that has a value. */
function lastKnown<T>(items: T[], value: (item: T) => number | null) {
    for (const [i, item] of [...items.entries()].reverse()) {
        const found = value(item)
        if (found !== null) return { item, value: found, current: i === items.length - 1 }
    }
}

/** Whether the athlete on this page holds something back from the viewer. */
const hides = (context: Context, category: Category) => context.progress.hidden.includes(category)

const explain = ({ subject }: Context, id: MethodId): Explained => ({ id, subject })
/** Null for a sport that has no such estimate yet. */
function explainEstimate(context: Context, estimate: Estimate): Explained {
    const id = methodFor(context.progress.discipline, estimate)
    return id && explain(context, id)
}

/** What a card says when it has nothing to show. On Progress it gives up its room and is named at the end. */
interface Blank {
    label: string
    text: string
    method: Explained
    action?: ReactNode
    /** The athlete holds it back, which nothing here can fill. */
    unshared?: boolean
}
const unsharedBlank = (context: Context, label: string, what: string): Blank => ({
    label,
    method: null,
    unshared: true,
    text: `${context.name} does not share ${what}.`,
})
/** The overview keeps the place of a blank card. */
function BlankCard({ label, text, method }: Blank) {
    return <MetricCard label={label} method={method} value={null} empty={text} />
}

function weekChart(context: Context) {
    return {
        rows: context.shownWeeks,
        day: (week: Week) => week.week,
        through: (week: Week) => shift(week.week, 6),
        open: (week: Week) => shift(week.week, 6) > context.progress.today,
        when: (week: Week) => weekName(context, week.week),
    }
}
function dayChart(context: Context) {
    return {
        rows: context.shownDays,
        day: (day: Progress['days'][number]) => day.day,
        through: (day: Progress['days'][number]) => day.day,
        when: (day: Progress['days'][number]) => dayName(context, day.day),
    }
}

function SettingsLink({ to = '#settings/goals', children }: { to?: string; children: ReactNode }) {
    return (
        <a className="card-link" href={to}>
            {children}
        </a>
    )
}

// Resting HR is personal, so it stays with the page. The other comparisons are in trends.

function restingChange(context: Context) {
    return {
        points: context.progress.days.map(d => ({ day: d.day, value: d.restingHr7 })),
        o: {
            name: 'Resting HR',
            weeks: since,
            better: 'lower' as const,
            format: (d: number) => Math.round(d) + ' bpm',
            words: ['lower', 'higher'] as const,
        },
    }
}

/** Which markers moved over the last weeks. Only those with both ends known. */
function markersOf(context: Context) {
    const { progress, unit } = context
    return [
        { ...predictionChange(progress), judged: true },
        { ...thresholdChange(progress, unit), judged: true },
        { ...vo2Change(progress), judged: true },
        { ...restingChange(context), judged: true },
        // More distance is not by itself better.
        { ...volumeChange(progress, unit), judged: false },
    ].flatMap(({ points, o, judged }) => {
        const delta = change(points, o.weeks)
        if (delta === undefined) return []
        const size = o.format(Math.abs(delta))
        const steady = size === o.format(0)
        const improved = (o.better === 'lower') === delta < 0
        const [good, bad] = ('words' in o ? o.words : undefined) ?? ['higher', 'lower']
        return [
            {
                name: o.name,
                text: steady ? 'Unchanged' : size + ' ' + (improved ? good : bad),
                verdict: !judged ? null : steady ? 'Steady' : improved ? 'Improving' : 'Slipping',
            },
        ]
    })
}

function Markers({ items }: { items: ReturnType<typeof markersOf> }) {
    return (
        <section className="markers" aria-label={`Change over ${since} weeks`}>
            <h2 className="micro">Since {since} weeks ago</h2>
            <ul>
                {items.map(item => (
                    <li key={item.name}>
                        <span className="marker-name">{item.name}</span>
                        <b>{item.text}</b>
                        {item.verdict && (
                            <span className="verdict" data-verdict={item.verdict}>
                                {item.verdict}
                            </span>
                        )}
                    </li>
                ))}
            </ul>
            <MethodLink id="change" about={`change over ${since} weeks`} />
        </section>
    )
}

const hardOnly = ({ progress }: Context) =>
    `Each week uses hard ${progress.discipline === 'swim' ? 'swims' : 'runs'} from the 90 days before it.`

/** Why an estimate is blank and what would fill it. Easy running never does. */
function needsHardRun({ progress, own }: Context, blank: string, efforts: string) {
    const workout = progress.discipline === 'swim' ? 'swim' : 'run'
    if (lacksMax(progress))
        return (
            'Needs a max heart rate, to tell hard running from easy.' +
            (own ? ` Enter yours, record two hard runs with heart rate, or mark a ${workout} as a race.` : '')
        )
    const floor = progress.weeks.at(-1)?.thresholdHrLow
    return `${blank}. Needs ${efforts}${floor ? `, averaging ${floor} bpm or more, or marked as a race` : ''}.`
}

/** Zones and load need a max too, but no hard running. */
const untilMax = (progress: Progress) => (lacksMax(progress) ? ', once two of them agree on a max heart rate.' : '.')

/** Asks the athlete to confirm an estimated max, which looks right even when it is far too low. */
function MaxNote({ progress, own }: Context) {
    if (!own || progress.maxHrSource !== 'EST' || !profiles[progress.discipline].thresholdSpeed) return null
    return (
        <p className="max-note">
            Threshold and race estimates use a max heart rate of <b>{progress.maxHr} bpm</b>, taken from your workouts. They are wrong if
            you have not run hard in the past year. <SettingsLink to={maxHrLink}>Confirm your max</SettingsLink>
        </p>
    )
}

function PredictionChart({ context }: { context: Context }) {
    const goal = context.progress.goal
    return (
        <TimeChart
            label={`Predicted ${goal?.event ?? 'race'} time by week`}
            {...weekChart(context)}
            time
            reversed
            span={300}
            tick={duration}
            caption={'Faster is higher. ' + hardOnly(context)}
            missing={() => noEstimate(context.progress)}
            reference={goal?.targetSec && goal.target ? { at: goal.targetSec, label: 'Target ' + goal.target } : undefined}
            marks={[{ name: 'Predicted time', kind: 'line', color: metric.pace, value: w => w.predictionSec, format: one(duration) }]}
        />
    )
}

const predictedLabel = 'Predicted finish'
const predicted = (context: Context) => lastKnown(context.weeks, w => w.predictionSec)

function predictedBlank(context: Context): Blank | undefined {
    const { progress, own, name } = context
    const { goal } = progress,
        profile = profiles[progress.discipline]
    const raceHidden = hides(context, 'goal')
    if (hides(context, 'predictions'))
        return unsharedBlank(context, predictedLabel, raceHidden ? 'a goal or race predictions' : 'race predictions')
    if (predicted(context)) return undefined
    const blank = { label: predictedLabel, method: explainEstimate(context, 'prediction') }
    if (raceHidden) return { ...blank, text: `${name} does not share a goal, and there is no predicted time.` }
    if (!goal?.event)
        return {
            ...blank,
            action: own && <SettingsLink>Set a goal</SettingsLink>,
            text: own ? 'Add a race to your goal to follow your predicted time against its target.' : name + ' has no race goal.',
        }
    const sport = goal.sport ?? 'run'
    if (sport !== progress.discipline)
        return {
            ...blank,
            text: `${own ? 'Your' : name + '’s'} main race is a ${sport}, so ${profile.label.toLowerCase()} does not predict it.`,
        }
    return {
        ...blank,
        text:
            goal.raceDistanceM === null
                ? (own
                      ? 'Add the race distance in Settings to see an estimated finish time.'
                      : 'No finish time estimate without a race distance.') + ' Obstacle races have none.'
                : profile.predictExponent
                  ? needsHardRun(
                        context,
                        noEstimate(progress),
                        `${progress.discipline === 'swim' ? 'a swim' : 'an outdoor run'} with a hard stretch of 10 minutes or more`,
                    )
                  : `Finish times are not estimated for ${profile.label.toLowerCase()} yet.`,
    }
}

function PredictedCard({ context }: { context: Context }) {
    const { progress } = context
    const { goal } = progress
    const known = predicted(context)!
    const gap = goal?.targetSec ? known.value - goal.targetSec : undefined
    const { points, o } = predictionChange(progress)
    // A ticked prediction is shown even when the race it is for is not.
    const sentence = hides(context, 'goal')
        ? 'Predicted finish time. The race is not shared.'
        : !known.current
          ? `${noEstimate(progress)}. Predicted from the ${pastWeek(context, known.item.week)}.`
          : (changeSentence(points, o) ?? `Predicted ${goal?.event ?? 'race'} finish time from recent hard runs`) + '.'
    const against =
        gap === undefined
            ? ''
            : Math.abs(gap) < 1
              ? ' On target.'
              : ` ${duration(Math.abs(gap))} ${gap > 0 ? 'slower' : 'faster'} than target.`

    return (
        <MetricCard
            label={predictedLabel}
            method={explainEstimate(context, 'prediction')}
            badge="EST"
            value={duration(known.value)}
            sentence={sentence + against}
        >
            <div className="card-body">
                <PredictionChart context={context} />
            </div>
        </MetricCard>
    )
}

export function BlocksToggle({ on, toggle }: Blocks) {
    return (
        <button type="button" className="toggle" aria-pressed={on} onClick={toggle}>
            <Layers size={14} aria-hidden="true" />
            Blocks
        </button>
    )
}

export interface Blocks {
    on: boolean
    toggle: () => void
}

/** The block key, the toggle and the hint that mileage and climbing share. */
function blockParts(context: Context, blocks: Blocks) {
    const { progress } = context
    return {
        actions: progress.blocks.length > 0 && <BlocksToggle {...blocks} />,
        spans: blocks.on
            ? blockSpans(
                  progress.blocks,
                  context.shownWeeks.map(w => w.week),
              )
            : [],
    }
}

function mileageBlank(context: Context): Blank | undefined {
    const label = 'Mileage history',
        sport = profiles[context.progress.discipline].label.toLowerCase()
    return hides(context, 'mileage')
        ? unsharedBlank(context, label, 'mileage')
        : lastKnown(context.weeks, w => w.distanceM)
          ? undefined
          : {
                label,
                method: explain(context, 'mileage'),
                text: `Weekly distance appears here once there are ${sport} workouts with distance.`,
            }
}

function MileageCard({
    context,
    blocks,
    more,
}: {
    context: Context
    /** Left out on the overview, where blocks cannot be shown or marked. */
    blocks?: Blocks
    more?: ReactNode
}) {
    const { progress, unit, own, weeks } = context
    const blank = mileageBlank(context)
    if (blank) return <BlankCard {...blank} />

    const { actions, spans } = blocks ? blockParts(context, blocks) : { actions: more, spans: [] }
    const now = weeks.at(-1)!
    const { points, o } = volumeChange(progress, unit)
    const average = points.at(-1)?.value
    const written = (meters: number) => (meters / metersIn[unit]).toFixed(1) + ' ' + unit
    const thisWeek =
        now.distanceM === null
            ? 'No distance recorded this week.'
            : average == null
              ? 'This week so far.'
              : `${lengthText(now.distanceM, unit)} so far this week.`
    const changed = changeSentence(points, { ...o, name: '4-week average', words: ['more', 'less'] })
    const sentence = average == null ? thisWeek : `${changed ?? 'Average of the last four full weeks'}. ${thisWeek}`
    const headline = average != null ? written(average) : now.distanceM === null ? '—' : lengthText(now.distanceM, unit)
    const rolling = new Map(points.map(p => [p.day, p.value]))
    const goal = progress.goal?.weeklyDistanceM
    const compared = context.peers.length > 0
    const length = one(v => v.toFixed(1) + ' ' + unit)
    const converted = (series: TrendPoint[]) =>
        series.map(point => ({ day: point.day, value: point.value === null ? null : distance(point.value, unit) }))

    return (
        <MetricCard
            label="Mileage history"
            method={explain(context, 'mileage')}
            value={headline + (average == null ? '' : ' a week')}
            sentence={sentence}
            actions={actions}
        >
            <div className="card-body">
                <TimeChart
                    label="Weekly distance"
                    {...weekChart(context)}
                    spans={spans}
                    tick={v => String(v)}
                    missing={() => 'No distance recorded'}
                    caption={unit + ' per week' + (compared ? '. Lines are 4-week averages.' : '')}
                    reference={
                        goal
                            ? {
                                  at: distance(goal, unit),
                                  label: `Weekly goal ${distance(goal, unit).toLocaleString('en-US', { maximumFractionDigits: 1 })} ${unit}`,
                              }
                            : undefined
                    }
                    marks={[
                        {
                            name: compared ? 'Your week' : 'Week',
                            kind: 'bar',
                            faint: true,
                            color: metric.pace,
                            value: w => (w.distanceM === null ? null : distance(w.distanceM, unit)),
                            format: length,
                        },
                        {
                            name: compared ? 'You' : '4-week average',
                            kind: 'line',
                            color: metric.pace,
                            value: w => {
                                const v = rolling.get(w.week)
                                return v == null ? null : distance(v, unit)
                            },
                            format: length,
                        },
                        ...peerMarks(context, peer => converted(volumeChange(peer, unit).points), length),
                    ]}
                />
                {blocks && own && progress.blocks.length === 0 && (
                    <p className="card-note">
                        <SettingsLink>Mark training blocks</SettingsLink> to highlight them on this history.
                    </p>
                )}
            </div>
        </MetricCard>
    )
}

const metersInHeight = { km: 1, mi: 0.3048 }

function climbingBlank(context: Context): Blank | undefined {
    const label = 'Weekly climbing'
    return hides(context, 'mileage')
        ? unsharedBlank(context, label, 'mileage or climbing')
        : lastKnown(context.weeks, w => w.elevationM)
          ? undefined
          : {
                label,
                method: explain(context, 'climbing'),
                text: 'Workouts with elevation data, such as outdoor GPS recordings, will fill this.',
            }
}

function ClimbingCard({ context, blocks }: { context: Context; blocks: Blocks }) {
    const { unit, weeks } = context
    const { actions, spans } = blockParts(context, blocks)
    const now = weeks.at(-1)!
    const height = (meters: number) => gain(meters, unit)
    const points = rollingAverage(weeks, w => w.elevationM, context.progress.today)
    const average = points.at(-1)?.value
    const thisWeek =
        now.elevationM === null
            ? 'No elevation data for this week yet.'
            : average == null
              ? 'Gained this week so far.'
              : `${height(now.elevationM)} so far this week.`
    const changed = changeSentence(points, {
        name: '4-week average',
        weeks: since,
        better: 'higher',
        format: height,
        words: ['more', 'less'],
    })
    const sentence = average == null ? thisWeek : `${changed ?? 'Average of the last four full weeks'}. ${thisWeek}`
    const headline = average != null ? height(average) + ' a week' : now.elevationM === null ? '—' : height(now.elevationM)
    const suffix = unit === 'km' ? 'm' : 'ft'
    const compared = context.peers.length > 0
    const written = one(v => Math.round(v).toLocaleString('en-US') + ' ' + suffix)
    const inUnit = (meters: number | null) => (meters === null ? null : meters / metersInHeight[unit])
    const averaged = (series: Week[], today: string) =>
        rollingAverage(series, w => w.elevationM, today).map(point => ({ day: point.day, value: inUnit(point.value) }))
    const own = new Map(averaged(weeks, context.progress.today).map(point => [point.day, point.value]))

    return (
        <MetricCard label="Weekly climbing" method={explain(context, 'climbing')} value={headline} sentence={sentence} actions={actions}>
            <div className="card-body">
                <TimeChart
                    label="Weekly elevation gain"
                    small
                    {...weekChart(context)}
                    spans={spans}
                    tick={v => v.toLocaleString('en-US')}
                    missing={() => 'No elevation data'}
                    caption={suffix + ' gained per week' + (compared ? '. Lines are 4-week averages.' : '')}
                    marks={[
                        {
                            name: compared ? 'Your week' : 'Climbing',
                            kind: 'bar',
                            faint: compared,
                            color: metric.quiet,
                            value: w => inUnit(w.elevationM),
                            format: written,
                        },
                        ...(compared
                            ? [
                                  {
                                      name: 'You',
                                      kind: 'line' as const,
                                      color: metric.pace,
                                      value: (w: Week) => own.get(w.week) ?? null,
                                      format: written,
                                  },
                                  ...peerMarks(context, peer => averaged(peer.weeks, peer.today), written),
                              ]
                            : []),
                    ]}
                />
            </div>
        </MetricCard>
    )
}

/** LT1 for a viewer who may see it and not LT2. */
function Lt1Card({ context }: { context: Context }) {
    const { progress, unit, weeks } = context
    const scale = paceScale(profiles[progress.discipline], unit)
    const label = 'LT1 ' + scale.noun
    const known = lastKnown(weeks, w => w.lt1)!
    const hr = known.item.lt1Hr

    return (
        <MetricCard
            label={label}
            method={explain(context, 'lt1')}
            badge="EST"
            value={scale.format(scale.from(known.value))}
            sentence={`A rough estimate from the usual pace at ${hr === null ? 'the LT1 heart rate' : `about ${hr} bpm`}.`}
        >
            <div className="card-body">
                <TimeChart
                    label={label + ' by week'}
                    {...weekChart(context)}
                    reversed={scale.reversed}
                    time={scale.reversed}
                    tick={scale.tick}
                    span={scale.reversed ? 30 : 3}
                    missing={() => 'No estimate'}
                    marks={[
                        {
                            name: 'LT1',
                            kind: 'line',
                            color: metric.pace,
                            value: w => (w.lt1 === null ? null : scale.from(w.lt1)),
                            format: one(scale.format),
                        },
                    ]}
                />
            </div>
        </MetricCard>
    )
}

function thresholdBlank(context: Context): Blank | undefined {
    const { progress, own, weeks } = context
    const profile = profiles[progress.discipline],
        { noun } = paceScale(profile, context.unit)
    const label = 'Threshold ' + noun
    if (hides(context, 'lt2'))
        return hides(context, 'lt1')
            ? unsharedBlank(context, label, 'threshold estimates')
            : lastKnown(weeks, w => w.lt1)
              ? undefined
              : { label: 'LT1 ' + noun, method: explain(context, 'lt1'), text: 'No estimate of LT1 yet.' }
    return lastKnown(weeks, w => w.threshold)
        ? undefined
        : {
              label,
              method: explainEstimate(context, 'threshold'),
              action: own && lacksMax(progress) && profile.thresholdSpeed && <SettingsLink to={maxHrLink}>Set max heart rate</SettingsLink>,
              text: profile.thresholdSpeed
                  ? needsHardRun(
                        context,
                        noThreshold(progress),
                        'hard stretches of three lengths from 3 to 30 minutes, across two outdoor runs',
                    )
                  : `Threshold is not estimated for ${profile.label.toLowerCase()} yet.`,
          }
}

function ThresholdCard({ context }: { context: Context }) {
    const { progress, unit, weeks } = context
    const scale = paceScale(profiles[progress.discipline], unit)
    const label = 'Threshold ' + scale.noun
    if (hides(context, 'lt2')) return <Lt1Card context={context} />
    const known = lastKnown(weeks, w => w.threshold)!
    const { points, o } = thresholdChange(progress, unit)
    const now = weeks.at(-1)!
    const written = (mps: number) => scale.format(scale.from(mps))
    const sentence = known.current
        ? changeSentence(points, o)
        : `${noThreshold(progress)}. Last estimated in the ${pastWeek(context, known.item.week)}.`
    const band = (w: Week): [number, number] | null => {
        if (w.thresholdLow === null || w.thresholdHigh === null) return null
        const [a, b] = [scale.from(w.thresholdLow), scale.from(w.thresholdHigh)]
        return [Math.min(a, b), Math.max(a, b)]
    }

    const compared = context.peers.length > 0

    const { thresholdHrLow: low, thresholdHrHigh: high, lt1Hr, lt1 } = now
    const max = progress.maxHr
    const strip = low !== null && high !== null

    return (
        <MetricCard
            label={label}
            method={explainEstimate(context, 'threshold')}
            badge="EST"
            value={scale.format(scale.from(known.value))}
            sentence={sentence}
        >
            <div className="card-body">
                {strip && (
                    <div className="threshold-strip">
                        <p className="strip-title">Heart rate now</p>
                        <RangeStrip
                            min={Math.floor((Math.min(lt1Hr ?? low, low) - 25) / 10) * 10}
                            max={max ?? high + 25}
                            bands={[{ from: low, to: high, color: 'var(--z5)', label: `LT2 ${low}–${high} bpm` }]}
                            markers={[
                                ...(lt1Hr === null ? [] : [{ at: lt1Hr, color: 'var(--z3)', label: `LT1 ≈${lt1Hr}` }]),
                                ...(max === null ? [] : [{ at: max, color: metric.hr, label: `Max ${max}` }]),
                            ]}
                        />
                        {lt1 !== null && (
                            <p className="card-note">
                                LT1 is about {written(lt1)}: a rough estimate from the usual pace at that heart rate.
                            </p>
                        )}
                    </div>
                )}
                <TimeChart
                    label={label + ' by week'}
                    {...weekChart(context)}
                    reversed={scale.reversed}
                    time={scale.reversed}
                    tick={scale.tick}
                    span={scale.reversed ? 30 : 3}
                    missing={() => 'Not enough hard running'}
                    caption={(scale.reversed ? 'Faster is higher. ' : '') + hardOnly(context)}
                    marks={[
                        {
                            name: compared ? 'You' : 'Threshold',
                            kind: 'line',
                            color: metric.pace,
                            value: w => (w.threshold === null ? null : scale.from(w.threshold)),
                            format: one(scale.format),
                        },
                        // The viewer's own range would crowd the other lines.
                        ...(compared
                            ? peerMarks(context, peer => thresholdChange(peer, unit).points, one(scale.format))
                            : [{ name: 'LT2 range', kind: 'band' as const, color: metric.pace, value: band, format: one(scale.tick) }]),
                    ]}
                />
            </div>
        </MetricCard>
    )
}

function vo2Blank(context: Context): Blank | undefined {
    const { progress, weeks } = context
    const label = 'VO2max',
        profile = profiles[progress.discipline]
    return hides(context, 'vo2max')
        ? unsharedBlank(context, label, label)
        : lastKnown(weeks, w => w.vo2max)
          ? undefined
          : {
                label,
                method: explainEstimate(context, 'vo2max'),
                text: profile.vo2max
                    ? needsHardRun(
                          context,
                          'No device reading, and ' + noEstimate(progress).replace('No', 'no'),
                          'an outdoor run with a stretch of 5 minutes or more',
                      )
                    : `VO2max is not estimated for ${profile.label.toLowerCase()} yet.`,
            }
}

function Vo2Card({ context }: { context: Context }) {
    const { progress, weeks } = context
    const known = lastKnown(weeks, w => w.vo2max)!
    const { points, o } = vo2Change(progress)
    const source = known.item.vo2Source!
    const sentence = known.current
        ? changeSentence(points, o)
        : `${noEstimate(progress)}. Last known in the ${pastWeek(context, known.item.week)}.`
    const from = (wanted: Week['vo2Source']) => (w: Week) => (w.vo2Source === wanted ? w.vo2max : null)
    const written = one(v => v.toFixed(1))
    const both = context.shownWeeks.some(w => w.vo2Source === 'DEVICE') && context.shownWeeks.some(w => w.vo2Source === 'EST')
    const compared = context.peers.length > 0
    const mixed =
        both || context.peers.some(peer => peer.progress.weeks.at(-1)?.vo2Source && peer.progress.weeks.at(-1)!.vo2Source !== source)

    return (
        <MetricCard
            label="VO2max"
            method={explainEstimate(context, 'vo2max')}
            badge={source}
            value={known.value.toFixed(1)}
            sentence={sentence}
        >
            <div className="card-body">
                <TimeChart
                    label="VO2max by week"
                    {...weekChart(context)}
                    span={4}
                    tick={v => String(v)}
                    missing={() => noEstimate(progress)}
                    caption={
                        'ml/kg/min' +
                        (mixed ? '. Device and estimate use different methods.' : '') +
                        (source === 'EST' ? (mixed ? ' ' : '. ') + hardOnly(context) : '')
                    }
                    marks={[
                        ...(both
                            ? [
                                  {
                                      name: compared ? 'You, device' : 'Device',
                                      kind: 'line' as const,
                                      color: metric.pace,
                                      value: from('DEVICE'),
                                      format: written,
                                  },
                                  {
                                      name: compared ? 'You, estimate' : 'Estimate',
                                      kind: 'line' as const,
                                      dashed: true,
                                      color: metric.elevation,
                                      value: from('EST'),
                                      format: written,
                                  },
                              ]
                            : [
                                  {
                                      name: compared ? 'You' : 'VO2max',
                                      kind: 'line' as const,
                                      color: metric.pace,
                                      value: (w: Week) => w.vo2max,
                                      format: written,
                                  },
                              ]),
                        ...peerMarks(context, peer => vo2Change(peer).points, written),
                    ]}
                />
            </div>
        </MetricCard>
    )
}

const bpm = (v: number) => Math.round(v) + ' bpm'
const ms = (v: number) => Math.round(v) + ' ms'

function healthEmpty({ own, name }: Context, what: string) {
    return own
        ? `Daily ${what} from a connected watch fills this after three readings in a week.`
        : `There are not enough ${what} readings for ${name} yet.`
}

function restingBlank(context: Context): Blank | undefined {
    const label = 'Resting HR',
        what = 'resting heart rate'
    return hides(context, 'restingHr')
        ? unsharedBlank(context, label, what)
        : lastKnown(context.progress.days, d => d.restingHr7)
          ? undefined
          : { label, method: explain(context, 'restingHr'), text: healthEmpty(context, what) }
}

function RestingCard({ context }: { context: Context }) {
    const known = lastKnown(context.progress.days, d => d.restingHr7)!
    const { points, o } = restingChange(context)
    const sentence = known.current ? changeSentence(points, o) : `Last 7-day average, ${dayName(context, known.item.day)}.`

    return (
        <MetricCard label="Resting HR" method={explain(context, 'restingHr')} badge="7D" value={bpm(known.value)} sentence={sentence}>
            <div className="card-body">
                <TimeChart
                    label="Resting heart rate by day"
                    {...dayChart(context)}
                    small
                    span={6}
                    tick={v => String(v)}
                    missing={() => 'No reading'}
                    caption="bpm. Lower usually means fitter or better rested."
                    marks={[
                        { name: '7-day average', kind: 'line', color: metric.hr, value: d => d.restingHr7, format: one(bpm) },
                        { name: 'That day', kind: 'dots', color: metric.hr, value: d => d.restingHr, format: one(bpm) },
                    ]}
                />
            </div>
        </MetricCard>
    )
}

function hrvBlank(context: Context): Blank | undefined {
    return hides(context, 'hrvSleep')
        ? unsharedBlank(context, 'HRV', 'HRV or sleep')
        : lastKnown(context.progress.days, d => d.hrv7)
          ? undefined
          : { label: 'HRV', method: explain(context, 'hrv'), text: healthEmpty(context, 'HRV') }
}

function HrvCard({ context }: { context: Context }) {
    const { own } = context
    const known = lastKnown(context.progress.days, d => d.hrv7)!
    const { hrvLow: low, hrvHigh: high } = known.item
    const where =
        low === null || high === null
            ? 'A baseline appears after 14 readings.'
            : (known.value < low ? 'Below' : known.value > high ? 'Above' : 'Within') +
              ` ${own ? 'your' : 'the'} 60-day baseline of ${Math.round(low)}–${ms(high)}.`
    const sentence = known.current ? where : `Last 7-day average, ${dayName(context, known.item.day)}. ${where}`

    return (
        <MetricCard label="HRV" method={explain(context, 'hrv')} badge="7D" value={ms(known.value)} sentence={sentence}>
            <div className="card-body">
                <TimeChart
                    label="Heart rate variability by day"
                    small
                    {...dayChart(context)}
                    tick={v => String(v)}
                    missing={() => 'No reading'}
                    caption="ms. The shaded band is the prior 60 days."
                    marks={[
                        { name: '7-day average', kind: 'line', color: metric.pace, value: d => d.hrv7, format: one(ms) },
                        {
                            name: 'Baseline',
                            kind: 'band',
                            color: metric.baseline,
                            value: d => (d.hrvLow === null || d.hrvHigh === null ? null : [d.hrvLow, d.hrvHigh]),
                            format: one(v => String(Math.round(v))),
                        },
                        { name: 'That day', kind: 'dots', color: metric.pace, value: d => d.hrv, format: one(ms) },
                    ]}
                />
            </div>
        </MetricCard>
    )
}

const perBeat = (v: number) => v.toFixed(2) + ' m/beat'
const percent = (v: number) => v.toFixed(1) + '%'

function efficiencyBlank(context: Context): Blank | undefined {
    const label = 'Aerobic efficiency'
    return hides(context, 'heartRate')
        ? unsharedBlank(context, label, 'heart rate')
        : lastKnown(context.weeks, w => w.cardiacCost ?? w.efficiency ?? w.decoupling)
          ? undefined
          : {
                label,
                method: explain(context, 'efficiency'),
                text: 'Steady outdoor efforts of 20 minutes or more, recorded with heart rate, fill this.',
            }
}

function EfficiencyCard({ context }: { context: Context }) {
    const { weeks, unit } = context
    const [view, setView] = useState<'cost' | 'drift'>('cost')
    const label = 'Aerobic efficiency'
    const cost = lastKnown(weeks, w => w.cardiacCost)
    const decoupling = lastKnown(weeks, w => w.decoupling)
    const now = weeks.at(-1)!
    // Stored per kilometre.
    const beats = (perKm: number) => (perKm * metersIn[unit]) / 1000
    const written = (v: number) => Math.round(v).toLocaleString('en-US') + ' beats/' + unit
    const points = weekPoints(weeks, w => (w.cardiacCost === null ? null : beats(w.cardiacCost)))
    const value =
        now.cardiacCost !== null ? written(beats(now.cardiacCost)) : !cost && now.efficiency !== null ? perBeat(now.efficiency) : '—'
    const sentence =
        value === '—'
            ? 'No steady effort in the last six weeks.'
            : !cost
              ? 'Distance covered per heartbeat on steady efforts.'
              : (changeSentence(points, {
                    name: 'Cardiac cost',
                    weeks: since,
                    better: 'lower',
                    format: written,
                    words: ['lower', 'higher'],
                }) ?? 'Heartbeats spent on each ' + (unit === 'km' ? 'kilometre' : 'mile') + ' of steady running. Lower is better.')

    const drift = decoupling && (view === 'drift' || !cost)

    return (
        <MetricCard
            label={label}
            method={explain(context, 'efficiency')}
            badge="6W"
            value={value}
            sentence={sentence}
            actions={
                cost &&
                decoupling && (
                    <Segments
                        label="Efficiency chart"
                        options={
                            [
                                ['cost', 'Cost'],
                                ['drift', 'Decoupling'],
                            ] as const
                        }
                        selected={view}
                        select={setView}
                    />
                )
            }
        >
            <div className="card-body">
                {drift ? (
                    <TimeChart
                        key="drift"
                        label="Aerobic decoupling by week"
                        small
                        {...weekChart(context)}
                        span={4}
                        tick={v => v + '%'}
                        missing={() => 'No run of 45 minutes'}
                        caption="Heart-rate drift over a long steady effort. Lower is steadier."
                        marks={[{ name: 'Decoupling', kind: 'line', color: metric.quiet, value: w => w.decoupling, format: one(percent) }]}
                    />
                ) : (
                    cost && (
                        <TimeChart
                            key="cost"
                            label="Cardiac cost by week"
                            small
                            {...weekChart(context)}
                            span={60}
                            tick={v => v.toLocaleString('en-US')}
                            missing={() => 'No steady effort'}
                            caption={`Cardiac cost: heartbeats per ${unit}, six-week median. Lower is better.`}
                            marks={[
                                {
                                    name: 'Cardiac cost',
                                    kind: 'line',
                                    color: metric.hr,
                                    value: w => (w.cardiacCost === null ? null : beats(w.cardiacCost)),
                                    format: one(written),
                                },
                            ]}
                        />
                    )
                )}
                {(now.efficiency !== null || now.decoupling !== null) && (
                    <dl className="card-facts">
                        {now.efficiency !== null && (
                            <div>
                                <dt>Efficiency</dt>
                                <dd>{perBeat(now.efficiency)}</dd>
                            </div>
                        )}
                        {now.decoupling !== null && (
                            <div>
                                <dt>Decoupling</dt>
                                <dd>{percent(now.decoupling)}</dd>
                            </div>
                        )}
                    </dl>
                )}
            </div>
        </MetricCard>
    )
}

const whole = (v: number) => String(Math.round(v) || 0).replace('-', '−')

const fitnessLabel = 'Fitness, fatigue and form'
function fitnessBlank(context: Context): Blank | undefined {
    return hides(context, 'fitness')
        ? unsharedBlank(context, fitnessLabel, 'fitness')
        : lastKnown(context.progress.days, d => d.fitness)
          ? undefined
          : {
                label: fitnessLabel,
                method: explain(context, 'fitness'),
                text: 'Workouts with heart rate give the training load these are built from' + untilMax(context.progress),
            }
}

function FitnessCard({ context }: { context: Context }) {
    const { progress } = context
    const [view, setView] = useState<'load' | 'form'>('load')
    const days = progress.days
    const blank = fitnessBlank(context)
    if (blank) return <BlankCard {...blank} />
    const known = lastKnown(days, d => d.fitness)!
    const points = days.map(d => ({ day: d.day, value: d.fitness }))
    const now = known.item
    const sentence = [
        progress.building
            ? 'Still building: under 42 days of history, so these read low.'
            : changeSentence(points, { name: 'Fitness', weeks: since, better: 'higher', format: whole }),
        now.form === null ? '' : `Form ${whole(now.form)}, fitness minus fatigue.`,
    ]
        .filter(Boolean)
        .join(progress.building ? ' ' : '. ')
        .replace(/([^.])$/, '$1.')
    const unknown = context.shownWeeks.reduce((sum, w) => sum + (w.unknownLoad ?? 0), 0)

    return (
        <MetricCard
            label={fitnessLabel}
            method={explain(context, 'fitness')}
            badge="EST"
            value={whole(known.value) + ' fitness'}
            sentence={sentence}
            actions={
                <Segments
                    label="Load chart"
                    options={
                        [
                            ['load', 'Load'],
                            ['form', 'Form'],
                        ] as const
                    }
                    selected={view}
                    select={setView}
                />
            }
        >
            <div className="card-body">
                {view === 'load' ? (
                    <TimeChart
                        key="load"
                        label="Fitness and fatigue by day"
                        small
                        {...dayChart(context)}
                        zero
                        tick={v => String(v)}
                        missing={() => 'No load yet'}
                        caption="Training load: 42-day fitness, 7-day fatigue."
                        marks={[
                            { name: 'Fitness', kind: 'line', color: metric.pace, value: d => d.fitness, format: one(whole) },
                            {
                                name: 'Fatigue',
                                kind: 'line',
                                dashed: true,
                                faint: true,
                                color: metric.fatigue,
                                value: d => d.fatigue,
                                format: one(whole),
                            },
                        ]}
                    />
                ) : (
                    <TimeChart
                        key="form"
                        label="Form by day"
                        small
                        {...dayChart(context)}
                        tick={whole}
                        zero
                        missing={() => 'No load yet'}
                        caption="Below zero means recent training outweighs fitness."
                        marks={[{ name: 'Form', kind: 'line', color: metric.quiet, value: d => d.form, format: one(whole) }]}
                    />
                )}
                {(unknown > 0 || progress.restingAssumed) && (
                    <p className="card-note">
                        {unknown > 0 &&
                            `${unknown} ${unknown === 1 ? 'workout' : 'workouts'} in this range had no heart rate, so load reads low. `}
                        {progress.restingAssumed && 'Resting heart rate is assumed to be 60 bpm.'}
                    </p>
                )}
            </div>
        </MetricCard>
    )
}

/** Pfitzinger's six zones in three groups: below 70% of reserve, 70–77%, and 77% or more. */
const intensities = [
    { name: 'Easy', zones: [0, 1], color: cycle(metric.zones, 1) },
    { name: 'Moderate', zones: [2, 3], color: cycle(metric.zones, 3) },
    { name: 'Hard', zones: [4, 5], color: cycle(metric.zones, 5) },
]

const sum = (values: number[]) => values.reduce((total, v) => total + v, 0)

/** Each level's share of some seconds, in percent. */
function shares(seconds: number[]) {
    const total = sum(seconds)
    return total ? seconds.map(value => (100 * value) / total) : null
}

/** Easy, moderate and hard seconds, or each zone's, over the last four weeks. All zero without any. */
function recent(weeks: Week[], of: 'split' | 'zones') {
    const found = weeks.slice(-4).flatMap(week => (week[of] ? [week[of]] : []))
    // Every week's list has one entry for each group or zone, so none is missing.
    return (of === 'split' ? intensities : zoneNames).map((_, i) => sum(found.map(seconds => seconds[i] ?? 0)))
}

/** Everyone's split, the viewer first. The column heads are the color key. */
function SplitTable({ context }: { context: Context }) {
    const rows = [
        { key: 'you', name: 'You', progress: context.progress, swatch: null as ReactNode },
        ...context.peers.map(({ person, progress, slot, short }) => ({
            key: person.id,
            name: short,
            progress,
            swatch: <Swatch slot={slot} stroke={color(person)} />,
        })),
    ]
    return (
        <table className="split-compare" aria-label="Last 4 weeks, compared">
            <thead>
                <tr>
                    <th scope="col">Last 4 weeks</th>
                    {intensities.map(group => (
                        <th scope="col" key={group.name} style={tone(group.color)}>
                            <i aria-hidden="true" />
                            {group.name}
                        </th>
                    ))}
                </tr>
            </thead>
            <tbody>
                {rows.map(row => {
                    const split = shares(recent(row.progress.weeks, 'split'))
                    const unshared = row.progress.hidden.includes('mileage')
                    return (
                        <tr key={row.key}>
                            <th scope="row">
                                <span>
                                    {row.swatch}
                                    {row.name}
                                </span>
                            </th>
                            {split ? (
                                intensities.map(({ name }, i) => <td key={name}>{Math.round(split[i] ?? 0)}%</td>)
                            ) : (
                                <td colSpan={intensities.length} className="pending">
                                    {unshared
                                        ? 'Not shared'
                                        : lacksMax(row.progress)
                                          ? 'No max heart rate'
                                          : row.progress.hidden.includes('heartRate')
                                            ? 'Not available'
                                            : 'No heart rate'}
                                </td>
                            )}
                        </tr>
                    )
                })}
            </tbody>
        </table>
    )
}

/** Three levels are shared with mileage and six zones with heart rate, so neither is made from the other. */
const splits = (context: Context) => ({ levels: !hides(context, 'mileage'), zoned: !hides(context, 'heartRate') })

function intensityBlank(context: Context): Blank | undefined {
    const label = 'Intensity',
        { levels, zoned } = splits(context)
    return !levels && !zoned
        ? unsharedBlank(context, label, 'training intensity')
        : context.weeks.some(w => (levels ? w.split : w.zones))
          ? undefined
          : {
                label,
                method: explain(context, 'intensity'),
                text: 'Workouts recorded with heart rate are split into easy, moderate and hard time here' + untilMax(context.progress),
            }
}

function IntensityCard({ context }: { context: Context }) {
    const [detail, setDetail] = useState(false)
    const { progress, weeks } = context
    const label = 'Intensity'
    const { levels, zoned } = splits(context)
    const split = levels ? shares(recent(weeks, 'split'))?.map(Math.round) : undefined
    const [easy = 0, moderate = 0, hard = 0] = split ?? []
    const zones = recent(weeks, 'zones')
    const most = sum(zones) ? (zoneNames[zones.indexOf(Math.max(...zones))] ?? '—') : '—'
    const compared = context.peers.length > 0
    const assumed = context.peers.some(peer => peer.progress.restingAssumed)
    // Whether there were workouts at all is shared with mileage.
    const missing = (week: Week) =>
        week.durationSec === null ? 'No time in zones' : week.durationSec === 0 ? 'No workouts' : 'No heart rate'
    const sentence = !levels
        ? 'Where most heart-rate time went in the last 4 weeks.'
        : split
          ? `Last 4 weeks of heart-rate time: ${moderate}% moderate and ${hard}% hard.`
          : 'No heart rate in the last four weeks.'

    const zoneChart = (
        <TimeChart
            label="Weekly time in each heart-rate zone"
            small
            {...weekChart(context)}
            time
            list
            tick={hourTick}
            missing={missing}
            marks={zoneNames.map((name, zone) => ({
                name,
                kind: 'bar' as const,
                stack: 'zones',
                color: cycle(metric.zones, zone),
                value: (w: Week) => w.zones?.[zone] ?? null,
                format: one(hoursMinutes),
            }))}
        />
    )

    return (
        <MetricCard
            label={label}
            method={explain(context, 'intensity')}
            badge="EST"
            value={!levels ? most : split ? easy + '% easy' : '—'}
            sentence={sentence}
        >
            <div className="card-body">
                {split && (
                    <>
                        <div className="zone-split" aria-hidden="true">
                            {intensities.map((group, i) => {
                                const share = split[i] ?? 0
                                return share > 0 && <span key={group.name} style={{ flexGrow: share, background: group.color }} />
                            })}
                        </div>
                        {!compared && (
                            <ul className="split-key" aria-label="Last 4 weeks">
                                {intensities.map((group, i) => (
                                    <li key={group.name} style={tone(group.color)}>
                                        <i aria-hidden="true" />
                                        {group.name} <b>{split[i] ?? 0}%</b>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </>
                )}
                {compared && <SplitTable context={context} />}
                {levels ? (
                    <TimeChart
                        label="Weekly share of easy, moderate and hard time"
                        small
                        {...weekChart(context)}
                        list
                        tick={v => v + '%'}
                        missing={missing}
                        marks={intensities.map((group, i) => ({
                            name: group.name,
                            kind: 'bar' as const,
                            stack: 'intensity',
                            color: group.color,
                            value: (w: Week) => (w.split ? (shares(w.split)?.[i] ?? null) : null),
                            format: one(v => Math.round(v) + '%'),
                        }))}
                    />
                ) : (
                    zoneChart
                )}
                <p className="card-note">
                    {levels
                        ? 'All sports, by heart-rate reserve: easy is under 70%, moderate 70–77%, hard 77% and up. The training plan decides which runs should be which.'
                        : 'All sports, by heart-rate reserve.'}
                    {progress.maxHr !== null && ` Max heart rate ${progress.maxHr} bpm.`}
                    {progress.restingAssumed && ' Resting heart rate is assumed to be 60 bpm.'}
                    {compared && assumed && ' Where a member has no resting heart rate readings, 60 bpm is assumed.'}
                </p>
                {levels && zoned && (
                    <details
                        className="zone-detail"
                        onToggle={event => {
                            if (event.target === event.currentTarget) setDetail(event.currentTarget.open)
                        }}
                    >
                        <summary>6 zones in detail</summary>
                        {detail && (
                            <>
                                {zoneChart}
                                <p className="card-note">
                                    The long run and marathon zones are only a few beats wide, so a small error in heart rate moves time
                                    between them.
                                </p>
                            </>
                        )}
                    </details>
                )}
            </div>
        </MetricCard>
    )
}

function contextOf(progress: Progress, unit: Unit, own: boolean, name: string, range: Range, peers: Peer[] = []): Context {
    const everyone = [name, ...peers.map(peer => peer.person.name)]
    return {
        progress,
        unit,
        own,
        subject: subjectOf(progress, own),
        name,
        range,
        weeks: progress.weeks,
        shownWeeks: inRange(progress.weeks, w => w.week, progress.today, range, 7),
        shownDays: inRange(progress.days, d => d.day, progress.today, range, 1),
        peers: peers.map(peer => ({ ...peer, short: shortName(peer.person.name, everyone) })),
    }
}

/** The viewer's own mileage and fitness over six months, the same cards as on Progress, for the overview. */
export function OverviewCard({
    card,
    progress,
    unit,
    name,
    more,
}: {
    card: 'mileage' | 'fitness'
    progress: Progress
    unit: Unit
    name: string
    more?: ReactNode
}) {
    const context = contextOf(progress, unit, true, name, '6M')
    return card === 'mileage' ? <MileageCard context={context} more={more} /> : <FitnessCard context={context} />
}

type Drawn = (props: { context: Context; blocks: Blocks }) => ReactNode
/** Each card with what to say while it is blank. The change over the last weeks and the group are not among them. */
const cards = {
    predicted: { card: PredictedCard, blank: predictedBlank },
    threshold: { card: ThresholdCard, blank: thresholdBlank },
    fitness: { card: FitnessCard, blank: fitnessBlank },
    vo2max: { card: Vo2Card, blank: vo2Blank },
    intensity: { card: IntensityCard, blank: intensityBlank },
    climbing: { card: ClimbingCard, blank: climbingBlank },
    efficiency: { card: EfficiencyCard, blank: efficiencyBlank },
    restingHr: { card: RestingCard, blank: restingBlank },
    hrv: { card: HrvCard, blank: hrvBlank },
    mileage: { card: MileageCard, blank: mileageBlank },
} satisfies Record<Exclude<ProgressCard, 'change' | 'group' | LabCard>, { card: Drawn; blank: (context: Context) => Blank | undefined }>
export type Waited = Blank & { id: ProgressCard }
/** Cards made somewhere else: what they show, and those with nothing to show. */
export interface More {
    contents: Partial<Record<ProgressCard, ReactNode>>
    blanks: Waited[]
}

/** One of these cards by itself, the same as on the viewer's Progress. Without data it is what the card waits for. */
export function soleCard(id: keyof typeof cards, progress: Progress, unit: Unit, range: Range): { blank: Blank } | { card: ReactNode } {
    const context = contextOf(progress, unit, true, '', range),
        { card: Card, blank } = cards[id],
        missing = blank(context)
    return missing ? { blank: missing } : { card: <Card context={context} blocks={{ on: false, toggle: () => {} }} /> }
}
export type SoleCard = Parameters<typeof soleCard>[0]

/** What the page has nothing to show for, each with what it needs or that it is not shared. A card that was hidden is not missed. */
function Waiting({ blanks }: { blanks: Waited[] }) {
    const { cards, editing, change } = useArranged()
    const missed = blanks.filter(({ id }) => !cards.some(card => card.id === id && card.off))
    const lists = [
        ['Waiting for data', missed.filter(blank => !blank.unshared)],
        ['Not shared', missed.filter(blank => blank.unshared)],
    ] as const
    return lists.map(
        ([title, items]) =>
            items.length > 0 && (
                <section key={title} className="waiting" aria-label={title}>
                    <h2 className="micro">{title}</h2>
                    <ul>
                        {items.map(({ id, label, text, action, method }) => (
                            <li key={id} className="waiting-item">
                                <h3>{label}</h3>
                                <p className="card-empty">
                                    {text}
                                    {action && <> {action}</>}
                                </p>
                                {editing ? (
                                    <button
                                        type="button"
                                        className="icon waiting-hide"
                                        aria-label={`Hide ${label}`}
                                        disabled={editing === 'saving'}
                                        onClick={() => change(changeCard(cards, id, { off: true }))}
                                    >
                                        <X size={18} aria-hidden="true" />
                                    </button>
                                ) : (
                                    method && <MethodLink {...method} about={label} />
                                )}
                            </li>
                        ))}
                    </ul>
                </section>
            ),
    )
}

/** Every card in the member's order, each with an explanation. The ones without data are named at the end. */
export function ProgressCards({
    progress,
    unit,
    own,
    name,
    range,
    blocksOn,
    toggleBlocks,
    peers = [],
    group,
    more,
}: {
    progress: Progress
    unit: Unit
    own: boolean
    name: string
    range: Range
    blocksOn: boolean
    toggleBlocks: () => void
    /** Group members to draw beside the viewer. */
    peers?: Peer[]
    /** The group section, on the viewer's own page. */
    group?: ReactNode
    more?: More
}) {
    const context = contextOf(progress, unit, own, name, range, peers)
    const blocks = { on: blocksOn, toggle: toggleBlocks }
    const markers = markersOf(context)
    const contents: Partial<Record<ProgressCard, ReactNode>> = {
        ...(markers.length > 0 && { change: <Markers items={markers} /> }),
        ...(group && { group }),
        ...more?.contents,
    }
    const blanks: Waited[] = [...(more?.blanks ?? [])]
    for (const [name, { card: Card, blank }] of Object.entries(cards)) {
        const id = name as keyof typeof cards,
            missing = blank(context)
        if (missing) blanks.push({ ...missing, id })
        else contents[id] = <Card context={context} blocks={blocks} />
    }
    return (
        <>
            <MaxNote {...context} />
            <CardGrid board={progressBoard} contents={contents} waiting={blanks.map(({ id }) => id)} />
            <Waiting blanks={blanks} />
        </>
    )
}
