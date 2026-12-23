import { expect, it, vi } from 'vitest'
import { update } from './client'

it('starts COROS with an explicit origin-only referrer policy under the dashboard no-referrer policy', async () => {
    const fetch = vi.fn(async () => Response.json({ url: 'https://mcpus.coros.com/oauth2/authorize' }))
    vi.stubGlobal('fetch', fetch)
    try {
        await update('eli', 'coros/start', { health: true })
        expect(fetch).toHaveBeenCalledWith('/api/coros/start', expect.objectContaining({
            method: 'POST',
            mode: 'same-origin',
            credentials: 'same-origin',
            redirect: 'error',
            referrerPolicy: 'strict-origin',
            headers: expect.objectContaining({ 'X-Split-Viewer': 'eli' }),
        }))
    } finally {
        vi.unstubAllGlobals()
    }
})
