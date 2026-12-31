import { z } from 'zod'
import { bounded, decodeFit, maxFile } from './files'

const list = z.object({ upstreams: z.array(z.string().regex(/^\d+$/)).max(50) })
/** These concern one recording. Anything else would meet the next one too, so it ends the refill until a later run. */
const ownFault = ['missing', 'size', 'damaged']

interface Steps {
    /** Asks Split, which rejects once the run has lost its lease. */
    send: (body: object) => Promise<unknown>
    /** Asks Garmin for one recording. */
    download: (upstream: string) => Promise<Response>
    /** Takes the FIT file out of a download. */
    unpack: (bytes: Uint8Array) => Uint8Array
    /** The kind of failure in a word, for a refusal and for an error. */
    refused: (status: number) => string
    failed: (error: unknown) => string
    waitOf: (response: Response) => number
    late: () => boolean
    /** How many more recordings this scheduled run may download, with what new workouts of others need left out. */
    room: () => number
}

/**
 * Downloads recordings again whose start and finish an earlier version of Split cut off, and sends only their routes. Split
 * names them and keeps count of the tries. Answers how long Garmin wants to be left alone.
 */
export async function refillGarmin({ send, download, unpack, refused, failed, waitOf, late, room }: Steps): Promise<number> {
    if (late() || room() < 1) return 0
    const { upstreams } = list.parse(await send({}))
    for (const [i, upstream] of upstreams.entries()) {
        let done: object | undefined,
            why = '',
            retryMs = 0
        try {
            const file = await download(upstream)
            if (file.ok) {
                const bytes = await bounded(file, maxFile)
                try {
                    // The zone matters to the day of a workout, which stays as it is.
                    const sessions = decodeFit(unpack(bytes), upstream, 0)
                    done = { upstream, routes: sessions.map(({ session, route = [] }) => ({ session, route })) }
                } catch {
                    why = 'damaged'
                }
            } else {
                await file.body?.cancel()
                why = refused(file.status)
                if (why === 'limit') retryMs = waitOf(file)
            }
        } catch (error) {
            why = failed(error)
        }
        // Split takes no more than this in one request.
        if (done && new TextEncoder().encode(JSON.stringify(done)).length > 2000000) {
            done = undefined
            why = 'size'
        }
        const next = (done || ownFault.includes(why)) && !late() && room() > 0 ? upstreams[i + 1] : undefined
        await send({ done: done ?? { upstream, why, ...(retryMs ? { retryMs } : {}) }, next })
        if (next === undefined) return retryMs
    }
    return 0
}
