import { it, expect } from 'vitest'
import { localIdentity } from './localIdentity'
it('only allows development identities on HTTP loopback with a local commit', async () => {
    const local = { COMMIT: 'local', DEV_EMAIL: 'mia@example.org' }
    expect(await localIdentity(new Request('http://127.0.0.1:8793'), local)).toBe('mia@example.org')
    for (const url of ['https://split-dashboard.example.org', 'http://127.0.0.1.example.org', 'https://localhost'])
        await expect(localIdentity(new Request(url), local)).rejects.toThrow()
    await expect(localIdentity(new Request('http://localhost'), { ...local, COMMIT: 'c'.repeat(40) })).rejects.toThrow()
})
