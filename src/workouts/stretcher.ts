/** Asks for the paths of some routes, one question at a time. Only the last answer counts. */
import type { Stretch } from './stretch'
import type { Route } from './network'

/** The part of a Worker that is used. */
export interface Helper {
    postMessage: (routes: Route[]) => void
    onmessage: ((event: MessageEvent<Stretch[]>) => void) | null
    onerror: ((event: ErrorEvent) => void) | null
    terminate: () => void
}
const startHelper = (): Helper => new Worker(new URL('./networkWorker.ts', import.meta.url), { type: 'module' })

export function stretcher(tell: (stretches: Stretch[]) => void, start: () => Helper = startHelper) {
    let helper: Helper | undefined,
        asked: Route[] | undefined,
        next: Route[] | undefined,
        stopped = false

    function done(stretches: Stretch[]) {
        asked = undefined
        if (stopped) return
        // An answer that is out of date is still nearer than the one before it.
        tell(stretches)
        const waiting = next
        next = undefined
        if (waiting) ask(waiting)
    }
    /** Here instead, where the browser gives no worker. The picture stops for a moment, and is right. */
    async function here(routes: Route[]) {
        const { networkOf } = await import('./network')
        if (!stopped) done(networkOf(routes))
    }
    function open(): Helper | undefined {
        try {
            helper = start()
        } catch {
            return undefined
        }
        helper.onmessage = ({ data }) => done(data)
        helper.onerror = event => {
            event.preventDefault()
            broken = true
            if (asked) void here(asked)
        }
        return helper
    }
    let broken = false
    function ask(routes: Route[]) {
        if (asked) {
            next = routes
            return
        }
        asked = routes
        const ready = broken ? undefined : (helper ?? open())
        if (ready) ready.postMessage(routes)
        else void here(routes)
    }
    return {
        ask,
        stop() {
            stopped = true
            helper?.terminate()
        },
    }
}
