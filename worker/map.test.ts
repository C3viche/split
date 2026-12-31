import { gunzipSync } from 'fflate'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp } from './app'
import { allow, bucket, database, metadata } from './fixture'
import { heightsKey, mapKey } from './map'
import { archive } from './pmtiles.fixture'
import { sweep } from './store'

const DB = await database(),
    STREAMS = await bucket()
const env = { ...metadata, DB, STREAMS, AUTH_LIMIT: allow, INGEST_LIMIT: allow }
const app = createApp(metadata, async request => request.headers.get('x-test') ?? 'mia@example.org')
const get = (path: string, bindings: object = env, init: RequestInit = {}) => app.request('/api/map/' + path, init, bindings)
const bytes = (text: string) => new TextEncoder().encode(text)
const text = async (response: Response) => new TextDecoder().decode(gunzipSync(new Uint8Array(await response.arrayBuffer())))
const put = (data: string, options?: Parameters<typeof archive>[1]) =>
    STREAMS.put(
        mapKey,
        archive(
            [
                { z: 0, x: 0, y: 0, data: bytes('world') },
                { z: 13, x: 4823, y: 6160, data: bytes(data) },
            ],
            options,
        ),
    )
afterEach(() => STREAMS.delete(mapKey))

it('answers with nothing, and says not to remember it, while no map is uploaded', async () => {
    for (const bindings of [env, { ...env, STREAMS: undefined }]) {
        const response = await get('13/4823/6160', bindings)
        expect(response.status).toBe(204)
        expect(await response.text()).toBe('')
        expect(response.headers.get('cache-control')).toBe('no-store')
    }
})

it('serves a tile as it is stored, for this browser to keep', async () => {
    await put('streets')
    const response = await get('13/4823/6160')
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toMatch(/^private, max-age=\d{6,}$/)
    expect(response.headers.get('content-type')).toBe('application/gzip')
    expect(response.headers.get('content-security-policy')).toContain("default-src 'self'")
    expect(response.headers.get('x-map-max-zoom')).toBe('13')
    expect(await text(response)).toBe('streets')
})

it('answers with nothing where the map has no tile, and says how close the map goes', async () => {
    await put('streets', { maxZoom: 12 })
    for (const path of ['12/0/0', '13/4823/6160']) {
        const response = await get(path)
        expect(response.status).toBe(204)
        expect(response.headers.get('x-map-max-zoom')).toBe('12')
        expect(response.headers.get('cache-control')).toMatch(/^private, max-age=/)
    }
})

it('takes only the plain numbers of a tile that can exist', async () => {
    await put('streets')
    const read = vi.fn()
    const spied = { ...env, STREAMS: { get: read } }
    for (const path of [
        '16/0/0',
        '13/8192/0',
        '13/0/8192',
        '1/2/0',
        '-1/0/0',
        '1.5/0/0',
        '1e1/0/0',
        '01/0/0',
        '0x1/0/0',
        '13/%2e%2e/0',
        '13/4823/6160.mvt',
        '13/ 1/0',
        'a/b/c',
        '99999999999/0/0',
    ])
        expect((await get(path, spied)).status, path).toBe(404)
    expect((await get('13/4823', spied)).status).toBe(404)
    expect((await get('13/4823/6160/1', spied)).status).toBe(404)
    expect((await get('13/4823/6160', spied, { method: 'POST' })).status).toBe(403)
    expect(read).not.toHaveBeenCalled()
})

it('is for members only, and counts the requests of anyone else as refused', async () => {
    await put('streets')
    const limit = vi.fn(allow.limit)
    const stranger = await get('13/4823/6160', { ...env, AUTH_LIMIT: { limit } }, { headers: { 'x-test': 'stranger@example.org' } })
    expect(stranger.status).toBe(403)
    expect(stranger.headers.get('cache-control')).toBe('no-store')
    expect(limit).toHaveBeenCalledOnce()
    // A member's burst of tiles is not counted against sign-in or imports.
    limit.mockResolvedValue({ success: false })
    expect((await get('13/4823/6160', { ...env, AUTH_LIMIT: { limit }, INGEST_LIMIT: { limit } })).status).toBe(200)
    expect(limit).toHaveBeenCalledOnce()
})

