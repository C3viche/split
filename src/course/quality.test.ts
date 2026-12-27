import { expect, it } from 'vitest'
import { qualityOf, rememberedQuality, type Level, type Quality } from './quality'

const hz60 = 1000 / 60
/** A device: how long a frame takes it at each level. The screen shows a frame only at its own beat, unless it has none. */
function device(costs: [number, number, number, number], beat = hz60) {
    let owed = 0
    return (level: Level) => {
        const cost = costs[level]
        if (!beat) return cost
        // What a frame takes too long is carried on to the next, as with a queue of frames.
        owed = Math.max(0, owed) + cost
        const beats = Math.max(1, Math.floor(owed / beat + 1e-6))
        owed -= beats * beat
        return beats * beat
    }
}
/** Runs for some seconds and tells every level it went to, and when. */
function run(quality: Quality, frame: (level: Level, i: number) => number, seconds: number) {
    const seen: { at: number; level: Level }[] = []
    let level = quality.level
    for (let at = 0, i = 0; at < seconds * 1000; i++) {
        const ms = frame(level, i)
        at += ms
        const next = quality.drew(ms)
        if (next !== level) seen.push({ at: at / 1000, level: next })
        level = next
    }
    return seen
}
const levels = (seen: { level: Level }[]) => seen.map(({ level }) => level)

it.each([
    ['60 Hz', hz60],
    ['90 Hz', 1000 / 90],
    ['120 Hz', 1000 / 120],
])('stays at its best at a steady %s', (_, ms) => {
    const quality = qualityOf()
    expect(run(quality, () => ms, 120)).toEqual([])
    expect(quality.level).toBe(0)
})
it('is content with 60 pictures a second on a faster screen', () => {
    expect(run(qualityOf(), device([12, 6, 5, 4], 1000 / 120), 60)).toEqual([])
})

it('takes a level less within two seconds when every frame is a little late', () => {
    for (const beat of [hz60, 0]) {
        const [first] = run(qualityOf(), device([22, 12, 10, 8], beat), 5)
        expect(first).toMatchObject({ level: 1 })
        expect(first!.at).toBeLessThan(2)
    }
})
it('notices a few lost frames a second, only later', () => {
    const [first] = run(qualityOf(), device([18.5, 12, 10, 8]), 10)
    expect(first?.level).toBe(1)
})
it('notices one lost frame in twenty when it goes on', () => {
    expect(levels(run(qualityOf(), (level, i) => (level ? hz60 : i % 18 ? hz60 : 2 * hz60), 12))).toEqual([1])
})
it('waits with its judgement while it is told to', () => {
    const quality = qualityOf(3)
    // What the level leaves out goes slowly, and only then are its frames quick.
    let at = 0
    const seen = run(
        quality,
        () => {
            if (at < 1500) quality.pause()
            const ms = at < 1500 ? 60 : hz60
            at += ms
            return ms
        },
        10,
    )
    expect(seen).toEqual([])
})
it('skips a level when frames are very late', () => {
    const seen = run(qualityOf(), device([90, 60, 15, 10]), 10)
    expect(levels(seen)).toEqual([2])
    expect(seen[0]!.at).toBeLessThan(2)
})
it('goes on down until it is smooth', () => {
    expect(levels(run(qualityOf(), device([40, 34, 28, 14]), 12)).at(-1)).toBe(3)
})

it('does not count single hitches', () => {
    // A long stop every second and a half, as from loading or cleaning up memory.
    expect(run(qualityOf(), (_, i) => (i % 90 === 40 ? 180 : hz60), 60)).toEqual([])
})
it('does not count one bad moment', () => {
    expect(run(qualityOf(), (_, i) => (i > 100 && i < 107 ? 120 : hz60), 20)).toEqual([])
})
it('does not count the time a tab was away', () => {
    expect(run(qualityOf(), (_, i) => (i === 100 ? 600_000 : hz60), 20)).toEqual([])
})
it('does not count what comes right after a pause', () => {
    const quality = qualityOf()
    const slowStart = (_: Level, i: number) => (i < 5 ? 400 : hz60)
    for (let n = 0; n < 4; n++) {
        quality.pause()
        expect(run(quality, slowStart, 3)).toEqual([])
    }
})

