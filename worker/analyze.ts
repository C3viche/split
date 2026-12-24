import { disciplineOf } from '../src/analysis/sports'
import { analysisVersion } from '../src/analysis/workout'
import { SportSchema, type Sport } from '../src/data'
import { isRun } from '../src/metrics'
import { analysisUpsert, keepAnalysis, parseObject, replaceRecording, type StorageEnv } from './store'

type Stored = { id: string; sport: Sport; key: string; summary: string; version: number | null }
type Recording = ReturnType<typeof parseObject>

/** No runner takes so few steps a minute, so a smaller number counts one leg. */
const singleLeg = (cadence: unknown): cadence is number => typeof cadence === 'number' && cadence > 0 && cadence < 120

/** Recordings saved before analysis existed hold running cadence for one leg. Returns whether it was corrected. */
async function doubleCadence(env: Required<StorageEnv>, { id, sport, key, summary }: Stored, recording: Recording) {
    const activity = JSON.parse(summary) as { avgCadence?: number; treadmill?: boolean }
    if (!singleLeg(activity.avgCadence) && !recording.streams.some(x => singleLeg(x.cadence))) return false
    const streams = recording.streams.map(x => (singleLeg(x.cadence) ? { ...x, cadence: x.cadence * 2 } : x))
    if (singleLeg(activity.avgCadence)) activity.avgCadence *= 2
    // The analysis row is written in the same batch: once it exists the cadence is never doubled again.
    await replaceRecording(env, { id, key, sport }, activity, { segments: recording.segments, streams }, [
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
            const bytes = await (await STREAMS.get(key))?.arrayBuffer()
            // A missing or damaged recording will not improve, so it is recorded as such. It stays
            // unset rather than blank, because rewriting a blank one would delete the original.
            let recording: Recording | undefined
            if (bytes)
                try {
                    recording = parseObject(bytes)
                } catch {
                    console.count('unreadable recording')
                }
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
                          recording ?? { segments: [], streams: [] },
                      ).run()
            count += written.meta.changes
        } catch {
            // Storage may be back by the next run.
            console.count('analysis deferred')
        }
    }
    return count
}