it('reads the header and directory once, and notices a replaced or removed file', async () => {
    await put('streets')
    const read = vi.fn((...args: Parameters<typeof STREAMS.get>) => STREAMS.get(...args))
    const spied = { ...env, STREAMS: { get: read, head: () => STREAMS.head(mapKey) } }
    expect(await text(await get('13/4823/6160', spied))).toBe('streets')
    expect(read).toHaveBeenCalledTimes(2)
    await get('13/4823/6160', spied)
    expect(read).toHaveBeenCalledTimes(3)
    await put('new and longer streets')
    expect(await text(await get('13/4823/6160', spied))).toBe('new and longer streets')
    // Also when the old file says by itself that it lacks the place.
    expect((await get('12/0/0', spied)).status).toBe(204)
    await STREAMS.put(mapKey, archive([{ z: 12, x: 0, y: 0, data: bytes('island') }]))
    expect(await text(await get('12/0/0', spied))).toBe('island')
    await STREAMS.delete(mapKey)
    expect((await get('12/0/0', spied)).status).toBe(204)
    await put('streets again')
    expect(await text(await get('13/4823/6160', spied))).toBe('streets again')
})

it('shows no map from a file that is not a vector map', async () => {
    await put('picture', { tileType: 2 })
    expect((await get('13/4823/6160')).status).toBe(204)
    await STREAMS.put(mapKey, '<html>not found</html>')
    const response = await get('13/4823/6160')
    expect(response.status).toBe(503)
    expect(response.headers.get('cache-control')).toBe('no-store')
})

it('is out of reach of the cleanup job and of the routes that serve stored files', async () => {
    await put('streets')
    await STREAMS.put('old', 'x')
    await DB.prepare("INSERT INTO cleanup VALUES('old',0)").run()
    await sweep({ DB, STREAMS })
    expect(await STREAMS.head('old')).toBeNull()
    expect(await STREAMS.head(mapKey)).not.toBeNull()
    for (const path of ['photos/map%2Fbasemap.pmtiles', 'photos/map/basemap.pmtiles', 'activities/map%2Fbasemap.pmtiles/streams'])
        expect((await app.request('/api/' + path, {}, env)).status, path).toBe(404)
})

it('serves heights as the pictures they are stored as, and nothing without the file', async () => {
    const heights = (path: string, bindings: object = env) => app.request('/api/map/heights/' + path, {}, bindings)
    expect((await heights('9/100/200')).status).toBe(204)
    expect((await heights('9/100/200', { ...env, STREAMS: undefined })).status).toBe(204)
    const picture = bytes('RIFFpicture')
    const options = { maxZoom: 11, tileType: 4, packed: false }
    await STREAMS.put(heightsKey, archive([{ z: 9, x: 100, y: 200, data: picture }], options))
    const response = await heights('9/100/200')
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/webp')
    expect(response.headers.get('x-map-max-zoom')).toBe('11')
    expect(response.headers.get('cache-control')).toMatch(/^private, max-age=\d{6,}$/)
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(picture)
    expect((await heights('9/101/200')).status).toBe(204)
    // A street map or a gzipped file in its place is not heights, and the streets keep their own file.
    await STREAMS.put(heightsKey, archive([{ z: 9, x: 100, y: 200, data: picture }]))
    expect((await heights('9/100/200')).status).toBe(204)
    expect((await heights('16/0/0')).status).toBe(404)
    expect((await heights('9/100')).status).toBe(404)
    await STREAMS.delete(heightsKey)
    expect((await heights('9/100/200')).status).toBe(204)
})

it('keeps heights for members only', async () => {
    await STREAMS.put(heightsKey, archive([{ z: 0, x: 0, y: 0, data: bytes('x') }], { tileType: 4, packed: false }))
    const response = await app.request('/api/map/heights/0/0/0', { headers: { 'x-test': 'stranger@example.org' } }, env)
    expect(response.status).toBe(403)
    await STREAMS.delete(heightsKey)
})
