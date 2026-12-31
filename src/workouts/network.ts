/** The network of paths from packed routes. It takes long enough to be worked out beside the page. */
import type { Discipline } from '../analysis/sports'
import { unpackLine } from './line'
import type { Stretch } from './stretch'
import { stretchesOf } from './stretches'

export interface Route {
    id: string
    /** Whose route it is, when it is not the viewer's own. */
    who?: string
    discipline: Discipline
    line: string
}
export const networkOf = (routes: Route[]): Stretch[] =>
    stretchesOf(routes.map(({ id, discipline, line }) => ({ id, discipline, segments: unpackLine(line) })))
