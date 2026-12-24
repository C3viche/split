import { renderToString } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { Arranging } from './arrangement'
import { TrainingLab } from './Lab'
import { progressBoard } from './layout'
import { mockLab } from './mock'

const data = vi.hoisted((): { value: unknown } => ({ value: undefined }))
vi.mock('./Goals', async original => ({ ...(await original<object>()), useFresh: () => data.value }))
const page = () =>
    renderToString(
        <Arranging page="progress" board={progressBoard} sent={null} save={async () => {}}>
            <TrainingLab viewer="eli" unit="mi" back={null} />
        </Arranging>,
    ).replace(/<!-- -->/g, '')
const lab = mockLab('2026-12-24', 'eli')

it('shows every section with its cells, each one able to open and to go on Progress', () => {
    data.value = { data: lab, failed: false }
    const html = page(),
        cells = html.match(/class="lab-cell"/g)!.length
    expect(html).toContain('Every activity')
    expect(html.match(/class="lab-pin"/g)).toHaveLength(cells)
    expect(html.match(/aria-expanded="false"/g)).toHaveLength(cells)
    expect(html).toContain('On Progress<span class="sr-only">: Threshold pace')
    expect(html).toContain('Show on Progress<span class="sr-only">: Training load')
})
it('says in one line that a sport was never recorded', () => {
    const none = { workouts: null, distanceM: null, durationSec: null, elevationM: null, longestM: null }
    data.value = { data: { ...lab, weeks: lab.weeks.map(week => ({ ...week, swim: none })) }, failed: false }
    expect(page()).toContain('No swims recorded yet.')
})
it('names what has no number yet', () => {
    const swam = { workouts: 1, distanceM: 1000, durationSec: 1200, elevationM: 0, longestM: 1000 }
    data.value = { data: { ...lab, weeks: lab.weeks.map(week => ({ ...week, swim: swam, swimSpeed: null })) }, failed: false }
    expect(page()).toMatch(/Waiting for data.*Swim threshold pace/)
})
it('has words for loading, failing and no workouts', () => {
    data.value = { failed: false }
    expect(page()).toContain('Loading your statistics')
    data.value = { failed: true }
    expect(page()).toContain('Try again')
    data.value = { data: { progress: { ...lab.progress, weeks: [], days: [] }, weeks: [] }, failed: false }
    expect(page()).toContain('No workouts yet.')
})
