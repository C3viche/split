import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { buildProgress, type Progress as ProgressData } from './analysis/progress'
import type { Row } from './analysis/estimates'
import type { Goal } from './data'
import { GroupSection, type Member } from './Group'
import { shift } from './metrics'
import { Progress } from './Progress'
import { ProgressCards, type Peer } from './progressCards'
import type { Range } from './trends'

// Fictional athlete and synthetic workouts. A Sunday, so the last week is complete.
const today = '2026-12-20'
const goal: Omit<Goal, 'athleteId'> = {
    event: 'Marathon', date: shift(today, 100), target: '3:10:00', raceDistanceM: 42195, weeklyDistanceM: 80_000,
}

/** Two hard runs a week for 40 weeks, getting faster, and a long easy one. */
const rows: Row[] = Array.from({length: 40}, (_, week) => {
    const speed = 3.9 + (39 - week) * 0.008
    const run = (ago: number, best: Record<number, number>, hr: number): Row => ({
        day: shift(today, -(week * 7 + ago)), sport: 'road_run', durationSec: 3600, distanceM: 12_000, elevationGainM: 120,
        analysis: {
            version: 1, best, bestPower: {}, missing: [], peakHr: 188,
            bestHr: Object.fromEntries(Object.keys(best).map(t => [t, 176])),
            hr: [[hr, 2400, 8000], [176, 600, 2400], [187, 600, 2400]], efficiency: 1.3, decoupling: 4.2,
        },
    })
    return [
        run(1, {180: speed + 0.5, 300: speed + 0.4, 600: speed + 0.2}, 150),
        run(3, {1200: speed + 0.05, 1800: speed}, 146),
    ]
}).flat()

const health = Array.from({length: 200}, (_, ago) => ({
    day: shift(today, -ago), restingHr: 46 + Math.round(ago / 40), hrvMs: 62 - Math.round(ago / 30), vo2Max: undefined,
}))

function build(input: Partial<Parameters<typeof buildProgress>[0]> = {}): ProgressData {
    return buildProgress({athleteId: 'mia', today, discipline: 'run', rows: [], health: [], goal: null, blocks: [], ...input})
}
/** Every series filled. Cardiac cost falls by a beat a week, from 760 per km. */
function full(): ProgressData {
    const progress = build({rows, health, goal, blocks: [{id: 'b', name: 'Base build', start: '2026-09-07', end: '2026-11-01'}]})
    const weeks = progress.weeks.map((week, i) => ({...week, cardiacCost: 760 - i}))
    return {...progress, weeks}
}

function render(progress: ProgressData, more: {unit?: 'km' | 'mi', own?: boolean, range?: Range, blocksOn?: boolean} = {}) {
    return renderToStaticMarkup(<ProgressCards progress={progress} unit={more.unit ?? 'km'} own={more.own ?? true}
        name="Mia Chen" range={more.range ?? '6M'} blocksOn={more.blocksOn ?? true} toggleBlocks={() => {}}/>)
}

/** One card's markup, found by its heading. */
function card(html: string, label: string) {
    const found = html.split('<section').find(part => part.includes('>' + label + '</h3>'))
    expect(found, label).toBeDefined()
    return found!
}

const titles = ['Goal', 'Mileage history', 'Threshold pace', 'VO2max', 'Weekly climbing', 'Intensity',
    'Fitness, fatigue and form', 'Aerobic efficiency', 'Resting HR', 'HRV']

