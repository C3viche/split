/**
 * The one thing said about a workout. Every rule has a source that was found and read. The limits are those of Daniels and
 * his company for each kind of workout, corrected where studies or real sessions disagree. A limit of our own is used once,
 * for plans far beyond what anyone finishes. Nothing here calls a plan easy, hard or safe: no source can tell that.
 */
import { vdot } from '../analysis/sports'
import { distance, type Unit } from '../metrics'
import { lastWhere, raceSpeed, trackLimits } from './model'
import { lapM, mileM, type Kind, type Pointer, type TrackPlan, type Workout } from './types'
import { clockText, lengthText, weekText } from './words'

const goals = 'Daniels, Goals of Training'
/** The site of the company that runs his method. */
const news = 'V.O2, Daniels’ company'
const casado = 'Casado and others, 2023'
const ours = 'Split’s own estimate, not tested on you'

/** Under this the formulas say nothing sure. */
const sureSec = 150
/** What builds up beyond this is far more than anyone was seen to finish, and what a shorter plan is cut to. */
const beyond = { from: 3, to: 2 }
/** A share of a shorter week than this is no advice. */
const leastWeekM = 5 * mileM

/** How many seconds someone could hold a speed, from half a minute to 10 hours. */
export const holdSeconds = (vo2: number, speed: number) => lastWhere(seconds => vdot(speed, seconds) < vo2, 30, 36000)

/**
 * How much of an all-out effort builds up over the reps, 1 being all of it, when a rest of 5 minutes takes away two thirds.
 * An estimate of our own, and a rough one. Against real sessions it does not tell which are too much: runners finish many
 * above 1 at an even pace. So it only stops what is far beyond all of them.
 */
export function builtUp(reps: number, repSec: number, restSec: number, hold: number): number {
    let now = 0
    for (let i = 0; i < reps; i++) now = now * Math.exp(-restSec / 300) + repSec / hold
    return now
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))
const hundreds = (meters: number, round = Math.round) => Math.max(200, round(meters / 100) * 100)
const repsText = (reps: number) => `Make it ${reps} ${reps === 1 ? 'rep' : 'reps'}`

type Rule = (w: Workout, unit: Unit) => Pointer

/** Reps of another length that come to about the same distance. */
function repsOf(w: Workout, meters: number, unit: Unit): Pointer['fix'] {
    return {
        label: `Make them ${lengthText(meters, unit)}`,
        change: { repM: meters, reps: clamp(Math.round(w.hardM / meters), 2, trackLimits.reps.high) },
    }
}
/** A rest of about so many seconds, to a quarter of a minute, and never under `least`. */
function restOf(w: Workout, seconds: number, least = 15) {
    const near = Math.round(seconds / 15) * 15,
        restSec = near < least ? Math.ceil(least / 15) * 15 : near
    return { label: `${w.stand ? 'Rest' : 'Jog'} ${clockText(restSec)}`, change: { restBy: 'time', restSec } } satisfies Pointer['fix']
}
const after = (w: Workout) => (w.stand ? 'of rest' : 'to jog')

/** More at this pace than a share of the week, or than an amount that holds for everyone. */
function tooMuch(w: Workout, unit: Unit, share: number, topM: number, lead: string, source: string): Pointer | undefined {
    const week = w.weekM !== null && w.weekM >= leastWeekM ? w.weekM : null,
        most = Math.min(week === null ? Infinity : week * share, topM),
        fits = Math.max(1, Math.floor(most / w.repM + 0.02))
    if (w.hardM <= most * 1.05 || (w.reps > 1 && fits >= w.reps)) return undefined
    const shorter = hundreds(most, Math.floor),
        length = lengthText(shorter, unit)
    const fix: Pointer['fix'] =
        w.reps === 1
            ? { label: `Make it ${length}`, change: { repM: shorter } }
            : w.repM <= most * 1.05
              ? { label: repsText(fits), change: { reps: fits } }
              : // Even one of them would be too much.
                { label: `Make it one of ${length}`, change: { reps: 1, repM: shorter } }
    return {
        text: `${lead} ${week === null ? '' : `On ${weekText(week, unit)} a week, `}Daniels stops near ${distance(most, unit).toFixed(1)} ${unit === 'km' ? 'km' : 'miles'} of it.`,
        source,
        fix,
    }
}

