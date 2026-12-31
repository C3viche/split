/// <reference types="node" />
import { readFileSync, readdirSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { MetricCard, RangeStrip } from './cards'
import type { Explained } from './MethodLink'
import { nobody } from './methods'
import { must } from './testing'

const source = new URL('./', import.meta.url)
const read = (file: string) => readFileSync(new URL(file, source), 'utf8')
const literal =
    /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\([^)]*\)|(?<=(?:color|background|border|fill|stroke|shadow)[\w-]*\s*[:=][^;\n]*(?<![-\w]))(?:white|black)(?![-\w])/gi

// account.ts paints white behind a transparent photo before saving it as JPEG. That is image data, not UI.
// course/palette.ts, course/spartan/colors.ts, track/colors.ts and world/paint.ts are the paint of the 3D pictures, which WebGL needs in light and dark at once. All words and controls over it use the theme.
const exempt = ['theme.css', 'account.ts', 'course/palette.ts', 'course/spartan/colors.ts', 'track/colors.ts', 'world/paint.ts']

it('no color literal outside theme.css', () => {
    const variables = new Map<string, string>()
    for (const [, name, value] of read('theme.css').matchAll(/(--[\w-]+):\s*([^;}]+)/g)) {
        variables.set(must(value).trim().toLowerCase(), must(name))
    }
    const files = readdirSync(source, { recursive: true, encoding: 'utf8' }).filter(
        file => /\.(tsx?|css)$/.test(file) && !/\.test\.tsx?$/.test(file) && !exempt.includes(file),
    )
    const found = files.flatMap(file =>
        read(file)
            .split('\n')
            .flatMap((line, i) =>
                [...line.matchAll(literal)].map(([text]) => {
                    const name = variables.get(text.toLowerCase())
                    return (
                        file +
                        ':' +
                        (i + 1) +
                        ' has ' +
                        text +
                        '; use ' +
                        (name ? 'var(' + name + ')' : 'a variable defined in theme.css, such as var(--ink) or var(--line)')
                    )
                }),
            ),
    )
    expect(found).toEqual([])
})

it('a card with no value shows its empty line and no chart', () => {
    const html = renderToStaticMarkup(
        <MetricCard label="Resting HR" method={null} value={null} badge="DEVICE" sentence="Falling" empty="Connect a watch to fill this.">
            <svg data-chart="" />
        </MetricCard>,
    )
    expect(html).toContain('Connect a watch to fill this.')
    expect(html).not.toContain('data-chart')
    expect(html).not.toContain('Falling')
})

it('a card shows label, value and badge', () => {
    const html = renderToStaticMarkup(
        <MetricCard method={null} label="Threshold pace" value="4:12 /km" badge="EST" sentence="3 s faster than last month">
            <svg data-chart="" />
        </MetricCard>,
    )
    for (const text of ['Threshold pace', '4:12 /km', 'EST', '3 s faster than last month', 'data-chart']) {
        expect(html).toContain(text)
    }
})

it('range markers have text labels', () => {
    const html = renderToStaticMarkup(
        <RangeStrip
            min={100}
            max={200}
            bands={[{ from: 100, to: 150, color: 'var(--z2)', label: 'Easy' }]}
            markers={[
                { at: 160, label: 'LT1 160 bpm', color: 'var(--z3)' },
                { at: 999, label: 'LT2 999 bpm', color: 'var(--z5)' },
            ]}
        />,
    )
    for (const text of ['Easy', 'LT1 160 bpm', 'LT2 999 bpm']) expect(html).toContain(text)
    // A marker outside the range stays on the strip.
    expect(html).toContain('left:100%')
    expect(html).not.toContain('NaN')
})

it('a card links to how its number is made, also while it is blank', () => {
    const show = (value: string | null, method: Explained) => renderToStaticMarkup(<MetricCard label="HRV" value={value} method={method} />)
    const link = '<span class="sr-only">How this is calculated: HRV</span>'
    for (const value of ['60 ms', null]) {
        expect(show(value, { id: 'hrv', subject: nobody })).toContain(link)
        expect(show(value, null)).not.toContain('How this')
    }
})