describe('cards', () => {
    it('shows every card with an empty line, and no chart, when there is nothing yet', () => {
        const html = render(build())
        expect(html.match(/class="card-empty"/g)).toHaveLength(titles.length)
        expect(html).not.toContain('class="trend-chart')
        expect(html).not.toMatch(/NaN|undefined|Infinity/)
        const at = titles.map(title => html.indexOf('>' + title + '</h3>'))
        expect(at.every(index => index >= 0)).toBe(true)
        expect([...at].sort((a, b) => a - b)).toEqual(at)
    })

    it('fills every card from workouts and health', () => {
        const html = render(full())
        expect(html).not.toContain('class="card-empty"')
        expect(html).not.toMatch(/NaN|undefined|Infinity/)
        expect(card(html, 'Threshold pace')).toMatch(/\d:\d\d \/km/)
        expect(card(html, 'Threshold pace')).toContain('faster than 12 weeks ago')
        expect(card(html, 'Threshold pace')).toContain('LT1')
        expect(card(html, 'Threshold pace')).toContain('>EST<')
        expect(card(html, 'VO2max')).toContain('>EST<')
        expect(card(html, 'Intensity')).toContain('6 zones')
        expect(card(html, 'Mileage history')).toContain('Base build')
        expect(card(html, 'Mileage history')).toContain('Weekly goal 80 km')
    })

    it('uses miles and feet when asked', () => {
        const html = render(full(), {unit: 'mi'})
        expect(card(html, 'Threshold pace')).toMatch(/\d:\d\d \/mi/)
        expect(card(html, 'Mileage history')).toContain(' mi')
        expect(card(html, 'Weekly climbing')).toMatch(/\d ft/)
    })

    it('keeps race, mileage and fitness above the supporting signals', () => {
        const html = render(full())
        const divide = html.indexOf('>Supporting signals</h2>')
        expect(divide).toBeGreaterThan(html.indexOf('>VO2max</h3>'))
        expect(divide).toBeLessThan(html.indexOf('>Weekly climbing</h3>'))
    })

    it('says next to an estimate that easy running alone makes it read low', () => {
        const html = render(full())
        for (const title of ['Goal', 'Threshold pace']) expect(card(html, title)).toContain('Reads slow when hard running is rare.')
        expect(card(html, 'VO2max')).toContain('The estimate reads low when hard running is rare.')
        const worn = render(build({rows, health: [{day: today, vo2Max: 55}]}))
        expect(card(worn, 'VO2max')).not.toContain('reads low')
    })

    it('groups heart-rate time into easy, moderate and hard without judging runs', () => {
        // Zones 1 to 6 as 1 to 6 hours: 3 easy, 7 moderate, 11 hard of 21.
        const progress = full()
        const weeks = progress.weeks.map(week => ({...week, zones: [3600, 7200, 10800, 14400, 18000, 21600]}))
        const intensity = card(render({...progress, weeks}), 'Intensity')
        expect(intensity).toContain('14% easy')
        expect(intensity).toContain('33% moderate and 52% hard')
        expect(intensity).not.toMatch(/too hard/i)
    })

    it('leads aerobic efficiency with cardiac cost in the chosen unit', () => {
        const efficiency = card(render(full()), 'Aerobic efficiency')
        const last = 760 - (full().weeks.length - 1)
        expect(efficiency).toContain(`>${last} beats/km</p>`)
        expect(efficiency).toContain('12 beats/km lower than 12 weeks ago')
        expect(card(render(full(), {unit: 'mi'}), 'Aerobic efficiency'))
            .toContain(`>${Math.round(last * 1.609344).toLocaleString('en-US')} beats/mi</p>`)
    })

    it('says which markers are moving the right way', () => {
        const html = render(full())
        expect(html).toContain('aria-label="Change over 12 weeks"')
        expect(html).toContain('Improving')
        expect(render(build())).not.toContain('Change over 12 weeks')
    })

    it('shows a predicted time against the target', () => {
        const goalCard = card(render(full()), 'Goal')
        expect(goalCard).toContain('Predicted')
        expect(goalCard).toContain('3:10:00')
        expect(goalCard).toContain('100 days')
        expect(goalCard).toMatch(/than target|on target/)
    })

    it('shows no predicted time for a goal without a distance', () => {
        const spartan = {event: 'Spartan', date: shift(today, 30), target: '1:45:00', weeklyDistanceM: 45_000}
        const goalCard = card(render(build({rows, health, goal: spartan})), 'Goal')
        expect(goalCard).not.toContain('Predicted')
        expect(goalCard).toContain('30 days')
        expect(goalCard).toContain('1:45:00')
        expect(goalCard).toContain('race distance')
    })

    it('asks for a race when the goal is only a weekly distance', () => {
        const goalCard = card(render(build({rows, goal: {weeklyDistanceM: 50_000}})), 'Goal')
        expect(goalCard).toContain('class="card-empty"')
        expect(goalCard).toContain('#settings/goals')
    })

    it('says hard efforts with heart rate are needed for a threshold', () => {
        const summaries: Row[] = [{day: shift(today, -2), sport: 'road_run', durationSec: 3000, distanceM: 9000}]
        const html = render(build({rows: summaries}))
        expect(card(html, 'Threshold pace')).toMatch(/hard efforts.*heart rate/i)
        expect(card(html, 'Weekly climbing')).toMatch(/class="card-empty".*elevation data/)
    })

    it('dates an estimate that is no longer current', () => {
        const old = rows.map(row => ({...row, day: shift(row.day, -120)}))
        const threshold = card(render(build({rows: old})), 'Threshold pace')
        expect(threshold).toContain('Last estimated')
        expect(threshold).not.toContain('than 12 weeks ago')
    })

    it('leaves an unknown climbing week blank rather than zero', () => {
        const flat: Row[] = [
            {day: shift(today, -8), sport: 'road_run', durationSec: 3000, distanceM: 9000, elevationGainM: 250},
            {day: shift(today, -1), sport: 'road_run', durationSec: 3000, distanceM: 9000},
        ]
        const climbing = card(render(build({rows: flat})), 'Weekly climbing')
        expect(climbing).toContain('No elevation data')
        expect(climbing).not.toMatch(/>0 m</)
    })

    it('offers the blocks toggle only when there are blocks', () => {
        expect(card(render(full()), 'Mileage history')).toMatch(/aria-pressed="true"[^>]*>(<[^>]+>)*Blocks|>Blocks</)
        expect(card(render(full()), 'Weekly climbing')).toContain('Blocks')
        const off = render(full(), {blocksOn: false})
        expect(card(off, 'Mileage history')).not.toContain('Base build')
        expect(card(render(build({rows})), 'Mileage history')).not.toContain('aria-pressed')
    })

    it('does not point another athlete to settings', () => {
        const html = render(build({athleteId: 'eli'}), {own: false})
        expect(html).not.toContain('#settings')
        expect(html).toContain('Mia Chen')
    })

    it('never calls another athlete’s data yours', () => {
        // Current estimates, and ones gone stale, which word their sentences differently.
        const stale = build({rows: rows.map(row => ({...row, day: shift(row.day, -120)})), health, goal})
        for (const progress of [full(), stale, build({rows, goal}), build()]) {
            const text = render(progress, {own: false}).replace(/<[^>]+>/g, ' ')
            expect(text.match(/[^.]*\byour?\b[^.]*/gi)).toBeNull()
        }
        expect(card(render(full()), 'HRV')).toContain('your 60-day baseline')
    })
})

