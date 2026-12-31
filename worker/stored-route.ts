import type { RoutePoint } from '../src/data'

/**
 * A route as it is stored: whole, or as an earlier version cut it. It may begin at someone's home, so it cannot get into an
 * answer or a log by mistake. It shows no positions, and turning it into JSON throws. `shareRoute` in worker/privacy.ts makes
 * from it what one viewer may receive.
 */
export class StoredRoute {
    readonly #parts: RoutePoint[][]
    constructor(parts: RoutePoint[][]) {
        this.#parts = parts
    }
    /** The whole route of a workout. One position is no route. */
    static whole(points: RoutePoint[]) {
        return new StoredRoute(points.length > 1 ? [points] : [])
    }
    get empty() {
        return this.#parts.length === 0
    }
    /** The positions, hidden ones included. Lint allows this only where a route is stored or cut. */
    forServer(): RoutePoint[][] {
        return this.#parts
    }
    toJSON(): never {
        throw Error('A stored route has to be cut before it is sent')
    }
}

declare const allowed: unique symbol
/** What one viewer may receive of a route. Only `shareRoute` makes one. */
export type SharedRoute = RoutePoint[][] & { readonly [allowed]: true }
