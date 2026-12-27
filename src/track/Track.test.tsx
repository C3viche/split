import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { firstPlan } from './model'
import { Track } from './Track'
import type { TrackPlan } from './types'

const stored = new Map<string, string>()
vi.stubGlobal('matchMedia', () => ({ matches: false }))
vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, text: string) => stored.set(key, text),
})
beforeEach(() => stored.clear())

const render = (demo = true, unit: 'mi' | 'km' = 'mi') =>
    renderToStaticMarkup(<Track viewer="mia" unit={unit} demo={demo} loader={() => new Promise(() => {})} back={null} />)
const keep = (plan: Partial<TrackPlan>, more: object = {}) =>
    stored.set(
        'split-track-mia',
        JSON.stringify({ plan: { ...firstPlan, ...plan }, race: { meters: 5000, seconds: 1200 }, paceBy: 'lap', open: null, ...more }),
    )
/** What the boxes of the sentence say, by their names. */
const boxes = (html: string) =>
    Object.fromEntries([...html.matchAll(/<input aria-label="([^"]*)"[^>]*value="([^"]*)"/g)].map(([, label, value]) => [label, value]))

it('starts with a workout to change', () => {
    const html = render()
    expect(boxes(html)).toMatchObject({ Reps: '6', 'Length of a rep': '800 m' })
    expect(html).toContain('VO2max')
    // Nothing is known yet, so nothing is claimed and nothing is asked for.
    expect(html).not.toContain('Split needs')
    expect(html).not.toContain('your pace')
})
it('says what a workout comes to for someone who typed a race', () => {
    keep({})
    const html = render()
    expect(html).toContain('from your 5 km in 20:00')
    expect(html).toContain('Daniels')
    expect(html).toContain('>3.0 mi</b> of it fast')
    expect(render(true, 'km')).toContain('>4.8 km</b> of it fast')
})
it('offers what is wrong with a workout, and the way back to their own pace', () => {
    keep({ lapSec: 80, reps: 20 })
    const html = render()
    expect(boxes(html)['Pace, for a lap']).toBe('1:20')
    expect(html).toContain('Use it')
    expect(html).toMatch(/Make it \d+ reps/)
})
it('has no rest to set when there is one rep', () => {
    keep({ reps: 1, repM: 5000 })
    const html = render()
    expect(html).not.toContain('Rest between reps, as a time')
    expect(html).toMatch(/hidden=""[^>]*aria-label="Rest between reps"/)
})
it('names both rests, and gives each its own words', () => {
    keep({ stand: true, restSec: 90 })
    expect(render()).toContain('aria-valuetext="Rest 1:30"')
    keep({ restBy: 'time', restSec: 90 })
    const jog = render()
    expect(jog).toContain('aria-valuetext="Jog 1:30"')
    expect(jog).toContain('by distance')
})
it('starts over when what was kept makes no sense', () => {
    keep({ reps: 0 })
    expect(boxes(render()).Reps).toBe('6')
    stored.set('split-track-mia', '{')
    expect(boxes(render()).Reps).toBe('6')
})
it('has nothing to save in the demo, and does for a member', () => {
    expect(render()).not.toContain('>Save<')
    expect(render(false)).toContain('>Save<')
})
