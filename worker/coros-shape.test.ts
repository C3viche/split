import { afterEach, expect, it, vi } from 'vitest'
import { database, metadata, allow } from './fixture'
import { seal } from './oauth'
import { syncCoros } from './coros'
import type { Bindings } from './app'
import { bodyOf } from '../src/testing'

const DB = await database()
const env = {
    ...metadata,
    AUTH_LIMIT: allow,
    DB,
    COROS_CLIENT_ID: 'test',
    SPLIT_ORIGIN: 'https://example.org',
    COROS_KEYS: JSON.stringify({ current: 'v1', keys: { v1: btoa('a'.repeat(32)) } }),
} as unknown as Bindings
afterEach(async () => {
    vi.unstubAllGlobals()
    await DB.prepare("DELETE FROM connections WHERE source='coros'").run()
})
async function state(reply: () => object, status = 200) {
    const id = crypto.randomUUID()
    const grant = await seal(env, 'mia', id, JSON.stringify({ access_token: 'synthetic', expires: Date.now() + 3600000 }))
    await DB.prepare("INSERT INTO connections(id,owner,source,credential) VALUES(?,'mia','coros',?)").bind(id, grant).run()
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
        const { method, id } = JSON.parse(bodyOf(init))
        if (method !== 'tools/call') return Response.json({ jsonrpc: '2.0', id, result: { protocolVersion: '2025-06-18' } })
        return Response.json({ jsonrpc: '2.0', id, ...reply() }, { status })
    })
    await syncCoros(env, id)
    return DB.prepare('SELECT state FROM connections WHERE id=?').bind(id).first('state')
}
const text = (value: string) => () => ({ result: { content: [{ type: 'text', text: value }], isError: false } })
// Official example, coroslab/COROS-MCP docs/en/tools.md, querySportRecords "Response example".
const official = `Sport Records — 2026-09-19 to 2026-10-18 (1 records)

1. Sport(9807) — 2026-10-03
   Duration: 2:12:38 | Distance: 12.03 km
   Average Pace: 11:01 /km`
// Wording quoted in public coroslab/COROS-MCP issues 22 and 5.
const identity = 'Client authentication credentials missing, expired, or identity mismatched.'
const anomaly = 'Tool call anomalies detected. High risk of session context pollution or request exceeds the LLM capability boundary.'

it.each([
    ['delayed:records_text', text(official), 200],
    ['delayed:records_quoted:list:duration:distance:ids', text(JSON.stringify(official)), 200],
    ['delayed:records_quoted:identity:heading', text(JSON.stringify(identity)), 200],
    ['delayed:records_quoted:anomaly:heading', text(JSON.stringify(anomaly)), 200],
    ['delayed:records_quoted:heading', text(JSON.stringify('private details')), 200],
    ['delayed:records_error', () => ({ result: { content: [{ type: 'text', text: 'private' }], isError: true } }), 200],
    ['delayed:records_rpc', () => ({ error: { code: -32602, message: 'private' } }), 200],
    ['delayed:records_http', () => ({}), 500],
    ['delayed:records_object', text('{"private":"details"}'), 200],
    ['delayed:records_structured', () => ({ result: { structuredContent: { private: 'details' } } }), 200],
    ['delayed:records_empty', () => ({ result: { content: [] } }), 200],
] as const)('records only %s', async (expected, reply, status) => {
    expect(await state(reply, status)).toBe(expected)
})