describe('page', () => {
    const athletes = [{id: 'mia', name: 'Mia Chen', colorIndex: 0}, {id: 'eli', name: 'Eli Brooks', colorIndex: 1}]
    const page = (demo: boolean, loader?: () => Promise<ProgressData>) => renderToStaticMarkup(
        <Progress viewer="mia" athletes={athletes} unit="km" demo={demo} loader={loader}/>)

    it('offers each athlete and a range while loading', () => {
        const html = page(false)
        expect(html).toContain('Eli')
        expect(html).toContain('aria-label="Date range"')
        expect(html).toContain('Loading')
    })

    it('does not ask a server in demo mode without demo data', () => {
        expect(page(true)).toContain('demo')
        expect(page(true)).not.toContain('Loading')
        expect(page(true, async () => full())).toContain('Loading')
    })
})

// Fictional group members. Eli runs slower than Mia and has been getting faster too.
const mia = {id: 'mia', name: 'Mia Chen', colorIndex: 0}
const eli = {id: 'eli', name: 'Eli Brooks', colorIndex: 1}
const zoe = {id: 'zoe', name: 'Zoe Grant', colorIndex: 2}

function friend(): ProgressData {
    const slower = rows.map(row => ({...row, analysis: {...row.analysis!,
        best: Object.fromEntries(Object.entries(row.analysis!.best).map(([t, v]) => [t, v! * 0.85]))}}))
    return build({athleteId: 'eli', rows: slower, health: [], goal: {...goal, target: '3:40:00'}})
}

