import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { CourseFile } from '../model'
import ObstacleRace from './ObstacleRace'

vi.stubGlobal('matchMedia', () => ({ matches: false }))
const file = JSON.parse(readFileSync(new URL('../files/courses/socalsuper.json', import.meta.url), 'utf8')) as CourseFile
const render = (expectedSec: number | null | undefined, demo = true) =>
    renderToStaticMarkup(
        <ObstacleRace
            viewer="mia"
            demo={demo}
            file={file}
            me={{ id: 'mia', name: 'You', athlete: 0, color: 'red', lane: 0 }}
            unit="mi"
            day="2027-06-19"
            targetSec={3900}
            expectedSec={expectedSec}
            still={() => false}
            heading={<h1>SoCal Spartan Super</h1>}
            picker={null}
            team={null}
        />,
    )

it('shows the finish time in three parts, with what is not known said plainly', () => {
    const html = render(3000)
    expect(html).toContain('Running')
    expect(html).toContain('28 obstacles')
    expect(html).toMatch(/\d penalty loops?/)
    // The made-up answers leave obstacles unanswered: that is its own state, and the time is a best case.
    expect(html).toMatch(/Best case, if you clear the \d+ you are not sure of\. Up to [\d:]+ if you miss them/)
    expect(html).toContain('What could you clear?')
    expect(html).toContain('Pace and penalty loop')
    expect(html).toContain('Your target is 1:05:00')
})
it('says when the pace is a guess, and works out nothing from runs that are not known yet', () => {
    expect(render(null)).toContain('uses a guess')
    expect(render(3000)).not.toContain('uses a guess')
    const waiting = render(undefined)
    expect(waiting).toContain('Loading your answers')
    expect(waiting).not.toContain('penalty loop</dt>')
})
it('has a real control for everything the picture shows, and says whose the answers are', () => {
    const html = render(3000)
    expect(html).toContain('aria-label="Play the race"')
    expect(html).toContain('aria-label="Time in the race"')
    expect(html).toContain('Next obstacle')
    expect(html).toMatch(/aria-label="Go to Hurdles, obstacle 1: Must finish"/)
    expect(html).toMatch(/aria-label="Go to Spear throw, obstacle \d+: Misses it"/)
    expect(html).toContain('Follow the runner')
    expect(html).toContain('OpenStreetMap')
    expect(html).toContain('Meshy')
})
