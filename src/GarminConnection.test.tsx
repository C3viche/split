import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { ProviderSections } from './Connections'
import { KeyField, refusal, sendKey } from './GarminConnection'
import { RequestFailed, update, type Accounts } from './client'
import { ImporterTokens } from './Privacy'
import { createRef } from 'react'

afterEach(() => vi.unstubAllGlobals())

const base = { source: 'garmin' as const, state: 'current', checked: null, id: 'g1', health: 1, history: null, managed: true }
function panel(connection: Partial<typeof base> | null, garmin = true) {
    const accounts: Accounts = {
        garmin,
        coros: true,
        apple: { on: false, link: null },
        review: [],
        connections: connection ? [{ ...base, ...connection }] : [],
    }
    return renderToStaticMarkup(<ProviderSections accounts={accounts} action={() => {}} connect={async () => {}} />).split('</section>')[1]!
}

it('walks a new member through Garmin’s key page and says what happens to the key', () => {
    const html = panel(null)
    expect(html).toContain('<ol')
    expect(html).toContain('href="https://connect.garmin.com/app/settings/personalApiToken" target="_blank" rel="noreferrer"')
    expect(html).toContain('30 days to one year')
    expect(html).toContain('shows it only once')
    expect(html).toContain('Split encrypts the key and never shows it again')
    expect(html).toContain('could technically still reach it')
    expect(html).toContain('delete it at Garmin at any time')
    expect(html).toContain('workouts and daily health')
    expect(html).toContain('>Connect Garmin</button>')
    expect(html.indexOf('technically')).toBeLessThan(html.indexOf('Connect Garmin</button>'))
    expect(html).not.toContain('Create importer token')
})

it('sets the key field up as a password nobody else sees', () => {
    const html = panel(null)
    expect(html).toMatch(/<input[^>]*type="password"/)
    for (const part of ['name="garmin-key"', 'autoComplete="off"', 'autoCapitalize="off"', 'spellCheck="false"'])
        expect(html).toContain(part)
    expect(html).not.toContain('value=')
})

it('says Garmin is off and points to uploads', () => {
    const html = panel(null, false)
    expect(html).toContain('Garmin is not turned on')
    expect(html).not.toContain('Connect Garmin')
})

it('offers the right controls for a connection Split holds the key for', () => {
    const html = panel({})
    for (const text of ['Connected', 'Workouts and daily health', 'Sync now', 'Recheck last 30 days', 'Replace key', 'Disconnect'])
        expect(html).toContain(text)
    expect(html).not.toMatch(/<details[^>]* open/)
})

it('asks for a key from the same account, with the form open and no sync, when Garmin turned the key down', () => {
    const html = panel({ state: 'reconnect' })
    expect(html).toContain('Reconnect required')
    expect(html).toContain('no longer accepts the key')
    expect(html).toContain('Use the same Garmin account')
    expect(html).toContain('could technically still reach it')
    expect(html).toMatch(/<details[^>]* open/)
    expect(html).not.toContain('Sync now')
    expect(html).not.toContain('Recheck')
})

it('keeps a private Worker working and offers the move', () => {
    const html = panel({ managed: false })
    expect(html).toContain('Recheck last 30 days')
    expect(html).toContain('Disconnect')
    expect(html).toContain('Move Garmin into Split')
    expect(html).toContain('can no longer import')
    expect(html).toContain('could technically still reach it')
    expect(html).not.toContain('Sync now')
    const stuck = panel({ managed: false, state: 'reconnect' })
    expect(stuck).toContain('Replace your personal Worker key at Garmin')
    expect(stuck).toContain('Move Garmin into Split')
    expect(panel({ managed: false }, false)).not.toContain('Move Garmin into Split')
})