describe('group', () => {
    const members: Member[] = [{person: mia, state: full()}, {person: eli, state: friend()}, {person: zoe, state: build()}]
    const section = (list = members, slots: (string | null)[] = [null, null, null]) => renderToStaticMarkup(
        <GroupSection members={list} unit="km" slots={slots} toggle={() => {}} retry={() => {}}/>)
    const row = (html: string, name: string) => html.split('<tr').find(part => part.includes(name))?.split('</tr>')[0] as string

    it('sets everyone’s 12-week change side by side, with the viewer marked', () => {
        const html = section()
        for (const heading of ['Threshold pace', 'VO2max', 'Race time', 'Weekly mileage']) expect(html).toContain('>' + heading + '<')
        expect(row(html, 'Mia Chen')).toContain('data-you="true"')
        expect(row(html, 'Mia Chen')).toContain('>You<')
        expect(row(html, 'Eli Brooks')).not.toContain('data-you')
        expect(row(html, 'Eli Brooks')).toMatch(/s\/km faster/)
        expect(row(html, 'Eli Brooks')).toMatch(/\d\.\d% faster/)
        expect(row(html, 'Eli Brooks')).toContain('Marathon')
        expect(html).not.toMatch(/rank|winner|best|worst|leader|🏅|NaN|undefined/i)
    })

    it('keeps the order it was given rather than sorting by speed or change', () => {
        const html = section([members[0], members[2], members[1]])
        expect(html.indexOf('Zoe Grant')).toBeLessThan(html.indexOf('Eli Brooks'))
    })

    it('leaves a missing value blank', () => {
        const zoeRow = row(section(), 'Zoe Grant')
        expect(zoeRow.match(/<span class="sr-only">Not enough data<\/span>/g)).toHaveLength(4)
        expect(zoeRow.replace(/<[^>]+>/g, ' ')).not.toMatch(/\d|—|Unchanged/)
    })

    it('offers each peer, not the viewer, to compare with', () => {
        const html = section(members, ['eli', null, null])
        const chips = html.match(/<button[^>]*aria-pressed[^>]*>.*?<\/button>/g)!
        expect(chips).toHaveLength(2)
        expect(chips[0]).toContain('aria-pressed="true"')
        expect(chips[0]).toContain('Eli')
        // A shape marks the chosen line as well as its color.
        expect(chips[0]).toContain('class="swatch"')
        expect(chips[1]).toContain('aria-pressed="false"')
        expect(chips[1]).not.toContain('aria-disabled')
        expect(chips[1]).not.toContain('class="swatch"')
    })

    it('stops at three chosen peers and says why', () => {
        const four = ['a', 'b', 'c', 'd'].map((id, i) => ({person: {id, name: 'Peer ' + id, colorIndex: i}, state: build()}))
        const html = section([members[0], ...four], ['a', 'b', 'c'])
        const chips = html.match(/<button[^>]*aria-pressed[^>]*>.*?<\/button>/g)!
        expect(chips.filter(chip => chip.includes('aria-disabled="true"'))).toHaveLength(1)
        expect(chips[3]).toContain('aria-disabled="true"')
        expect(chips[3]).toContain('aria-describedby')
        expect(html).toContain('Turn one off')
    })

    it('shows who is still loading, and keeps a failure to its own line', () => {
        const html = section([members[0], {person: eli, state: 'loading'}, {person: zoe, state: 'failed'}])
        expect(row(html, 'Eli Brooks')).toContain('Loading')
        expect(row(html, 'Zoe Grant')).toBeUndefined()
        expect(html).toContain('Couldn’t load Zoe’s trends.')
        expect(html).toContain('Try again')
        expect(html).not.toContain('aria-pressed')
    })

    it('keeps a live region ready, so a later failure is announced', () => {
        expect(section()).toContain('<div role="status"></div>')
    })

    it('says one quiet line when there is no one to compare with', () => {
        const html = section([members[0]])
        expect(html).toContain('Group members who share their workouts will appear here.')
        expect(html).not.toContain('<table')
        expect(html).not.toContain('<button')
    })
})

describe('compared cards', () => {
    const peers: Peer[] = [{person: eli, progress: friend(), slot: 0}]
    const compared = (list: Peer[] = peers) => renderToStaticMarkup(<ProgressCards progress={full()} unit="km" own
        name="Mia Chen" range="6M" blocksOn toggleBlocks={() => {}} peers={list}/>)

    it('draws chosen peers beside the viewer on comparable markers only', () => {
        const html = compared()
        for (const title of ['Mileage history', 'Weekly climbing', 'Threshold pace', 'VO2max']) {
            expect(card(html, title), title).toContain('>Eli<')
            expect(card(html, title), title).toContain('>You<')
        }
        for (const title of ['Goal', 'Fitness, fatigue and form', 'Aerobic efficiency', 'Resting HR', 'HRV']) {
            expect(card(html, title), title).not.toContain('Eli')
        }
        // The viewer's LT2 band would crowd the other lines.
        expect(card(html, 'Threshold pace')).not.toContain('>LT2 range<')
        expect(html).not.toMatch(/NaN|undefined|Infinity/)
    })

    it('sets easy, moderate and hard shares side by side', () => {
        const intensity = card(compared(), 'Intensity')
        expect(intensity).toContain('aria-label="Last 4 weeks, compared"')
        const eliRow = intensity.split('<tr').find(part => part.includes('>Eli<'))!
        expect(eliRow.match(/\d+%/g)!.length).toBeGreaterThanOrEqual(3)
        expect(intensity).toContain('60 bpm')
    })

    it('leaves a peer without data blank rather than zero', () => {
        const html = compared([{person: zoe, progress: build(), slot: 1}])
        const intensity = card(html, 'Intensity').split('<tr').find(part => part.includes('>Zoe<'))!.split('</tr>')[0]
        expect(intensity).toContain('No heart rate')
        expect(intensity).not.toContain('0%')
        expect(card(html, 'Mileage history')).toContain('>Zoe<')
        expect(html).not.toMatch(/NaN|undefined|Infinity/)
    })

    it('is unchanged with no one chosen', () => {
        const plain = (html: string) => html.replace(/_R_\w*_|«\w+»/g, '')
        expect(plain(compared([]))).toBe(plain(render(full())))
    })

    it('tells apart two members with the same first name', () => {
        const html = compared([{person: {...eli, name: 'Mia Adler'}, progress: friend(), slot: 0}])
        expect(card(html, 'Mileage history')).toContain('>Mia Adler<')
    })
})
