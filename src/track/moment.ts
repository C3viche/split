/** What the page says about one moment of a workout. */
import type { Unit } from '../metrics'
import { placeIn } from './model'
import { lapM, type Workout } from './types'
import { clockText, distanceText, lengthText } from './words'

export interface Moment {
    title: string
    /** Seconds run of a rep, or left of a rest. */
    clock: string
    line: string
    /** Whether it is a rest that is under way. */
    easy: boolean
    /** For the slider, which is one line. */
    spoken: string
    /** Changes whenever something above does, so that the page is not written anew for every frame. */
    key: number
}
export function momentOf(workout: Workout, seconds: number, unit: Unit): Moment {
    const { part, index, into, doneM } = placeIn(workout, seconds),
        { reps, speed } = workout,
        over = seconds >= workout.seconds
    const lapPace = `${clockText(lapM / speed)} a lap`,
        name = `${part.fast ? 'Rep' : part.stand ? 'Rest after rep' : 'Jog after rep'} ${part.rep + 1} of ${reps}`,
        spoken = `${clockText(seconds)} of ${clockText(workout.seconds)}, ${over ? 'done' : name}`
    if (over)
        return {
            title: 'Done',
            clock: clockText(workout.seconds),
            line: `${distanceText(workout.lengthM, unit)} in all, ${distanceText(workout.hardM, unit)} of it fast`,
            easy: false,
            spoken,
            key: -1,
        }
    const laps = Math.ceil(part.lengthM / lapM - 1e-6),
        lap = Math.min(laps, Math.floor(doneM / lapM) + 1),
        left = Math.max(0, part.lengthM - doneM),
        shown = part.fast ? Math.floor(into) : Math.ceil(part.seconds - into)
    return {
        title: part.fast ? name : `${part.stand ? 'Rest' : 'Jog'}, then rep ${part.rep + 2} of ${reps}`,
        clock: clockText(shown),
        line: part.fast
            ? laps > 1
                ? `Lap ${lap} of ${laps}, ${lapPace}`
                : `${lengthText(part.lengthM, unit)} at ${lapPace}`
            : part.stand
              ? 'Walk it off'
              : `${Math.round(left)} m left`,
        easy: !part.fast,
        spoken,
        // The metres left change more often than the clock does.
        key: index * 1e6 + (part.fast || part.stand ? shown : 1e5 + Math.round(left)),
    }
}
