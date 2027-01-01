import { disciplineOf } from '../src/analysis/sports'
import { analysisVersion } from '../src/analysis/workout'
import { SportSchema, type Sport } from '../src/data'
import { isRun } from '../src/metrics'
import { lineVersion } from '../src/workouts/line'
import { analysisUpsert, keepAnalysis, lineUpsert, parseObject, replaceRecording, type Recording, type StorageEnv } from './store'
import { StoredRoute } from './stored-route'

type Stored = { id: string; sport: Sport; key: string; summary: string; version: number | null }

/** Undefined for a recording that is missing or damaged, which will not improve. Throws when storage cannot be reached. */
async function readStored(bucket: Required<StorageEnv>['STREAMS'], key: string): Promise<Recording | undefined> {
    const bytes = await (await bucket.get(key))?.arrayBuffer()
    if (!bytes) return undefined
    try {
        return parseObject(bytes)
    } catch {
        console.count('unreadable recording')
        return undefined
    }
}

/** No runner takes so few steps a minute, so a smaller number counts one leg. */
const singleLeg = (cadence: unknown): cadence is number => typeof cadence === 'number' && cadence > 0 && cadence < 120

/** Recordings saved before analysis existed hold running cadence for one leg. Returns whether it was corrected. */
async function doubleCadence(env: Required<StorageEnv>, { id, sport, key, summary }: Stored, recording: Recording) {
    const activity = JSON.parse(summary) as { avgCadence?: number; treadmill?: boolean }
    if (!singleLeg(activity.avgCadence) && !recording.streams.some(x => singleLeg(x.cadence))) return false
    const streams = recording.streams.map(x => (singleLeg(x.cadence) ? { ...x, cadence: x.cadence * 2 } : x))
    if (singleLeg(activity.avgCadence)) activity.avgCadence *= 2
    // The analysis row is written in the same batch: once it exists the cadence is never doubled again.
    await replaceRecording(env, { id, key, sport }, activity, { route: recording.route, streams }, [
        env.DB.prepare(
            `UPDATE laps SET data=json_set(data,'$.avgCadence',2*json_extract(data,'$.avgCadence'))
            WHERE activity=? AND json_extract(data,'$.avgCadence')<120`,
        ).bind(id),
    ])
    return true
}

/** Analyses stored recordings that have no current result: those with none at all, then runs, then the rest. Newest first. */
export async function backfill({ DB, STREAMS }: StorageEnv, limit = 10): Promise<number> {
    if (!STREAMS) return 0
    const { results } = await DB.prepare(
        `SELECT a.id,a.sport,a.object_key key,a.summary,n.version FROM activities a
        LEFT JOIN analysis n ON n.activity=a.id WHERE a.object_key IS NOT NULL AND (n.version IS NULL OR n.version<?)
        ORDER BY n.version IS NOT NULL,a.sport NOT IN (SELECT value FROM json_each(?)),a.start DESC LIMIT ?`,
    )
        .bind(analysisVersion, JSON.stringify(SportSchema.options.filter(isRun)), limit)
        .all<Stored>()
    let count = 0
    for (const row of results) {
        const { id, sport, key, summary, version } = row
        try {
            // One that cannot be read is recorded as such. It stays unset rather than blank, because
            // rewriting a blank one would delete the original.
            const recording = await readStored(STREAMS, key)
            if (recording && version === null && disciplineOf[sport] === 'run' && (await doubleCadence({ DB, STREAMS }, row, recording))) {
                count++
                continue
            }
            // What was worked out while it could still be read is worth more than a blank result.
            const written =
                !recording && version !== null
                    ? await keepAnalysis(DB, id, key, analysisVersion).run()
                    : await analysisUpsert(
                          DB,
                          id,
                          key,
                          sport,
                          (JSON.parse(summary) as { treadmill?: boolean }).treadmill,
                          recording ?? { route: new StoredRoute([]), streams: [] },
                      ).run()
            count += written.meta.changes
        } catch {
            // Storage may be back by the next run.
            console.count('analysis deferred')
        }
    }
    return count
}

/** Lines saved together. A run that is cut short loses no more than these. */
const linesAtOnce = 25

/** Makes the lines of stored recordings that have none, or one of an earlier recording. Newest first. Returns how many it wrote. */
export async function fillLines({ DB, STREAMS }: StorageEnv, limit = 10): Promise<number> {
    if (!STREAMS || limit <= 0) return 0
    const { results } = await DB.prepare(
        `SELECT a.id,a.object_key key FROM activities a LEFT JOIN route_lines l ON l.activity=a.id AND l.object_key=a.object_key
        WHERE a.object_key IS NOT NULL AND (l.version IS NULL OR l.version<?) ORDER BY a.start DESC LIMIT ?`,
    )
        .bind(lineVersion, limit)
        .all<{ id: string; key: string }>()
    let count = 0
    for (let from = 0; from < results.length; from += linesAtOnce) {
        const found: D1PreparedStatement[] = []
        for (const { id, key } of results.slice(from, from + linesAtOnce)) {
            try {
                // Without a line it counts as looked through, so one that cannot be read is not tried forever.
                found.push(lineUpsert(DB, id, key, (await readStored(STREAMS, key))?.route ?? new StoredRoute([])))
            } catch {
                // Storage may be back by the next run.
                console.count('line deferred')
            }
        }
        // A line counts once, whatever the triggers on its table wrote with it.
        if (found.length) for (const { meta } of await DB.batch(found)) count += meta.changes ? 1 : 0
    }
    return count
}
