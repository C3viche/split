import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { Connections, ProviderSections } from './Connections'

afterEach(() => vi.unstubAllGlobals())

function renderReturn(status: string) {
    vi.stubGlobal('location', { search: '?connection=' + status + '&error_description=private-detail' })
    return renderToStaticMarkup(<Connections viewer={{ id: 'runner', name: 'Runner', colorIndex: 0 }} unit="km" first />)
}

it('shows the COROS return outcome as soon as the accounts panel opens', () => {
    expect(renderReturn('cancelled')).toContain('cancelled')
    expect(renderReturn('rejected')).toContain('rejected')
    expect(renderReturn('exchange')).toContain('valid response')
    expect(renderReturn('identity')).toContain('verify')
    expect(renderReturn('storage')).toContain('save')
    expect(renderReturn('confirm')).toContain('Connected accounts')
})

it('keeps raw callback details and unknown status values out of the panel', () => {
    expect(renderReturn('identity')).not.toContain('private-detail')
    expect(renderReturn('untrusted-value')).not.toContain('untrusted-value')
    expect(renderReturn('constructor')).not.toContain('Connected accounts')
})

it('shows how far back each connection has reached', () => {
    const link = { source: 'garmin' as const, state: 'current', checked: null, id: 'g', health: 0, managed: true }
    const shown = (history: { reached: string | null; done: boolean } | null) =>
        renderToStaticMarkup(
            <ProviderSections
                accounts={{ garmin: true, coros: true, apple: { on: false, link: null }, review: [], connections: [{ ...link, history }] }}
                action={() => {}}
                connect={async () => {}}
            />,
        )
    expect(shown({ reached: '2025-03-09', done: false })).toContain('Still importing older history, back to Mar 9, 2025 so far')
    expect(shown({ reached: '2023-12-24', done: true })).toContain('History complete')
    expect(shown({ reached: null, done: false })).toContain('Older history not imported yet')
    expect(shown(null)).not.toMatch(/history/i)
})

it('says that health is imported and only shared when ticked, in place of asking', () => {
    const panel = renderReturn('confirm')
    expect(panel).toContain('only shared with your groups if you tick it in Privacy settings')
    expect(panel).toContain('COROS daily health is not imported yet')
    expect(panel).not.toContain('type="checkbox"')
})

it('does not claim daily health for a connection that imports none', () => {
    const link = { state: 'current', checked: null, id: 'c', health: 1, history: null, managed: false }
    const shown = (source: 'garmin' | 'coros') =>
        renderToStaticMarkup(
            <ProviderSections
                accounts={{ garmin: true, coros: true, apple: { on: false, link: null }, review: [], connections: [{ ...link, source }] }}
                action={() => {}}
                connect={async () => {}}
            />,
        )
    expect(shown('garmin')).toContain('Workouts and daily health')
    expect(shown('coros').split('</section>')[0]).not.toMatch(/daily health|Workouts only/i)
})

it('offers the faster way in while COROS history is still coming', () => {
    const link = { state: 'current', checked: null, id: 'c', health: 0, managed: false }
    const shown = (source: 'garmin' | 'coros', done: boolean) =>
        renderToStaticMarkup(
            <ProviderSections
                accounts={{
                    garmin: true,
                    coros: true,
                    apple: { on: false, link: null },
                    review: [],
                    connections: [{ ...link, source, history: { reached: '2025-03-09', done } }],
                }}
                action={() => {}}
                connect={async () => {}}
            />,
        )
    expect(shown('coros', false)).toContain('Export Data')
    expect(shown('coros', true)).not.toContain('Export Data')
    expect(shown('garmin', false)).not.toContain('Export Data')
})

it('keeps how to connect an account closed until it is opened, and says where each one stands', () => {
    const shown = (on: boolean) =>
        renderToStaticMarkup(
            <ProviderSections
                accounts={{ garmin: on, coros: on, apple: { on, link: null }, review: [], connections: [] }}
                action={() => {}}
                connect={async () => {}}
            />,
        )
    for (const [on, state] of [
        [true, 'Not connected'],
        [false, 'Not turned on'],
    ] as const) {
        const html = shown(on)
        for (const name of ['COROS', 'Garmin']) expect(html).toContain(`<summary><h3>${name}</h3><span>${state}</span>`)
        expect(html).not.toMatch(/<details[^>]* open/)
        // Nothing but the row itself is outside a drop-down.
        expect(html.replace(/<details[\s\S]*?<\/details>/g, '')).toBe('<section></section><section></section>')
    }
})
