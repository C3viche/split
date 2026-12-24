/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { must } from './testing'

const css = readFileSync(new URL('./theme.css', import.meta.url), 'utf8')
/** The variables of each theme. The dark block is the first that starts with the dark selector. */
const block = (start: string) =>
    Object.fromEntries(
        [...must(css.slice(css.indexOf(start)).split('}')[0]).matchAll(/--([\w-]+):\s*(#[0-9a-f]{6}(?:[0-9a-f]{2})?);/gi)].map(
            ([, name, value]) => [name, value],
        ),
    )
const light = block(':root, .dashboard {'),
    dark = { ...light, ...block('.dashboard[data-theme=dark]') }

type Color = [number, number, number]
const channels = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)) as Color
/** A color with transparency, laid over a solid one. */
function over(top: string, below: Color): Color {
    const alpha = top.length > 7 ? parseInt(top.slice(7), 16) / 255 : 1
    return channels(top).map((c, i) => c * alpha + must(below[i]) * (1 - alpha)) as Color
}
function luminance(color: Color) {
    const [r, g, b] = color.map(c => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4))
    return 0.2126 * must(r) + 0.7152 * must(g) + 0.0722 * must(b)
}
function contrast(a: Color, b: Color) {
    const sorted = [luminance(a), luminance(b)].sort((x, y) => x - y)
    const [low, high] = [must(sorted[0]), must(sorted[1])]
    return (high + 0.05) / (low + 0.05)
}

it.each([
    ['light', light],
    ['dark', dark],
] as const)('text and bars read on every athlete’s color in %s', (_, theme) => {
    for (const i of [0, 1, 2, 3, 4, 5]) {
        const field = channels(theme['field-' + i]),
            dip = over(theme['on-field-dip'], field)
        const on = (name: string, below = field) => contrast(over(theme[name], below), below)
        expect(on('on-field'), 'text ' + i).toBeGreaterThanOrEqual(4.5)
        expect(on('on-field-soft'), 'soft text ' + i).toBeGreaterThanOrEqual(4.5)
        expect(on('on-field-soft', dip), 'soft text on a control ' + i).toBeGreaterThanOrEqual(4.5)
        expect(on('on-field-fill'), 'bars ' + i).toBeGreaterThanOrEqual(3)
    }
})
