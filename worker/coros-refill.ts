import { beginRefill, endRefill, failRefill, listRefills, type Run } from './refill'
import type { Item, StorageEnv } from './store'

const day = 86400000
/** The most that COROS lists at once, which is also more than one window holds. */
const most = 100

export interface Listed {
    id: string
    sport: number
}
interface Steps {
    /** Workouts that COROS lists from one day through another, or the newest part of them. */
    list: (first: number, last: number) => Promise<Listed[]>
    download: (row: Listed) => Promise<Item[]>
    /** Takes one of the day's downloads, or answers false when there is none for this. */
    reserve: () => Promise<boolean>
    late: () => boolean
    judge: (error: unknown) => Judged
}
export interface Judged {
    /** In a fixed word, as `failRefill` keeps it. */
    why: string
    /** Whether the next recording may still work. */
    onlyThis?: boolean
    /** How long COROS asked to be left alone. */
    waitMs?: number
}

/**
 * Downloads recordings again whose start and finish an earlier version of Split cut off. COROS wants to know the sport of a
 * recording by its own number, which only its list tells, so one run stays within the month of its first workout.
 * Answers how long COROS wants to be left alone.
 */
export async function refillCoros(
    env: Required<StorageEnv>,
    run: Run,
    limit: number,
    { list, download, reserve, late, judge }: Steps,
): Promise<number> {
    const wanted = await listRefills(env.DB, run, most)
    const [first] = wanted
    if (!first) return 0
    // Counted before the list is asked for, so that a list which always fails is not asked for forever.
    await beginRefill(env.DB, run, first.upstream)
    let rows: Map<string, Listed>
    try {
        const last = Date.parse(first.day) + day
        rows = new Map((await list(last - 30 * day, last)).map(row => [row.id, row]))
    } catch (error) {
        const { why, waitMs = 0 } = judge(error)
        await failRefill(env.DB, run, first.upstream, why, waitMs)
        return waitMs
    }
    if (!rows.has(first.upstream)) await failRefill(env.DB, run, first.upstream, 'missing')
    for (const row of wanted.flatMap(({ upstream }) => rows.get(upstream) ?? []).slice(0, limit)) {
        if (late() || !(await reserve())) break
        if (row.id !== first.upstream) await beginRefill(env.DB, run, row.id)
        let items: Item[]
        try {
            items = await download(row)
        } catch (error) {
            const { why, onlyThis, waitMs = 0 } = judge(error)
            await failRefill(env.DB, run, row.id, why, waitMs)
            if (onlyThis) continue
            return waitMs
        }
        const routes = items.map(({ session, route = [] }) => ({ session, route }))
        await endRefill(env, run, row.id, routes)
    }
    return 0
}
