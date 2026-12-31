import type { ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { buildProgress, type Progress as ProgressData } from './analysis/progress'
import type { Row } from './analysis/estimates'
import type { Category, Goal } from './data'
import { accessOf, shareProgress } from '../worker/privacy'
import { GroupSection, type Member } from './Group'
import { nobody, subjectOf } from './methods'
import { shift } from './metrics'
import { Progress as Page } from './Progress'
import { Arranging } from './arrangement'
import { progressBoard, type Layout } from './layout'
import { ProgressCards as Cards, type Peer } from './progressCards'
import type { Range } from './trends'
import { must } from './testing'

// Fictional athlete and synthetic workouts. A Sunday, so the last week is complete.
const today = '2026-12-20'
const goal: Omit<Goal, 'athleteId'> = {
    event: 'Marathon',
    date: shift(today, 100),
    target: '3:10:00',
    raceDistanceM: 42195,
    weeklyDistanceM: 80_000,
}

/** Two hard runs a week for 40 weeks, getting faster, and a long easy one. */
const rows: Row[] = Array.from({ length: 40 }, (_, week) => {
    const speed = 3.9 + (39 - week) * 0.008
    const run = (ago: number, best: Record<number, number>, hr: number): Row => ({
        day: shift(today, -(week * 7 + ago)),
        sport: 'road_run',
        durationSec: 3600,
        distanceM: 12_000,
        elevationGainM: 120,
        analysis: {
            version: 1,
            best,
            bestPower: {},
            missing: [],
            peakHr: 188,
            bestHr: Object.fromEntries(Object.keys(best).map(t => [t, 176])),
            hr: [
                [hr, 2400, 8000],
                [176, 600, 2400],
                [187, 600, 2400],
            ],
            efficiency: 1.3,
            decoupling: 4.2,
        },
    })
    return [run(1, { 180: speed + 0.5, 300: speed + 0.4, 600: speed + 0.2 }, 150), run(3, { 1200: speed + 0.05, 1800: speed }, 146)]
}).flat()

const health = Array.from({ length: 200 }, (_, ago) => ({
    day: shift(today, -ago),
    restingHr: 46 + Math.round(ago / 40),
    hrvMs: 62 - Math.round(ago / 30),
    vo2Max: undefined,
}))

function build(input: Partial<Parameters<typeof buildProgress>[0]> = {}): ProgressData {
    return buildProgress({ athleteId: 'mia', today, discipline: 'run', rows: [], health: [], goal: null, blocks: [], ...input })
}
/** Every series filled. Cardiac cost falls by a beat a week, from 760 per km. */
function full(): ProgressData {
    const progress = build({ rows, health, goal, blocks: [{ id: 'b', name: 'Base build', start: '2026-09-07', end: '2026-11-01' }] })
    const weeks = progress.weeks.map((week, i) => ({ ...week, cardiacCost: 760 - i }))
    return { ...progress, weeks }
}

/** The cards as their member arranged them. Mileage history is off the page until members ask for it, and is checked here with the rest. */
function ProgressCards({
    layout = [{ id: 'hrv' }, { id: 'mileage' }],
    ...props
}: ComponentProps<typeof Cards> & { layout?: Layout | null }) {
    return (
        <Arranging page="overview" board={progressBoard} sent={layout} save={async () => {}}>
            <Cards {...props} />
        </Arranging>
    )
}

const Progress = (props: ComponentProps<typeof Page>) => (
    <Arranging page="progress" board={progressBoard} sent={null} save={async () => {}}>
        <Page {...props} />
    </Arranging>
)

function render(progress: ProgressData, more: { unit?: 'km' | 'mi'; own?: boolean; range?: Range; blocksOn?: boolean } = {}) {
    return renderToStaticMarkup(
        <ProgressCards
            progress={progress}
            unit={more.unit ?? 'km'}
            own={more.own ?? true}
            name="Mia Chen"
            range={more.range ?? '6M'}
            blocksOn={more.blocksOn ?? true}
            toggleBlocks={() => {}}
        />,
    )
}

/** One card's markup, or its line while it waits for data, found by its heading. */
function card(html: string, label: string) {
    const found = html.split(/<section|<li class="waiting-item"/).find(part => new RegExp(`>${label}</h[23]>`).test(part))
    expect(found, label).toBeDefined()
    return found!
}

const titles = [
    'Predicted finish',
    'Threshold pace',
    'Fitness, fatigue and form',
    'VO2max',
    'Intensity',
    'Weekly climbing',
    'Aerobic efficiency',
    'Resting HR',
    'HRV',
    'Mileage history',
]

describe('cards', () => {
    it('shows a short past the same in All as in three years', () => {
        expect(render(full(), { range: 'All' })).toBe(render(full(), { range: '3Y' }))
    })

    it('names every card in one list, and draws none, when there is nothing yet', () => {
        const html = render(build())
        expect(html.match(/class="card-empty"/g)).toHaveLength(titles.length)
        expect(html).not.toMatch(/class="(trend-chart|card)"/)
        expect(html).toContain('>Waiting for data</h2>')
        expect(html).not.toContain('Not shared')
        expect(html).not.toMatch(/NaN|undefined|Infinity/)
        const at = titles.map(title => html.indexOf('>' + title + '</h3>'))
        expect(at.every(index => index >= 0)).toBe(true)
        expect([...at].sort((a, b) => a - b)).toEqual(at)
    })

    it('fills every card from workouts and health', () => {
        const html = render(full())
        expect(html).not.toMatch(/class="card-empty"|Waiting for data/)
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
        const html = render(full(), { unit: 'mi' })
        expect(card(html, 'Threshold pace')).toMatch(/\d:\d\d \/mi/)
        expect(card(html, 'Mileage history')).toContain(' mi')
        expect(card(html, 'Weekly climbing')).toMatch(/\d ft/)
    })

    it('leads with the race and leaves the mileage to the road', () => {
        const html = renderToStaticMarkup(
            <ProgressCards
                layout={null}
                progress={full()}
                unit="km"
                own
                name="Mia Chen"
                range="6M"
                blocksOn
                toggleBlocks={() => {}}
                group={<h2>Group</h2>}
            />,
        )
        expect([...html.matchAll(/<h2[^>]*>([^<]+)</g)].map(match => match[1])).toEqual([
            'Predicted finish',
            'Threshold pace',
            'Fitness, fatigue and form',
            'VO2max',
            'Intensity',
            'Weekly climbing',
            'Since 12 weeks ago',
            'Group',
            'Aerobic efficiency',
            'Resting HR',
            'HRV',
        ])
    })

    it('draws the cards in the member’s order, and does not miss what they hid', () => {
        const layout: Layout = [{ id: 'hrv' }, { id: 'predicted', off: true }, { id: 'threshold' }, { id: 'later' }]
        const drawn = (progress: ProgressData) =>
            renderToStaticMarkup(
                <ProgressCards
                    layout={layout}
                    progress={progress}
                    unit="km"
                    own
                    name="Mia Chen"
                    range="6M"
                    blocksOn
                    toggleBlocks={() => {}}
                />,
            )
        expect([...drawn(full()).matchAll(/<h2[^>]*>([^<]+)</g)].map(match => match[1]).slice(0, 2)).toEqual(['HRV', 'Threshold pace'])
        expect(drawn(full())).toContain('1 card hidden')
        const html = drawn(build())
        expect(html).toContain('>HRV</h3>')
        expect(html).not.toMatch(/>(Predicted finish|Mileage history)</)
    })

    it('says next to an estimate that it comes from hard runs', () => {
        const html = render(full())
        for (const title of ['Predicted finish', 'Threshold pace', 'VO2max'])
            expect(card(html, title)).toContain('hard runs from the 90 days before')
        const worn = render(build({ rows, health: [{ day: today, vo2Max: 55 }] }))
        expect(card(worn, 'VO2max')).not.toContain('hard runs')
    })

    it('says no hard run in 90 days, never a slower number, when only easy running is left', () => {
        const easy: Row[] = Array.from({ length: 30 }, (_, i) => ({
            day: shift(today, -i * 3),
            sport: 'road_run',
            durationSec: 3600,
            distanceM: 10_000,
            analysis: {
                version: 1,
                best: { 300: 2.8, 600: 2.8, 1200: 2.8 },
                bestHr: { 300: 138, 600: 138, 1200: 138 },
                bestPower: {},
                hr: [[138, 3600, 10_000]],
                missing: [],
                peakHr: 150,
            },
        }))
        const old = rows.map(row => ({ ...row, day: shift(row.day, -100) }))
        const stopped = render(build({ rows: [...old, ...easy], goal }))
        expect(card(stopped, 'Predicted finish')).toMatch(/No hard run in the last 90 days\. Predicted from the week of [A-Z]/)
        expect(card(stopped, 'Threshold pace')).toMatch(/No hard run in the last 90 days\. Last estimated in the week of/)
        expect(card(stopped, 'VO2max')).toMatch(/No hard run in the last 90 days\. Last known in the week of/)
        for (const title of ['Predicted finish', 'Threshold pace', 'VO2max']) expect(card(stopped, title)).not.toContain('than 12 weeks')
        expect(stopped).not.toContain('Slipping')

        // Never run hard since setting a max: nothing to show, and what would fill it.
        const never = render(build({ rows: easy, goal, maxHr: 190 }))
        expect(card(never, 'Predicted finish')).toContain('No hard run in the last 90 days')
        for (const title of ['Threshold pace', 'VO2max']) {
            expect(card(never, title)).toContain('class="card-empty"')
            expect(card(never, title)).toMatch(/[Nn]o hard run in the last 90 days/)
            // 77% of the way from an assumed 60 to 190.
            expect(card(never, title)).toContain('160 bpm')
        }
    })

    it('says a max heart rate is missing, with a way to set it on your own page only', () => {
        const single = build({ rows: rows.slice(0, 1), goal })
        // Its heart rate was recorded, so these must not ask for that.
        for (const title of ['Intensity', 'Fitness, fatigue and form'])
            expect(card(render(single), title)).toContain('once two of them agree on a max heart rate')
        const own = card(render(single), 'Threshold pace')
        expect(own).toContain('max heart rate')
        expect(own).toContain('href="#settings/goals/max-hr"')
        const theirs = render(single, { own: false })
        expect(card(theirs, 'Threshold pace')).toContain('max heart rate')
        expect(theirs).not.toContain('#settings')
    })

    it('asks the athlete, and no one else, to confirm an estimated max', () => {
        const note = 'class="max-note"'
        const html = render(full())
        expect(html).toContain(note)
        const text = must(html.split(note)[1]).split('</p>')[0]
        expect(text).toContain('188 bpm')
        expect(text).toMatch(/wrong if you have not run hard/)
        expect(text).toContain('href="#settings/goals/max-hr"')
        expect(html.indexOf(note)).toBeLessThan(html.indexOf('class="card"'))
        for (const quiet of [
            render(full(), { own: false }),
            render({ ...full(), maxHrSource: 'SET' }),
            render({ ...full(), maxHrSource: null }),
            render(build()),
        ])
            expect(quiet).not.toContain(note)
    })

    it('leads intensity with easy, moderate and hard, and keeps six zones as detail', () => {
        const intensity = card(render(full()), 'Intensity')
        const at = (text: string) => intensity.indexOf(text)
        expect(at('Weekly share of easy, moderate and hard time')).toBeGreaterThan(0)
        expect(at('Weekly share of easy, moderate and hard time')).toBeLessThan(at('6 zones'))
        expect(intensity).toMatch(/<summary>6 zones/)
        expect(intensity).not.toContain('Weekly time in each heart-rate zone')
        expect(intensity).not.toContain('aria-pressed')
    })

    it('groups heart-rate time into easy, moderate and hard without judging runs', () => {
        // Zones 1 to 6 as 1 to 6 hours: 3 easy, 7 moderate, 11 hard of 21.
        const progress = full()
        const weeks = progress.weeks.map(week => ({
            ...week,
            zones: [3600, 7200, 10800, 14400, 18000, 21600],
            split: [10800, 25200, 39600],
        }))
        const intensity = card(render({ ...progress, weeks }), 'Intensity')
        expect(intensity).toContain('14% easy')
        expect(intensity).toContain('33% moderate and 52% hard')
        expect(intensity).not.toMatch(/too hard/i)
    })

    it('leads aerobic efficiency with cardiac cost in the chosen unit', () => {
        const efficiency = card(render(full()), 'Aerobic efficiency')
        const last = 760 - (full().weeks.length - 1)
        expect(efficiency).toContain(`>${last} beats/km</p>`)
        expect(efficiency).toContain('12 beats/km lower than 12 weeks ago')
        expect(card(render(full(), { unit: 'mi' }), 'Aerobic efficiency')).toContain(
            `>${Math.round(last * 1.609344).toLocaleString('en-US')} beats/mi</p>`,
        )
    })

    it('says which markers are moving the right way', () => {
        const html = render(full())
        expect(html).toContain('aria-label="Change over 12 weeks"')
        expect(html).toContain('Improving')
        expect(render(build())).not.toContain('Change over 12 weeks')
    })

    it('shows a predicted time against the target', () => {
        const predicted = card(render(full()), 'Predicted finish')
        expect(predicted).toContain('Target 3:10:00')
        expect(predicted).toMatch(/\d (faster|slower) than target\.|On target\./)
    })

    it('shows no predicted time for a goal without a distance', () => {
        const spartan = { event: 'Spartan', date: shift(today, 30), target: '1:45:00', weeklyDistanceM: 45_000 }
        const predicted = card(render(build({ rows, health, goal: spartan })), 'Predicted finish')
        expect(predicted).toContain('class="card-empty"')
        expect(predicted).toContain('race distance')
    })

    it('asks for a race when the goal is only a weekly distance', () => {
        const predicted = card(render(build({ rows, goal: { weeklyDistanceM: 50_000 } })), 'Predicted finish')
        expect(predicted).toContain('class="card-empty"')
        expect(predicted).toContain('#settings/goals')
    })

    it('says heart rate is needed for a threshold', () => {
        const summaries: Row[] = [{ day: shift(today, -2), sport: 'road_run', durationSec: 3000, distanceM: 9000 }]
        const html = render(build({ rows: summaries }))
        expect(card(html, 'Threshold pace')).toMatch(/heart rate/i)
        expect(card(html, 'Weekly climbing')).toMatch(/class="card-empty".*elevation data/)
    })

    it('dates an estimate that is no longer current', () => {
        const old = rows.map(row => ({ ...row, day: shift(row.day, -120) }))
        const threshold = card(render(build({ rows: old })), 'Threshold pace')
        expect(threshold).toContain('Last estimated')
        expect(threshold).not.toContain('than 12 weeks ago')
    })

    it('leaves an unknown climbing week blank rather than zero', () => {
        const flat: Row[] = [
            { day: shift(today, -8), sport: 'road_run', durationSec: 3000, distanceM: 9000, elevationGainM: 250 },
            { day: shift(today, -1), sport: 'road_run', durationSec: 3000, distanceM: 9000 },
        ]
        const climbing = card(render(build({ rows: flat })), 'Weekly climbing')
        expect(climbing).toContain('No elevation data')
        expect(climbing).not.toMatch(/>0 m</)
    })

    it('offers the blocks toggle only when there are blocks', () => {
        expect(card(render(full()), 'Mileage history')).toMatch(/aria-pressed="true"[^>]*>(<[^>]+>)*Blocks|>Blocks</)
        expect(card(render(full()), 'Weekly climbing')).toContain('Blocks')
        const off = render(full(), { blocksOn: false })
        expect(card(off, 'Mileage history')).not.toContain('Base build')
        expect(card(render(build({ rows })), 'Mileage history')).not.toContain('aria-pressed')
    })

    it('does not point another athlete to settings', () => {
        const html = render(build({ athleteId: 'eli' }), { own: false })
        expect(html).not.toContain('#settings')
        expect(html).toContain('Mia Chen')
    })

    it('never calls another athlete’s data yours', () => {
        // Current estimates, and ones gone stale, which word their sentences differently.
        const stale = build({ rows: rows.map(row => ({ ...row, day: shift(row.day, -120) })), health, goal })
        for (const progress of [full(), stale, build({ rows, goal }), build()]) {
            const text = render(progress, { own: false }).replace(/<[^>]+>/g, ' ')
            expect(text.match(/[^.]*\byour?\b[^.]*/gi)).toBeNull()
        }
        expect(card(render(full()), 'HRV')).toContain('your 60-day baseline')
    })
})

describe('page', () => {
    const athletes = [
        { id: 'mia', name: 'Mia Chen', colorIndex: 0 },
        { id: 'eli', name: 'Eli Brooks', colorIndex: 1 },
    ]
    const page = (demo: boolean, loader?: () => Promise<ProgressData>) =>
        renderToStaticMarkup(<Progress viewer="mia" athletes={athletes} unit="km" demo={demo} loader={loader} />)

    it('offers each athlete and a range while loading', () => {
        const html = page(false)
        expect(html).toContain('Eli')
        expect(html).toMatch(/aria-label="Date range".*>1M<.*>6M<.*>1Y<.*>3Y<.*>All</)
        expect(html).toContain('Loading')
    })

    it('does not ask a server in demo mode without demo data', () => {
        expect(page(true)).toContain('demo')
        expect(page(true)).not.toContain('Loading')
        expect(page(true, async () => full())).toContain('Loading')
    })
})

// Fictional group members. Eli runs slower than Mia and has been getting faster too.
const mia = { id: 'mia', name: 'Mia Chen', colorIndex: 0 }
const eli = { id: 'eli', name: 'Eli Brooks', colorIndex: 1 }
const zoe = { id: 'zoe', name: 'Zoe Grant', colorIndex: 2 }

function friend(): ProgressData {
    const slower = rows.map(row => ({
        ...row,
        analysis: { ...row.analysis!, best: Object.fromEntries(Object.entries(row.analysis!.best).map(([t, v]) => [t, v! * 0.85])) },
    }))
    return build({ athleteId: 'eli', rows: slower, health: [], goal: { ...goal, target: '3:40:00' } })
}

describe('group', () => {
    const members: Member[] = [
        { person: mia, state: full() },
        { person: eli, state: friend() },
        { person: zoe, state: build() },
    ]
    const section = (list = members, slots: (string | null)[] = [null, null, null]) =>
        renderToStaticMarkup(<GroupSection members={list} unit="km" slots={slots} toggle={() => {}} retry={() => {}} />)
    const row = (html: string, name: string) =>
        html
            .split('<tr')
            .find(part => part.includes(name))
            ?.split('</tr>')[0] as string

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
        const html = section([must(members[0]), must(members[2]), must(members[1])])
        expect(html.indexOf('Zoe Grant')).toBeLessThan(html.indexOf('Eli Brooks'))
    })

    it('says what is missing instead of a value', () => {
        const zoeRow = row(section(), 'Zoe Grant')
        expect(zoeRow.match(/class="lacking"/g)).toHaveLength(4)
        expect(zoeRow).toContain('No max heart rate')
        expect(zoeRow.replace(/<[^>]+>/g, ' ')).not.toMatch(/\d|—|Unchanged|slower|lower/)
    })

    it('does not show easy running as lost fitness', () => {
        const friendly = friend()
        const weeks = friendly.weeks.map((week, i) =>
            i < friendly.weeks.length - 3 ? week : { ...week, threshold: null, vo2max: null, vo2Source: null, predictionSec: null },
        )
        const eliRow = row(section([must(members[0]), { person: eli, state: { ...friendly, weeks } }]), 'Eli Brooks')
        expect(eliRow.match(/No hard run in the last 90 days/g)).toHaveLength(3)
        expect(eliRow).not.toMatch(/slower|lower/)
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
        const four = ['a', 'b', 'c', 'd'].map((id, i) => ({ person: { id, name: 'Peer ' + id, colorIndex: i }, state: build() }))
        const html = section([must(members[0]), ...four], ['a', 'b', 'c'])
        const chips = html.match(/<button[^>]*aria-pressed[^>]*>.*?<\/button>/g)!
        expect(chips.filter(chip => chip.includes('aria-disabled="true"'))).toHaveLength(1)
        expect(chips[3]).toContain('aria-disabled="true"')
        expect(chips[3]).toContain('aria-describedby')
        expect(html).toContain('Turn one off')
    })

    it('shows who is still loading, and keeps a failure to its own line', () => {
        const html = section([must(members[0]), { person: eli, state: 'loading' }, { person: zoe, state: 'failed' }])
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
        const html = section([must(members[0])])
        expect(html).toContain('Group members who share their workouts will appear here.')
        expect(html).not.toContain('<table')
        expect(html).not.toContain('<button')
    })
})

