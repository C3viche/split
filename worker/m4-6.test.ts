import { it, expect, vi } from 'vitest'
import { syncGarmin } from './garmin'

it('personal key never reaches Split and revoked run stops before Garmin', async () => {
    const key = 'test-personal-secret',
        sent: string[] = []
    let providerCalls = 0,
        revoked = true
    const redirects: (string | undefined)[] = []
    const provider = async (url: string, init: RequestInit) => {
        redirects.push(init.redirect)
        providerCalls++
        if (url.endsWith('/token')) return new Response('temporary')
        if (url.includes('/download')) return new Response('', { status: 404 })
        return Response.json([
            {
                activityId: '9007199254740995',
                activityType: { typeKey: 'running' },
                startTimeGMT: '2026-12-19 11:00:00',
                startTimeLocal: '2026-12-19 06:00:00',
                duration: 200,
                distance: 1000,
                averageHR: 152,
                privateName: 'sensitive',
            },
        ])
    }
    const env = {
        GARMIN_PERSONAL_API_KEY: key,
        SPLIT_TOKEN: 'token',
        SPLIT: {
            fetch: async (req: Request) => {
                redirects.push(req.redirect)
                sent.push(JSON.stringify(Array.from(req.headers)) + (await req.text()))
                if (revoked) return new Response('', { status: 401 })
                return Response.json(
                    req.url.endsWith('/start')
                        ? { lease: crypto.randomUUID(), health: false, checked: null, cursor: null }
                        : { results: [{ status: 'created' }] },
                )
            },
        },
    }
    await expect(syncGarmin(env, provider)).rejects.toThrow('Importer unavailable')
    expect(providerCalls).toBe(0)
    revoked = false
    await syncGarmin(env, provider)
    expect(sent.join('')).not.toMatch(/test-personal-secret|temporary|sensitive/)
    expect(new Set(redirects)).toEqual(new Set(['manual']))
    expect(sent.join('')).toContain('"tzOffsetMinutes":-300')
    expect(sent.join('')).toContain('9007199254740995')
    expect(sent.join('')).toContain('"avgHr":152')
})

it('a busy or cooling-down connection is a quiet skip, any other failed start is a failed run', async () => {
    const run = (status: number) =>
        syncGarmin(
            { GARMIN_PERSONAL_API_KEY: 'synthetic', SPLIT_TOKEN: 'synthetic', SPLIT: { fetch: async () => new Response('', { status }) } },
            async () => {
                throw Error('Unexpected Garmin request')
            },
        )
    await expect(run(409)).resolves.toBeUndefined()
    for (const status of [401, 429, 503]) await expect(run(status)).rejects.toThrow('Importer unavailable')
})
it('one workout Split cannot store does not block the others', async () => {
    const sent: { path: string; body: Record<string, unknown> }[] = []
    const row = {
        activityType: { typeKey: 'running' },
        startTimeGMT: '2026-12-19 11:00:00',
        startTimeLocal: '2026-12-19 06:00:00',
        duration: 200,
        distance: 1000,
    }
    const provider = async (url: string) => {
        if (url.endsWith('/token')) return new Response('temporary')
        if (url.includes('/download')) return new Response('', { status: 404 })
        return Response.json([
            { ...row, activityId: '1' },
            { ...row, activityId: '2', activityType: { typeKey: 'indoor_cycling' }, distance: null },
            { ...row, activityId: '3' },
        ])
    }
    await syncGarmin(
        {
            GARMIN_PERSONAL_API_KEY: 'synthetic',
            SPLIT_TOKEN: 'synthetic',
            SPLIT: {
                fetch: async (req: Request) => {
                    const path = new URL(req.url).pathname.split('/').at(-1)!
                    sent.push({ path, body: await req.json<Record<string, unknown>>() })
                    return Response.json(
                        path === 'start'
                            ? { lease: crypto.randomUUID(), health: false, checked: null, cursor: null }
                            : { results: [{ status: 'created' }] },
                    )
                },
            },
        },
        provider,
    )
    const items = sent.filter(x => x.path === 'activities').flatMap(x => x.body.items as { upstream: string }[])
    expect(items.map(x => x.upstream)).toEqual(['1', '3'])
    expect(sent.at(-1)).toMatchObject({ path: 'finish', body: { state: 'partial', cursor: '' } })
})
it('releases a rejected importer response so the scheduled run can end', async () => {
    // workerd keeps the run open while a refused service binding response is unread.
    const cancel = vi.fn()
    await expect(
        syncGarmin({
            GARMIN_PERSONAL_API_KEY: 'synthetic',
            SPLIT_TOKEN: 'revoked',
            SPLIT: { fetch: async () => new Response(new ReadableStream({ cancel }), { status: 401 }) },
        }),
    ).rejects.toThrow('Importer unavailable')
    expect(cancel).toHaveBeenCalledOnce()
})