const vo2Rule: Rule = (w, unit) => {
    const { reps, repSec, restSec, speed } = w,
        many = reps > 1
    // After reps of 1, 2, 3, 4 and 5 minutes: 1, 1, 2, 3 and 4 minutes.
    const usual = clamp(repSec - 60, 60, 240)
    if (repSec > 330)
        return {
            text: `Too long for VO2max. Each rep takes ${clockText(repSec)}, and they should end by about 5:00.`,
            source: goals,
            fix: repsOf(w, hundreds(speed * 270), unit),
        }
    if (many && repSec >= 50 && restSec < 22)
        return {
            text: 'Very little rest. With 15 s between 1-minute reps at this pace, 7 of 12 runners could not finish.',
            source: 'Rozenek and others, 2007',
            fix: restOf(w, repSec < 90 ? repSec / 2 : usual),
        }
    if (many && repSec < 105 && restSec > Math.max(repSec * 1.15, 33))
        return {
            text: 'Short for VO2max with this much rest. Short reps work when the rest is short, or run 3 to 5 minutes at a time.',
            source: news,
            fix: repsOf(w, hundreds(speed * 210), unit),
        }
    if (many && repSec >= 105 && restSec < repSec * 0.45) {
        const fix = restOf(w, usual)
        return {
            text: `Little rest for VO2max, which can cost some speed. After ${clockText(repSec)}, about ${clockText(fix.change.restSec)} is usual.`,
            source: news,
            fix,
        }
    }
    if (many && repSec >= 105 && restSec > repSec * 1.3 && restSec > 80)
        return {
            text: 'More rest than usual. After 4-minute reps, 2 to 3 minutes is enough for most runners.',
            source: 'Seiler and Hetlelid, 2005, and Schoenmakers',
            fix: restOf(w, usual),
        }
    const much = tooMuch(w, unit, 0.08, 10000, 'A lot at this pace.', goals)
    if (much) return much
    if (many && repSec < 105)
        return restSec > repSec * 0.6
            ? {
                  text: 'Works, though longer reps do more. Reps of a minute brought runners to about 82% of VO2max, and reps of 2 to 6 minutes to about 92%.',
                  source: 'Seiler and Sjursen, 2004',
              }
            : { text: 'Fits. Short reps with short rest keep you near VO2max.', source: 'Billat and others, 2000' }
    return {
        text: many
            ? `Fits. ${clockText(repSec)} a rep and ${clockText(restSec)} ${after(w)} is right for VO2max.`
            : `Fits. ${clockText(repSec)} at VO2max pace.`,
        source: goals,
    }
}

const thresholdRule: Rule = (w, unit) => {
    const { reps, repSec, restSec, speed, own, vo2 } = w,
        many = reps > 1,
        short = many && repSec < 290
    if (speed > raceSpeed(vo2, 5000) * 1.01)
        return {
            text: 'Too fast for threshold. This is faster than your 5 km pace.',
            source: casado,
            fix: { label: `Run ${clockText(lapM / own)} a lap`, change: { lapSec: null, kind: 'threshold' } },
        }
    if (short && (restSec > 62 || restSec > Math.max(15, repSec * 1.1))) {
        const fix = restOf(w, clamp(Math.floor(repSec / 15) * 15, 15, 60))
        return {
            text: `Too short for threshold with this much rest. ${fix.label} at most, or run 5 to 15 minutes at a time.`,
            source: casado,
            fix,
        }
    }
    if (many && repSec > 930)
        return {
            text: `Long for one of several. Keep each to 5 to 15 minutes. This is ${clockText(repSec)}.`,
            source: news,
            fix: repsOf(w, hundreds(speed * 600), unit),
        }
    if (many && restSec > Math.max(128, (repSec / 5) * 1.6))
        return {
            text: 'A lot of rest for threshold. One to two minutes is usual, about a minute for every 5 of running.',
            source: news,
            fix: restOf(w, clamp(repSec / 5, 60, 180)),
        }
    const much = tooMuch(w, unit, 0.1, Infinity, 'A lot at this pace.', goals)
    if (much) return much
    if (!many) return withoutBreak(w, unit)
    if (short)
        return {
            text: 'Threshold work if you hold back. Elite runners do short reps with short rest, and measure lactate to stay slow enough.',
            source: `${casado}, from watching them train`,
        }
    return { text: `Fits. ${clockText(repSec)} a rep with ${clockText(restSec)} ${after(w)} keeps you at threshold.`, source: news }
}

