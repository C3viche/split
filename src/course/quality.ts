/**
 * How finely a 3D picture is drawn, so that it always moves smoothly. It is told how long each frame took and answers with a level.
 * What a level leaves out is up to the picture. This knows only the time.
 */

/** 0 is the best picture, 3 the plainest. */
export type Level = 0 | 1 | 2 | 3
export interface Quality {
    readonly level: Level
    /** After every frame that was drawn: the time since the one before it, in milliseconds. Answers the level for the next. */
    drew: (ms: number) => Level
    /** After a frame in which nothing was drawn. It shows how often this browser draws at all, such as 30 times a second to save power. */
    idle: (ms: number) => void
    /**
     * Something is about to take long once, such as another scene. The frames right after it do not count.
     * Also said with every frame while a level is still being reached, such as trees that are sinking away.
     */
    pause: () => void
}

/** 60 pictures a second are smooth. More are welcome, but nothing is left out for them. */
const smooth = 1000 / 60
const plainest = 3
/** How long is looked at before each judgement, in milliseconds, and how many frames it takes at least. */
const look = { ms: 400, frames: 4 }
/** Frames that do not count, after something that takes long once and after a change of level. */
const after = { pause: { ms: 500, frames: 5 }, change: { ms: 250, frames: 3 } }
/** This much lateness lowers the level. One bad moment, however bad, is less. */
const enough = 6
/** How long all is well before a better level is tried again, and how many times it may turn out too slow. */
const calm = 15_000,
    chances = 3
/** So many times it looks for a level that helps and finds none. */
const searches = 2

export function qualityOf(start: Level = 0): Quality & {
    /** The last level that was found to be right, not one that is only being tried. */
    readonly proven: Level
} {
    let level = start,
        proven = start,
        /** The best that can be had, in milliseconds a frame. The browser may draw less often than 60 times a second. */
        limit = smooth,
        /** Where nothing helped, only something much slower is worth another search. */
        slack = 1,
        late = 0,
        fine = 0,
        futile = 0,
        skip = { ...after.pause },
        frames: number[] = [],
        spent = 0
    const idles: number[] = []
    /** How often each level was too slow. */
    const failed = [0, 0, 0, 0].map((_, i) => +(i < start))
    /** How long a frame took at each level, since the last time all was well. */
    let took: number[] = []

    function go(to: Level) {
        level = to
        late = fine = 0
        skip = { ...after.change }
    }
    function down(ms: number, steps: number) {
        took[level] = ms
        if (level < plainest) {
            failed[level]!++
            go(Math.min(plainest, level + steps) as Level)
            return
        }
        // Even the plainest is late. The best that is no worse stays, and what it takes is the most that can be had.
        const best = took.findIndex(time => time <= ms * 1.1) as Level
        limit = Math.max(limit, took[best]!)
        slack = 1.25
        futile++
        took = []
        proven = best
        go(best)
    }
    function judge() {
        const sorted = [...frames].sort((a, b) => a - b),
            usual = sorted[(sorted.length - 1) >> 1]!,
            // One long stop counts as one lost frame, however long it was.
            most = 2 * Math.max(usual, limit),
            mean = frames.reduce((sum, ms) => sum + Math.min(ms, most), 0) / frames.length
        if (mean < limit * 0.8) {
            limit = smooth
            slack = 1
        }
        const much = mean / (limit * slack),
            far = usual > limit * slack * 2.2
        late = far ? late + 3 : much > 1.2 ? late + 2 : much > 1.04 ? late + 1 : Math.max(0, late - 1)
        if (much > 1.04) {
            fine = 0
            if (late >= enough && futile < searches) down(mean, far ? 2 : 1)
            return
        }
        proven = level
        fine += spent
        const better = level - 1
        if (better < 0 || failed[better]! >= chances || fine < calm * 4 ** Math.max(0, failed[better]! - 1)) return
        took = []
        go(better as Level)
    }
    return {
        get level() {
            return level
        },
        get proven() {
            return proven
        },
        drew(ms) {
            if (skip.ms > 0 || skip.frames > 0) {
                skip.ms -= ms
                skip.frames--
                return level
            }
            frames.push(ms)
            spent += ms
            if (spent >= look.ms && frames.length >= look.frames) {
                judge()
                frames = []
                spent = 0
            }
            return level
        },
        idle(ms) {
            idles.push(ms)
            if (idles.length < 20) return
            const sorted = idles.splice(0).sort((a, b) => a - b),
                [short, usual, long] = [sorted[4]!, sorted[10]!, sorted[15]!]
            // Only an even beat is the browser's own. An uneven one comes from what else the page is doing.
            if (long - short < usual * 0.15) limit = Math.max(smooth, usual)
        },
        pause() {
            skip = { ...after.pause }
            frames = []
            spent = 0
        },
    }
}

type Store = Pick<Storage, 'getItem' | 'setItem'>
/** The same, and it starts with the level that worked for this picture before, until the browser is closed. */
export function rememberedQuality(picture: string, store?: Store): Quality {
    const key = 'split.quality.' + picture
    // A browser may forbid keeping anything. Even asking for the storage can fail then.
    const attempt = <T>(what: () => T) => {
        try {
            return what()
        } catch {
            return undefined
        }
    }
    const kept = store ?? attempt(() => sessionStorage),
        before = attempt(() => kept?.getItem(key)),
        quality = qualityOf(/^[0-3]$/.test(before ?? '') ? (Number(before) as Level) : 0)
    let known = quality.proven
    return {
        get level() {
            return quality.level
        },
        drew(ms) {
            const level = quality.drew(ms)
            if (quality.proven !== known) {
                known = quality.proven
                attempt(() => kept?.setItem(key, String(known)))
            }
            return level
        },
        idle: quality.idle,
        pause: quality.pause,
    }
}