it('leaves the picture alone where the browser itself draws only 30 times a second', () => {
    const quality = qualityOf()
    for (let i = 0; i < 30; i++) quality.idle(1000 / 30)
    expect(run(quality, () => 1000 / 30, 60)).toEqual([])
})
it('still finds frames late on such a browser', () => {
    const quality = qualityOf()
    for (let i = 0; i < 30; i++) quality.idle(1000 / 30)
    expect(levels(run(quality, device([45, 20, 20, 20], 1000 / 30), 5))).toEqual([1])
})
it('does not take a busy start for a slow browser', () => {
    const quality = qualityOf()
    for (let i = 0; i < 40; i++) quality.idle(i % 3 ? hz60 : 70)
    expect(levels(run(quality, () => 1000 / 30, 3))[0]).toBe(1)
})
it('forgets the limit of the browser once it draws faster', () => {
    const quality = qualityOf()
    for (let i = 0; i < 30; i++) quality.idle(1000 / 30)
    run(quality, () => hz60, 5)
    expect(levels(run(quality, device([24, 12, 10, 8]), 5))).toEqual([1])
})

it('goes back to its best when nothing helps', () => {
    // Low power mode that starts later, or a processor that is too slow for the page.
    for (const ms of [1000 / 30, 50]) {
        const quality = qualityOf()
        const seen = run(quality, () => ms, 300)
        expect(quality.level).toBe(0)
        expect(seen.at(-1)!.at).toBeLessThan(8)
    }
})
it('does not search again for a little more lateness when nothing helped', () => {
    const quality = qualityOf()
    run(quality, () => 50, 15)
    expect(quality.level).toBe(0)
    expect(run(quality, () => 62, 60)).toEqual([])
    // Twice as slow is worth another look.
    expect(run(quality, () => 110, 10)).not.toEqual([])
})
it('keeps the best level that is no worse when even the plainest is late', () => {
    const quality = qualityOf()
    run(quality, device([60, 36, 25, 25], 0), 14)
    expect(quality.level).toBe(2)
})
it('gives up for good when nothing helps an uneven device', () => {
    const quality = qualityOf()
    let seed = 7
    const uneven = () => 25 + ((seed = (seed * 16807) % 2147483647) / 2147483647) * 40 + (seed % 5000 < 1500 ? 25 : 0)
    const seen = run(quality, uneven, 1200)
    expect(seen.length).toBeLessThan(16)
    expect(seen.filter(({ at }) => at > 600)).toEqual([])
})

it('tries a better level again, later each time, and then stops trying', () => {
    const quality = qualityOf()
    const seen = run(quality, device([22, 12, 10, 8]), 1800)
    expect(levels(seen)).toEqual([1, 0, 1, 0, 1])
    expect(seen[1]!.at - seen[0]!.at).toBeGreaterThan(10)
    expect(seen[3]!.at - seen[2]!.at).toBeGreaterThan(40)
})
it('comes back up when the device has got faster', () => {
    const quality = qualityOf()
    run(quality, device([40, 36, 24, 14]), 10)
    expect(quality.level).toBe(3)
    run(quality, device([10, 9, 8, 7]), 200)
    expect(quality.level).toBe(0)
})

it('starts where it is told, and tries better ones from there', () => {
    const quality = qualityOf(2)
    expect(quality.level).toBe(2)
    expect(levels(run(quality, () => hz60, 100))).toEqual([1, 0])
})

const storage = () => {
    const kept = new Map<string, string>()
    return { kept, getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) }
}
it('remembers what worked on this device', () => {
    const store = storage()
    run(rememberedQuality('course', store), device([22, 12, 10, 8]), 8)
    expect(rememberedQuality('course', store).level).toBe(1)
    expect(rememberedQuality('track', store).level).toBe(0)
})
it('does not remember a level it was only trying', () => {
    const store = storage()
    // Three seconds in, it is looking for a level that helps and has not found one.
    const quality = rememberedQuality('course', store)
    run(quality, () => 1000 / 30, 3)
    expect(quality.level).toBeGreaterThan(0)
    expect(rememberedQuality('course', store).level).toBe(0)
})
it('starts at its best when nothing can be remembered, or what is there makes no sense', () => {
    const broken = {
        getItem: () => {
            throw new Error('Not allowed')
        },
        setItem: () => {
            throw new Error('Not allowed')
        },
    }
    const quality = rememberedQuality('course', broken)
    expect(quality.level).toBe(0)
    run(quality, device([22, 12, 10, 8]), 8)
    expect(quality.level).toBe(1)
    const store = storage()
    for (const odd of ['', '4', '-1', '1.5', 'x']) {
        store.setItem('split.quality.course', odd)
        expect(rememberedQuality('course', store).level).toBe(0)
    }
})