describe('compared cards', () => {
    const peers: Peer[] = [{ person: eli, progress: friend(), slot: 0 }]
    const compared = (list: Peer[] = peers) =>
        renderToStaticMarkup(
            <ProgressCards progress={full()} unit="km" own name="Mia Chen" range="6M" blocksOn toggleBlocks={() => {}} peers={list} />,
        )

    it('draws chosen peers beside the viewer on comparable markers only', () => {
        const html = compared()
        for (const title of ['Mileage history', 'Weekly climbing', 'Threshold pace', 'VO2max']) {
            expect(card(html, title), title).toContain('>Eli<')
            expect(card(html, title), title).toContain('>You<')
        }
        for (const title of ['Predicted finish', 'Fitness, fatigue and form', 'Aerobic efficiency', 'Resting HR', 'HRV']) {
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
        const html = compared([{ person: zoe, progress: build(), slot: 1 }])
        const intensity = card(html, 'Intensity')
            .split('<tr')
            .find(part => part.includes('>Zoe<'))!
            .split('</tr>')[0]
        expect(intensity).toContain('No max heart rate')
        expect(intensity).not.toContain('0%')
        expect(card(html, 'Mileage history')).toContain('>Zoe<')
        expect(html).not.toMatch(/NaN|undefined|Infinity/)
    })

    it('is unchanged with no one chosen', () => {
        const plain = (html: string) => html.replace(/_R_\w*_|«\w+»/g, '')
        expect(plain(compared([]))).toBe(plain(render(full())))
    })

    it('tells apart two members with the same first name', () => {
        const html = compared([{ person: { ...eli, name: 'Mia Adler' }, progress: friend(), slot: 0 }])
        expect(card(html, 'Mileage history')).toContain('>Mia Adler<')
    })
})

/** What another member receives when only these are ticked, made by the server's own filter. */
function seen(...ticked: Category[]) {
    const access = accessOf(
        {
            athleteId: 'mia',
            visibility: 'group',
            shareRoutes: false,
            shareHealthMetrics: false,
            privacyZoneRadiusM: 200,
            hideEnds: true,
            categories: ticked,
        },
        'eli',
    )
    return shareProgress(full(), access)
}
const peerView = (...ticked: Category[]) => render(seen(...ticked), { own: false })

describe('what a member does not share', () => {
    it('is named for every card, and never drawn as nothing or zero', () => {
        const html = peerView()
        for (const title of titles) {
            const part = card(html, title)
            expect(part, title).toContain('Mia Chen does not share')
            expect(part, title).not.toContain('class="trend-chart')
        }
        expect(html).toContain('>Not shared</h2>')
        expect(html).not.toContain('Waiting for data')
        expect(html).not.toMatch(/NaN|undefined|Infinity|has no |No workouts|\byour\b/i)
    })

    it('shows the goal without predictions, and predictions without the goal', () => {
        const goalOnly = card(peerView('goal'), 'Predicted finish')
        expect(goalOnly).toContain('does not share race predictions')
        const predictionOnly = card(peerView('predictions'), 'Predicted finish')
        expect(predictionOnly).toMatch(/\d:\d\d:\d\d/)
        expect(predictionOnly).toContain('The race is not shared.')
        expect(predictionOnly).not.toContain('Marathon')
        expect(predictionOnly).not.toContain('has no race goal')
    })

    it('shows LT1 on its own, and LT2 without heart-rate fields it may not have', () => {
        const lt1 = card(peerView('lt1'), 'LT1 pace')
        expect(lt1).toMatch(/\d:\d\d \/km/)
        expect(lt1).not.toContain('LT2')
        const lt2 = card(peerView('lt2'), 'Threshold pace')
        expect(lt2).toContain('LT2')
        expect(lt2).not.toContain('LT1')
        expect(lt2).not.toContain('Max ')
    })

    it('splits easy, moderate and hard from mileage, and the six zones from heart rate', () => {
        const mileage = card(peerView('mileage'), 'Intensity')
        expect(mileage).toMatch(/\d+% easy/)
        expect(mileage).not.toContain('6 zones')
        expect(mileage).not.toContain('Max heart rate')
        const heart = card(peerView('heartRate'), 'Intensity')
        expect(heart).toContain('Weekly time in each heart-rate zone')
        // The split is shared with mileage, so it is not rebuilt from the zones.
        expect(heart).not.toMatch(/% easy|3 levels|moderate and|Weekly share of easy/)
        expect(card(peerView('heartRate'), 'Mileage history')).toContain('does not share mileage')
    })

    it('marks a peer’s hidden figures as not shared in the group and the split', () => {
        const members: Member[] = [
            { person: { id: 'eli', name: 'Eli Brooks', colorIndex: 1 }, state: full() },
            { person: { id: 'mia', name: 'Mia Chen', colorIndex: 0 }, state: seen() },
        ]
        const group = renderToStaticMarkup(
            <GroupSection members={members} unit="km" slots={[null, null, null]} toggle={() => {}} retry={() => {}} />,
        )
        const row = group.split('<tr').find(part => part.includes('Mia Chen'))!
        expect(row.match(/Not shared/g)).toHaveLength(4)
        expect(row).not.toContain('max heart rate')
        const html = renderToStaticMarkup(
            <ProgressCards
                progress={full()}
                unit="km"
                own
                name="Eli Brooks"
                range="6M"
                blocksOn
                toggleBlocks={() => {}}
                peers={[{ person: must(members[1]).person, progress: seen(), slot: 0 }]}
            />,
        )
        const split = must(html.split('class="split-compare"')[1]).split('</table>')[0]
        expect(split).toContain('Not shared')
    })

    it('never says a hidden max heart rate is missing', () => {
        const all = ['lt1', 'lt2', 'vo2max', 'predictions', 'mileage', 'fitness', 'goal'] as const
        // Shared estimates that are blank because of too little hard running.
        const empty = seen(...all)
        const html = renderToStaticMarkup(
            <ProgressCards
                progress={{
                    ...empty,
                    weeks: empty.weeks.map(week => ({ ...week, threshold: null, vo2max: null, vo2Source: null, predictionSec: null })),
                }}
                unit="km"
                own={false}
                name="Mia Chen"
                range="6M"
                blocksOn
                toggleBlocks={() => {}}
                peers={[]}
            />,
        )
        expect(html).not.toMatch(/max heart rate/i)
        expect(html).toContain('No estimate in the last 90 days')
    })

    it('gives no false reason for a shared reading that is missing, or for a week whose totals are hidden', () => {
        const access = accessOf(
            {
                athleteId: 'mia',
                visibility: 'group',
                shareRoutes: false,
                shareHealthMetrics: true,
                privacyZoneRadiusM: 200,
                hideEnds: true,
                categories: ['restingHr', 'hrvSleep'],
            },
            'eli',
        )
        const none = render(shareProgress(build({ rows }), access), { own: false })
        expect(card(none, 'Resting HR')).toContain('There are not enough resting heart rate readings for Mia Chen yet.')
        expect(card(none, 'HRV')).toContain('There are not enough HRV readings')
        // Whether that week had workouts is shared with mileage, so the zones do not say.
        const zones = seen('heartRate')
        const quiet = { ...zones, weeks: zones.weeks.map((week, i) => (i % 2 ? { ...week, zones: null } : week)) }
        expect(card(render({ ...quiet, weeks: quiet.weeks.slice(0, -1) }, { own: false }), 'Intensity')).not.toMatch(
            /No workouts|No heart rate/,
        )
    })
})

it('splits each week into easy, moderate and hard from its six zones', () => {
    const weeks = full().weeks.filter(week => week.zones)
    expect(weeks.length).toBeGreaterThan(30)
    for (const { zones, split } of weeks)
        expect(split).toEqual([must(zones![0]) + must(zones![1]), must(zones![2]) + must(zones![3]), must(zones![4]) + must(zones![5])])
})

describe('how each number is made', () => {
    const link = 'class="method-link"'

    it('is linked from every card, full or blank, and from the change summary', () => {
        for (const progress of [full(), build(), build({ rows, goal })])
            for (const own of [true, false])
                for (const title of titles) expect(card(render(progress, { own }), title), title).toContain(link)
        const markers = must(render(full()).split('class="markers"')[1]).split('</section>')[0]
        expect(markers).toContain(link)
        const group = renderToStaticMarkup(
            <GroupSection
                members={[
                    { person: mia, state: full() },
                    { person: eli, state: friend() },
                ]}
                unit="km"
                slots={[null, null, null]}
                toggle={() => {}}
                retry={() => {}}
            />,
        )
        expect(group).toContain(link)
    })

    it('is not linked where something is not shared', () => {
        expect(peerView()).not.toContain(link)
        expect(card(peerView('goal'), 'Predicted finish')).not.toContain(link)
        expect(card(peerView('predictions'), 'Predicted finish')).toContain(link)
        expect(card(peerView('lt1'), 'LT1 pace')).toContain(link)
    })

    it('is not linked for an estimate the sport does not have', () => {
        const ride = render(build({ discipline: 'ride', goal }))
        for (const title of ['Predicted finish', 'Threshold speed', 'VO2max']) expect(card(ride, title), title).not.toContain(link)
        expect(card(ride, 'Mileage history')).toContain(link)
    })

    it('knows only the numbers that were sent', () => {
        const own = subjectOf(full(), true)
        expect(own).toMatchObject({ own: true, maxHr: 188, formulas: null })
        const rests = health.map(day => day.restingHr).sort((a, b) => a - b)
        expect(own.restingHr).toBeCloseTo((must(rests[99]) + must(rests[100])) / 2, 5)
        expect(own.hardHr).toBe(full().weeks.at(-1)!.thresholdHrLow)

        expect(subjectOf(seen(), false)).toEqual(nobody)
        expect(subjectOf(seen('heartRate'), false)).toEqual({ ...nobody, maxHr: 188 })
        // Resting heart rate cannot be checked against a threshold that is not shared, so it stays out.
        expect(subjectOf(seen('heartRate', 'restingHr'), false)).toEqual({ ...nobody, maxHr: 188 })
        expect(subjectOf({ ...full(), formulas: 'women' }, false).formulas).toBeNull()
    })

    it('leaves out a resting heart rate that does not give the threshold shown', () => {
        const progress = full()
        const weeks = progress.weeks.map(week => ({ ...week, thresholdHrLow: week.thresholdHrLow! + 3 }))
        expect(subjectOf({ ...progress, weeks }, true).restingHr).toBeNull()
    })
})
