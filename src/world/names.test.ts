import { describe, expect, it } from 'vitest'
import { makeTaken, placeNames, placeTags, type Label, type Tag } from './names'

const size = { width: 800, height: 600 },
    room = { left: 100, top: 40, right: 0, bottom: 60 }
const label = (text: string, x: number, y: number, more: Partial<Label> = {}): Label => ({
    key: [text, x, y].join(' '),
    text,
    kind: 'place',
    x,
    y,
    angle: 0,
    width: 80,
    space: Infinity,
    rank: 100,
    ...more,
})
const nothing = () => ({ all: makeTaken(), routes: makeTaken() })
const place = (labels: Label[], lines = nothing(), most = 20) => placeNames(labels, size, room, most, lines).map(({ text }) => text)

describe('names on the streets', () => {
    it('keep apart, the best known first', () => {
        expect(place([label('Village', 400, 300), label('City', 440, 304, { rank: 90 }), label('Far', 400, 400)])).toEqual(['City', 'Far'])
    })

    it('stay out from under the words and inside the picture', () => {
        expect(
            place([
                label('Left', 120, 300),
                label('Top', 400, 42),
                label('Right', 780, 300),
                label('Low', 400, 545),
                label('In', 400, 300),
            ]),
        ).toEqual(['In'])
    })

    it('do not cover the picked route', () => {
        const lines = nothing()
        lines.all.line(0, 300, 800, 300)
        expect(place([label('On it', 400, 303), label('Beside it', 400, 340)], lines)).toEqual(['Beside it'])
    })

    it('may touch other routes only as a town', () => {
        const lines = nothing()
        lines.routes.line(0, 300, 800, 300)
        expect(place([label('Town', 200, 300), label('Street', 400, 300, { kind: 'road', space: 500 })], lines)).toEqual(['Town'])
    })

    it('need a street that is straight for long enough', () => {
        const street = (text: string, space: number, y: number) => label(text, 400, y, { kind: 'road', space })
        expect(place([street('Short', 85, 200), street('Long', 120, 300)])).toEqual(['Long'])
    })

    it('come again only along a street, and far enough on', () => {
        const street = (x: number) => label('Main', x, 300, { kind: 'road', space: 300 })
        expect(place([street(200), street(400), street(600)])).toEqual(['Main', 'Main'])
        expect(place([label('Park', 200, 200), label('Park', 600, 400, { kind: 'green' })])).toEqual(['Park'])
    })

    it('take only the room of a slanted text', () => {
        const slanted = label('Slanted', 400, 300, { angle: 90, kind: 'road', space: 300 })
        expect(place([slanted, label('Close', 480, 300)])).toEqual(['Slanted', 'Close'])
    })

    it('are no more than asked for', () => {
        expect(place([label('A', 200, 100), label('B', 200, 200), label('C', 200, 300)], nothing(), 2)).toEqual(['A', 'B'])
    })
})

describe('names beside the spots of the globe', () => {
    const tag = (x: number, y: number, more: Partial<Tag> = {}): Tag => ({ x, y, reach: 10, width: 90, ...more })
    const sides = (tags: Tag[]) => placeTags(tags, size, room).map(place => place?.side)

    it('stand to the right, or where there is room', () => {
        expect(sides([tag(400, 300), tag(760, 300), tag(400, 305)])).toEqual([0, 1, 1])
    })

    it('stay on their side while they fit there', () => {
        expect(sides([tag(400, 300, { side: 1 })])).toEqual([1])
        expect(sides([tag(150, 300, { side: 1 })])).toEqual([0])
    })

    it('are left out rather than put over another', () => {
        const same = Array.from({ length: 6 }, () => tag(400, 300))
        const placed = placeTags(same, size, room).filter(place => !!place)
        expect(placed.length).toBeLessThan(6)
        for (const [i, a] of placed.entries())
            for (const b of placed.slice(i + 1)) expect(Math.abs(a.y - b.y) >= 20 || Math.abs(a.left - b.left) >= 90).toBe(true)
    })
})