/** Daniels stops at 20 minutes. Slower by 10 s a mile they may go for 40, and by 20 s for an hour. */
function withoutBreak({ repSec, speed, own }: Workout, unit: Unit): Pointer {
    const slower = mileM / speed - mileM / own,
        most = slower > 19 ? 3700 : slower > 9 ? 2460 : 1240
    if (repSec <= most) return { text: `Fits. ${clockText(repSec)} without a break, at threshold.`, source: goals }
    const to = hundreds(speed * (most - 40), Math.floor)
    return {
        text:
            most < 2000
                ? `Long without a break. At this pace Daniels stops at 20 minutes. For 40, run ${unit === 'km' ? '6 to 12 s a km' : '10 to 20 s a mile'} slower.`
                : `Long without a break, even at this pace. This is ${clockText(repSec)}.`,
        source: goals,
        fix: { label: `Make it ${lengthText(to, unit)}`, change: { repM: to } },
    }
}

const fastRule: Rule = (w, unit) => {
    const { reps, repM, repSec, restSec, restM, speed, stand } = w,
        many = reps > 1
    if (repSec > 128)
        return {
            text: `Long for fast repeats. Each takes ${clockText(repSec)}, and they should end by about 2:00.`,
            source: goals,
            fix: repsOf(w, hundreds(speed * 118, Math.floor), unit),
        }
    // Twice the time, or a jog as long as the rep.
    if (many && restSec < repSec * 1.8 && (stand || restM < repM * 0.95)) {
        const fix = restOf(w, repSec * 2, repSec * 1.8)
        return {
            text: `Short rest for fast repeats, so this is more about endurance than speed. For speed, rest about twice the time you ran, ${clockText(fix.change.restSec)}.`,
            source: news,
            fix,
        }
    }
    return (
        tooMuch(w, unit, 0.05, 5 * mileM, 'A lot this fast.', news) ?? {
            text: many
                ? `Fits. ${clockText(repSec)} a rep and ${clockText(restSec)} ${after(w)} leaves you fresh enough to run fast.`
                : `Fits. ${clockText(repSec)} at mile race pace.`,
            source: news,
        }
    )
}

const rules: Record<Kind, Rule> = { vo2: vo2Rule, threshold: thresholdRule, fast: fastRule }

/** Plans that fit their kind, and still are far beyond what anyone finishes at this pace. */
function beyondReach(w: Workout): Pointer | undefined {
    const { reps, repSec, restSec, vo2, speed, kindNow } = w,
        real = holdSeconds(vo2, speed),
        sure = real >= sureSec,
        // Where the formulas are not sure, the most it could be is used, and no number is shown.
        hold = Math.max(sureSec, real),
        long = sure ? `for about ${clockText(real)}` : 'for two or three minutes at the very best'
    if (reps === 1 && repSec > hold)
        return {
            text: `You could hold this pace ${long}, and this takes ${clockText(repSec)}.`,
            source: ours,
            fix: { label: 'Use your own pace', change: { lapSec: null, kind: kindNow } },
        }
    if (reps > 1 && builtUp(reps, repSec, restSec, hold) > beyond.from) {
        let fewer = reps - 1
        while (fewer > 1 && builtUp(fewer, repSec, restSec, hold) > beyond.to) fewer--
        return {
            text: `Far more than you are likely to finish. You could hold this pace ${long}, and ${clockText(restSec)} between reps gives little of it back.`,
            source: ours,
            fix: { label: repsText(fewer), change: { reps: fewer } },
        }
    }
    if (!sure)
        return {
            text: 'Faster than Split can judge. Its formulas start at paces you could hold for a few minutes.',
            source: 'Daniels and Gilbert',
        }
    return undefined
}

/** Whether pressing it would change the plan. */
const changes = (w: Workout, change: Partial<TrackPlan>) =>
    Object.entries(change).some(([key, value]) => w[key as keyof TrackPlan] !== value)

/** Null when nothing is known of someone's fitness. */
export function pointerOf(workout: Workout, unit: Unit = 'mi'): Pointer | null {
    if (!workout.known) return null
    const found = rules[workout.kindNow](workout, unit)
    if (!found.fix) return beyondReach(workout) ?? found
    return changes(workout, found.fix.change) ? found : { text: found.text, source: found.source }
}
