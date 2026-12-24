import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { must } from './testing'

type Color = number[]
const css = readFileSync('src/theme.css', 'utf8').split('.dashboard[data-theme=dark]')
const read = (hex: string): Color => [1, 3, 5, 7].map(at => (at < hex.length ? parseInt(hex.slice(at, at + 2), 16) / 255 : 1))
const tokens = (block: string): Record<string, Color> =>
    Object.fromEntries([...block.matchAll(/--([\w-]+): (#[0-9a-f]+);/g)].map(([, name, hex]) => [name, read(must(hex))]).reverse())
const over = (top: Color, under: Color) => under.slice(0, 3).map((value, i) => must(top[i]) * must(top[3]) + value * (1 - must(top[3])))
const light = (color: Color) =>
    [0.2126, 0.7152, 0.0722].reduce(
        (sum, share, i) => sum + share * (must(color[i]) <= 0.04045 ? must(color[i]) / 12.92 : ((must(color[i]) + 0.055) / 1.055) ** 2.4),
        0,
    )
function contrast(a: Color, b: Color) {
    const sorted = [light(a), light(b)].sort((x, y) => x - y)
    const [low, high] = [must(sorted[0]), must(sorted[1])]
    return (high + 0.05) / (low + 0.05)
}

it.each([
    ['light', must(css[0])],
    ['dark', must(css[2])],
])('keeps the %s map readable: text on glass, names on the ground, the line in its casing', (_, block) => {
    const color = tokens(block)
    const token = (name: string) => must(color[name])
    const named = (start: string) => Object.entries(color).filter(([name]) => name.startsWith(start))
    const ramps = named('ramp-')
    expect(ramps).toHaveLength(15)
    // The worst case: the glass lies on nothing but the one color, also under a pressed control.
    for (const [name, under] of [...ramps, ...named('map-'), ['ink', token('ink')] as const]) {
        const glass = over(token('glass'), under)
        expect(contrast(token('ink'), glass), name).toBeGreaterThanOrEqual(4.5)
        expect(contrast(token('ink'), over(token('glass-line'), glass)), name + ', pressed').toBeGreaterThanOrEqual(4.5)
    }
    for (const [name, text] of named('map-name')) expect(contrast(text, token('map-land')), name).toBeGreaterThanOrEqual(4.5)
    for (const [name, line] of ramps) expect(contrast(line, token('surface')), name).toBeGreaterThanOrEqual(3)
})
