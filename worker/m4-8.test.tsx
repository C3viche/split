import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { Dashboard } from '../src/App'
import { ProviderSections } from '../src/Connections'
it('empty dashboard offers connection and upload without invented workouts', () => {
    const html = renderToStaticMarkup(
        <Dashboard
            name="Split"
            today="2026-12-21"
            demo={false}
            data={{ viewerId: 'owner', athletes: [{ id: 'owner', name: 'Runner', colorIndex: 0 }], groups: [], activities: [], goals: [] }}
        />,
    )
    expect(html).toContain('Connect a watch')
    expect(html).toContain('Upload files')
    expect(html).not.toContain('Demo data')
})

it('keeps provider positions stable and has no importer token to create', () => {
    const garmin = { id: 'g1', source: 'garmin' as const, state: 'ready', checked: null, health: 0, managed: true }
    const coros = { ...garmin, id: 'c1', source: 'coros' as const, state: 'current', managed: false }
    function sections(connections: (typeof garmin | typeof coros)[], enabled = false) {
        const html = renderToStaticMarkup(
            <ProviderSections
                accounts={{ connections, garmin: true, coros: enabled, review: [] }}
                action={() => {}}
                connect={async () => {}}
            />,
        )
        expect([...html.matchAll(/<h3>(.*?)<\/h3>/g)].map(match => match[1])).toEqual(['COROS', 'Garmin'])
        expect(html).not.toContain('Create importer token')
        return html.split('</section>')
    }
    const [pending, empty] = sections([])
    expect(pending).toMatch(/<button[^>]*disabled[^>]*>Connect COROS/)
    expect(pending).toContain('FIT')
    expect(empty).toContain('Connect Garmin')
    const [available, connected] = sections([garmin], true)
    expect(available).toContain('>Connect COROS</button>')
    expect(available).not.toContain('disabled')
    expect(connected).toContain('Sync now')
    expect(sections([garmin, coros], true)[0]).toContain('Sync now')
})
