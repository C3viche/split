import { gzipSync } from 'fflate'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { must } from './testing'

const request = vi.fn<typeof fetch>()
let tiles: typeof import('./mapTiles')
beforeEach(async () => {
    vi.stubGlobal('fetch', request)
    vi.resetModules()
    tiles = await import('./mapTiles')
})
afterEach(() => {
    vi.unstubAllGlobals()
    request.mockReset()
})
const signal = new AbortController().signal
const id = { z: 13, x: 8193, y: 7 }
const full = () => new Response(gzipSync(new Uint8Array()), { headers: { 'X-Map-Max-Zoom': '12' } })

it('asks this site for a tile once, round the world, and learns how close the map goes', async () => {
    request.mockResolvedValue(full())
    expect(tiles.closestZoom()).toBe(13)
    expect(await tiles.loadTile(id, signal)).toMatchObject({ names: [] })
    expect(must(request.mock.calls[0])[0]).toBe('/api/map/13/1/7')
    expect(tiles.closestZoom()).toBe(12)
    await tiles.loadTile({ ...id, x: 1 }, signal)
    expect(request).toHaveBeenCalledOnce()
    expect(tiles.known(id)).toBeTruthy()
})

it('remembers that there is no map somewhere, but not a failure', async () => {
    request.mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(new Response(null, { status: 204 }))
    await expect(tiles.loadTile(id, signal)).rejects.toThrow()
    expect(tiles.known(id)).toBeUndefined()
    expect(await tiles.loadTile(id, signal)).toBeNull()
    expect(await tiles.loadTile(id, signal)).toBeNull()
    expect(request).toHaveBeenCalledTimes(2)
})

it('keeps nothing from a request that was given up', async () => {
    const control = new AbortController()
    request.mockImplementation(async () => {
        control.abort()
        return full()
    })
    await expect(tiles.loadTile(id, control.signal)).rejects.toThrow()
    expect(tiles.known(id)).toBeUndefined()
})
