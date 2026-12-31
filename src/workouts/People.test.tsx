import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { demoFriends } from './demoFriends'
import { FriendsMapSchema, HeatSchema } from './friends'
import { PeopleRow, type Shown } from './People'

const today = '2026-12-30'
const people: Shown[] = [
    { id: '', name: 'You', color: 7, on: true, maps: 'own', layer: 'ready' },
    { id: 'eli', name: 'Eli', color: 6, on: true, maps: 'routes', layer: 'ready' },
    { id: 'zoe', name: 'Zoe', color: 8, on: false, maps: 'heat', layer: 'failed' },
]
const row = (shown: Shown[]) =>
    renderToStaticMarkup(<PeopleRow people={shown} toggle={() => undefined} retry={() => undefined} sharing={null} />)

describe('the made-up friends of the demo', () => {
    it('answer the way the server does, one with routes and one with only a heatmap', () => {
        const friends = demoFriends(today)
        expect(() => FriendsMapSchema.parse(friends.map)).not.toThrow()
        expect(friends.map.people.map(person => person.maps)).toEqual(['routes', 'heat'])
        expect(friends.list('eli').rows.length).toBeGreaterThan(10)
        expect(Object.keys(friends.lines('eli', 2026)).length).toBeGreaterThan(5)
        expect(() => HeatSchema.parse(friends.heat('zoe'))).not.toThrow()
    })
    it('give a heatmap no workout, date or time', () => {
        expect(JSON.stringify(demoFriends(today).heat('zoe'))).toMatch(/^\{"levels":\["[?-~ ]*","[?-~ ]*","[?-~ ]*","[?-~ ]*"\]\}$/)
    })
})

describe('the row of names', () => {
    it('shows each person with a switch, pressed for those who are on', () => {
        const html = row(people)
        expect(html.match(/aria-pressed="true"/g)).toHaveLength(2)
        expect(html.match(/aria-pressed="false"/g)).toHaveLength(1)
        expect(html).toContain('--c:var(--athlete-0)')
    })
    it('says in words, not by color, which maps are heat only and which did not load', () => {
        const html = row(people)
        expect(html).toContain('(heatmap only)')
        expect(html).toContain('(did not load)')
        expect(html).toContain('A map did not load.')
    })
})
