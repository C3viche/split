import { renderToStaticMarkup } from 'react-dom/server'
import { it, expect } from 'vitest'
import { Dashboard } from './App'
import { MockAdapter } from './mock'

it('labels mock views and omits the badge when demo mode is off', async () => {
    const today = '2026-12-21'
    const data = await new MockAdapter().load(today)
    const render = (demo: boolean) => renderToStaticMarkup(
        <Dashboard name="Training" today={today} data={data} demo={demo} />
    )
    expect(render(true)).toContain('Demo data')
    expect(render(false)).not.toContain('Demo data')
})
