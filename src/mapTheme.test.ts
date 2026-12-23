import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

type Color = number[]
const css = readFileSync('src/theme.css', 'utf8').split('.dashboard[data-theme=dark]')
const read = (hex: string): Color => [1, 3, 5, 7].map(at => at < hex.length ? parseInt(hex.slice(at, at + 2), 16) / 255 : 1)
const tokens = (block: string): Record<string, Color> => Object.fromEntries([...block.matchAll(/--([\w-]+): (#[0-9a-f]+);/g)].map(([, name, hex]) => [name, read(hex)]).reverse())
const over = (top: Color, under: Color) => under.slice(0, 3).map((value, i) => top[i] * top[3] + value * (1 - top[3]))
const light = (color: Color) => [.2126, .7152, .0722].reduce((sum, share, i) =>
    sum + share * (color[i] <= .04045 ? color[i] / 12.92 : ((color[i] + .055) / 1.055) ** 2.4), 0)
function contrast(a: Color, b: Color) {
    const [low, high] = [light(a), light(b)].sort((x, y) => x - y)
    return (high + .05) / (low + .05)
}

it.each([['light', css[0]], ['dark', css[2]]])('keeps the %s map readable: text on glass, names on the ground, the line in its casing', (_, block) => {
    const color = tokens(block)
    const named = (start: string) => Object.entries(color).filter(([name]) => name.startsWith(start))
    const ramps = named('ramp-')
    expect(ramps).toHaveLength(15)
    // The worst case: the glass lies on nothing but the one color, also under a pressed control.
    for (const [name, under] of [...ramps, ...named('map-'), ['ink', color.ink] as const]) {
        const glass = over(color.glass, under)
        expect(contrast(color.ink, glass), name).toBeGreaterThanOrEqual(4.5)
        expect(contrast(color.ink, over(color['glass-line'], glass)), name + ', pressed').toBeGreaterThanOrEqual(4.5)
    }
    for (const [name, text] of named('map-name')) expect(contrast(text, color['map-land']), name).toBeGreaterThanOrEqual(4.5)
    for (const [name, line] of ramps) expect(contrast(line, color.surface), name).toBeGreaterThanOrEqual(3)
})
