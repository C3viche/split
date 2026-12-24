import { strToU8, zipSync } from 'fflate'
import { expect, it, vi } from 'vitest'
import { RequestFailed } from './client'
import { importAll, maxFile, recordings, summarize, type Entry, type Outcome } from './importFiles'
import { must } from './testing'

const zip = (files: Record<string, string>, name = 'export.zip') => {
    const content = Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)]))
    return new File([zipSync(content)], name)
}
const named = (...names: string[]): Entry[] => names.map(name => ({ name, size: 1, open: async () => new File(['x'], name) }))
async function run(entries: Entry[], send: (file: File) => Promise<{ status: string }[]>) {
    const outcomes: Outcome[] = [],
        pause = vi.fn(async () => {})
    const { stopped } = await importAll(
        entries,
        send,
        (_done, added) => {
            outcomes.push(...added)
        },
        pause,
    )
    return { stopped, pause, states: outcomes.map(x => [x.file, x.status]) }
}

it('finds every recording in an archive, including equal names in different folders', async () => {
    const { entries, skipped, unreadable } = await recordings([
        zip({
            '2024/run.fit': 'first',
            '2025/run.fit': 'second',
            '2025/ride.FIT': 'third',
            'readme.txt': 'no',
            'run.tcx': 'no',
            '__MACOSX/2024/._run.fit': 'junk',
        }),
        new File(['loose'], 'loose.gpx'),
    ])
    expect(entries.map(x => x.name)).toEqual(['run.fit', 'run.fit', 'ride.FIT', 'loose.gpx'])
    expect(await Promise.all(entries.map(async x => (await x.open()).text()))).toEqual(['first', 'second', 'third', 'loose'])
    expect(must(entries[1]).size).toBe(6)
    expect({ skipped, unreadable }).toEqual({ skipped: 2, unreadable: [] })
})

it('names an archive it cannot open and still takes the other files', async () => {
    const { entries, unreadable } = await recordings([new File(['not a zip'], 'broken.zip'), zip({ 'a.fit': 'a' })])
    expect(unreadable).toEqual(['broken.zip'])
    expect(entries.map(x => x.name)).toEqual(['a.fit'])
})

it('reports a refused or oversized file without sending it again, and goes on', async () => {
    const send = vi.fn(async (file: File) => {
        if (file.name === 'bad.fit') throw new RequestFailed(400)
        return [{ status: 'created' }]
    })
    const large = must(named('large.fit')[0])
    const result = await run([...named('bad.fit'), { ...large, size: maxFile + 1 }, ...named('good.fit')], send)
    expect(result.states).toEqual([
        ['bad.fit', 'invalid'],
        ['large.fit', 'large'],
        ['good.fit', 'created'],
    ])
    expect(send).toHaveBeenCalledTimes(2)
    expect(result.pause).not.toHaveBeenCalled()
})

it('tries again after a passing failure', async () => {
    const send = vi.fn(async () => [{ status: 'created' }]).mockRejectedValueOnce(new RequestFailed(503))
    expect((await run(named('a.fit'), send)).states).toEqual([['a.fit', 'created']])
    expect(send).toHaveBeenCalledTimes(2)
})

it('stops once Split stays out of reach, instead of failing the whole history', async () => {
    const send = vi.fn(async () => {
        throw new TypeError('redirected to sign-in')
    })
    const { stopped, states } = await run(named('a.fit', 'b.fit', 'c.fit', 'd.fit', 'e.fit'), send)
    expect(stopped).toBe(true)
    expect(states).toEqual([
        ['a.fit', 'failed'],
        ['b.fit', 'failed'],
        ['c.fit', 'failed'],
    ])
})

it('goes past one file that keeps failing', async () => {
    const { stopped, states } = await run(named('a.fit', 'b.fit', 'c.fit', 'd.fit'), async file => {
        if (file.name !== 'c.fit') throw new RequestFailed(503)
        return [{ status: 'created' }]
    })
    expect(stopped).toBe(false)
    expect(states.map(([, status]) => status)).toEqual(['failed', 'failed', 'created', 'failed'])
})

it('sums up what happened', () => {
    const of = (...states: string[]) => states.map(status => ({ file: 'x', status }))
    expect(summarize(of('created', 'created', 'duplicate', 'review'), 1)).toBe(
        '2 imported, 1 already in Split, 1 needs attention, 1 other file skipped',
    )
    expect(summarize([], 2)).toBe('0 imported, 2 other files skipped')
})
