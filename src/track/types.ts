/** What the parts of the track page agree on. Metres and seconds throughout. */

export const lapM = 400
export const mileM = 1609.344

export const kinds = ['fast', 'vo2', 'threshold'] as const
export type Kind = (typeof kinds)[number]
export const fields = ['soccer', 'football'] as const
export type Field = (typeof fields)[number]

/** A workout as someone has put it together. It is what is saved, so it holds nothing about how fit they are. */
export interface TrackPlan {
    reps: number
    repM: number
    /** Whether the rest is held to its time or to its distance when something else changes. */
    restBy: 'time' | 'distance'
    restM: number
    restSec: number
    /** A stopped rest. It covers no ground, and the next rep starts where the last one ended. */
    stand: boolean
    /** Metres after the finish line. */
    startM: number
    /** Null while Split goes by the length and the pace. */
    kind: Kind | null
    /** Seconds for a lap. Null for the member's own pace. */
    lapSec: number | null
    field: Field
}

export interface Fitness {
    /** By Daniels and Gilbert, from hard efforts or a race. */
    vo2: number
    /** Metres in a usual week. Null while there is no whole week to go by. */
    weekM: number | null
}

/** One rep or one rest. */
export interface Part {
    fast: boolean
    stand: boolean
    rep: number
    lengthM: number
    seconds: number
    /** Seconds and metres before it. */
    atSec: number
    fromM: number
}
/** A plan and someone's fitness, worked out. Its rest is filled in both ways, so save the plan and not this. */
export interface Workout extends TrackPlan {
    /** False without fitness: `vo2`, `own` and `jog` then come from the typed pace or a neutral default, and nothing is advised. */
    known: boolean
    kindNow: Kind
    /** What the length and the pace say it is. */
    guess: Kind
    /** Metres a second: their own for this kind, the one in use, and their jog. */
    own: number
    speed: number
    jog: number
    vo2: number
    weekM: number | null
    repSec: number
    parts: Part[]
    seconds: number
    lengthM: number
    /** Metres run fast. */
    hardM: number
}
/** The one thing said about a workout. `fix` is what one press changes. */
export interface Pointer {
    text: string
    source: string
    fix?: { label: string; change: Partial<TrackPlan> }
}

/** One frame, as the page tells the stage. */
export interface Shot {
    /** 0 from above to 1 beside the runner. */
    view: number
    /** The rep and the rest drawn on the track, in metres, and the metres between two turns of a lap. */
    startM: number
    repM: number
    restM: number
    pitch: number
    /** Where the runner is, in metres run after the finish line, and how far into the rep and its rest. */
    at: number
    into: number
    /** Metres left of this part. */
    left: number
    /** A stopped rest, and how they pace up and down in it: metres a second along and across. */
    stand: boolean
    walk: { along: number; out: number; on: boolean }
    /** Metres a second as shown, as run (without the playback speed), and how hard they speed up. */
    pull: number
    speed: number
    push: number
    /** Whether time goes by, and whether this part is fast. */
    moving: boolean
    fast: boolean
    /** Metres of the part that comes after. */
    nextM: number
    /** The camera: how far away, how high (radians from straight up) and how far round. */
    far: number
    pol: number
    yaw: number
    /** The most cycles a second for the legs, how many pixels tall the runner is at least, and how far they stand from the middle. */
    quick: number
    tall: number
    aside: number
}
export interface Point {
    x: number
    y: number
}
export interface Box {
    left: number
    top: number
    right: number
    bottom: number
}
export interface Stage {
    /** Settles once the track can be seen. A part of the scenery that fails to load is only left out. */
    ready: Promise<unknown>
    /** Draws one frame. Seconds since the last. */
    draw: (shot: Shot, seconds: number) => void
    /**
     * The size of the canvas, the part of it that is free for the track seen from above, how much of that to leave empty at
     * its edges, and the part that is free beside the runner. All in CSS pixels of the canvas.
     */
    fit: (size: { width: number; height: number }, above: Box, pad: Point, beside: Box) => void
    /** Reads the colors of the page again. */
    theme: () => void
    field: (field: Field) => void
    /** Where a place on the track is on the page: metres after the finish line, and metres out from lane 1. */
    onPage: (at: number, out: number) => Point
    /** Which place on the track is under a finger. */
    under: (x: number, y: number) => { at: number; out: number; scale: number } | undefined
    /** For tests: how far the runner leans to the side, in radians. */
    lean: () => number
    /** How finely it is drawn: 0 is the best and 3 the plainest. It can change at any time, right before a frame is drawn. */
    quality: (level: number) => void
    dispose: () => void
}
/** Throws when there is no WebGL. `still` is asked every frame whether motion is unwanted, and `runner` is one of the Course page's eight. */
export type OpenStage = (canvas: HTMLCanvasElement, still: () => boolean, runner: number) => Stage

/** A saved workout. */
export interface SavedWorkout {
    id: string
    name: string
    plan: TrackPlan
    /** When it was last changed, in milliseconds. */
    changed: number
}
