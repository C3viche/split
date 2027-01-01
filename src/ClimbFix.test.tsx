import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Workout } from './Activities'
import { ClimbFix } from './ClimbFix'
import type { NormalizedActivity } from './data'
import type { Unit } from './metrics'

const marathon: NormalizedActivity = {
    id: 'w',
    athleteId: 'a',
    source: 'garmin',
    sport: 'road_run',
    startTimeUtc: '2026-10-11T12:30:00Z',
    tzOffsetMinutes: -300,
    durationSec: 12_000,
    distanceM: 42_195,
    elevationGainM: 2020,
    elevationLossM: 2000,
}
const ana = { id: 'a', name: 'Ana', colorIndex: 0 }
const text = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')
const line = (item: NormalizedActivity, more: { unit?: Unit; asked?: boolean } = {}) =>
    renderToStaticMarkup(<ClimbFix viewer="a" item={item} unit="mi" {...more} />)

describe('the climb of a workout', () => {
    it('offers to fix a climb that looks right, and nothing else', () => {
        const html = text(line({ ...marathon, elevationGainM: 140 * 0.3048 }))
        expect(html).toContain('Fix climb')
        expect(html).not.toMatch(/looks too high|It’s right|Use that number/)
    })
    it('says that a climb looks too high, and offers to fix it or keep it', () => {
        const html = text(line(marathon))
        expect(html).toContain('This climb looks too high for the distance.')
        expect(html).toContain('Fix climb')
        expect(html).toContain('It’s right')
    })
    it('stops suggesting once it was confirmed', () => {
        expect(text(line({ ...marathon, climbChecked: true }))).not.toContain('looks too high')
    })
    it('says what the watch recorded once the climb was typed, and offers to undo', () => {
        const html = text(line({ ...marathon, elevationGainM: 42.7, elevationLossM: undefined, climbAdjusted: true, climbRecordedM: 2020 }))
        expect(html).toContain('Garmin recorded 6,627 ft.')
        expect(html).toContain('Use that number')
        expect(html).toContain('Fix climb')
        expect(html).not.toMatch(/looks too high/)
    })
    it('says that Split corrected a climb, what the watch recorded, and offers one button to undo it', () => {
        const fixed = { ...marathon, elevationGainM: 140, elevationLossM: undefined, climbFixed: true as const, climbRecordedM: 2020 }
        const html = text(line(fixed))
        expect(html).toContain('Garmin recorded 6,627 ft. Split corrected it from the ground heights.')
        expect(html).toContain('Undo')
        expect(html).toContain('Fix climb')
        expect(html).not.toMatch(/looks too|Use it/)
        expect(text(line(fixed, { unit: 'km' }))).toContain('Garmin recorded 2,020 m.')
    })
    it('suggests a number with the unit the member reads, and offers to use it or keep the recorded one', () => {
        const suggestion = { ...marathon, climbSuggestedM: 140, climbSuggestWhy: 'high' as const }
        const html = text(line(suggestion))
        expect(html).toContain('Garmin recorded 6,627 ft, which looks too high. The ground heights say about 459 ft.')
        expect(html).toContain('Use it')
        expect(html).toContain('It’s right')
        expect(html).toContain('Fix climb')
        expect(html).not.toContain('looks too high for the distance')
        expect(text(line(suggestion, { unit: 'km' }))).toContain('about 140 m.')
        expect(text(line({ ...suggestion, climbSuggestWhy: 'low' }))).toContain('looks too low')
    })
    it('has no field to fill in for a workout without a climb', () => {
        expect(line({ ...marathon, elevationGainM: undefined })).toBe('')
    })
    it('opens an empty field in the unit that is read, with what was recorded beside it', () => {
        const feet = line(marathon, { asked: true })
        expect(text(feet)).toContain('Climb in ft')
        expect(text(feet)).toContain('Garmin recorded 6,627 ft.')
        expect(feet).toMatch(/<input[^>]*value=""/)
        expect(text(line(marathon, { asked: true, unit: 'km' }))).toMatch(/Climb in m.*Garmin recorded 2,020 m\./)
        expect(feet).toContain('Save')
        expect(feet).toContain('Cancel')
    })
})

describe('a workout', () => {
    const open = (item: NormalizedActivity, own: boolean) =>
        text(renderToStaticMarkup(<Workout person={ana} unit="mi" load={null} close={() => {}} item={item} own={own} />))
    const adjusted = { ...marathon, elevationGainM: 42.7, elevationLossM: undefined, climbAdjusted: true as const, climbRecordedM: 2020 }
    it('shows the typed climb as adjusted, and no loss', () => {
        const html = open(adjusted, true)
        expect(html).toContain('140 ft Adjusted')
        expect(html).not.toContain('Elevation loss')
    })
    it('gives a peer the adjusted climb and none of the buttons or the recorded number', () => {
        const html = open({ ...adjusted, climbRecordedM: undefined }, false)
        expect(html).toContain('140 ft Adjusted')
        expect(html).not.toMatch(/Fix climb|Use that number|It’s right|6,627|looks too high/)
    })
    it('marks a corrected climb with who corrected it, and hands a peer only the number', () => {
        const fixed = { ...marathon, elevationGainM: 140, elevationLossM: undefined, climbFixed: true as const, climbRecordedM: 2020 }
        expect(open(fixed, true)).toContain('459 ft Corrected by Split')
        const peer = open({ ...fixed, climbFixed: undefined, climbRecordedM: undefined }, false)
        expect(peer).toContain('459 ft')
        expect(peer).not.toMatch(/Corrected|Undo|Fix climb|6,627/)
    })
    it('suggests the fix to its owner only', () => {
        expect(open(marathon, true)).toContain('looks too high')
        expect(open(marathon, false)).not.toContain('looks too high')
    })
})