it('disconnects each kind of connection by its own path', () => {
    vi.stubGlobal('confirm', () => true)
    const calls: [string, object][] = []
    for (const managed of [true, false]) {
        const accounts: Accounts = {
            garmin: true,
            coros: true,
            apple: { on: false, link: null },
            review: [],
            connections: [{ ...base, managed }],
        }
        const tree = ProviderSections({ accounts, action: (path, body) => calls.push([path, body]), connect: async () => {} })
        const found: { onClick?: () => void }[] = []
        const walk = (node: unknown): void => {
            // The key form after it has state of its own, and cannot be called outside a page.
            if (found.length || !node || typeof node !== 'object') return
            const element = node as { type?: unknown; props?: { children?: unknown; onClick?: () => void } }
            if (typeof element.type === 'function') {
                walk((element.type as (props: unknown) => unknown)(element.props))
                return
            }
            if (element.props?.onClick && JSON.stringify(element.props.children) === '"Disconnect"') found.push(element.props)
            const kids = element.props?.children
            for (const kid of Array.isArray(kids) ? kids : [kids]) walk(kid)
        }
        walk(tree)
        found[0]?.onClick?.()
    }
    expect(calls).toEqual([
        ['garmin/disconnect', { id: 'g1' }],
        ['tokens/g1/revoke', {}],
    ])
})

it('shows each refusal next to the field, tied to it', () => {
    const shown = (error: string) =>
        renderToStaticMarkup(<KeyField label="Connect Garmin" error={error} checking={false} field={createRef()} submit={() => {}} />)
    const clean = shown('')
    expect(clean).not.toContain('aria-invalid')
    expect(clean).not.toContain('aria-describedby')
    const html = shown(refusal(new RequestFailed(422)))
    const id = /aria-describedby="([^"]+)"/.exec(html)?.[1]
    expect(id).toBeTruthy()
    expect(html).toContain(`id="${id}"`)
    expect(html).toContain('aria-invalid="true"')
    expect(html).toContain('Nothing was saved')
    expect(html.indexOf('<input')).toBeLessThan(html.indexOf('Nothing was saved'))
    expect(html.indexOf('Nothing was saved')).toBeLessThan(html.indexOf('<button'))
    const messages = [400, 422, 429, 503, 500].map(status => refusal(new RequestFailed(status)))
    expect(messages[2]).toBe(messages[3])
    expect(new Set(messages).size).toBe(4)
    expect(messages[0]).toContain('does not look like a Garmin key')
    expect(messages[2]).toContain('Try again in a minute')
    expect(refusal(new Error('network'))).toBe(messages[4])
})

it('disables the button while checking', () => {
    const html = renderToStaticMarkup(<KeyField label="Connect Garmin" error="" checking field={createRef()} submit={() => {}} />)
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Checking with Garmin…<\/button>/)
})

it('empties the field before sending and shows the key only in the request body', async () => {
    const key = 'synthetic-key-0123456789'
    const stored: string[] = []
    const storage = { setItem: (_: string, value: string) => stored.push(value) }
    vi.stubGlobal('localStorage', storage)
    vi.stubGlobal('sessionStorage', storage)
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const bodies: string[] = []
    vi.stubGlobal(
        'fetch',
        vi.fn((url: string, init: RequestInit) => {
            bodies.push(`${url} ${String(init.body as string)}`)
            return Promise.resolve(new Response('{"ok":true}', { status: 422 }))
        }),
    )
    const field = { value: ' ' + key + ' ' }
    let seenByRequest = 'unset'
    const message = await sendKey(field, async trimmed => {
        seenByRequest = field.value
        await update('me', 'garmin/connect', { key: trimmed })
    })
    expect(seenByRequest).toBe('')
    expect(field.value).toBe('')
    expect(bodies).toEqual(['/api/garmin/connect {"key":"' + key + '"}'])
    expect(message).toBe(refusal(new RequestFailed(422)))
    expect(message).not.toContain(key)
    expect(stored).toEqual([])
    expect(log).not.toHaveBeenCalled()
    expect(await sendKey({ value: '  ' }, async () => {})).toContain('Paste the key')
})

it('shows importer tokens only to a member who has some', () => {
    const token = { id: 't1', label: 'Personal Garmin importer', createdAt: 1, lastUsedAt: null, revokedAt: null }
    const html = (tokens: (typeof token)[]) => renderToStaticMarkup(<ImporterTokens tokens={tokens} save={async () => {}} />)
    expect(html([])).toBe('')
    expect(html([token])).toContain('Personal Garmin importer')
    expect(html([token])).not.toContain('Create one with')
})
