import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { AppleSection, AppleSetup } from './AppleConnection'
import type { Accounts } from './client'

const section = (apple: Accounts['apple']) =>
    renderToStaticMarkup(<AppleSection apple={apple} connect={async () => ''} disconnect={() => {}} />)

it('says it is off, and points to uploads', () => {
    const html = section({ on: false, link: null })
    expect(html).toContain('not turned on')
    expect(html).not.toContain('<button')
})

it('says which app is needed and what Split receives before anything is set up', () => {
    const html = section({ on: true, link: null })
    for (const text of ['Health Auto Export', 'made by another company', 'no daily health', 'Set up Apple Watch'])
        expect(html).toContain(text)
    expect(html).not.toContain('Disconnect')
})

it('shows when workouts last came, and can still disconnect while it is off', () => {
    expect(section({ on: true, link: { used: null } })).toContain('Waiting for the first workouts')
    const html = section({ on: false, link: { used: 1 } })
    for (const text of ['Last received', 'turned off for this Split', 'Disconnect']) expect(html).toContain(text)
    expect(html).not.toContain('Make a new authorization')
    expect(section({ on: true, link: { used: 1 } })).toContain('Make a new authorization')
})

it('gives every setting the import depends on', () => {
    const html = renderToStaticMarkup(<AppleSetup url="https://split.example/api/ingest/apple" token="split_synthetic" />)
    for (const text of [
        'value="https://split.example/api/ingest/apple"',
        'value="Bearer split_synthetic"',
        'CF-Access-Client-Id',
        'CF-Access-Client-Secret',
        'JSON',
        'Version 2',
        'Include Route Data',
        'Include Workout Metrics',
        'Seconds',
        'Batch Requests',
        'only once',
    ])
        expect(html).toContain(text)
})
